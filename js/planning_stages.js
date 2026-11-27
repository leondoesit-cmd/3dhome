// Optional, ordered project stages for the Planning guide (js/ui_planning_stages.js):
// pure data + normalization, stored in S.workspace.guidance.stages. Which stage a
// person last started is their own view state, never kept here.
export const PROJECT_STAGES = ["site", "structure", "services", "interior", "present"];
export const STAGE_STATUSES = ["todo", "done", "skipped"];
export const SITE_DOCUMENTS = ["survey", "ownership", "zoning", "existing_permits", "photos", "consultants"];

export const STAGE_START = Object.freeze({
  site: { preset: "build", phase: "existing" },
  structure: { preset: "build", phase: "all" },
  services: { preset: "services", phase: "new" },
  interior: { preset: "furnish", phase: "new" },
  present: { preset: "present", phase: "new" },
});

export function normalizeStages(value) {
  const { status: inputStatus, siteDocs: inputDocs, siteNote: inputNote } =
    value && typeof value === "object" ? value : {};
  const status = Object.fromEntries(PROJECT_STAGES.map((stage) => {
    const entry = inputStatus?.[stage];
    return [stage, STAGE_STATUSES.includes(entry) ? entry : "todo"];
  }));
  const siteDocs = Array.isArray(inputDocs) ? SITE_DOCUMENTS.filter((doc) => inputDocs.includes(doc)) : [];
  const siteNote = typeof inputNote === "string" ? Array.from(inputNote.trim()).slice(0, 2000).join("").trimEnd() : "";
  return { status, siteDocs, siteNote };
}

export function stageStartPlan(stageId, renovation) {
  if (typeof stageId !== "string" || !Object.hasOwn(STAGE_START, stageId)) return null;
  const { preset, phase } = STAGE_START[stageId];
  return { stage: stageId, preset, phaseView: renovation === true ? phase : null };
}

export function nextStage(stages) {
  const { status } = normalizeStages(stages);
  return PROJECT_STAGES.find((stage) => status[stage] === "todo") || "";
}
