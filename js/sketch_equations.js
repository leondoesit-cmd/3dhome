// Named dimensions and the equations between them.
//
// A driving dimension can carry a name ("Width") and any other dimension or
// global variable can be written in terms of it ("Height = Width / 2"). That is
// what turns a set of numbers into a design that resizes as one thing.
//
// Expressions are parsed and evaluated by this module — never by `eval` or
// `new Function`. Model documents are saved to localStorage, embedded in scene
// JSON and imported from files other people made; an expression field that
// reaches a JS evaluator is a script-injection hole in every one of those
// paths. The grammar below is the entire language: numbers, the five
// arithmetic operators, parentheses, a fixed function table, and names that
// resolve against the document's own symbols.

const MAX_DEPTH = 64;

/* ---- tokenizer ---- */
// letters of any alphabet: a Hebrew part names its dimensions in Hebrew
const NAME_RE = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;

export function isValidName(name) {
  return typeof name === "string" && NAME_RE.test(name.trim());
}

function tokenize(src, typed) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") { i++; continue; }
    if (ch >= "0" && ch <= "9" || (ch === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      const text = src.slice(i).match(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i)[0];
      const suffix = typed && /^\s*(mm|cm|in|ft|m|deg|rad)(?![\p{L}\p{M}\p{N}_])/iu.exec(src.slice(i + text.length));
      out.push({ t: "num", v: Number(text), unit: suffix?.[1].toLowerCase() });
      if (suffix) i += suffix[0].length;
      i += text.length;
      continue;
    }
    const name = /^[\p{L}_][\p{L}\p{M}\p{N}_]*/u.exec(src.slice(i));
    if (name) {
      out.push({ t: "name", v: name[0] });
      i += name[0].length;
      continue;
    }
    if ("+-*/%^(),".includes(ch)) { out.push({ t: ch }); i++; continue; }
    throw new Error("Unexpected character: " + ch);
  }
  return out;
}

/* ---- functions available to expressions ---- */
const DEG = Math.PI / 180;
const FUNCS = {
  abs: [1, Math.abs],
  sqrt: [1, (x) => { if (x < 0) throw new Error("sqrt of a negative number"); return Math.sqrt(x); }],
  round: [1, Math.round], floor: [1, Math.floor], ceil: [1, Math.ceil],
  // trigonometry in degrees: a CAD document states its angles in degrees, and
  // silently switching to radians inside an equation is a trap
  sin: [1, (x) => Math.sin(x * DEG)], cos: [1, (x) => Math.cos(x * DEG)], tan: [1, (x) => Math.tan(x * DEG)],
  asin: [1, (x) => Math.asin(x) / DEG], acos: [1, (x) => Math.acos(x) / DEG], atan: [1, (x) => Math.atan(x) / DEG],
  min: [2, Math.min], max: [2, Math.max], pow: [2, Math.pow], atan2: [2, (y, x) => Math.atan2(y, x) / DEG],
};
const CONSTS = { pi: Math.PI, e: Math.E };

/* ---- unit literals ----
   Geometry is stored in centimetres and degrees. `4.900in` or `111.13mm` is
   rewritten to plain arithmetic before parsing, so a dimension typed from an
   inch drawing keeps its unit in the saved expression and still rebuilds. */
const UNIT_FACTORS = {
  length: { mm: 0.1, cm: 1, m: 100, in: 2.54, ft: 30.48 },
  angle: { deg: 1, rad: 180 / Math.PI },
};
// a global variable may hold either, so it takes every unit
UNIT_FACTORS.any = { ...UNIT_FACTORS.length, ...UNIT_FACTORS.angle };

export function quantityUnitFactor(kind, unit) {
  if (kind === "number" && unit === "number") return 1;
  const factors = UNIT_FACTORS[kind];
  return factors && Object.hasOwn(factors, unit) ? factors[unit] : undefined;
}

const UNIT_LITERAL = /(^|[^\p{L}\p{M}\p{N}_.])(\d+(?:\.\d*)?|\.\d+)(?:([eE][+-]?\d+))?\s*(mm|cm|in|ft|m|deg|rad)(?![\p{L}\p{M}\p{N}_])/giu;

export function expandUnitLiterals(src, unit) {
  const factors = UNIT_FACTORS[unit];
  const text = String(src == null ? "" : src);
  if (!factors) return text;
  return text.replace(UNIT_LITERAL, (_, prefix, number, exponent, name) => {
    const factor = factors[name.toLowerCase()];
    if (factor == null) throw new Error("Incorrect unit for this field");
    return prefix + "(" + number + (exponent || '') + "*" + factor + ")";
  });
}

