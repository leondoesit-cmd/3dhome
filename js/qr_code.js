/* A small QR Code (ISO/IEC 18004) encoder: byte mode, error correction level M,
   versions 1-20 (up to 666 bytes), all eight masks scored. Pure; returns a
   square matrix of booleans (true = dark). */

// per version 1..20 at level M: ECC codewords per block, number of blocks
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; }
  if (v >= 7) n -= 36;
  return n;
}
const dataWords = v => Math.floor(rawModules(v) / 8) - ECC[v - 1] * BLOCKS[v - 1];

// GF(256) with the QR polynomial x^8+x^4+x^3+x^2+1
function mul(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((b >>> i) & 1) * a; }
  return z;
}
export function reedSolomon(data, degree) {
  const gen = new Array(degree).fill(0); gen[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) { gen[j] = mul(gen[j], root); if (j + 1 < degree) gen[j] ^= gen[j + 1]; }
    root = mul(root, 2);
  }
  const rem = new Array(degree).fill(0);
  for (const b of data) {
    const f = b ^ rem.shift(); rem.push(0);
    gen.forEach((g, i) => { rem[i] ^= mul(g, f); });
  }
  return rem;
}

function codewords(bytes, v) {
  const bits = [], push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const cap = dataWords(v) * 8;
  push(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
  for (let pad = 0xec; data.length < cap / 8; pad ^= 0xec ^ 0x11) data.push(pad);
  // split into blocks (the later ones one codeword longer) and interleave
  const blocks = BLOCKS[v - 1], ecc = ECC[v - 1], raw = Math.floor(rawModules(v) / 8);
  const short = blocks - raw % blocks, shortLen = Math.floor(raw / blocks) - ecc;
  const parts = [];
  for (let i = 0, k = 0; i < blocks; i++) {
    const len = shortLen + (i < short ? 0 : 1), d = data.slice(k, k + len);
    k += len;
    parts.push({ d, e: reedSolomon(d, ecc) });
  }
  const out = [];
  for (let i = 0; i <= shortLen; i++) for (const p of parts) if (i < p.d.length) out.push(p.d[i]);
  for (let i = 0; i < ecc; i++) for (const p of parts) out.push(p.e[i]);
  return out;
}

function alignments(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = v * 4 + 10; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

export function formatBits(mask) {
  const data = mask; // level M is 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function skeleton(v) {
  const size = v * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { dark[y][x] = on; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  const al = alignments(v), last = al.length - 1;
  al.forEach((x, i) => al.forEach((y, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const on = ((bits >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
      set(a, b, on); set(b, a, on);
    }
  }
  return { size, dark, fixed, set };
}

function writeFormat(m, mask) {
  const bits = formatBits(mask), bit = i => ((bits >>> i) & 1) === 1, size = m.size;
  for (let i = 0; i <= 5; i++) m.set(8, i, bit(i));
  m.set(8, 7, bit(6)); m.set(8, 8, bit(7)); m.set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) m.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) m.set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) m.set(8, size - 15 + i, bit(i));
  m.set(8, size - 8, true);
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

function penalty(d) {
  const n = d.length;
  let score = 0, black = 0;
  const lines = [...d, ...d.map((_, x) => d.map(row => row[x]))];
  for (const line of lines) {
    for (let i = 0, run = 1; i < n; i++, run++) {
      if (i === n - 1 || line[i] !== line[i + 1]) { if (run >= 5) score += run - 2; run = 0; }
    }
    const s = line.map(v => (v ? 1 : 0)).join("");
    for (let i = s.indexOf("1011101"); i >= 0; i = s.indexOf("1011101", i + 1))
      if (s.slice(Math.max(0, i - 4), i).replace(/0/g, "") === "" || s.slice(i + 7, i + 11).replace(/0/g, "") === "") score += 40;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (d[y][x]) black++;
    if (x < n - 1 && y < n - 1 && d[y][x] === d[y][x + 1] && d[y][x] === d[y + 1][x] && d[y][x] === d[y + 1][x + 1]) score += 3;
  }
  return score + Math.floor(Math.abs(black * 20 - n * n * 10) / (n * n)) * 10;
}

export function qrVersionFor(length) {
  for (let v = 1; v <= ECC.length; v++) if (4 + (v < 10 ? 8 : 16) + 8 * length <= dataWords(v) * 8) return v;
  return 0;
}

export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const v = qrVersionFor(bytes.length);
  if (!v) throw new Error("Text is too long for a QR label.");
  const words = codewords(bytes, v), m = skeleton(v), size = m.size;
  writeFormat(m, 0); // reserves the format area
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (m.fixed[y][x]) continue;
      if (i < words.length * 8) { m.dark[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const dark = m.dark.map((row, y) => row.map((on, x) => on !== (!m.fixed[y][x] && MASKS[mask](x, y))));
    writeFormat({ size, set: (x, y, on) => { dark[y][x] = on; } }, mask);
    const score = penalty(dark);
    if (!best || score < best.score) best = { score, dark };
  }
  return best.dark;
}

/* Scalable SVG with the required four-module quiet zone. */
export function qrSVG(text, sizeMm = 20) {
  const m = qrMatrix(text), n = m.length + 8;
  let path = "";
  m.forEach((row, y) => row.forEach((on, x) => { if (on) path += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z"; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="white"/><path d="${path}" fill="black"/></svg>`;
}
