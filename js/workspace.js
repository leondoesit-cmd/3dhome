import { dateText } from "./date_text.js";
import { startMsg } from "./studio_shell/start_strings.js";
import { canEditPlan, S } from "./state.js";
import { importProject } from "./ui/project_import.js";
import { openModal, flash, serialize, sceneObject, applyData, select, refreshTree, fillProps, setPlanStyle } from "./ui.js";
import { render2D, render2DNow, fitView } from "./plan2d.js";
import { waitForPlanPictures } from "./plan2d/items.js";
import { pushHistory, beginHistory, commitPending, cancelPending } from "./history.js";
import { getDirtyRevision, markSaved, retireSavedHome, recoveryRevision } from "./persist.js";
import { listProjects, saveProject, deleteProject, restoreVersion } from "./project_store.js";
import {
  configureFloorIO,
  ensureFloors,
  addFloor,
  switchFloor,
  removeFloor,
  captureFloor,
  setReferenceFloor,
  alignSelectedWallToReference,
} from "./floors.js";
import { addConstraint, removeConstraint, applyConstraints } from "./constraints.js";
import { validateDesign, validationSummary } from "./validator.js";
import { generateLayouts, applyLayout } from "./layouts.js";
import { downloadText, toSVG, toDXF, toIFC, toScheduleCSV } from "./exports_pro.js";
import { setQualityPreset } from "./view3d.js";
import { wallCons, conSatisfied, removeCon, setConSuppressed } from "./wall_constraints.js";
import { initCollaboration, addComment, toggleResolved, presentScene, setRole, canChooseRole } from "./collaboration.js";
import { applyWallPlan } from "./ui/wall_edit_actions.js";
import { NET } from "./net.js";
import { currentPlanRev } from "./plan_sync.js";
import { draftText } from "./drafting_strings.js";
import { asLengthInput, fmtLimit, fmtLen, parseLen, unitLabel } from "./display_units.js";
import { t } from "./i18n.js";

configureFloorIO({ sceneObject, applyData });

function openProjectData(raw) {
  /* An opened project is the likeliest source of custom models this browser has
     never seen, so applyData may fetch the model builder before it can apply —
     the project is not "saved as loaded" until it has. */
  return importProject(raw).then(function (applied) {
    // A superseded apply resolves false: the project on screen is not this one,
    // so calling it "saved as loaded" would be a lie the user acts on.
    if (!applied) throw new Error("project apply was superseded");
    markSaved();
    return true;
  });
}

// validateDesign() returns English sentences (tests pin them); show them in the UI language.
const VALIDATION_KEYS = ["An item has invalid dimensions or position.",
  "Furniture overlaps by more than 2 cm.",
  "Wall is shorter than 20 cm.",
  "Opening falls outside its wall or is too narrow.",
  "Openings overlap or have less than 5 cm structure between them.",
  "Room/corridor clear width is below 90 cm.",
  "MEP device is assigned to an unsuitable routing plane.",
  "MEP run has fewer than two points.",
  "MEP run references a missing endpoint.",
  "MEP run has an unconnected endpoint.",
  "MEP run is assigned to an unsuitable routing plane.",
  "A wall-plane MEP run crosses a door or passage.",
  "MEP run does not satisfy its required routing plane.",
  "Gravity drainage run has no fall."];
function validationText(message) {
  const i = VALIDATION_KEYS.indexOf(message);
  const threshold = {1:[2,"furniture"], 2:[20,"rooms"], 4:[5,"openings"], 5:[90,"rooms"]}[i];
  return i < 0 ? message : t("ws_v" + i, threshold && {limit:fmtLimit(...threshold)});
}

let activeTab = "project";
const editable = () => canEditPlan();
// a catalog command (js/pro_actions.js), loaded on use so this dialog never
// pulls the ribbon's whole command set into its own import graph
const proAction = (name) => import("./pro_actions.js").then((m) => m.PRO_ACTIONS[name]());