export function dimensionUnit(constraint) {
  return constraint && ["angle", "rotation"].includes(constraint.type) ? "angle" : "length";
}

/* ---- recursive-descent parser + evaluator ---- */
function parse(tokens, lookup, typed) {
  let pos = 0;
  let depth = 0;
  const peek = () => tokens[pos];
  const eat = (t) => {
    if (!tokens[pos] || tokens[pos].t !== t) throw new Error("Expected " + t);
    return tokens[pos++];
  };

  function expr() {
    let left = term();
    while (peek() && (peek().t === "+" || peek().t === "-")) {
      const op = tokens[pos++].t, right = term();
      left = typed ? typed.binary(op, left, right) : op === "+" ? left + right : left - right;
    }
    return left;
  }
  function term() {
    let left = unary();
    while (peek() && (peek().t === "*" || peek().t === "/" || peek().t === "%")) {
      const op = tokens[pos++].t, right = unary();
      if (typed) { left = typed.binary(op, left, right); continue; }
      if ((op === "/" || op === "%") && right === 0) throw new Error("Division by zero");
      left = op === "*" ? left * right : op === "/" ? left / right : left % right;
    }
    return left;
  }
  function power() {
    const base = primary();
    if (peek() && peek().t === "^") { pos++; return typed ? typed.binary("^", base, unary()) : Math.pow(base, unary()); }  // right associative
    return base;
  }
  function unary() {
    if (++depth > MAX_DEPTH) throw new Error("Expression nests too deeply");
    try {
      if (peek() && peek().t === "-") { pos++; return typed ? typed.negate(unary()) : -unary(); }
      if (peek() && peek().t === "+") { pos++; return unary(); }
      return power();
    } finally { depth--; }
  }
  function primary() {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of expression");
    if (tok.t === "num") { pos++; return typed ? typed.literal(tok) : tok.v; }
    if (tok.t === "(") { pos++; const v = expr(); eat(")"); return v; }
    if (tok.t === "name") {
      pos++;
      const name = tok.v;
      if (peek() && peek().t === "(") {
        pos++;
        const args = [];
        if (peek() && peek().t !== ")") {
          args.push(expr());
          while (peek() && peek().t === ",") { pos++; args.push(expr()); }
        }
        eat(")");
        const fn = FUNCS[name.toLowerCase()];
        if (!fn) throw new Error("Unknown function: " + name);
        if (args.length !== fn[0]) throw new Error(name + " takes " + fn[0] + " argument(s)");
        if (typed) return typed.call(name.toLowerCase(), fn[1], args);
        return fn[1].apply(null, args);
      }
      if (Object.prototype.hasOwnProperty.call(CONSTS, name.toLowerCase())) return typed ? typed.literal({v:CONSTS[name.toLowerCase()]}) : CONSTS[name.toLowerCase()];
      const value = lookup(name);
      if (value === undefined || value === null || !Number.isFinite(value)) throw new Error("Unknown name: " + name);
      return typed ? typed.reference(name, value) : value;
    }
    throw new Error("Unexpected token");
  }

  const value = expr();
  if (pos !== tokens.length) throw new Error("Unexpected trailing input");
  return value;
}

/* Evaluate one expression against a symbol lookup. Throws with a message meant
   to be shown next to the field the user typed it into. */
export function evaluateExpression(src, lookup = () => undefined) {
  if (typeof src === "number") {
    if (!Number.isFinite(src)) throw new Error("Result is not a number");
    return src;
  }
  const text = String(src == null ? "" : src).trim();
  if (!text) throw new Error("Empty expression");
  const value = parse(tokenize(text), lookup);
  if (!Number.isFinite(value)) throw new Error("Result is not a number");
  return value;
}

/* ---- the document's symbol table ----
   Global variables plus every named driving dimension in every sketch. Names
   are unique across the document, which is what lets one sketch's dimension be
   written in terms of another's. */
export function collectSymbols(def) {
  const symbols = new Map();
  (def.variables || []).forEach((v) => {
    if (isValidName(v.name)) symbols.set(v.name, { kind: "variable", node: v });
  });
  (def.sketches || []).forEach((sketch) => {
    (sketch.constraints || []).forEach((c) => {
      if ((c.value != null || String(c.expr || "").trim()) && isValidName(c.name)) symbols.set(c.name, { kind: "dimension", node: c, sketch });
    });
  });
  return symbols;
}

