// Files a photo leaves the app in: a 16-bit PNG (the browser's own encoder
// stops at 8 bits) and a plain zip for a batch. No DOM, so Node tests both.
var CRC = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c;
}
export function crc32(...parts) {
  let c = -1;
  for (const bytes of parts) for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const name = Uint8Array.from(type, c => c.charCodeAt(0)), head = new DataView(new ArrayBuffer(4)), tail = new DataView(new ArrayBuffer(4));
  head.setUint32(0, data.length);
  tail.setUint32(0, crc32(name, data));
  return [head.buffer, name, data, tail.buffer];
}

/* One scanline as PNG's Sub, Up or Paeth difference, whichever is smallest. */
function filterLine(kind, line, above, bpp, out) {
  let cost = 0;
  out[0] = kind;
  for (let i = 0; i < line.length; i++) {
    const a = i >= bpp ? line[i - bpp] : 0, b = above ? above[i] : 0;
    let guess = kind === 1 ? a : b;
    if (kind === 4) {
      const c = above && i >= bpp ? above[i - bpp] : 0, pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    const v = (line[i] - guess) & 255;
    out[i + 1] = v;
    cost += v < 128 ? v : 256 - v;
  }
  return cost;
}

/* `pixels`: Uint16Array of RGB or RGBA samples, sRGB encoded. */
export async function encodePng16(width, height, pixels) {
  const channels = pixels.length / (width * height), bpp = channels * 2, stride = width * bpp;
  if (channels !== 3 && channels !== 4) throw new Error("PNG needs RGB or RGBA samples");
  const deflate = new CompressionStream("deflate"), writer = deflate.writable.getWriter();
  const packed = new Response(deflate.readable).arrayBuffer();
  const tries = [1, 2, 4].map(() => new Uint8Array(stride + 1));
  let above = null;
  for (let y = 0; y < height; y += 32) {
    const rows = Math.min(32, height - y), block = new Uint8Array(rows * (stride + 1));
    for (let r = 0; r < rows; r++) {
      const line = new Uint8Array(stride), from = (y + r) * width * channels;
      for (let i = 0; i < width * channels; i++) {
        line[i * 2] = pixels[from + i] >> 8;
        line[i * 2 + 1] = pixels[from + i] & 255;
      }
      const costs = tries.map((out, i) => filterLine([1, 2, 4][i], line, above, bpp, out));
      block.set(tries[costs.indexOf(Math.min(...costs))], r * (stride + 1));
      above = line;
    }
    await writer.write(block);
  }
  await writer.close();
  const header = new DataView(new ArrayBuffer(13));
  header.setUint32(0, width);
  header.setUint32(4, height);
  header.setUint8(8, 16);
  header.setUint8(9, channels === 4 ? 6 : 2);
  return new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), ...chunk("IHDR", new Uint8Array(header.buffer)),
    ...chunk("sRGB", Uint8Array.of(0)), ...chunk("IDAT", new Uint8Array(await packed)), ...chunk("IEND", new Uint8Array(0))], { type: "image/png" });
}

/* A zip of already compressed files, stored as they are. */
export async function storedZip(files, now = new Date()) {
  const body = [], index = [];
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  let offset = 0, indexSize = 0;
  for (const { name, blob } of files) {
    const title = new TextEncoder().encode(name), data = new Uint8Array(await blob.arrayBuffer()), crc = crc32(data);
    const fields = (view, at) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x800, true); // names are UTF-8
      view.setUint16(at + 6, time, true);
      view.setUint16(at + 8, date, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, data.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, title.length, true);
    };
    const local = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    fields(local, 4);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    fields(entry, 6);
    entry.setUint32(42, offset, true);
    body.push(local.buffer, title, data);
    index.push(entry.buffer, title);
    offset += 30 + title.length + data.length;
    indexSize += 46 + title.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, indexSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, ...index, end.buffer], { type: "application/zip" });
}

/* Numbered file names a batch's views unzip to, in order and never clashing. */
export function photoFileName(name, number, total) {
  const clean = String(name).normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "photo";
  return String(number).padStart(String(total).length, "0") + " " + clean + ".png";
}