function button(label, fn, cls) {
  const b = document.createElement("button"); b.type = "button"; b.textContent = label;
  if (cls) b.className = cls; b.onclick = fn; return b;
}
function input(value, placeholder, type) {
  const el = document.createElement("input"); el.type = type || "text"; el.value = value ?? ""; el.placeholder = placeholder || ""; return el;
}
function createStorey(name, elevation, duplicate, draw) {
  if (!editable()) return;
  const cm = elevation.value === "" ? 0 : parseLen(elevation.value);
  if (!Number.isFinite(cm)) { elevation.focus(); elevation.select(); return; }
  pushHistory();
  addFloor(name.value || (duplicate ? t("ws_copy") : ""), cm, duplicate);
  draw();
}

function elevationField(floor) {
  const label = t("ws_elev") + " (" + unitLabel() + ")";
  const el = asLengthInput(input("", label), floor?.elevation ?? "", "plan");
  el.title = label;
  el.setAttribute("aria-label", label);
  el.disabled = !editable();
  if (floor) el.onchange = () => {
    const cm = parseLen(el.value);
    if (editable() && Number.isFinite(cm) && cm !== floor.elevation) {
      pushHistory();
      floor.elevation = cm;
    }
    asLengthInput(el, floor.elevation, "plan");
  };
  return el;
}
function section(title) {
  const box = document.createElement("section"); box.className = "ws-section";
  const h = document.createElement("h4"); h.textContent = title; box.appendChild(h); return box;
}
function row(...children) { const el = document.createElement("div"); el.className = "ws-row"; children.forEach((c) => el.appendChild(c)); return el; }
function refreshScene() { S.dirty3D = true; render2D(); refreshTree(); fillProps(); }

async function printPlan() {
  const printed = await waitForPlanPictures(() => {
    render2DNow();
    window.print();
    return true;
  });
  if (!printed) flash(t("f_exportFail"), "error");
}

async function drawCloudProjects(content, dlg) {
  const { cloudPanel } = await import("./cloud/panel.js");
  if (activeTab === "project") await cloudPanel({ content, section, row, input, button,
    workspace: () => S.workspace, serialize, open: openProjectData, close: dlg.close, editable });
}

async function saveWorkspaceProject(name, note, draw) {
  if (!editable()) return;
  S.workspace.name = name.trim().slice(0, 80) || "Home project";
  const revision = getDirtyRevision();
  try {
    captureFloor();
    const json = serialize();
    const cutoff = recoveryRevision();
    await saveProject(S.workspace.id, S.workspace.name, json, note);
    await retireSavedHome(json, cutoff);
  } catch {
    flash(startMsg("saveProjectFailed"), "error");
    return;
  }
  markSaved(revision);
  flash(t("ws_saved"), "success");
  await draw();
}