export function expressionInputs(node, document, kind = "dimension") {
  if (!String(node?.expr || "").trim()) return [];
  let tokens;
  try {
    const text = expandUnitLiterals(node.expr, kind === "dimension" ? dimensionUnit(node) : "any");
    tokens = tokenize(text);
  } catch {
    return [];
  }
  const symbols = collectSymbols(document);
  const names = new Set(tokens.filter((token, index) => token.t === "name"
    && tokens[index + 1]?.t !== "(" && !Object.hasOwn(CONSTS, token.v)).map((token) => token.v));
  return Array.from(names, (name) => ({...symbols.get(name), name}));
}

/* Resolve every variable and every expression-driven dimension, in dependency
   order, and write the results back onto the nodes. A cycle or a bad expression
   leaves the last good value in place and is reported — a document that stops
   rebuilding because of one typo in one field is not a usable document. */
export function resolveEquations(def, suppressedSketchIds) {
  const symbols = collectSymbols(def);
  const cache = new Map();
  const visiting = new Set();
  const errors = [];

  // Keep every named dimension available to valueOf. A suppressed equation
  // can still be a dependency of an active expression. Report the failure at
  // each active consumer, even if its input has a last good numeric value.
  function reportError(node, name, sketch, error) {
    if (sketch && (suppressedSketchIds?.has(sketch.id) ?? sketch.suppressed)) {
      node.exprError = null;
      return;
    }
    node.exprError = String(error.message || error);
    errors.push({name, sketchId:sketch?.id, message:node.exprError});
  }


  function evaluateNode(node, kind, lookup) {
    if (node.exprUnit != null) return evaluateQuantity(node.expr, kind, node.exprUnit, lookup, ref => symbolKind(symbols.get(ref)));
    return evaluateExpression(expandUnitLiterals(node.expr, node.type ? kind : "any"), lookup);
  }

  function valueOf(name, depth) {
    if (cache.has(name)) return cache.get(name);
    const entry = symbols.get(name);
    if (!entry) return undefined;
    if (visiting.has(name)) throw new Error("Circular reference: " + name);
    if (depth > MAX_DEPTH) throw new Error("Expression nests too deeply");
    visiting.add(name);
    try {
      const expr = entry.node.expr;
      let value;
      if (expr == null || String(expr).trim() === "") {
        value = Number(entry.node.value) || 0;
      } else {
        value = evaluateNode(entry.node, symbolKind(entry), (ref) => valueOf(ref, depth + 1));
      }
      cache.set(name, value);
      return value;
    } finally {
      visiting.delete(name);
    }
  }

  // named symbols first, so unnamed expression-driven dimensions can use them
  symbols.forEach((entry, name) => {
    try {
      const value = valueOf(name, 0);
      entry.node.value = value;
      entry.node.exprError = null;
    } catch (error) {
      reportError(entry.node, name, entry.sketch, error);
    }
  });

  // anonymous dimensions that still carry an expression
  (def.sketches || []).forEach((sketch) => {
    (sketch.constraints || []).forEach((c) => {
      if (isValidName(c.name)) return;                 // already handled above
      if (c.expr == null || String(c.expr).trim() === "") { c.exprError = null; return; }
      try {
        c.value = evaluateNode(c, dimensionUnit(c), (ref) => valueOf(ref, 0));
        c.exprError = null;
      } catch (error) {
        reportError(c, c.id, sketch, error);
      }
    });
  });

  return { values: cache, errors };
}

/* A name is usable if it parses as an identifier, is not a function or constant
   this language already defines, and is not taken by another symbol. */
export function nameAvailable(def, name, owner) {
  if (!isValidName(name)) return false;
  const lower = name.toLowerCase();
  if (FUNCS[lower] || Object.prototype.hasOwnProperty.call(CONSTS, lower)) return false;
  const symbols = collectSymbols(def);
  const found = symbols.get(name.trim());
  return !found || found.node === owner;
}

export function addVariable(def, name, expr) {
  def.variables ||= [];
  const variable = { id: "var_" + def.variables.length + "_" + Math.random().toString(36).slice(2, 7), name: name, expr: String(expr) };
  def.variables.push(variable);
  return variable;
}

export function removeVariable(def, id) {
  if (!Array.isArray(def.variables)) return false;
  const before = def.variables.length;
  def.variables = def.variables.filter((v) => v.id !== id);
  return def.variables.length !== before;
}

/* Rename a variable or a named dimension together with every expression that
   uses it. A rename that left "Width / 2" pointing at nothing broke the design.
   `undo`, when given, collects [node, previous expression] for a caller that
   may have to take the rename back. */
