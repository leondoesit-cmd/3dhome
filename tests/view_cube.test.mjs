import test from 'node:test';
import assert from 'node:assert/strict';
import { syncViewCube, viewCubeFaces } from '../js/modeler/view_cube.js';
import { VIEW_PRESETS } from '../js/modeler_chrome.js';
import { readFileSync } from 'node:fs';

const preset = id => VIEW_PRESETS.find(item => item.id === id);
const nearest = (az, el) => viewCubeFaces(az, el).at(-1).id;   // drawn last = facing you most

test('each standard view shows its own face nearest, and the face ids are view presets', () => {
  for (const id of ['front', 'back', 'right', 'left', 'top', 'bottom']) {
    const { az, el } = preset(id);
    assert.equal(nearest(az, el), id, id);
  }
  const ids = new Set(VIEW_PRESETS.map(item => item.id));
  for (const face of viewCubeFaces(0.8, 0.5)) assert.ok(ids.has(face.id), face.id + ' is a setView id');
});

test('the isometric view shows front, right and top, drawn back to front', () => {
  const faces = viewCubeFaces(preset('iso').az, preset('iso').el);
  assert.deepEqual(faces.map(face => face.id).sort(), ['front', 'right', 'top']);
  for (let i = 1; i < faces.length; i++) assert.ok(faces[i].facing >= faces[i - 1].facing);
});

test('looking straight at the front the face is a centred square inside the box', () => {
  const [front] = viewCubeFaces(0, 0, 80).filter(face => face.id === 'front');
  const xs = front.points.map(p => p[0]), ys = front.points.map(p => p[1]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - (Math.max(...ys) - Math.min(...ys))) < 1e-9, 'square');
  assert.ok(Math.abs(front.centre[0] - 40) < 1e-9 && Math.abs(front.centre[1] - 40) < 1e-9, 'centred');
  for (const face of viewCubeFaces(0.8, 0.5, 80)) for (const [x, y] of face.points) assert.ok(x >= 0 && x <= 80 && y >= 0 && y <= 80);
});

test('turning right (az up) brings the right face round, with right on the right of the picture', () => {
  const faces = viewCubeFaces(0.4, 0, 80);
  const front = faces.find(face => face.id === 'front'), right = faces.find(face => face.id === 'right');
  assert.ok(front && right, 'both visible');
  assert.ok(right.centre[0] > front.centre[0], 'the right face is drawn to the right of the front');
  const top = viewCubeFaces(0, 0.6, 80).find(face => face.id === 'top');
  assert.ok(top.centre[1] < 40, 'from above, the top face is drawn above the middle');
});

test('the 3D view syncs the cube after every render and hides it outside 3D', () => {
  const source = readFileSync(new URL('../js/modeler/view_modes.js', import.meta.url), 'utf8');
  assert.match(source, /afterRender: function \(view\) \{[\s\S]*syncViewCube\(view, \{ visible: E\.mode === "3d", setView: id => \{ view\.userFramed = true; setView\(id\); \} \}\);/);
});

test('visible cube faces keep their DOM nodes through an orbit and accept keyboard activation', () => {
  const node = () => {
    const attributes = {}, children = [], events = {};
    return {
      attributes, children, events, dataset: {}, style: {},
      get firstChild() { return children[0]; },
      appendChild: child => children.push(child),
      removeChild: child => children.splice(children.indexOf(child), 1),
      setAttribute: (key, value) => { attributes[key] = value; },
      getAttribute: key => attributes[key],
      addEventListener: (type, handler) => { events[type] = handler; },
    };
  };
  const host = node();
  host.querySelector = () => host.firstChild;
  host.ownerDocument = { createElement: node, createElementNS: node };
  const view = { az: 0.4, el: 0.3, canvas: { parentElement: host } };
  const presetCalls = [], options = { setView: id => presetCalls.push(id) };
  const cube = syncViewCube(view, options);
  const face = id => cube.firstChild.children.find(n => n.attributes['data-view-face'] === id);
  const front = face('front'), polygon = front.firstChild, points = polygon.attributes.points;
  view.az += 0.1;
  syncViewCube(view, options);
  assert.equal(face('front'), front);
  assert.equal(front.firstChild, polygon);
  assert.notEqual(polygon.attributes.points, points);
  assert.equal(front.attributes.tabindex, '0');
  assert.equal(face('back').attributes.tabindex, '-1');
  let prevented = 0;
  const event = (key, group) => ({
    key, target: { closest: () => group }, preventDefault: () => ++prevented, stopPropagation() {},
  });
  cube.events.keydown(event('Enter', front));
  cube.events.keydown(event(' ', front));
  cube.events.keydown(event('Enter', face('back')));
  assert.deepEqual(presetCalls, ['front', 'front']);
  assert.equal(prevented, 2);
});
