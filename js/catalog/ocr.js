/* Reads the pages of a scanned price list: a page is drawn, its words are
   recognised in the browser (vendor/tesseract, Hebrew and English), and come
   back in the form pdf.js gives a page's text, so js/catalog/pdf.js reads both. */
export const MAX_SCANNED_PAGES = 30;
const LONG_SIDE = 2600; // about 220 dpi on A4: small print stays readable

/** Tesseract blocks -> { items } like pdf.js getTextContent. `scale`: picture points per page point. */
export function contentFromBlocks(blocks, scale, height) {
  const items = [];
  for (const block of blocks || []) for (const paragraph of block.paragraphs || []) for (const line of paragraph.lines || []) {
    // one size and one base line for the whole line: a word without tall letters is not smaller
    const size = ((line.bbox.y1 - line.bbox.y0) * 0.8) / scale, base = height - line.bbox.y1 / scale;
    for (const word of line.words || []) {
      const str = String(word.text || "").trim();
      if (!str || (word.confidence ?? 100) < 35 || !/[\p{L}\p{N}€$£₪]/u.test(str)) continue;
      items.push({ str, transform: [size, 0, 0, size, word.bbox.x0 / scale, base], width: (word.bbox.x1 - word.bbox.x0) / scale, height: size });
    }
  }
  return { items };
}

/** -> { read(page) -> content, close() }: one recogniser for the whole file. */
export async function pageReader() {
  const { default: Tesseract } = await import("../../vendor/tesseract/tesseract.esm.min.js"), at = (path) => new URL("../../vendor/tesseract/" + path, import.meta.url).href;
  const worker = await Tesseract.createWorker(["heb", "eng"], 1, { workerPath: at("worker.min.js"), corePath: at("core/"), langPath: at("lang/"), gzip: false });
  await worker.setParameters({ tessedit_pageseg_mode: "11", preserve_interword_spaces: "1" });
  return {
    async read(page) {
      const own = page.getViewport({ scale: 1 }), scale = Math.min(4, LONG_SIDE / Math.max(own.width, own.height)), view = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
      try {
        await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport: view }).promise;
        const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
        return contentFromBlocks(data.blocks, scale, own.height);
      } finally { canvas.width = canvas.height = 0; }
    },
    close: () => worker.terminate(),
  };
}
