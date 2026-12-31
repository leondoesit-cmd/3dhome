/* Parser for agent programs (js/agent/script_run.js): the part of JavaScript a
   model writes to call tools: const/let, functions, if, for, while, try, await,
   templates, spread, destructuring. No classes, regular expressions, getters or
   labels. The program is only ever a tree here: nothing reaches eval. */

export class ScriptError extends Error {
  constructor(message, line) {
    super(line ? message + " (line " + line + ")" : message);
    this.name = "ScriptError";
    this.line = line || null;
  }
}

const PUNCT = ["...", "===", "!==", "**=", "??=", "||=", "&&=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--",
  "+=", "-=", "*=", "/=", "%=", "**", "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "!", "?", ":", "=", "."];
const KEYWORDS = new Set(["const", "let", "var", "if", "else", "for", "while", "of", "return", "break", "continue", "function", "async",
  "await", "true", "false", "null", "undefined", "typeof", "throw", "try", "catch", "finally", "new", "in"]);
const REFUSED = new Set(["class", "import", "export", "this", "super", "yield", "delete", "instanceof", "switch", "with", "do", "debugger", "void"]);
const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

export function tokenize(src) {
  const out = [];
  let i = 0, line = 1;
  const push = (type, value, extra) => out.push({ type, value, line, ...extra });
  const fail = (message) => { throw new ScriptError(message, line); };
  function escape() { // src[i] is the character after a backslash
    const c = src[i++];
    if (c === "\n") { line++; return ""; }
    if (c === "x" || c === "u") {
      const brace = c === "u" && src[i] === "{", end = brace ? src.indexOf("}", i) : i + (c === "x" ? 2 : 4);
      const hex = src.slice(brace ? i + 1 : i, end);
      if (end < 0 || !/^[0-9a-f]+$/i.test(hex) || parseInt(hex, 16) > 0x10ffff) fail("Bad escape");
      i = brace ? end + 1 : end;
      return String.fromCodePoint(parseInt(hex, 16));
    }
    return c in ESCAPES ? ESCAPES[c] : c;
  }
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") { line++; i++; if (out.length) out[out.length - 1].newline = true; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) fail("Comment is not closed");
      line += src.slice(i, end).split("\n").length - 1;
      i = end + 2;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const m = /^(0x[0-9a-f]+|(\d[\d_]*)?(\.\d+)?(e[+-]?\d+)?)/i.exec(src.slice(i, i + 60))[0];
      i += m.length;
      if (src[i] === "." && !/[.a-z_$]/i.test(src[i + 1] || "")) i++;
      push("num", Number(m.replace(/_/g, "")));
      continue;
    }
    if (/[\p{L}_$]/u.test(c)) {
      const m = /^[\p{L}\p{N}_$]+/u.exec(src.slice(i, i + 200))[0];
      i += m.length;
      push(KEYWORDS.has(m) ? "key" : "id", m);
      continue;
    }
    if (c === '"' || c === "'") {
      let s = "";
      i++;
      while (src[i] !== c) {
        if (i >= src.length || src[i] === "\n") fail("Text is not closed");
        if (src[i] === "\\") { i++; s += escape(); } else s += src[i++];
      }
      i++;
      push("str", s);
      continue;
    }
    if (c === "`") {
      const texts = [""], codes = [], at = line;
      i++;
      while (src[i] !== "`") {
        if (i >= src.length) fail("Template is not closed");
        if (src[i] === "\\") { i++; texts[texts.length - 1] += escape(); continue; }
        if (src[i] === "$" && src[i + 1] === "{") {
          let depth = 1, j = i + 2;
          for (; j < src.length && depth; j++) {
            if (src[j] === "{") depth++;
            else if (src[j] === "}") depth--;
            else if (src[j] === '"' || src[j] === "'" || src[j] === "`") {
              const quote = src[j];
              for (j++; j < src.length && src[j] !== quote; j++) if (src[j] === "\\") j++;
            }
          }
          if (depth) fail("Template is not closed");
          codes.push(src.slice(i + 2, j - 1));
          texts.push("");
          i = j;
          continue;
        }
        if (src[i] === "\n") line++;
        texts[texts.length - 1] += src[i++];
      }
      i++;
      out.push({ type: "tpl", texts, codes, line: at });
      continue;
    }
    const p = PUNCT.find((s) => src.startsWith(s, i));
    if (!p) fail("Unexpected character " + JSON.stringify(c));
    i += p.length;
    push("p", p);
  }
  out.push({ type: "end", value: "end of program", line });
  return out;
}

