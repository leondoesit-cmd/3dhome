/* The wall schedule and its CSV file, split out of js/ui.js. */
import { S } from "../state.js";
import { wallFramingTakeoff } from "../wall_framing.js";
import { csvCell, wallSchedule, wallScheduleCSV } from "../wall_schedule.js";
import { ensureWallTypes, wallMaterialQuantities } from "../wall_types.js";

function saveTextDownload(name, textValue, mime) {
  var blob = new Blob(["\ufeff" + textValue], { type: mime || "text/csv;charset=utf-8;" });
  var url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function exportWallScheduleFile() {
  ensureWallTypes(S);
  var csv = wallScheduleCSV(wallSchedule(S));
  var quantities = wallMaterialQuantities(S);
  function cell(value) { return typeof value === "number" ? '"' + value.toFixed(3) + '"' : csvCell(value); }
  csv += "\r\n\r\n\"Material\",\"Layer role\",\"Phase\",\"Length (m)\",\"Net area (m²)\",\"Volume (m³)\"";
  quantities.forEach(function (q) {
    Object.keys(q.phases || {}).forEach(function (phase) {
      var p = q.phases[phase];
      csv += "\r\n" + [q.material, q.role || q.layer, phase, p.length / 100, p.netArea / 10000, p.volume / 1000000]
        .map(cell).join(",");
    });
  });
  var framing = wallFramingTakeoff(S);
  if (framing.quantities.length) {
    csv += "\r\n\r\n\"Framing material\",\"Member\",\"Phase\",\"Count\",\"Length (m)\",\"Volume (m³)\"";
    framing.quantities.forEach(function (q) {
      csv += "\r\n" + [q.material, q.kind, q.phase, q.count, q.length / 100, q.volume / 1000000]
        .map(cell).join(",");
    });
  }
  saveTextDownload("wall-schedule.csv", csv);
}

export { exportWallScheduleFile, saveTextDownload };
