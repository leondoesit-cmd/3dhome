import { registerStrings, t } from "../i18n.js";
import { abandonWork, confirmDiscard, getDirtyRevision, markSaved, replaceUnsaved } from "../persist.js";
import { endAgentSession } from "../agent/session.js";
import { cloudUser, cloudOwner, signIn, signOut, cloudRequest, bindProject, currentProject } from "./client.js";

registerStrings({
  cloud_title: ["Private cloud projects", "פרויקטים פרטיים בענן"],
  cloud_signin: ["Sign in", "כניסה"],
  cloud_signout: ["Sign out", "יציאה מהחשבון"],
  cloud_key: ["Personal access key", "מפתח גישה אישי"],
  cloud_info: ["Save explicitly to the cloud. This tab clears its workspace on logout or reload.", "יש לשמור במפורש בענן. ביציאה או ברענון הדף סביבת העבודה בלשונית תתאפס."],
  cloud_expired: ["Sign in again with the same account to keep editing. To switch accounts, sign out.", "כדי להמשיך יש להתחבר שוב לאותו חשבון. למעבר לחשבון אחר יש לצאת תחילה."],
  cloud_create: ["Save as new project", "שמירה כפרויקט חדש"],
  cloud_update: ["Save changes", "שמירת שינויים"],
  cloud_users: ["User management", "ניהול משתמשים"],
  cloud_add: ["Add user", "הוספת משתמש"],
  cloud_user: ["User name", "שם משתמש"],
  cloud_rotate: ["Issue new key", "הנפקת מפתח חדש"],
  cloud_disable: ["Disable", "השבתה"],
  cloud_change: ["This invalidates the old key and all active sessions. Continue?", "המפתח הישן וכל החיבורים הפעילים יבוטלו. להמשיך?"],
  cloud_copy: ["Copy this personal key now and deliver it privately. It will not appear again.", "יש להעתיק את המפתח האישי כעת ולמסור אותו באופן פרטי. הוא לא יוצג שוב."],
  cloud_conflict: ["Another version was saved. Reopen it or save your changes as a new project.", "נשמרה גרסה אחרת. אפשר לפתוח אותה או לשמור את השינויים כפרויקט חדש."],
  cloud_limit: ["Project or storage limit reached.", "הפרויקט גדול מדי או שמכסת האחסון מלאה."],
  cloud_error: ["Could not complete this action. Check your connection and permissions.", "הפעולה נכשלה. יש לבדוק את החיבור ואת ההרשאות."],
  cloud_quota: ["Model requests today (UTC)", "בקשות למודל היום (UTC)"],
  cloud_busy: ["Working…", "מתבצע…"],
});

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

