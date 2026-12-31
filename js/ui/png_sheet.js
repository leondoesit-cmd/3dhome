import { getLang, t } from "../i18n.js";
import { today } from "../sheet_print.js";

function ellipsize(ctx, value, width) {
  if (ctx.measureText(value).width <= width) return value;
  const characters = Array.from(value);
  let low = 0, high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const prefix = characters.slice(0, middle).join("") + "…";
    if (ctx.measureText(prefix).width <= width) low = middle;
    else high = middle - 1;
  }
  return characters.slice(0, low).join("") + "…";
}

export function drawPngSheet(ctx, { y, width, height, dpr, title, date = today() }) {
  const rtl = getLang() === "he";
  const font = (size) => (size * dpr) + "px Inter, Helvetica, Arial, sans-serif";
  ctx.save();
  ctx.strokeStyle = "#20242a";
  ctx.lineWidth = Math.max(1, dpr);
  ctx.strokeRect(dpr / 2, y + dpr / 2, width - dpr, height - dpr);
  ctx.textBaseline = "middle";
  ctx.textAlign = rtl ? "right" : "left";

  const cells = [
    [0, 0.46, title || t("png_sheet_untitled"), t("png_sheet_note")],
    [0.46, 0.68, t("png_sheet_scale"), t("png_sheet_nts")],
    [0.68, 0.84, t("png_sheet_date"), date],
    [0.84, 1, t("png_sheet_number"), "A-01"],
  ];
  cells.forEach(([start, end, label, value], i) => {
    const left = width * (rtl ? 1 - end : start);
    const right = width * (rtl ? 1 - start : end);
    if (i) {
      ctx.beginPath();
      const x = rtl ? right : left;
      ctx.moveTo(x, y); ctx.lineTo(x, y + height); ctx.stroke();
    }
    const pad = Math.min(8 * dpr, (right - left) * 0.08);
    const x = rtl ? right - pad : left + pad;
    const available = right - left - 2 * pad;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, y, right - left, height);
    ctx.clip();
    ctx.direction = rtl ? "rtl" : "ltr";
    ctx.font = font(i ? 9 : 11);
    ctx.fillStyle = i ? "#5b6b80" : "#20242a";
    ctx.fillText(i ? label : ellipsize(ctx, label, available), x, y + height * 0.32, available);

    ctx.font = font(i ? 12 : 9);
    ctx.fillStyle = i ? "#20242a" : "#5b6b80";
    if (i >= 2) ctx.direction = "ltr"; // Dates and sheet identifiers keep their written order.
    ctx.fillText(value, x, y + height * 0.72, available);
    ctx.restore();
  });
  ctx.restore();
}
