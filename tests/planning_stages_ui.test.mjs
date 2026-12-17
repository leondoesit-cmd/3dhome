import assert from "node:assert/strict";
import test from "node:test";
import { setLang } from "../js/i18n.js";
import { PROJECT_STAGES, SITE_DOCUMENTS, STAGE_STATUSES } from "../js/planning_stages.js";
import { stageText } from "../js/stage_strings.js";

test("the planning stages UI has English and Hebrew labels", async (t) => {
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });
  const keys = [
    "stage_title", "stage_intro", "stage_start", "stage_mark_done", "stage_reopen", "stage_skip",
    "stage_revisit", "stage_current", "stage_next", "stage_all_done", "stage_site_more",
    "site_docs_title", "site_note", "site_disclaimer", "site_find", "site_rules",
    ...PROJECT_STAGES.flatMap((id) => [`stage_${id}`, `stage_${id}_hint`]),
    ...STAGE_STATUSES.map((status) => `stage_status_${status}`),
    ...SITE_DOCUMENTS.map((id) => `site_doc_${id}`),
  ];

  await setLang("en");
  for (const key of keys) assert.match(stageText(key), /^[A-Za-z]/, key);
  assert.equal(stageText("stage_next", { name: stageText("stage_structure") }), "Suggested next: Structure");

  await setLang("he");
  for (const key of keys) assert.match(stageText(key), /^\p{Script=Hebrew}/u, key);
  assert.equal(stageText("stage_next", { name: stageText("stage_structure") }), "השלב הבא המוצע: מבנה");
  assert.equal(stageText("unknown_stage_label"), "unknown_stage_label");
});
