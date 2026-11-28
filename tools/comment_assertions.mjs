/* Which source assertions in the suite are satisfied only by a COMMENT?
 *
 * ~1100 of this suite's assert.match calls pin a rule by matching a module's
 * text. The text includes the comments, and this codebase comments densely —
 * usually quoting the very call the comment explains. So an assertion can pass
 * on prose alone, and go on passing after the code it claims to pin is deleted.
 * Two of those were written here in one afternoon before anyone noticed.
 *
 * Both Node test directories are scanned. Literal patterns are checked against
 * their source module or named function with comments blanked.
 *
 * Asserting that a comment still exists is a real, if weak, thing to want —
 * "this decision is written down where the next person will look". Say so on
 * the line with a `prose-ok` marker and this leaves it alone; everything else
 * is treated as an assertion about code that a reflowed comment can break.
 *
 * Exits non-zero when it finds one, so it can gate (`npm run check`).
 *   node tools/comment_assertions.mjs
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { posix } from "node:path";
import { parse } from "../vendor/acorn/acorn.mjs";
import { sourceFunctionText } from "../tests/helpers/source_function.mjs";
import { stripComments } from "../tests/source.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const raw = new Map(), code = new Map();

/* readI18nSource() (tests/helpers/i18n_source.mjs) hands a test the runtime
   module and both locale tables as one text, because the string tables moved to
   js/i18n/<lang>.js. Resolve it to those real files, or the ~35 assertions that
   read it would silently drop out of this check. */
const I18N = "js/i18n.js + js/i18n/*.js";
const I18N_PARTS = ["js/i18n.js", "js/i18n/he.js", "js/i18n/en.js"];
/* stylesSource() (tests/helpers/styles_source.mjs) is the planner stylesheet,
   split into css/styles_NN_*.css, joined in index.html link order. */
const STYLES = "css/styles_*.css";
/* moduleSource("js/x.js") and modelerSource() (tests/helpers/module_source.mjs)
   hand a test js/x.js followed by the js/x/*.js pieces split out of it, with the
   pieces' import blocks and export lists left out. Resolve them to that same
   text, keyed "module:js/x.js", so a split does not drop its assertions here. */
const MODULE = "module:";

async function source(rel) {
  if (!raw.has(rel)) {
    if (rel === I18N) {
      const parts = await Promise.all(I18N_PARTS.map((p) => source(p)));
      raw.set(rel, parts.every(Boolean) ? parts.join("\n") : null);
    } else if (rel === STYLES) {
      const { stylesFiles } = await import("../tests/helpers/styles_source.mjs");
      const parts = await Promise.all(stylesFiles().map((p) => source(p)));
      raw.set(rel, parts.length && parts.every((p) => p != null) ? parts.join("") : null);
    } else if (rel.startsWith(MODULE)) {
      const { moduleSource } = await import("../tests/helpers/module_source.mjs");
      let text = null;
      try { text = moduleSource(rel.slice(MODULE.length)); } catch {}
      raw.set(rel, text);
    } else {
      try { raw.set(rel, await readFile(ROOT + rel, "utf8")); } catch { raw.set(rel, null); }
    }
  }
  return raw.get(rel);
}
async function stripped(rel) {
  if (!code.has(rel)) {
    const body = await source(rel);
    code.set(rel, body == null ? null : stripComments(body));
  }
  return code.get(rel);
}

// Resolve literal reads and extractions in the assertion's lexical scope.
// Tests often call several different modules "src" in sibling callbacks.
function assertionSource(expr, bindings, file) {
  if (!expr) return null;
  if (expr.type === "Identifier") return bindings.get(expr.name);
  if (expr.type === "AwaitExpression") return assertionSource(expr.argument, bindings, file);
  if (expr.type !== "CallExpression") return null;
  const [first, second] = expr.arguments, name = expr.callee.name;
  if (name === "sourceFunctionText" && typeof second?.value === "string") {
    const parent = assertionSource(first, bindings, file);
    return parent && { ...parent, fn: second.value };
  }
  if (expr.callee.property?.name === "slice") return assertionSource(expr.callee.object, bindings, file);
  if (name === "modelerSource") return { rel: MODULE + "js/modeler.js" };
  if (name === "modelerFunctionText" && typeof first?.value === "string")
    return { rel: MODULE + "js/modeler.js", fn: first.value };
  if (name === "moduleFunctionText" && typeof first?.value === "string" && typeof second?.value === "string")
    return { rel: MODULE + first.value, fn: second.value };
  if (name === "stylesSource") return { rel: STYLES };
  if (name === "readI18nSource") return { rel: I18N };
  if (name === "moduleSource" && typeof first?.value === "string") return { rel: MODULE + first.value };
  if (["readFile", "readFileSync", "readSource"].includes(name) && first?.callee?.name === "URL") {
    const path = first.arguments[0]?.value;
    if (typeof path === "string") return { rel: posix.join(posix.dirname(file), path) };
  }
  if (/^(js|css|server|tools|uikit)\/[\w/.-]+\.(m?js|css)$/.test(first?.value))
    return { rel: first.value };
  return null;
}

