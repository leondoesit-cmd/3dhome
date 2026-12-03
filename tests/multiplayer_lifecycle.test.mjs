import test from "node:test";
import assert from "node:assert/strict";
import { headingDelta, startVoice, stopVoice, voiceOn } from "../js/net.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { relaxLocks } from "../js/constraint_engine.js";
import { S } from "../js/state.js";

function browserFunction(file, name, deps) {
  const source = sourceFunctionText(moduleSource("js/" + file), name);
  return Function(...Object.keys(deps), "return " + source)(...Object.values(deps));
}

test("heading interpolation takes the signed short turn for finite inputs", () => {
  assert.equal(headingDelta(0, Math.PI), Math.PI);
  assert.equal(headingDelta(0, -Math.PI), -Math.PI);
  assert.equal(headingDelta(Math.PI * 3 / 4, -Math.PI * 3 / 4), Math.PI / 2);
  const large = Number.MAX_VALUE;
  const turn = 2 * Math.PI;
  assert.equal(headingDelta(-large, large), headingDelta(-large % turn, large % turn));
});

test("pose receivers bound first headings and ignore malformed updates", () => {
  const turn = 2 * Math.PI, h = 14 * turn + 0.75;
  const p = {group:{}}, car = {}, truck = {};
  const net = { on(event, callback) { this[event] = callback; } };
  browserFunction("players.js", "initPlayers", {
    net, ensurePlayer: () => p, document: {}, window: {addEventListener() {}},
    requestRender() {}, wake() {},
  })();
  const pose = {x:1, z:2, yaw:h};
  net.pose({from:"a", pose});
  net.pose({from:"a", pose:{...pose, yaw:NaN}});
  assert.equal(p.cur.yaw, h % turn);
  assert.deepEqual(p.target, p.cur);

  browserFunction("drive_mp.js", "mpHook", {
    D:{ses:{mp:true, def:{id:1}}}, net, ghostFor: () => car,
  })();
  const drive = {id:1, k:"car", x:1, z:2, h};
  net.data({from:"a", data:drive});
  net.data({from:"a", data:{...drive, h:null}});
  assert.equal(car.cur.h, h % turn);
  assert.deepEqual(car.target, car.cur);

  const onData = browserFunction("rc_mp.js", "onData", {
    mpActive: () => true, session: () => ({}), ghostFor: () => truck,
  });
  const rc = {k:"rc_car", x:1, y:2, z:3, h};
  onData({from:"a", data:rc});
  onData({from:"a", data:{...rc, h:Infinity}});
  assert.equal(truck.cur.h, h % turn);
  assert.deepEqual(truck.target, truck.cur);
});

test("wall locks solve equivalent degree bearings identically across turns", () => {
  function solve(lockAng) {
    S.nodes = [{x:0,z:0},{x:100,z:0}];
    S.walls = [{id:1, a:0, b:1, lock:true, lockL:100, lockClearL:100, clearL:100, lockAng}];
    relaxLocks([], [0]);
    return S.nodes[1];
  }
  const angle = Number.MAX_VALUE;
  const expected = solve(angle % 360);
  assert.ok(Math.abs(expected.z) > 1);
  assert.deepEqual(solve(angle), expected);
});

test("removing an avatar releases owned assets once and preserves sprite geometry", () => {
  const resource = () => ({ releases:0, dispose() { this.releases++; } });
  const [one, two, skin, texture, spriteMaterial, spriteGeometry] = Array.from({length:6}, resource);
  spriteMaterial.map = texture;
  let removed = 0;
  const players = {peer:{
    group:{removeFromParent() { removed++; }},
    tag:{geometry:spriteGeometry, material:spriteMaterial},
    body:{traverse(visit) {
      visit({geometry:one, material:skin});
      visit({geometry:two, material:skin});
    }},
  }};
  const remove = browserFunction("players.js", "removePlayer", {players, requestRender() {}});
  remove("peer");
  remove("peer");
  assert.equal(removed, 1);
  assert.deepEqual([one,two,skin,texture,spriteMaterial,spriteGeometry].map(r => r.releases), [1,1,1,1,1,0]);
});

test("microphone requests share permission prompts and stop superseded streams", async (t) => {
  const requests = [];
  const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", {configurable:true, value:{getUserMedia() {
    const deferred = Promise.withResolvers();
    requests.push(deferred);
    return deferred.promise;
  }}});
  t.after(() => {
    if (media) Object.defineProperty(navigator, "mediaDevices", media);
    else delete navigator.mediaDevices;
  });
  t.after(stopVoice);
  const first = startVoice();
  assert.equal(startVoice(), first);
  assert.equal(requests.length, 1);
  stopVoice();
  const second = startVoice();
  assert.equal(requests.length, 2);
  const stream = () => {
    const tracks = [0, 1].map(() => ({stops:0, stop() { this.stops++; }}));
    return {getTracks:() => tracks};
  };
  const abandoned = stream(), active = stream();
  requests[1].resolve(active);
  assert.equal(await second, true);
  requests[0].resolve(abandoned);
  assert.equal(await first, false);
  assert.deepEqual(abandoned.getTracks().map(track => track.stops), [1,1]);
  assert.deepEqual(active.getTracks().map(track => track.stops), [0,0]);
  assert.equal(voiceOn(), true);
  stopVoice();
  assert.deepEqual(active.getTracks().map(track => track.stops), [1,1]);
  assert.equal(voiceOn(), false);
});