export function renameSymbol(def, node, next, undo) {
  const old = String(node.name || "").trim(), name = String(next || "").trim();
  node.name = name;
  if (!old || !name || old === name) return 0;
  const word = /[\p{L}_][\p{L}\p{M}\p{N}_]*/gu;
  let changed = 0;
  const nodes = (def.variables || []).concat((def.sketches || []).flatMap((sketch) => sketch.constraints || []));
  for (const item of nodes) {
    if (item.expr == null) continue;
    const text = String(item.expr);
    // The "mm" of "430 mm" is a unit even where a variable is called mm.
    const units = Array.from(text.matchAll(UNIT_LITERAL), (match) => [match.index, match.index + match[0].length]);
    const renamed = text.replace(word, (token, at) => token !== old || units.some(([from, to]) => at >= from && at < to) || /[\d.]/.test(text[at - 1] || "") || /^\s*\(/.test(text.slice(at + token.length)) ? token : name);
    if (renamed !== text) { undo?.push([item, item.expr]); item.expr = renamed; changed++; }
  }
  return changed;
}

export function symbolKind(entry) {
  return entry?.kind === "dimension" ? dimensionUnit(entry.node) : entry?.node.kind || "length";
}

// A bare calculation stays in the units of entry until it meets a quantity.
// A ratio, in contrast, is already a number and can be used as a multiplier.
export function evaluateQuantity(source, kind, unit, lookup, kindOf = () => kind) {
  const quantity = (v, kind = "bare") => ({v, kind});
  const scalar = x => x.kind === "bare" || x.kind === "number";
  const he = typeof localStorage !== "undefined" && localStorage.getItem("home3d_lang") === "he";
  const mismatch = () => { throw new Error(he ? "היחידות אינן מתאימות. בדקו את סוג המשתנה ואת היחידות בביטוי." : "The units do not match. Check the variable kind and the units in the expression."); };
  function convert(x, target) {
    if (x.kind === target) return x;
    if (x.kind !== "bare") mismatch();
    const factor = quantityUnitFactor(target, unit) || 1;
    return quantity(x.v * factor, target);
  }
  function match(a, b) {
    const target = a.kind === "bare" ? b.kind : a.kind;
    return [convert(a, target), convert(b, target)];
  }
  const typed = {
    literal({v, unit}) {
      if (!unit) return quantity(v);
      return quantity(v * UNIT_FACTORS.any[unit], Object.hasOwn(UNIT_FACTORS.angle, unit) ? "angle" : "length");
    },
    reference(name, value) { return quantity(value, kindOf(name)); },
    negate(x) { return quantity(-x.v, x.kind); },
    binary(op, a, b) {
      if (op === "+" || op === "-" || op === "%") {
        [a,b] = match(a,b);
        return quantity(op === "+" ? a.v + b.v : op === "-" ? a.v - b.v : a.v % b.v, a.kind);
      }
      const plain = a.kind === "bare" && b.kind === "bare" ? "bare" : "number";
      if (op === "^") {
        if (!scalar(a) || !scalar(b)) mismatch();
        return quantity(a.v ** b.v, plain);
      }
      if (op === "*") {
        if (!scalar(a) && !scalar(b)) throw new Error(he ? "אי אפשר להכפיל שתי מידות. הכפילו מידה במספר." : "You cannot multiply two measurements. Multiply a measurement by a number.");
        return quantity(a.v * b.v, scalar(a) && scalar(b) ? plain : scalar(a) ? b.kind : a.kind);
      }
      if (b.v === 0) throw new Error(he ? "חלוקה באפס" : "Division by zero");
      if (!scalar(b) && a.kind !== b.kind) mismatch();
      return quantity(a.v / b.v, scalar(b) && !scalar(a) ? a.kind : plain);
    },
    call(name, fn, args) {
      let result = args[0].kind;
      if (["min","max","atan2"].includes(name)) {
        args = match(...args);
        result = name === "atan2" ? "angle" : args[0].kind;
      } else if (["sin","cos","tan"].includes(name)) {
        if (result === "length") mismatch();
        result = "number";
      } else if (["asin","acos","atan","sqrt","pow"].includes(name)) {
        if (!args.every(scalar)) mismatch();
        if (name === "pow") return typed.binary("^", ...args);
        if (name !== "sqrt") result = "angle";
      }
      return quantity(fn(...args.map(x => x.v)), result);
    }
  };
  const result = parse(tokenize(String(source), true), lookup, typed);
  if (!Number.isFinite(result.v)) throw new Error(he ? "התוצאה אינה מספר סופי" : "The result is not a finite number");
  return convert(result, kind).v;
}