export async function cloudPanel({ content, section, row, input, button, workspace, serialize, open, close, editable }) {
  const box = section(t("cloud_title"));
  content.append(box);
  const status = text("small", "");
  status.setAttribute("role", "status");
  let busy = false;
  function action(id, label, run, cls) {
    const b = button(label, () => perform(run, id), cls);
    b.dataset.cloud = id;
    return b;
  }
  async function perform(run, actionId) {
    if (busy) return;
    busy = true;
    status.textContent = t("cloud_busy");
    try {
      await run();
      status.textContent = "";
    } catch (err) {
      if (!cloudUser()) showLogin();
      status.textContent = t(err.message === "409" && ["update", "delete"].includes(actionId) ? "cloud_conflict" :
        err.message === "413" ? "cloud_limit" : "cloud_error");
    } finally { busy = false; }
  }
  function exitButton() {
    return action("logout", t("cloud_signout"), async () => {
      if (!confirmDiscard()) return;
      abandonWork();
      endAgentSession();
      await signOut();
    });
  }
  function reset() {
    box.replaceChildren(box.firstChild, text("small", t("cloud_info")), status);
  }
  function showLogin() {
    reset();
    if (cloudOwner()) box.append(row(text("small", t("cloud_expired")), exitButton()));
    const key = input("", t("cloud_key"), "password");
    key.autocomplete = "off";
    key.dataset.cloud = "key";
    const submit = action("login", t("cloud_signin"), async () => {
      const value = key.value;
      key.value = "";
      await signIn(value);
      await draw();
    }, "btn-accent");
    key.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); submit.click(); } };
    box.append(row(key, submit));
  }
  async function draw() {
    reset();
    const session = await cloudRequest("session");
    const { quota } = session;
    box.append(row(text("strong", session.tenant + " · " + session.name), exitButton()),
      text("small", t("cloud_quota") + " " + quota.used + " / " + quota.dailyRequests));
    const projects = await cloudRequest("projects");
    const w = workspace(), bound = currentProject(w);
    const name = input(w.name, t("ws_pname"));
    name.maxLength = 80;
    name.dataset.cloud = "name";
    function saveAction(update) {
      return async function save() {
        if (workspace() !== w || !editable() || !name.value.trim()) throw new Error();
        const revision = getDirtyRevision(), data = JSON.parse(serialize());
        const result = await cloudRequest(update ? "projects/" + bound.id : "projects", update ? "PUT" : "POST",
          { data, name: name.value.trim(), revision: update ? bound.revision : undefined });
        if (workspace() === w && w.id === data.workspace.id && w.documentKey === data.workspace.documentKey) {
          if (!update) endAgentSession();
          Object.assign(w, { id: result.id, documentKey: result.documentKey, name: result.name });
          bindProject(result);
          markSaved(revision);
        }
        await draw();
      };
    }
    if (editable()) {
      const controls = row(name);
      if (bound) controls.append(action("update", t("cloud_update") + " · v" + bound.revision, saveAction(true), "btn-accent"));
      controls.append(action("create", t("cloud_create"), saveAction(false), bound ? "" : "btn-accent"));
      box.append(controls);
    }
    for (const p of projects) {
      const load = action("open", t("ws_open"), async () => {
        const rev = getDirtyRevision();
        const result = await cloudRequest("projects/" + p.id);
        if (rev !== getDirtyRevision() || !box.isConnected) return;
        if (!await replaceUnsaved(() => open(result.data))) return;
        endAgentSession();
        bindProject(result);
        close();
      });
      const remove = action("delete", t("ws_delete"), async () => {
        if (!window.confirm(t("ws_del_proj"))) return;
        await cloudRequest("projects/" + p.id, "DELETE", { revision: p.revision });
        if (p.id === bound?.id) { endAgentSession(); bindProject(null); }
        await draw();
      }, "danger");
      const line = row(text("strong", p.name), text("small", "v" + p.revision + " · " +
        new Date(p.updatedAt).toLocaleString()), load, remove);
      line.dataset.cloud = "project";
      box.append(line);
    }
    if (session.admin) await members();
  }
  async function members() {
    const details = document.createElement("details");
    details.append(text("summary", t("cloud_users")));
    const name = input("", t("cloud_user"));
    name.dataset.cloud = "member";
    name.maxLength = 80;
    const list = document.createElement("div");
    async function refresh(result) {
      name.value = "";
      list.replaceChildren();
      if (result?.key) {
        const key = input(result.key);
        key.readOnly = true;
        key.dir = "ltr";
        key.dataset.cloud = "issued-key";
        key.onclick = () => key.select();
        list.append(text("small", t("cloud_copy")), row(key));
      }
      for (const user of await cloudRequest("users")) {
        if (user.admin) continue;
        function edit(command) {
          return action(command, t("cloud_" + command), async () => {
            if (window.confirm(t("cloud_change")))
              await refresh(await cloudRequest("users/" + user.id, "PUT", { action: command }));
          });
        }
        const entry = row(text("strong", user.name), edit("rotate"));
        if (user.active) entry.append(edit("disable"));
        list.append(entry);
      }
    }
    details.append(row(name, action("add", t("cloud_add"), async () =>
      refresh(await cloudRequest("users", "POST", { name: name.value.trim() })))), list);
    box.append(details);
    await refresh();
  }
  if (cloudUser()) await perform(draw);
  else showLogin();
}
