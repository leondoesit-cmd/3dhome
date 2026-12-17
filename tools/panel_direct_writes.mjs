import { readdirSync, readFileSync } from "node:fs";
import { parse } from "../vendor/acorn/acorn.mjs";

const root = new URL("../", import.meta.url);
const collections = new Set(["walls", "items", "openings", "nodes", "markers", "slabOpenings", "annotations"]);
const mutators = new Set(["push", "splice", "pop", "shift", "unshift"]);
const elementCallbacks = new Set(["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "forEach", "map", "some"]);
const functionTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

function key(node, computed = false) {
  if (node?.type === "Literal") return String(node.value);
  if (node?.type === "Identifier" && !computed) return node.name;
}

function memberKey(node) {
  return key(node?.property, node?.computed);
}

function describe(node) {
  if (node?.type === "MemberExpression") return [describe(node.object), memberKey(node) ?? "[]"].filter(Boolean).join(".");
  if (node?.type === "CallExpression") return describe(node.callee) + "(" + (key(node.arguments[0], true) ?? "") + ")";
  return key(node) ?? "";
}

function functionName(node, parent) {
  if (node.id) return node.id.name;
  if (parent.type === "VariableDeclarator") return describe(parent.id);
  if (parent.type === "AssignmentExpression") return describe(parent.left);
  if (parent.type === "Property" || parent.type === "MethodDefinition") return key(parent.key, parent.computed);
  if (parent.type === "CallExpression") return describe(parent) + "[" + parent.arguments.indexOf(node) + "]";
  return "(anonymous)";
}

function walk(node, visit, parent = null, ancestors = []) {
  const leave = visit(node, parent, ancestors);
  ancestors.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const entry of value) if (entry?.type) walk(entry, visit, node, ancestors);
    } else if (value?.type) walk(value, visit, node, ancestors);
  }
  ancestors.pop();
  leave?.();
}

function bindingsIn(pattern, register) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier": register(pattern.name); break;
    case "AssignmentPattern": bindingsIn(pattern.left, register); break;
    case "RestElement": bindingsIn(pattern.argument, register); break;
    case "ArrayPattern": pattern.elements.forEach(part => bindingsIn(part, register)); break;
    case "ObjectPattern": pattern.properties.forEach(part => bindingsIn(part.value || part.argument, register)); break;
  }
}

function findBinding(scope, name) {
  for (; scope; scope = scope.parent) if (scope.bindings.has(name)) return scope.bindings.get(name);
  return null;
}

function callbackReceiver(node, parent) {
  if (parent.type !== "CallExpression" || parent.arguments[0] !== node) return null;
  return elementCallbacks.has(memberKey(parent.callee)) ? parent.callee.object : null;
}

function indexScopes(ast) {
  const contexts = new WeakMap(), usedNames = new Map();
  let scope = null, owner = "<module>";
  walk(ast, (node, parent, ancestors) => {
    const outer = scope, previousOwner = owner;
    const isFunction = functionTypes.has(node.type);
    const hasVarScope = isFunction || node.type === "Program";
    if (node.type === "FunctionDeclaration" && node.id) outer.bindings.set(node.id.name, {});
    if (hasVarScope || ["BlockStatement", "CatchClause", "ForStatement", "ForOfStatement", "ForInStatement", "SwitchStatement"].includes(node.type)) {
      scope = { parent: outer, bindings: new Map(), varScope: outer?.varScope };
      if (hasVarScope) scope.varScope = scope;
    }
    if (isFunction) {
      const label = functionName(node, parent) || "(anonymous)";
      const qualified = previousOwner === "<module>" ? label : previousOwner + " > " + label;
      const count = (usedNames.get(qualified) ?? 0) + 1;
      usedNames.set(qualified, count);
      owner = count === 1 ? qualified : qualified + " #" + count;
      if (node.id) scope.bindings.set(node.id.name, {});
      const receiver = callbackReceiver(node, parent);
      node.params.forEach((param, i) => bindingsIn(param, name => {
        scope.bindings.set(name, i === 0 && param.type === "Identifier" && receiver ? { receiver } : {});
      }));
    }
    if (node.type === "CatchClause") bindingsIn(node.param, name => scope.bindings.set(name, {}));
    if (node.type === "ClassDeclaration" && node.id) scope.bindings.set(node.id.name, {});
    if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) {
        const imported = specifier.imported?.name;
        const origin = imported === "S" && /(?:^|\/)state\.js$/.test(node.source.value) ? "state"
          : imported === "turnItem" && /(?:^|\/)ui\.js$/.test(node.source.value) ? "turnItem" : null;
        scope.bindings.set(specifier.local.name, { origin });
      }
    }
    if (node.type === "VariableDeclarator") {
      const bindings = (parent.kind === "var" ? scope.varScope : scope).bindings;
      const loop = ancestors.at(-2);
      for (const name of bindingNames(node.id)) {
        if (!bindings.has(name)) bindings.set(name, node.id.type !== "Identifier" ? {} :
          { init: node.init, receiver: loop?.type === "ForOfStatement" && loop.left === parent ? loop.right : null });
      }
    }
    contexts.set(node, { scope, owner });
    return () => { scope = outer; owner = previousOwner; };
  });
  return contexts;
}

function bindingNames(pattern) {
  const names = [];
  bindingsIn(pattern, name => names.push(name));
  return names;
}

function arrayOrigin(value) {
  return value === "array" || value === "view";
}

