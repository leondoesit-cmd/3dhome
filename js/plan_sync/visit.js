export const planVersion = 10;

// The latest target outlives every in-flight snapshot. A local document
// switch starts a new visit, clearing the previous follow relationship.
export function createVisit({setTimer = setTimeout, clearTimer = clearTimeout, expired, changed}) {
  let timer, target, following = false, session = 0, right, snapshot = false, epoch = -1;
  let admitted = false, hostStart;
  const retired = new Set();
  function stop() {
    clearTimer(timer);
    timer = undefined;
  }
  function wait() {
    stop();
    timer = setTimer(() => {
      reset();
      expired();
    }, 30000);
  }
  function reset() {
    stop();
    session++;
    target = right = undefined;
    following = snapshot = admitted = false;
    epoch = -1;
    hostStart = undefined;
    changed();
  }
  function admit() {
    if (!target || admitted) return;
    admitted = true;
    wait();
    changed();
  }
  function start(local, options = {}) {
    reset();
    target = local;
    if (options.admitted !== false) admit();
  }
  function finish() {
    if (snapshot && right) stop();
    changed();
  }
  return {
    get session() { return session; },
    get target() { return target; },
    get following() { return following; },
    get joining() { return admitted && !(snapshot && right); },
    get access() { return snapshot && right; },
    get epoch() { return epoch; },
    get hostStart() { return hostStart; },
    start, admit, reset, wait, stop,
    announce(packet, local, friend = false) {
      if (retired.has(packet.start)) return false;
      const restarted = hostStart !== undefined && packet.start !== hostStart;
      if (restarted) {
        retired.add(hostStart);
        epoch = -1;
      }
      if (packet.epoch != null && packet.epoch < epoch) return false;
      const matches = local.projectId === packet.projectId && local.documentKey === packet.documentKey;
      if (!friend && !matches && (!following || local.projectId !== packet.projectId)) {
        reset();
        return false;
      }
      if (epoch === packet.epoch && target?.documentKey === packet.documentKey && following) return false;
      if (!following && matches && target?.documentKey === packet.documentKey) {
        hostStart = packet.start;
        epoch = packet.epoch;
        following = true;
        return false;
      }
      start({projectId:packet.projectId, documentKey:packet.documentKey});
      following = true;
      hostStart = packet.start;
      epoch = packet.epoch;
      changed();
      return true;
    },
    matches(p) {
      return !!target && (!hostStart || hostStart === p.start) && (p.session === session || p.session === undefined && p.planVersion !== planVersion) &&
        p.projectId === target.projectId && (p.documentKey ?? p.scene?.workspace?.documentKey) === target.documentKey;
    },
    grant(packet) {
      if (!this.matches(packet)) return;
      if (packet.planVersion === planVersion && !["view","edit"].includes(packet.access)) return;
      if (right && (packet.rightVersion || 0) < right.version) return finish();
      right = {edit:packet.planVersion === planVersion && packet.access === "edit" &&
        Number.isSafeInteger(packet.firstId) && packet.firstId > 0,
        firstId:packet.firstId, version:packet.rightVersion || 0, compatible:packet.planVersion === planVersion};
      finish();
    },
    adopt(packet) {
      if (!this.matches(packet)) return false;
      hostStart = packet.start;
      following = snapshot = true;
      this.grant(packet);
      return true;
    }
  };
}
