// Visit flow — enter a friend's apartment and meet them there.
//
// The stored friend card is the offline fallback. Admission starts the
// revisioned plan handshake in plan_sync.js.
import { t } from "./i18n.js";
import { serialize, applyData, flash } from "./ui.js";
import { isWalk } from "./view3d.js";
import * as net from "./net.js";
import { followFriendPlan, parkHomeHistory, resumeHomeHistory } from "./plan_sync.js";
import { captureHistorySession, resetSharedDocumentHistory, restoreHistorySession } from "./history.js";
import { friendByCode } from "./friends.js";
import { keepHome, parkPersonalHome, resumePersonalHome, isDirty } from "./persist.js";
import { startMsg } from "./studio_shell/start_strings.js";

export const VISIT = {
  friend: null, // the friend whose apartment I'm in (null = home)
  homeSnapshot: null,
};
let visitGeneration = 0;
let homeHistory, homeJournal;

// The parked scene, history and journal belong to the same return trip.
export function leaveForImport() {
  if (VISIT.friend) return goHome();
  if (!net.isHome()) return false;
}

export function isVisiting() {
  return !!VISIT.friend;
}

// A visit without a stored model can change rooms without making a scene request.
export function visitRequestGuard() {
  const generation = visitGeneration;
  return () => generation === visitGeneration;
}

function enterWalk(on) {
  // go through the topbar button so every walk-UI sync in ui.js runs
  if (isWalk() !== on) {
    const b = document.getElementById("walkBtn");
    if (b) b.click();
  }
}

function friendRoomId(friend) {
  return "apt:" + (friend.code || friend.id);
}

function restoreHomeHistory() {
  restoreHistorySession(homeHistory,true);
  resumeHomeHistory(homeJournal);
  homeHistory = homeJournal = undefined;
  VISIT.homeSnapshot = null;
  resumePersonalHome();
}

/* async because applyData() may have to fetch the model builder before a
   friend's apartment can be applied — `applied` below must not be set until it
   really has. Callers ignore the return value. */
export async function startVisit(friend) {
  if (!friend) return;
  const generation = ++visitGeneration;
  if (!VISIT.friend) {
    // the cloud parks the home in this tab alone: nothing is given up by a visit
    if (isDirty() && !globalThis.__modelForgeCloud && !await keepHome(serialize, () => generation === visitGeneration)) {
      if (generation === visitGeneration) flash(startMsg("keepHomeFailed"), "error");
      return false;
    }
    VISIT.homeSnapshot = serialize();
    parkPersonalHome(VISIT.homeSnapshot);
    homeHistory = captureHistorySession();
    homeJournal = parkHomeHistory();
  }
  const previous = VISIT.friend;
  VISIT.friend = friend;

  // apply the stored apartment right away (offline-friendly)…
  let applied = false;
  if (friend.model) {
    try {
      applied = !!(await applyData(friend.model));
    } catch (e) {
      console.error("stored friend model failed to load", e);
    }
  }
  if (generation !== visitGeneration || VISIT.friend !== friend) return false;
  if (friend.model && !applied) {
    VISIT.friend = previous;
    if (!previous) restoreHomeHistory();
    flash(t("fr_noModel"), "error");
    window.dispatchEvent(new CustomEvent("visit:change"));
    return false;
  }
  resetSharedDocumentHistory();
  // …and ask the live owner for the real thing if they're on the relay
  // always record the room switch — joinRoom is offline-safe (it stores the
  // desired room; a later (re)connect joins it), so no connectivity guard here
  const ownerOnline =
    friend.code && net.NET.roster.some((u) => u.code === friend.code);
  net.joinRoom(friendRoomId(friend));
  followFriendPlan(friend.code);
  if (!applied && !ownerOnline) flash(t("fr_noModel"), "error");

  enterWalk(true);
  flash(t("fr_visiting", { name: friend.name }), "success");
  window.dispatchEvent(new CustomEvent("visit:change"));
  return true;
}

/* async for the same reason startVisit is: applyData may have to fetch the
   model builder before it can apply.

   This snapshot was serialized from THIS session, so in practice its custom
   models are already registered and the apply is synchronous. That argument is
   almost certainly sound — and it is exactly the kind of "it cannot happen
   here" reasoning that already hid one silent data loss in this file's
   neighbours, so awaiting costs a microtask and removes the need to be right. */
export async function goHome() {
  if (!VISIT.friend) return;
  const friend = VISIT.friend;
  const generation = ++visitGeneration;
  if (!VISIT.homeSnapshot) return false;
  try {
    const applied = await applyData(JSON.parse(VISIT.homeSnapshot));
    if (generation !== visitGeneration) return false;
    if (!applied) { VISIT.friend = friend; return false; }
  } catch (e) {
    console.error("home restore failed", e);
    if (generation === visitGeneration) VISIT.friend = friend;
    return false;
  }
  if (generation !== visitGeneration) return false;
  VISIT.friend = null;
  followFriendPlan(undefined);
  net.goHomeRoom(); // offline-safe: records the room for the next (re)connect
  restoreHomeHistory();
  flash(t("fr_backHome"), "success");
  window.dispatchEvent(new CustomEvent("visit:change"));
  return true;
}

export async function sharedHomeClosed() {
  if (!VISIT.friend) return;
  await goHome();
  flash(startMsg("sharedClosed"), "error");
}

export function initVisit() {
  // if the friend I'm visiting redecorates live, they push updates
  net.on("peer-join", ({ code }) => {
    // someone entered MY home — greet with a toast so I notice
    if (!isVisiting()) {
      const fr = friendByCode(code);
      flash(t("fr_guestArrived", { name: (fr && fr.name) || net.peerName(code) }), "success");
    }
  });
}