function expressionOrigin(node, contexts, seen = new Set()) {
  if (!node || seen.has(node)) return null;
  seen.add(node);
  const origin = child => expressionOrigin(child, contexts, seen);
  switch (node.type) {
    case "Identifier": {
      const binding = findBinding(contexts.get(node).scope, node.name);
      if (!binding) return node.name === "S" ? "state" : null;
      if (arrayOrigin(origin(binding.receiver))) return "entity";
      return binding.origin || origin(binding.init);
    }
    case "ChainExpression": return origin(node.expression);
    case "ConditionalExpression": return origin(node.consequent) || origin(node.alternate);
    case "LogicalExpression": return origin(node.left) || origin(node.right);
    case "MemberExpression": {
      const object = origin(node.object), property = memberKey(node);
      if (object === "state") {
        if (collections.has(property)) return "array";
        if (property === "sel") return "selection";
      }
      if (object === "selection" && property === "ref") return "entity";
      if (object === "selection" && property === "refs") return "view";
      if (object === "entity" || (arrayOrigin(object) && node.computed && (property == null || /^\d+$/.test(property)))) return "entity";
      return null;
    }
    case "CallExpression": {
      const method = memberKey(node.callee);
      if (!arrayOrigin(origin(node.callee.object))) return null;
      if (["find", "findLast", "at"].includes(method)) return "entity";
      if (["filter", "slice", "toSorted", "toReversed"].includes(method)) return "view";
      return null;
    }
    default: return null;
  }
}

function countTargets(node, contexts) {
  if (!node) return 0;
  switch (node.type) {
    case "MemberExpression": {
      const owner = expressionOrigin(node.object, contexts);
      return Number(owner === "array" || owner === "entity" || (owner === "state" && collections.has(memberKey(node))));
    }
    case "ObjectPattern": return node.properties.reduce((count, part) => count + countTargets(part.value || part.argument, contexts), 0);
    case "ArrayPattern": return node.elements.reduce((count, part) => count + countTargets(part, contexts), 0);
    case "AssignmentPattern": return countTargets(node.left, contexts);
    case "RestElement": return countTargets(node.argument, contexts);
    default: return 0;
  }
}

function writeCount(node, contexts) {
  if (node.type === "AssignmentExpression") return countTargets(node.left, contexts);
  if (node.type === "UpdateExpression" || (node.type === "UnaryExpression" && node.operator === "delete")) return countTargets(node.argument, contexts);
  if (node.type === "ForOfStatement" || node.type === "ForInStatement") return countTargets(node.left, contexts);
  if (node.type !== "CallExpression") return 0;
  if (mutators.has(memberKey(node.callee))) {
    const receiver = expressionOrigin(node.callee.object, contexts);
    return Number(receiver === "array" || receiver === "entity");
  }
  return Number(expressionOrigin(node.callee, contexts) === "turnItem" &&
    expressionOrigin(node.arguments[0], contexts) === "entity");
}

export function scanPanelWrites(source, exclusions = []) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true });
  const contexts = indexScopes(ast), writes = [];
  walk(ast, (node, _parent, ancestors) => {
    const count = writeCount(node, contexts);
    if (!count) return;
    const { owner } = contexts.get(node);
    const excluded = exclusions.some(({ scope, branch }) => {
      if (owner !== scope && !owner.startsWith(scope + " > ")) return false;
      if (!branch) return true;
      return ancestors.some((ancestor, i) => {
        if (ancestor.type !== "IfStatement") return false;
        const arm = ancestors[i + 1] || node;
        return ancestor[branch.arm] === arm && source.slice(ancestor.test.start, ancestor.test.end) === branch.test;
      });
    });
    if (!excluded) writes.push({ owner, count, line: node.loc.start.line });
  });
  return writes;
}

function jsFiles(dir) {
  return readdirSync(new URL(dir + "/", root), { withFileTypes: true }).flatMap(entry => {
    const path = dir + "/" + entry.name;
    if (entry.isDirectory()) return jsFiles(path);
    return entry.isFile() && path.endsWith(".js") ? [path] : [];
  });
}

export function inventoryPanelWrites(exclusions) {
  const paths = readdirSync(new URL("js/", root), { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory() && /^ui(?:_|$)/.test(entry.name)) return jsFiles("js/" + entry.name);
    return entry.isFile() && /^ui.*\.js$/.test(entry.name) ? ["js/" + entry.name] : [];
  });
  return Object.fromEntries(paths.sort().flatMap(path => {
    const rules = exclusions.filter(rule => rule.path === path);
    const writes = scanPanelWrites(readFileSync(new URL(path, root), "utf8"), rules);
    if (!writes.length) return [];
    const functions = new Map();
    let total = 0;
    for (const { owner, count } of writes) {
      functions.set(owner, (functions.get(owner) ?? 0) + count);
      total += count;
    }
    return [[path, { total, functions: Object.fromEntries([...functions].sort(([a], [b]) => a.localeCompare(b, "en"))) }]];
  }));
}

export function compareInventories(baseline, current) {
  const growth = [], shrink = [];
  function compare(label, before, after) {
    if (before === after) return;
    (after > before ? growth : shrink).push(label + " (" + before + " → " + after + ")");
  }
  for (const path of new Set([...Object.keys(baseline), ...Object.keys(current)])) {
    const before = baseline[path], after = current[path];
    compare(path, before?.total ?? 0, after?.total ?? 0);
    const oldFunctions = before?.functions ?? {}, newFunctions = after?.functions ?? {};
    for (const name of new Set([...Object.keys(oldFunctions), ...Object.keys(newFunctions)])) {
      compare(path + " / " + name, Object.hasOwn(oldFunctions, name) ? oldFunctions[name] : 0,
        Object.hasOwn(newFunctions, name) ? newFunctions[name] : 0);
    }
  }
  return { growth, shrink };
}