// const [a, b] = modelerFunctionTexts(["a", "b"]) or moduleFunctionTexts("js/x.js", [...]):
// one { rel, fn } per destructured element, so their assertions stay checked.
function batchedLookup(expr) {
  if (expr?.type === "AwaitExpression") expr = expr.argument;
  if (expr?.type !== "CallExpression") return [];
  const [first, second] = expr.arguments, name = expr.callee.name;
  const list = name === "modelerFunctionTexts" ? first : name === "moduleFunctionTexts" ? second : null;
  const rel = name === "modelerFunctionTexts" ? "js/modeler.js" : first?.value;
  if (list?.type !== "ArrayExpression" || typeof rel !== "string") return [];
  return list.elements.map(item => typeof item?.value === "string" ? { rel: MODULE + rel, fn: item.value } : null);
}

export async function inspectTest(file, text) {
  const assertions = [];
  function visit(node, bindings) {
    if (!node?.type) return;
    if (node.type === "BlockStatement" || node.type.includes("Function")) {
      bindings = new Map(bindings);
      for (const param of node.params || []) bindings.delete(param.name);
    }
    if (node.type === "VariableDeclarator" && node.id.name)
      bindings.set(node.id.name, assertionSource(node.init, bindings, file));
    if (node.type === "VariableDeclarator" && node.id.type === "ArrayPattern")
      batchedLookup(node.init).forEach((target, i) => {
        const name = node.id.elements[i]?.name;
        if (name) bindings.set(name, target);
      });
    if (node.type === "CallExpression" && node.callee.object?.name === "assert" && node.callee.property?.name === "match") {
      const target = assertionSource(node.arguments[0], bindings, file);
      if (target) assertions.push({ target, pattern: node.arguments[1], line: node.loc.start.line });
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(item => visit(item, bindings));
      else if (child?.type) visit(child, bindings);
    }
  }
  visit(parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }), new Map());
  const lines = text.split("\n"), hits = [];
  let checked = 0, unparsed = 0;
  for (const { target: { rel, fn }, pattern, line } of assertions) {
    if (!pattern?.regex) { unparsed++; continue; }
    if ([lines[line - 2], lines[line - 1]].some(s => s?.includes("prose-ok"))) continue;
    let body = await source(rel);
    if (body == null) continue;
    if (fn) body = sourceFunctionText(body, fn);
    const re = new RegExp(pattern.regex.pattern, pattern.regex.flags.replace(/[gy]/g, ""));
    checked++;
    if (re.test(body) && !re.test(fn ? stripComments(body) : await stripped(rel)))
      hits.push(file + ":" + line + "  -> " + rel + (fn ? "#" + fn : "") + "\n    " + pattern.raw);
  }
  return { hits, checked, unparsed };
}

export async function testFiles(root = ROOT) {
  const folders = ["tests", "uikit/tests"];
  const groups = await Promise.all(folders.map(async dir =>
    (await readdir(posix.join(root, dir))).filter(f => f.endsWith(".test.mjs")).map(f => dir + "/" + f)));
  return groups.flat();
}

if (import.meta.main) {
  let checked = 0, unparsed = 0;
  const hits = [];
  for (const file of await testFiles()) {
    const result = await inspectTest(file, await readFile(ROOT + file, "utf8"));
    checked += result.checked;
    unparsed += result.unparsed;
    hits.push(...result.hits);
  }
  console.log("checked " + checked + " source assertions" + (unparsed ? " (" + unparsed + " not a plain regex literal)" : ""));
  if (hits.length) {
    console.log(hits.length + " satisfied only by a comment:");
    hits.forEach(hit => console.log("\n  " + hit));
    process.exitCode = 1;
  } else console.log("none of them are satisfied only by a comment");
}
