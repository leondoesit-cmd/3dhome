/* Building-code check dialog (pro ribbon → Check → Code check). The
   jurisdiction is a project setting, S.workspace.codeProfile, so it travels
   with the drawing and through undo like the rest of the workspace. */
import { canEditPlan, S } from "./state.js";
import { getLang, t } from "./i18n.js";
import { uiDir } from "./text_dir.js";
import { roomPreset } from "./room_presets.js";
import { codeProfile, codeProfileIds, codeCheckProfileId, formatCodeValue, localized } from "./code_profiles.js";
import { checkCode } from "./code_check.js";
import { planForCodeCheck } from "./code_check_plan.js";
import { codeText } from "./code_check_strings.js";
import { safeRoomPeriod, safeRoomPeriodIds } from "./safe_room_rules.js";
import { pushHistory } from "./history.js";
import { select } from "./ui_props.js";
import { editRoomDetails } from "./ui_planning_guide.js";
import { detailsForType, fillRoomTypes } from "./ui/room_type_field.js";

export function currentCodeProfileId(state = S) {
  return codeCheckProfileId(state, getLang());
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  node.dir = "auto";
  return node;
}

function roomLabel(room) {
  if (!room) return codeText("apartment");
  if (room.name) return room.name;
  const preset = room.type && roomPreset(room.type);
  if (!preset) return t("room");
  const label = t(preset.i18n);
  return label === preset.i18n ? preset.name : label;
}

/* One finding as a line: where · what · actual vs required · clause, with
   the honesty flags last. */
export function findingLine(finding, profile, rooms) {
  const room = finding.roomKey ? rooms.find((r) => r.key === finding.roomKey) : null;
  const units = profile.units;
  const where = "\u2068" + roomLabel(room) + "\u2069";
  let what;
  if (finding.rule === "areaUnresolved") return where + " ? " + codeText(finding.rule);
  if (finding.rule === "safeRoomHalfWall") return where + " — " + codeText(finding.rule, {
    id:finding.itemId, height:formatCodeValue("length", finding.actual, units, getLang()),
  });
  if (finding.noExteriorWindow) what = codeText("noExteriorWindow", { room: roomLabel(room) });
  else if (finding.rule === "safeRoomRequired") what = codeText("safeRoomRequired");
  else if (finding.rule === "escapeMinArea" && finding.severity === "info") what = codeText("escapeOk");
  else {
    const actual = formatCodeValue(finding.kind, finding.actual, units, getLang());
    const required = formatCodeValue(finding.kind, finding.required, units, getLang());
    const label = codeText(finding.rule) + (finding.detail ? ` ${finding.detail}` : "");
    what = `${label}: ${actual} (${codeText("required")} ${/Max/.test(finding.rule) ? "≤" : "≥"} ${required})`;
  }
  const condition = finding.conditional && finding.condition && `${codeText("conditional")} ${localized(finding.condition, getLang())}`;
  const exception = finding.exception && localized(finding.exception, getLang());
  const flags = [!finding.verified && codeText("unverified"), finding.conflicting && codeText("conflicting"), condition, exception].filter(Boolean);
  const cited = localized(finding.clause, getLang());
  const clause = cited ? ` · ${cited}` : "";
  const subject = finding.noExteriorWindow ? "" : `${where} — `;
  return `${subject}${what}${clause}${flags.length ? " [" + flags.join(", ") + "]" : ""}`;
}

/* How much of the home was checked, and for each room that was not: why, and
   the type to set where that is all it lacks. */
function coverageSection(coverage, rooms, dialog, render) {
  const box = el("section", null, "code-check-cover"), skipped = coverage.filter((room) => !room.checked);
  box.dir = uiDir(getLang());
  if (skipped.length) box.appendChild(el("h3", codeText("notChecked")));
  skipped.forEach((room) => {
    const row = document.createElement("div"), known = rooms.find((r) => r.key === room.key);
    const name = el(known ? "button" : "span", known ? roomLabel(known) : room.name || t("room"));
    if (known) {
      name.type = "button";
      name.title = codeText("showRoom");
      name.onclick = () => { dialog.close(); select({ kind: "room", ref: room.key }); };
    }
    row.className = "code-check-skip";
    row.append(name);
    if (room.reason === "untyped" && canEditPlan()) {
      const type = document.createElement("select");
      fillRoomTypes(type);
      type.setAttribute("aria-label", t("guide_type"));
      type.onchange = () => { editRoomDetails(detailsForType(room.key, S.roomMeta[room.key], type.value)); render(); };
      row.append(type);
    } else row.append(el("span", codeText("skip_" + room.reason)));
    box.appendChild(row);
  });
  return box;
}