export async function openWorkspace(tab) {
  ensureFloors();
  setRole(S.workspace.role || "owner");
  const dlg = openModal(t("ws_title"));
  dlg.overlay.classList.add("workspace-overlay");
  dlg.overlay.querySelector(".bp-modal").classList.add("workspace-modal");
  const tabs = row(); tabs.classList.add("ws-tabs");
  const names = { project: t("ws_tab_project"), floors: t("ws_tab_floors"), validate: t("ws_tab_validate"), constraints: t("ws_tab_constraints"), layouts: t("ws_tab_layouts"), export: t("ws_tab_export"), collaborate: t("ws_tab_collab") };
  // The header's Share opens straight on Collaborate.
  if (tab && names[tab]) activeTab = tab;
  Object.entries(names).forEach(([id, label]) => tabs.appendChild(button(label, () => { activeTab = id; draw(); })));
  const content = document.createElement("div"); content.className = "ws-content";
  dlg.body.append(tabs, content);
  dlg.actions.appendChild(button(t("ws_close"), dlg.close));

  async function draw() {
    [...tabs.children].forEach((b, i) => b.classList.toggle("active", Object.keys(names)[i] === activeTab));
    content.replaceChildren();
    if (activeTab === "project") await drawProject();
    else if (activeTab === "floors") drawFloors();
    else if (activeTab === "validate") drawValidation();
    else if (activeTab === "constraints") drawConstraints();
    else if (activeTab === "layouts") drawLayouts();
    else if (activeTab === "export") drawExport();
    else drawCollaboration();
  }

  async function drawProject() {
    if (window.__modelForgeCloud) return drawCloudProjects(content, dlg);
    const editor = section(t("ws_cur"));
    const name = input(S.workspace.name, t("ws_pname")), note = input("", t("ws_vnote"));
    const save = button(t("ws_save"), () => saveWorkspaceProject(name.value, note.value, draw), "btn-accent");
    save.disabled = !editable();
    editor.append(row(name, note, save)); content.append(editor);
    const performance = section(t("ws_perf"));
    const quality = document.createElement("select");
    [["auto", t("ws_q_auto")], ["performance", t("ws_q_perf")], ["balanced", t("ws_q_bal")], ["quality", t("ws_q_high")]].forEach(([v, l]) => { const o = document.createElement("option"); o.value = v; o.textContent = l; o.selected = v === (S.workspace.quality || "auto"); quality.append(o); });
    const effective = document.createElement("span");
    quality.onchange = () => { S.workspace.quality = quality.value; effective.textContent = t("ws_effective") + " " + setQualityPreset(quality.value); };
    effective.textContent = t("ws_adaptive");
    performance.append(row(quality, effective)); content.append(performance);
    const saved = section(t("ws_saved_h")); content.append(saved);
    try {
      const projects = await listProjects();
      if (!projects.length) saved.append(t("ws_none"));
      projects.forEach((project) => {
        const card = document.createElement("div"); card.className = "ws-card";
        const title = document.createElement("strong"); title.textContent = project.name;
        const meta = document.createElement("small"); meta.textContent = dateText(project.updatedAt) + " · " + t("ws_nver", { n: project.versions?.length || 0 });
        const load = button(t("ws_open"), () => {
          if (!canChooseRole()) return;
          try {
            // openProjectData resolves once the project has really been applied
            openProjectData(project.json).then(function () {
              dlg.close();
              flash(t("ws_opened"), "success");
            }, function () { flash(t("ws_open_err"), "error"); });
          } catch (error) {
            flash(startMsg("badProject"), "error");
          }
        });
        const del = button(t("ws_delete"), async () => { if (window.confirm(t("ws_del_proj"))) { await deleteProject(project.id); await draw(); } }, "danger"); del.disabled = !editable();
        card.append(title, meta, row(load, del));
        (project.versions || []).slice().reverse().slice(0, 8).forEach((version) => {
          const v = button(t("ws_restore") + " " + dateText(version.at) + (version.note ? " · " + version.note : ""), async () => {
            if (!canChooseRole()) return;
            try {
              const json = await restoreVersion(project.id, version.id);
              if (!json) {
                flash(t("ws_vnf"), "error");
                return;
              }
              if (!canChooseRole()) return;
              await openProjectData(json);
              dlg.close();
              flash(t("ws_vrest"), "success");
            } catch (error) {
              flash(startMsg("badProject"), "error");
            }
          }); v.className = "ws-version"; card.append(v);
        });
        saved.append(card);
      });
    } catch (error) { saved.append(t("ws_storage_err") + " " + error.message); }
  }

  function drawFloors() {
    const box = section(t("ws_levels"));
    ensureFloors().forEach((floor) => {
      const label = document.createElement("strong"); label.textContent = floor.name + (floor.id === S.workspace.activeFloor ? " · " + t("ws_active") : "");
      const elev = elevationField(floor);
      const open = button(t("ws_open"), () => { switchFloor(floor.id); draw(); });
      /* Deleting a storey is the destructive direction, so it is the one that
         most needs the snapshot — and the workspace has been part of one since
         adding a floor became undoable, so the warning was only true because
         this line was missing. */
      const del = button(t("ws_delete"), () => {
        if (!editable() || !window.confirm(t("ws_del_floor_q"))) return;
        // begin/commit rather than push: removeFloor refuses to take the last
        // storey, and a snapshot that reverts nothing is its own small bug
        beginHistory();
        if (removeFloor(floor.id)) { commitPending(t("ws_del_floor")); draw(); }
        else cancelPending();
      }, "danger");
      open.disabled = floor.id === S.workspace.activeFloor; del.disabled = !editable() || S.workspace.floors.length < 2;
      box.append(row(label, elev, open, del));
    });
    const name = input("", t("ws_fname")), elevation = elevationField();
    const create = duplicate => createStorey(name, elevation, duplicate, draw);
    const add = button(t("ws_add_empty"), () => create(false));
    const duplicate = button(t("ws_dup"), () => create(true));
    add.disabled = duplicate.disabled = !editable(); box.append(row(name, elevation, add, duplicate)); content.append(box);

    const reference = section(t("ws_ref_h"));
    const referenceSelect = document.createElement("select");
    const none = document.createElement("option");
    none.value = ""; none.textContent = t("ws_no_ref"); referenceSelect.append(none);
    S.workspace.floors.filter((floor) => floor.id !== S.workspace.activeFloor).forEach((floor) => {
      const option = document.createElement("option");
      option.value = floor.id;
      option.textContent = `${floor.name} · ${fmtLen(Number(floor.elevation) || 0, { domain: "plan", suffix: true })}`;
      option.selected = floor.id === S.workspace.referenceFloor;
      referenceSelect.append(option);
    });
    const showWrap = document.createElement("label");
    const show = document.createElement("input");
    show.type = "checkbox"; show.checked = !!S.workspace.showReferenceFloor;
    showWrap.append(show, document.createTextNode(" " + t("ws_show_ref")));
    referenceSelect.onchange = () => {
      setReferenceFloor(referenceSelect.value, show.checked);
      refreshScene();
      draw();
    };
    show.onchange = () => {
      if (referenceSelect.value) setReferenceFloor(referenceSelect.value, show.checked);
      else S.workspace.showReferenceFloor = false;
      refreshScene();
    };
    reference.append(row(referenceSelect, showWrap));

    const datum = document.createElement("select");
    [
      ["outer", t("ws_d_outer")],
      ["mainOutside", t("ws_d_mo")],
      ["center", t("ws_d_center")],
      ["mainInside", t("ws_d_mi")],
      ["inner", t("ws_d_inner")],
    ].forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value; option.textContent = label;
      option.selected = value === (S.workspace.referenceDatum || "center");
      datum.append(option);
    });
    datum.onchange = () => { S.workspace.referenceDatum = datum.value; };
    const align = (direction) => {
      pushHistory();
      const result = alignSelectedWallToReference(S, direction, { datum: datum.value, wallTypes: S.wallTypes });
      if (!result) {
        flash(t("ws_no_wall_" + direction), "error");
        return;
      }
      S.workspace.referenceDatum = datum.value;
      captureFloor();
      refreshScene();
      flash(t("ws_aligned", { name: result.referenceFloor.name }), "success");
      draw();
    };
    const above = button(t("ws_al_above"), () => align("above"), "btn-accent");
    const below = button(t("ws_al_below"), () => align("below"), "btn-accent");
    const hasSelectedWall = !!(S.sel && S.sel.kind === "wall" && S.sel.ref);
    const active = S.workspace.floors.find((floor) => floor.id === S.workspace.activeFloor);
    const activeElevation = active ? Number(active.elevation) || 0 : 0;
    above.disabled = !editable() || !hasSelectedWall || !S.workspace.floors.some((floor) => floor.id !== S.workspace.activeFloor && (Number(floor.elevation) || 0) > activeElevation);
    below.disabled = !editable() || !hasSelectedWall || !S.workspace.floors.some((floor) => floor.id !== S.workspace.activeFloor && (Number(floor.elevation) || 0) < activeElevation);
    const alignReference = button(t("ws_al_ref"), () => {});
    alignReference.onclick = () => {
      if (!referenceSelect.value) return;
      pushHistory();
      const result = alignSelectedWallToReference(S, { referenceFloor: referenceSelect.value, datum: datum.value, wallTypes: S.wallTypes });
      if (!result) { flash(t("ws_no_par"), "error"); return; }
      S.workspace.referenceDatum = datum.value;
      captureFloor(); refreshScene(); flash(t("ws_aligned", { name: result.referenceFloor.name }), "success"); draw();
    };
    alignReference.disabled = !editable() || !hasSelectedWall || !referenceSelect.value;
    reference.append(row(datum, above, below, alignReference));
    const help = document.createElement("small");
    help.textContent = t("ws_al_help");
    reference.append(help);
    content.append(reference);
  }

  function drawValidation() {
    const issues = validateDesign(), sum = validationSummary(issues), box = section(t("ws_checks"));
    const summary = document.createElement("p"); summary.textContent = t("ws_sum", { e: sum.error, w: sum.warning, i: sum.info });
    box.append(summary);
    if (!issues.length) box.append(t("ws_noissues"));
    issues.forEach((issue) => {
      const line = document.createElement("button"); line.className = "ws-issue " + issue.severity; line.textContent = t("ws_sev_" + issue.severity) + " · " + validationText(issue.message);
      line.onclick = () => {
        const ref = issue.kind === "wall" ? S.walls.find((w) => w.id === issue.ref) : issue.kind === "item" ? S.items.find((it) => it.id === issue.ref) : null;
        if (ref) { select({ kind: issue.kind, ref }); render2D(); }
      };
      box.append(line);
    }); content.append(box);
  }

  function drawConstraints() {
    const box = section(t("ws_cons_h"));
    const note = document.createElement("p");
    note.textContent = t("ws_cons_note");
    box.append(note);
    const kind = document.createElement("select");
    [["alignX", t("ws_c_x")], ["alignZ", t("ws_c_z")], ["itemDistance", t("ws_c_dist")]].forEach(([v, l]) => { const o = document.createElement("option"); o.value = v; o.textContent = l; kind.append(o); });
    const add = button(t("ws_c_add"), () => { const c = addConstraint(kind.value, S.sel); if (!c) flash(t("ws_sel2"), "error"); draw(); }); add.disabled = !editable();
    box.append(row(kind, add));
    S.workspace.constraints.forEach((c) => {
      const label = document.createElement("span"); label.textContent = c.type;
      const value = input(c.value, t("ws_value"), "number"); value.disabled = c.value == null; value.onchange = () => { c.value = Number(value.value); };
      const del = button(t("ws_remove"), () => { removeConstraint(c.id); draw(); }, "danger"); del.disabled = !editable(); box.append(row(label, value, del));
    });
    wallCons().forEach((c) => {
      const label = document.createElement("span");
      label.textContent = (conSatisfied(c) ? "✓ " : "⚠ ") + c.type;
      const value = input(c.value, t("ws_value"), "number"); value.disabled = true;
      const toggle = button(c.off ? t("ws_enable") : t("ws_suppress"), () => { pushHistory(); setConSuppressed(c.id, !c.off); refreshScene(); draw(); });
      const del = button(t("ws_remove"), () => { pushHistory(); removeCon(c.id); refreshScene(); draw(); }, "danger");
      box.append(row(label, value, toggle, del));
    });
    const apply = button(t("ws_solve"), () => { pushHistory(); const n = applyConstraints(); const r = applyWallPlan({}, { mode: "whole", recorded: true }); refreshScene(); flash(t("ws_solved", { n: n + wallCons().length, u: r.unresolved.after.length }), r.unresolved.after.length ? "error" : "success"); }, "btn-accent"); apply.disabled = !editable(); box.append(apply); content.append(box);
  }

  function drawLayouts() {
    const box = section(t("ws_layouts_h"));
    generateLayouts().forEach((candidate) => {
      const label = document.createElement("strong"); label.textContent = candidate.id === "original" ? t("ws_lay_cur") : t("ws_lay_n", { n: String(candidate.id).replace(/\D+/g, "") || candidate.name });
      const score = document.createElement("span"); score.textContent = t("ws_score") + " " + candidate.score + "/100";
      const apply = button(t("ws_apply"), () => { pushHistory(); applyLayout(candidate); refreshScene(); fitView(); flash(t("ws_applied"), "success"); }); apply.disabled = !editable();
      box.append(row(label, score, apply));
    }); content.append(box);
  }

  function drawExport() {
    const box = section(t("handoff_title"));
    box.append(row(
      // the one detailed drawing (dimension strings, fixtures, area line) to the
      // project's drafting standard: the same commands the pro ribbon runs
      button(draftText("pro_drawing"), () => proAction("proDrawing"), "btn-accent"),
      button(t("sheet_export_svg"), () => proAction("sheetSvg")),
      button(t("sheet_print"), () => proAction("sheetPrint")),
      // the marketing plan: textured floors, model pictures, room titles —
      // exported in the presentation style whatever the editor is showing
      button(t("handoff_presentation_png"), async () => {
        const prev = S.planStyle;
        setPlanStyle("presentation");
        try { await window.__runAction("png2d"); } finally { setPlanStyle(prev); }
      }),
      button(t("handoff_svg"), () => downloadText("home3d-plan.svg", toSVG(), "image/svg+xml")),
      button(t("handoff_dxf"), () => downloadText("home3d-plan.dxf", toDXF(), "application/dxf")),
      button(t("handoff_ifc"), () => downloadText("home3d-model.ifc", toIFC(), "application/x-step")),
      button(t("handoff_csv"), () => downloadText("home3d-schedules.csv", toScheduleCSV(), "text/csv")),
      /* The 3D handoff belongs on the same shelf as the 2D ones. Loaded on
         click because it pulls in three's glTF exporter (js/blender_export.js). */
      button(t("handoff_glb"), async () => (await import("./ui_blender.js")).openBlenderExport()),
      button(t("handoff_print"), printPlan)
    )); content.append(box);
  }

  function drawCollaboration() {
    const live = section(t("collab_live"));
    const status = document.createElement("p"); status.className = "ws-note";
    status.textContent = NET.connected ? t("collab_on", { n: currentPlanRev() }) : t("collab_off");
    const blurb = document.createElement("p"); blurb.className = "ws-note";
    const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
    blurb.textContent = isMac ? t("collab_live_t").replace(/Ctrl\+Z/g, "⌘Z") : t("collab_live_t");
    live.append(status, blurb);
    content.append(live);

    const box = section(t("ws_review"));
    const role = document.createElement("select"); ["owner", "editor", "viewer"].forEach((r) => { const o = document.createElement("option"); o.value = r; o.textContent = t("ws_role_" + r); o.selected = r === S.workspace.role; role.append(o); });
    role.disabled = !canChooseRole();
    role.onchange = () => { if (canChooseRole()) setRole(role.value); draw(); };
    const comment = input("", t("ws_cmt_ph"));
    const send = button(t("ws_cmt_add"), async () => { await addComment(comment.value, draw); comment.value = ""; draw(); }, "btn-accent"); send.disabled = !editable();
    const present = button(t("collab_present"), async () => { const ok = await presentScene(); flash(ok ? t("ws_pres_ok") : t("ws_pres_err"), ok ? "success" : "error"); });
    box.append(row(role, comment, send, present));
    S.workspace.comments.slice().reverse().forEach((c) => {
      const text = document.createElement("span"); text.textContent = (c.resolved ? "✓ " : "") + c.text;
      const meta = document.createElement("small"); meta.textContent = (c.author || "") + " · " + ((c.target && c.target.kind) || t("ws_tab_project").toLowerCase()) + " · " + dateText(c.at);
      const resolve = button(c.resolved ? t("ws_reopen") : t("ws_resolve"), () => { toggleResolved(c.id); draw(); }); resolve.disabled = !editable();
      box.append(row(text, meta, resolve));
    }); content.append(box);
    initCollaboration(draw).catch(() => {});
  }

  await draw();
}
