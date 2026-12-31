/* The sheet a PDF plan was read from, as a picture under the walls it gave:
   the part around them, at the same scale and place. */
const LONG_SIDE = 2000; // px: sharp enough to read a dimension, small enough to save

/* The page rectangle (page units) to keep and how it sits in the plan (cm). */
export function underlayFrame(graph, page) {
  const { cmPerUnit: k, origin: o } = graph;
  if (!graph.nodes.length || !(k > 0)) return null;
  const xs = graph.nodes.map(n => n.x / k + o.x), ys = graph.nodes.map(n => n.z / k + o.y);
  const pad = 0.12 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 60 / k;
  const x0 = Math.max(0, Math.min(...xs) - pad), y0 = Math.max(0, Math.min(...ys) - pad);
  const x1 = Math.min(page.width, Math.max(...xs) + pad), y1 = Math.min(page.height, Math.max(...ys) + pad);
  if (!(x1 - x0 > 1) || !(y1 - y0 > 1)) return null;
  const scale = Math.min(6, LONG_SIDE / Math.max(x1 - x0, y1 - y0));
  return {
    x0, y0, scale, width: Math.round((x1 - x0) * scale), height: Math.round((y1 - y0) * scale),
    cmPerPx: k / scale, originX: ((x0 + x1) / 2 - o.x) * k, originZ: ((y0 + y1) / 2 - o.y) * k,
  };
}

// Budget the actual saved text, including the base64 expansion.
export function encodeSheet(canvas) {
  while (true) {
    for (const quality of [0.72, 0.6, 0.48, 0.36, 0.24]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= 600000) return { dataUrl, width: canvas.width, height: canvas.height };
    }
    const smaller = document.createElement("canvas");
    smaller.width = Math.max(1, Math.floor(canvas.width * 0.8));
    smaller.height = Math.max(1, Math.floor(canvas.height * 0.8));
    if (smaller.width === canvas.width && smaller.height === canvas.height) throw new Error("JPEG too large");
    smaller.getContext("2d").drawImage(canvas, 0, 0, smaller.width, smaller.height);
    canvas = smaller;
  }
}

export async function pageUnderlay(page, graph, size, name) {
  const f = underlayFrame(graph, size);
  if (!f) return null;
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
  canvas.width = f.width; canvas.height = f.height;
  g.fillStyle = "#fff"; g.fillRect(0, 0, f.width, f.height);
  await page.render({ canvasContext: g, viewport: page.getViewport({ scale: f.scale, offsetX: -f.x0 * f.scale, offsetY: -f.y0 * f.scale }) }).promise;
  const image = encodeSheet(canvas);
  return {
    version: 1, name, ...image,
    cmPerPx: f.cmPerPx * Math.max(f.width, f.height) / Math.max(image.width, image.height),
    rotation: 0, originX: f.originX, originZ: f.originZ, opacity: 0.35, visible: true, sourceType: "pdf", page: page.pageNumber,
  };
}