export function openCodeCheck() {
  document.getElementById("codeCheckDialog")?.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "codeCheckDialog";
  dialog.className = "pro-dialog";
  dialog.appendChild(el("h2", codeText("title")));

  const pickRow = el("label", codeText("jurisdiction") + " ");
  const profilePick = document.createElement("select");
  profilePick.id = "codeCheckProfile";
  // one group per country, in profile order
  const groups = new Map();
  codeProfileIds().forEach((id) => {
    const profile = codeProfile(id);
    if (!groups.has(profile.country)) {
      const group = document.createElement("optgroup");
      group.label = codeText("country_" + profile.country);
      groups.set(profile.country, group);
      profilePick.appendChild(group);
    }
    const option = document.createElement("option");
    option.value = id;
    option.textContent = localized(profile.name, getLang());
    groups.get(profile.country).appendChild(option);
  });
  profilePick.value = currentCodeProfileId();
  pickRow.appendChild(profilePick);
  dialog.appendChild(pickRow);

  // the safe-room rules follow the permit date, so an older home is not
  // measured against today's
  const periodRow = el("label", codeText("safeRoomPeriod") + " ");
  const period = document.createElement("select");
  period.id = "codeCheckSafeRoomPeriod";
  safeRoomPeriodIds().forEach((id) => {
    const p = safeRoomPeriod(id), option = document.createElement("option");
    option.value = id;
    option.textContent = codeText(p.none ? "period_none" : p.frontline ? "period_frontline" : p.to ? "period_between" : "period_since", p);
    period.appendChild(option);
  });
  period.value = safeRoomPeriod(S.workspace.safeRoomPeriod).id;
  periodRow.appendChild(period);
  dialog.appendChild(periodRow);

  const body = el("div", null, "code-check-body");
  dialog.appendChild(body);

  const render = () => {
    body.textContent = "";
    const plan = planForCodeCheck(S);
    const result = checkCode(plan, profilePick.value, { safeRoomPeriod: period.value });
    const profile = result.profile;
    periodRow.hidden = profile.country !== "IL";
    const lang = getLang();
    body.appendChild(el("p", `${codeText("edition")}: ${localized(profile.edition, lang)}`));
    if (profile.note) body.appendChild(el("p", localized(profile.note, lang)));
    body.appendChild(el("p", codeText("disclaimer"), "code-check-disclaimer"));
    body.appendChild(el("p", result.coverage.length ? codeText("covered", { n: result.coverage.filter((r) => r.checked).length, m: result.coverage.length }) : codeText("noRooms"), "code-check-count"));
    const order = { error: 0, warn: 1, info: 2 };
    const findings = result.findings.slice().sort((a, b) => order[a.severity] - order[b.severity]);
    if (plan.rooms.length && !findings.some((f) => f.severity !== "info")) body.appendChild(el("p", codeText("none")));
    if (findings.length) {
      const list = el("ol");
      findings.forEach((f) => {
        const row = el("li", null, "code-check-" + f.severity);
        row.dir = uiDir(lang);
        row.appendChild(el("strong", codeText(f.severity) + ": "));
        row.appendChild(document.createTextNode(findingLine(f, profile, plan.rooms)));
        list.appendChild(row);
      });
      body.appendChild(list);
    }
    body.appendChild(coverageSection(result.coverage, plan.rooms, dialog, render));
    body.appendChild(el("p", codeText("assumptions"), "code-check-note"));
    if (profile.sources.length) {
      const sources = el("details");
      sources.appendChild(el("summary", codeText("sources")));
      profile.sources.forEach((url) => {
        const link = document.createElement("a");
        link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.textContent = decodeURIComponent(url).slice(0, 90);
        const line = el("div"); line.appendChild(link); sources.appendChild(line);
      });
      body.appendChild(sources);
    }
  };
  profilePick.addEventListener("change", () => {
    // The jurisdiction is part of the project, not a view preference: an
    // undoable edit, which also queues the autosave.
    if (!canEditPlan()) return;
    pushHistory(codeText("jurisdiction"));
    S.workspace.codeProfile = profilePick.value;
    render();
  });

  period.addEventListener("change", () => {
    if (!canEditPlan()) { period.value = safeRoomPeriod(S.workspace.safeRoomPeriod).id; return; }
    pushHistory(codeText("safeRoomPeriod"));
    S.workspace.safeRoomPeriod = period.value;
    render();
  });

  const close = el("button", codeText("close"));
  close.type = "button";
  close.onclick = () => dialog.close();
  render();
  dialog.appendChild(close);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
}