const BINARY = { "??": 1, "||": 2, "&&": 3, "==": 6, "!=": 6, "===": 6, "!==": 6, "<": 7, ">": 7, "<=": 7, ">=": 7, in: 7, "+": 9, "-": 9, "*": 10, "/": 10, "%": 10, "**": 11 };
const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "??=", "||=", "&&="]);
const MAX_DEPTH = 120;

export function parseScript(src, depth = 0) {
  const toks = tokenize(String(src));
  let n = 0, level = depth;
  const cur = () => toks[n], peek = (k = 1) => toks[Math.min(n + k, toks.length - 1)];
  const is = (value, t = cur()) => (t.type === "p" || t.type === "key") && t.value === value;
  const fail = (t = cur(), what = "Unexpected " + (t.type === "tpl" ? "template" : JSON.stringify(t.value))) => { throw new ScriptError(what, t.line); };
  const eat = (value) => (is(value) ? toks[n++] : null);
  const need = (value) => eat(value) || fail(cur(), "Expected " + value + " before " + JSON.stringify(cur().value ?? "template"));
  const name = () => {
    if (cur().type !== "id" && !is("of") && !is("async")) fail();
    if (REFUSED.has(cur().value)) fail(cur(), cur().value + " is not available in agent programs");
    return toks[n++].value;
  };
  const deeper = (fn) => {
    if (++level > MAX_DEPTH) fail(cur(), "The program is nested too deeply");
    try { return fn(); } finally { level--; }
  };
  const semicolon = () => {
    if (eat(";") || is("}") || cur().type === "end" || toks[n - 1]?.newline) return;
    fail();
  };

  /* a name, or { a, b: c = 1, ...rest } / [a, , b] on the left of a binding */
  function pattern() {
    const line = cur().line;
    let target;
    if (eat("{")) {
      const props = [];
      let rest = null;
      while (!is("}")) {
        if (eat("...")) { rest = name(); break; }
        const key = cur().type === "str" ? toks[n++].value : propertyName();
        props.push({ key, target: eat(":") ? pattern() : { t: "name", name: key, line, init: eat("=") ? expression() : null } });
        if (!eat(",")) break;
      }
      need("}");
      target = { t: "obj", props, rest, line };
    } else if (eat("[")) {
      const items = [];
      let rest = null;
      while (!is("]")) {
        if (is(",")) { n++; items.push(null); continue; }
        if (eat("...")) { rest = name(); break; }
        items.push(pattern());
        if (!eat(",")) break;
      }
      need("]");
      target = { t: "arr", items, rest, line };
    } else target = { t: "name", name: name(), line };
    target.init = eat("=") ? expression() : null;
    return target;
  }
  function propertyName() {
    if (cur().type === "id" || cur().type === "key") return toks[n++].value;
    return fail();
  }
  function params() {
    const list = [];
    need("(");
    while (!is(")")) {
      list.push(eat("...") ? { rest: name() } : pattern());
      if (!eat(",")) break;
    }
    need(")");
    return list;
  }
  function block() {
    need("{");
    const body = [];
    while (!is("}")) { if (cur().type === "end") fail(); body.push(statement()); }
    need("}");
    return { t: "block", body };
  }
  function functionRest(async, line, fname) {
    const list = params();
    return { t: "fn", name: fname || "", params: list, body: block(), async, line };
  }

  function declaration() {
    const kind = toks[n++].value, line = cur().line, list = [];
    do { const target = pattern(); list.push(target); } while (eat(","));
    return { t: "let", kind: kind === "const" ? "const" : "let", list, line };
  }
  const statement = () => deeper(() => {
    const t = cur(), line = t.line;
    if (REFUSED.has(t.value) && t.type === "id") fail(t, t.value + " is not available in agent programs");
    if (is("{")) return block();
    if (eat(";")) return { t: "block", body: [] };
    if (is("const") || is("let") || is("var")) { const d = declaration(); semicolon(); return d; }
    if (is("function") || (is("async") && is("function", peek()))) {
      const async = !!eat("async");
      need("function");
      const fname = name();
      return { t: "let", kind: "function", list: [{ t: "name", name: fname, line, init: functionRest(async, line, fname) }], line };
    }
    if (eat("if")) {
      need("("); const test = expression(); need(")");
      const yes = statement();
      return { t: "if", test, yes, no: eat("else") ? statement() : null, line };
    }
    if (eat("while")) { need("("); const test = expression(); need(")"); return { t: "while", test, body: statement(), line }; }
    if (eat("for")) {
      eat("await");
      need("(");
      let init = null;
      if (is("const") || is("let") || is("var")) {
        const save = n, kind = toks[n++].value, target = pattern();
        if (eat("of")) { const list = expression(); need(")"); return { t: "forof", kind: kind === "const" ? "const" : "let", target, list, body: statement(), line }; }
        n = save;
        init = declaration();
      } else if (!is(";")) init = { t: "expr", value: expression(), line };
      need(";");
      const test = is(";") ? null : expression();
      need(";");
      const step = is(")") ? null : expression();
      need(")");
      return { t: "for", init, test, step, body: statement(), line };
    }
    if (eat("return")) {
      const bare = is(";") || is("}") || cur().type === "end" || t.newline;
      const value = bare ? null : expression();
      semicolon();
      return { t: "return", value, line };
    }
    if (is("break") || is("continue")) { n++; semicolon(); return { t: t.value, line }; }
    if (eat("throw")) { const value = expression(); semicolon(); return { t: "throw", value, line }; }
    if (eat("try")) {
      const body = block();
      let param = null, handler = null, last = null;
      if (eat("catch")) { if (eat("(")) { param = pattern(); need(")"); } handler = block(); }
      if (eat("finally")) last = block();
      if (!handler && !last) fail(cur(), "try needs catch or finally");
      return { t: "try", body, param, handler, last, line };
    }
    const value = expression();
    semicolon();
    return { t: "expr", value, line };
  });

  /* `(a, b) =>` looks like a bracketed expression until the arrow */
  function arrowAhead() {
    let k = is("async") ? 1 : 0;
    if (peek(k).type === "id" && is("=>", peek(k + 1))) return true;
    if (!is("(", peek(k))) return false;
    for (let open = 0; n + k < toks.length; k++) {
      const t = toks[n + k];
      if (t.type !== "p") continue;
      if ("([{".includes(t.value)) open++;
      else if (")]}".includes(t.value) && --open === 0) return is("=>", toks[n + k + 1] || cur());
    }
    return false;
  }
  function arrow() {
    const line = cur().line, async = !!eat("async");
    const list = is("(") ? params() : [{ t: "name", name: name(), init: null, line }];
    need("=>");
    if (is("{")) return { t: "fn", name: "", params: list, body: block(), async, line };
    return { t: "fn", name: "", params: list, body: { t: "return", value: expression(), line }, async, line };
  }

  const expression = () => deeper(() => {
    const line = cur().line;
    if (arrowAhead()) return arrow();
    const left = conditional();
    if (cur().type === "p" && ASSIGN.has(cur().value)) {
      if (left.t !== "id" && left.t !== "get") fail(cur(), "This cannot be assigned to");
      const op = toks[n++].value;
      return { t: "set", op, left, right: expression(), line };
    }
    return left;
  });
  function conditional() {
    const line = cur().line, test = binary(0);
    if (!eat("?")) return test;
    const yes = expression();
    need(":");
    return { t: "cond", test, yes, no: expression(), line };
  }
  function binary(min) {
    let left = unary();
    for (;;) {
      const t = cur(), level2 = (t.type === "p" || t.value === "in") && t.type !== "str" ? BINARY[t.value] : 0;
      if (!level2 || level2 <= min) return left;
      n++;
      const right = binary(t.value === "**" ? level2 - 1 : level2);
      left = { t: level2 <= 3 ? "logic" : "bin", op: t.value, left, right, line: t.line };
    }
  }
  const unary = () => deeper(() => {
    const t = cur(), line = t.line;
    if (is("!") || is("-") || is("+") || is("typeof")) { n++; return { t: "un", op: t.value, value: unary(), line }; }
    if (eat("await")) return { t: "await", value: unary(), line };
    if (is("++") || is("--")) { n++; return step(unary(), t.value, true, line); }
    const value = postfix(primary());
    if ((is("++") || is("--")) && !toks[n - 1].newline) return step(value, toks[n++].value, false, line);
    return value;
  });
  function step(left, op, prefix, line) {
    if (left.t !== "id" && left.t !== "get") fail(cur(), "This cannot be assigned to");
    return { t: "step", op, left, prefix, line };
  }
  function args() {
    const list = [];
    need("(");
    while (!is(")")) {
      const line = cur().line;
      list.push(eat("...") ? { t: "spread", value: expression(), line } : expression());
      if (!eat(",")) break;
    }
    need(")");
    return list;
  }
  function postfix(node) {
    for (;;) {
      const line = cur().line;
      if (eat(".")) node = { t: "get", of: node, key: { t: "val", value: propertyName() }, line };
      else if (eat("?.")) {
        if (is("(")) node = { t: "call", fn: node, args: args(), optional: true, line };
        else if (eat("[")) { node = { t: "get", of: node, key: expression(), optional: true, line }; need("]"); }
        else node = { t: "get", of: node, key: { t: "val", value: propertyName() }, optional: true, line };
      } else if (eat("[")) { node = { t: "get", of: node, key: expression(), line }; need("]"); }
      else if (is("(")) node = { t: "call", fn: node, args: args(), line };
      else return node;
    }
  }
  function primary() {
    const t = cur(), line = t.line;
    if (t.type === "num" || t.type === "str") { n++; return { t: "val", value: t.value }; }
    if (t.type === "tpl") { n++; return { t: "tpl", texts: t.texts, parts: t.codes.map((code) => templatePart(code, t.line)), line }; }
    if (is("true") || is("false")) { n++; return { t: "val", value: t.value === "true" }; }
    if (eat("null")) return { t: "val", value: null };
    if (eat("undefined")) return { t: "val", value: undefined };
    if (eat("(")) { const value = expression(); need(")"); return { t: "group", value, line }; }
    if (eat("[")) {
      const items = [];
      while (!is("]")) {
        const at = cur().line;
        items.push(eat("...") ? { t: "spread", value: expression(), line: at } : expression());
        if (!eat(",")) break;
      }
      need("]");
      return { t: "arr", items, line };
    }
    if (eat("{")) return object(line);
    if (is("function") || (is("async") && is("function", peek()))) {
      const async = !!eat("async");
      need("function");
      return functionRest(async, line, cur().type === "id" ? name() : "");
    }
    if (eat("new")) { const fn = { t: "id", name: name(), line }; return { t: "new", fn, args: is("(") ? args() : [], line }; }
    return { t: "id", name: name(), line };
  }
  function object(line) {
    const props = [];
    while (!is("}")) {
      const t = cur();
      if (eat("...")) props.push({ spread: expression() });
      else {
        let key, shorthand = null;
        if (eat("[")) { key = expression(); need("]"); }
        else if (t.type === "str" || t.type === "num") { n++; key = { t: "val", value: String(t.value) }; }
        else { shorthand = t; key = { t: "val", value: propertyName() }; }
        if (eat(":")) props.push({ key, value: expression() });
        else if (is("(")) props.push({ key, value: functionRest(false, t.line, "") });
        else if (shorthand?.type === "id") props.push({ key, value: { t: "id", name: shorthand.value, line: t.line } });
        else fail();
      }
      if (!eat(",")) break;
    }
    need("}");
    return { t: "obj", props, line };
  }
  function templatePart(code, line) {
    try {
      const body = parseScript("(" + code + "\n)", level + 1).body;
      if (body.length !== 1 || body[0].t !== "expr") throw new ScriptError("Bad template expression");
      return body[0].value;
    } catch (error) { throw new ScriptError(error.message.replace(/ \(line \d+\)$/, ""), line); }
  }

  const body = [];
  while (cur().type !== "end") body.push(statement());
  return { t: "block", body };
}
