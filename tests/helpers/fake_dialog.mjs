/* A dialog without a page: elements hold what is put into them, so a test finds
   a button or a text wherever the dialog places it. */
export function fakeElement(tag) {
  return Object.assign(new EventTarget(), {
    tag, children: [], focus() {},
    appendChild(child) { this.children.push(child); return child; },
  });
}
export function fakeDialog() {
  const body = fakeElement("div"), actions = fakeElement("div");
  const all = root => [root, ...root.children.flatMap(all)];
  const inside = tag => [body, actions].flatMap(all).filter(el => el.tag === tag);
  return {
    body, actions, close() {}, onClose(fn) { this.closed = fn; },
    get buttons() { return inside("button"); },
    get texts() { return inside("p").map(el => el.textContent); },
    rows() { return body.children.filter(el => el.className === "rec-row"); },
  };
}
