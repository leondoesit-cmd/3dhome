import { fmtLen } from "../display_units.js";
import { getLang, t } from "../i18n.js";
import { planRotRad, rotatePx, sx, sz } from "../plan_view.js";
import { proDialog } from "../pro_dialog.js";
import { S } from "../state.js";

export function screenSide({ axis, side, segments }, rotation) {
  const [a,b] = segments[0];
  const angle = Math.atan2(b.z-a.z, b.x-a.x);
  // Orient the wall tangent along the positive local axis before taking its normal.
  const tangent = axis === "x" ? Math.sin(angle) : Math.cos(angle);
  const normal = angle + rotation + (axis === "x" ? -Math.PI/2 : Math.PI/2);
  const sign = Math.sign(tangent) * (side === "high" ? 1 : -1);
  const x = Math.cos(normal)*sign, y = Math.sin(normal)*sign;
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? "right" : "left";
  return y > 0 ? "bottom" : "top";
}

function description(choice) {
  const direction = screenSide(choice, planRotRad());
  const wall = t("guide_resize_" + direction) + (choice.outside ? " " + t("guide_resize_outside") : "");
  const groups = new Map();
  for (const change of choice.changes) {
    if (!change.delta) continue;
    const names = groups.get(change.delta) || [];
    names.push(change.name || t("room") + " " + change.key);
    groups.set(change.delta, names);
  }
  const list = new Intl.ListFormat(getLang());
  const effects = [...groups].map(([delta, names]) => {
    const effect = choice.axis === "x" ? (delta > 0 ? "wider" : "narrower") : (delta > 0 ? "deeper" : "shallower");
    return t("guide_resize_" + effect, { names:list.format(names), amount:fmtLen(Math.abs(delta), {domain:"rooms"}) });
  });
  return wall + ": " + effects.join(" · ");
}

function previewLine() {
  const canvas = document.createElement("canvas");
  const box = document.getElementById("plan").getBoundingClientRect();
  Object.assign(canvas.style, {position:"fixed", left:box.left+"px", top:box.top+"px",
    width:box.width+"px", height:box.height+"px", pointerEvents:"none", zIndex:"3999"});
  canvas.width = S.CW;
  canvas.height = S.CH;
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");
  const show = choice => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!choice) return;
    ctx.beginPath();
    for (const [a,b] of choice.segments) {
      const start = rotatePx(sx(a.x), sz(a.z)), end = rotatePx(sx(b.x), sz(b.z));
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
    }
    ctx.lineWidth = 8;
    ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("--bg-panel").trim();
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("--accent").trim();
    ctx.stroke();
  };
  document.body.append(canvas);
  return { show, remove:() => canvas.remove() };
}

export function chooseRoomWall(choices, errorText, apply, cancel) {
  const ui = proDialog({ id:"roomResizeChoice", title:t("guide_resize_choose") });
  const preview = previewLine();
  let selected;
  for (const choice of choices.filter(c => c.axis === choices[0].axis)) {
    const row = document.createElement("button");
    row.type = "button";
    row.textContent = description(choice);
    if (choice.obstruction) {
      row.setAttribute("aria-disabled", "true");
      row.append(document.createElement("br"), errorText(choice.obstruction));
    } else {
      row.onclick = () => { selected = choice; ui.close(); };
    }
    row.onpointerenter = row.onfocus = () => preview.show(choice);
    row.onpointerleave = row.onblur = () => preview.show();
    ui.body.append(row);
  }
  ui.action(t("cancel"), ui.close);
  ui.dialog.addEventListener("close", () => {
    preview.remove();
    if (selected) apply(selected);
    else cancel();
  }, { once:true });
  ui.open();
  ui.body.querySelector("button:not([aria-disabled])")?.focus();
}
