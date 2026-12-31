import test from "node:test";
import assert from "node:assert/strict";
import { keepMainNetwork } from "../js/plan_recog/wall_network.js";
import { lightWallFills, spanHasInk } from "../js/plan_recog/wall_tones.js";
import { dimensionScale } from "../js/plan_recog/dimensions.js";
import { bandLabelScale } from "../js/plan_recog/room_scale.js";
import { lineOf, collectSegments, recognizeVectorPlan, styleKey, wallCandidates } from "../js/plan_recog/vector_plan.js";

const rectangle = (x, y, w, h, fill) => ({
  fill, subpaths: [{ closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] }],
});

const ink = [0, 0, 0], grey = [240, 240, 240];

test("outlined lettering supplies neither faces nor fill, even within a path containing a real wall", () => {
  const host = rectangle(100, 100, 500, 18, ink);
  for (const fill of [ink, grey]) {
    const letters = Array.from({ length: 16 }, (_, i) => {
      const x = 150 + 16 * i, y = 400 - i % 3;
      const points = [[x, y], [x + 13, y], [x + 13, 420], [x + 9, 420], [x + 9, y + 4], [x, y + 4]]
        .map(([x, y]) => ({ x, y }));
      return { fill, subpaths: [{ closed: true, points }] };
    });
    const loop = rectangle(200, 409, 4, 5, fill);
    const wall = { ...host, fill };
    const compound = { fill, subpaths: [...wall.subpaths, ...letters.flatMap(p => p.subpaths), ...loop.subpaths] };
    for (const paths of [[compound], [wall, ...letters, loop]]) {
      const sheet = { paths, width: 1000, height: 800 };
      assert.equal(collectSegments(sheet).segments.length, 4);
      assert.equal(wallCandidates(sheet, 1).walls.length, 1);
      const q = recognizeVectorPlan(sheet, { cmPerUnit: 1, allFaces: true });
      assert.equal(q.walls.length, 1);
      assert.equal(q.walls[0].thickness, 18);
    }
  }
});

test("many connected thin short pieces cannot outvote a building by total length", () => {
  const main = { a: { x: 0, y: 0 }, b: { x: 200, y: 0 }, thickness: 15, filled: true };
  const marks = Array.from({ length: 20 }, (_, i) => ({
    a: { x: i * 18, y: 300 }, b: { x: (i + 1) * 18, y: 300 }, thickness: 4, filled: true,
  }));
  assert.deepEqual(keepMainNetwork([...marks, main], 1), [main]);
  assert.deepEqual(keepMainNetwork(marks, 1), []);
});

test("table shading behind headings is empty, a dimension along a wall is harmless", () => {
  const rows = [100, 250, 500];
  const paths = rows.map(y => rectangle(100, y, 300, 16, grey));
  const texts = rows.map(y => ({ x: 170, y: y + 12, width: 140, size: 12, str: "Document heading" }));
  const sheet = { paths, texts, width: 800, height: 900 };
  assert.equal(recognizeVectorPlan(sheet).walls.length, 0);
  const dimensioned = { ...sheet, texts: texts.map(t => ({ ...t, str: "300" })) };
  assert.equal(recognizeVectorPlan(dimensioned, { cmPerUnit: 1 }).walls.length, 3);
});

function facade(paths, degrees, expectedOpenings = 0) {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  for (const p of paths) for (const sp of p.subpaths) {
    sp.points = sp.points.map(({ x, y }) => ({
      x: 500 + c * (x - 400) - s * (y - 400), y: 500 + s * (x - 400) + c * (y - 400),
    }));
  }
  const q = recognizeVectorPlan({ paths, width: 1000, height: 1000 }, { cmPerUnit: 1 });
  assert.equal(q.openings.length, expectedOpenings);
  for (const op of q.openings) assert.ok(q.walls[op.wall]?.filled);
  const height = p => 400 - s * (p.x - 500) + c * (p.y - 500);
  return q.walls.filter(w => Math.abs(height(w.a) - height(w.b)) < 0.1 && height(w.a) < 240);
}

for (const angle of [0, 35]) {
  const shell = () => [
    rectangle(100, 200, 600, 20, ink), rectangle(100, 740, 600, 20, ink),
    ...[100, 680].map(x => rectangle(x, 220, 20, 520, ink)),
  ];
  test(`a rare heavy pen touching the outside face cannot be a second wall at ${angle} degrees`, () => {
    const paths = [
      ...shell(), ...[300, 500].map(x => rectangle(x, 220, 20, 520, ink)),
      { stroke: ink, lineWidth: 6, subpaths: [{ points: [{ x: 310, y: 197 }, { x: 510, y: 197 }] }] },
      rectangle(310, 90, 200, 106.5, [180, 180, 180]),
    ];
    const walls = facade(paths, angle);
    assert.equal(walls.length, 1);
    assert.ok(walls[0].filled && Math.abs(walls[0].thickness - 20) < 0.01);
  });

  test(`a pale facing cannot duplicate a facade at ${angle} degrees`, () => {
    const paths = [...shell(), rectangle(180, 185, 300, 15, grey), rectangle(700, 300, 15, 360, grey)];
    const walls = facade(paths, angle);
    assert.equal(walls.length, 1);
    const { a, b, thickness } = walls[0];
    assert.ok(Math.abs(thickness - 20) < 0.01);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 570);
  });

  test(`a pale strip spanning a real opening cannot add a parallel wall at ${angle} degrees`, () => {
    const paths = [
      rectangle(100, 200, 200, 20, ink), rectangle(500, 200, 200, 20, ink), ...shell().slice(1),
      rectangle(300, 185, 200, 15, grey), rectangle(780, 300, 15, 360, grey),
    ];
    const walls = facade(paths, angle, 1);
    assert.equal(walls.length, 1);
    assert.ok(Math.abs(walls[0].thickness - 20) < 0.01);
  });
}

test("thin short frame pieces are removed while a supported partition survives", () => {
  const paths = [rectangle(100, 100, 600, 20, grey), rectangle(100, 120, 20, 500, grey),
    rectangle(250, 120, 5, 40, grey), rectangle(400, 120, 10, 40, grey)];
  const q = recognizeVectorPlan({ paths, width: 1000, height: 900 }, { cmPerUnit: 1 });
  assert.deepEqual(q.walls.map(w => Math.round(w.thickness)).sort((a, b) => a - b), [10, 20, 20]);
});

test("verified near-white wall bands supply faces without teaching the reader a furniture pen", () => {
  const light = [240, 240, 240];
  const sheet = { width: 1000, height: 900, paths: [
    rectangle(100, 200, 600, 15, light),
    rectangle(100, 215, 15, 420, light),
    rectangle(300, 300, 80, 80, [238, 238, 244]),
  ] };
  const { segments } = collectSegments(sheet);
  assert.equal(segments.length, 8);
  assert.notEqual(styleKey(segments[0]), styleKey({ fill: [224, 224, 224] }));
  const plan = recognizeVectorPlan(sheet, { cmPerUnit: 1 });
  assert.equal(plan.walls.length, 2);
  assert.ok(plan.walls.every(w => w.filled && Math.abs(w.thickness - 15) < 0.1));
});

test("room widths across opposing bands need two axes and believable wall thickness", () => {
  const texts = [], faces = [];
  for (let i = 0; i < 5; i++) {
    const x = 400 * i, width = 110 + 10 * i, height = 175;
    const vertical = i >= 3;
    texts.push({ x: x + 50, y: 60, width: 8, size: 3, angle: vertical ? Math.PI / 2 : 0, str: "-" + 2 * (vertical ? height : width) + "-" });
    for (const d of [0, 8]) {
      for (const u of [x - d, x + width + d]) faces.push(lineOf({ a: { x: u, y: 0 }, b: { x: u, y: height } }));
      for (const y of [-d, height + d]) faces.push(lineOf({ a: { x, y }, b: { x: x + width, y } }));
    }
  }
  assert.equal(bandLabelScale(texts, faces).cmPerUnit, 2);
  assert.equal(bandLabelScale(texts, faces.concat(faces)).cmPerUnit, 2, "every face painted twice");
  assert.equal(bandLabelScale(texts.map(t => ({ ...t, angle: 0 })), faces), null);
  assert.equal(bandLabelScale(texts.map(t => ({ ...t, str: String(Number(t.str.slice(1, -1)) / 4) })), faces), null);
});

test("hairline fills around an empty cabinet do not span two solid walls", () => {
  const black = [0, 0, 0];
  const paths = [
    rectangle(100, 100, 600, 20, black), rectangle(100, 400, 600, 20, black),
    rectangle(100, 120, 20, 280, black), rectangle(680, 120, 20, 280, black),
    rectangle(200, 120, 0.5, 280, black), rectangle(220, 120, 0.5, 280, black),
  ];
  const q = recognizeVectorPlan({ width: 800, height: 500, paths }, { cmPerUnit: 1 });
  assert.equal(q.walls.length, 4);
  assert.ok(q.walls.every(w => w.filled));
});

function swing(x, y, radius, leaf) {
  const points = [], curvedSeg = [];
  for (const side of [0, 1]) {
    for (let j = 0; j <= 8; j++) {
      const a = (side ? 8 - j : j) * Math.PI / 16;
      points.push({ x: x + (radius + side * 0.25) * Math.cos(a), y: y + (radius + side * 0.25) * Math.sin(a) });
      curvedSeg.push(j > 0);
    }
  }
  const paths = [{ fill: [0, 0, 0], subpaths: [{ points, curvedSeg, curved: true, closed: true }] }];
  if (leaf) paths.push(rectangle(x, y, radius, 0.5, [0, 0, 0]));
  return paths;
}

test("paired fill curves count once per hinge and need a radial door leaf", () => {
  const paths = [100, 300, 500].flatMap(x => swing(x, 200, 40, true));
  paths.push(...swing(100, 200, 40, true), ...swing(700, 200, 60, false));
  const p = { width: 800, height: 400, paths };
  const q = recognizeVectorPlan(p);
  assert.ok(Math.abs(q.cmPerUnit - 2) < 0.01);
  assert.equal(q.scale.support, 3);
  assert.equal(q.scale.leafWidthsCm.length, 3);
  assert.equal(recognizeVectorPlan(p, { cmPerUnit: 1 }).cmPerUnit, 1);
});

test("repeated white cutouts need matching outlines and narrow turning geometry", () => {
  const white = [255, 255, 255], black = [0, 0, 0];
  const paths = [];
  for (const y of [100, 400, 700]) {
    const points = [[0, 0], [240, 0], [240, 130], [330, 130], [330, 145], [225, 145], [225, 15], [0, 15]]
      .map(([x, dy]) => ({ x, y: y + dy }));
    paths.push({ fill: white, subpaths: [{ points }] }, { stroke: black, subpaths: [{ points }] });
  }
  const desk = rectangle(400, 50, 400, 30, white);
  const ok = lightWallFills([...paths, desk], 1000);
  assert.ok(ok(paths[0]));
  assert.ok(!ok(desk));
  assert.ok(!lightWallFills(paths.slice(0, 5), 1000)(paths[0]));
});

test("extra wide sliders require solid jambs and multiple glazing rails", () => {
  const black = [0, 0, 0];
  const pier = x => rectangle(x, 100, 100, 30, black);
  const rail = y => ({ stroke: black, lineWidth: 0.2, subpaths: [{ points: [{ x: 150, y }, { x: 550, y }] }] });
  const scan = rails => recognizeVectorPlan({ width: 800, height: 400, paths: [pier(50), pier(550), ...rails] }, { cmPerUnit: 1 });
  assert.equal(scan([rail(110)]).openings.length, 0);
  const q = scan([rail(110), rail(120)]);
  assert.equal(q.walls.length, 1);
  assert.equal(q.openings[0].type, "window");
  assert.equal(q.openings[0].width, 400);
});

test("a rare heavy facade edge bordering fill is a solid bay, lighter rails are its window", () => {
  const black = [0, 0, 0];
  const edge = (x, y, end, lineWidth) => ({ stroke: black, lineWidth, subpaths: [{ points: [{ x, y }, { x: end, y }] }] });
  const bay = width => {
    const paths = [
      edge(70, 100, 210, width), edge(70, 120, 210, 0.8), edge(50, 600, 700, 0.8),
      rectangle(50, 100, 20, 500, black), rectangle(50, 600, 650, 20, black),
      rectangle(680, 100, 20, 500, black), rectangle(210, 100, 20, 500, black),
      rectangle(70, 0, 140, 99.5, [180, 180, 180]),
    ];
    const q = recognizeVectorPlan({ paths, width: 800, height: 800 }, { cmPerUnit: 1 });
    assert.equal(q.walls.filter(w => Math.abs(w.a.y - 110) < 1 && Math.abs(w.b.y - 110) < 1).length, 1);
    return q.openings.map(o => [o.type, o.width]);
  };
  assert.deepEqual(bay(1), []);
  assert.deepEqual(bay(0.6), [["window", 140]]);
});

test("a short corner pier does not veto a detached filled wing", () => {
  const wall = (x, y, length, thickness) => ({ a: { x, y }, b: { x: x + length, y }, thickness, filled: true });
  const main = wall(0, 0, 1200, 20);
  const wing = wall(50, 350, 250, 20);
  const pier = wall(300, 350, 25, 45);
  const counter = wall(0, 550, 200, 55);
  assert.deepEqual(keepMainNetwork([main, wing, pier, counter], 1), [main, wing, pier]);
});

test("a slim fitting and its central bracket cannot borrow a pale wall edge", () => {
  const pale = [240, 240, 240], black = [0, 0, 0];
  const paths = [
    rectangle(100, 100, 600, 20, pale), rectangle(100, 120, 20, 500, pale),
    { stroke: black, lineWidth: 1, subpaths: [{ points: [{ x: 200, y: 125 }, { x: 400, y: 125 }] }] },
    rectangle(298, 121, 4, 3, black),
  ];
  const q = recognizeVectorPlan({ width: 1000, height: 800, paths }, { cmPerUnit: 1 });
  assert.equal(q.walls.length, 2);
  assert.ok(q.walls.every(w => Math.abs(w.thickness - 20) < 0.1));
});

test("a filled run can end at a swinging door without a second connected pier", () => {
  const main = { a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thickness: 22, filled: true };
  const run = { a: { x: 500, y: 400 }, b: { x: 700, y: 400 }, thickness: 20, filled: true };
  const swing = { center: { x: 420, y: 406 }, start: { x: 420, y: 486 }, end: { x: 500, y: 406 }, r: 80, sweep: Math.PI / 2 };
  const walls = [main, run];
  assert.deepEqual(keepMainNetwork(walls, 1), [main]);
  assert.deepEqual(keepMainNetwork(walls, 1, [swing]), walls);
  assert.deepEqual(keepMainNetwork(walls, 1, [{ ...swing, center: { x: 500, y: 326 }, start: { x: 580, y: 326 } }]), [main]);
  const hung = { ...swing, center: { x: 700, y: 406 }, start: { x: 700, y: 486 }, end: { x: 780, y: 406 } };
  assert.deepEqual(keepMainNetwork(walls, 1, [hung]), walls, "the leaf hangs from the wall itself");
});

test("a central opening does not erase ink on either jamb", () => {
  const face = lineOf({ a: { x: 0, y: 10 }, b: { x: 300, y: 10 } });
  const other = lineOf({ a: { x: 0, y: 30 }, b: { x: 300, y: 30 } });
  const ink = ({ x, y }) => (x < 50 || x > 250) && y >= 10 && y <= 30;
  assert.ok(!spanHasInk(face, other, 0, 300, ink));
  assert.ok(spanHasInk(face, other, 0, 50, ink));
  assert.ok(spanHasInk(face, other, 250, 300, ink));
  assert.ok(!spanHasInk(face, other, 50, 250, ink));
  assert.ok(!spanHasInk(face, other, 0, 50, ({ y }) => y < 20));
});

const shell = () => [rectangle(100, 100, 600, 20, ink), rectangle(100, 400, 600, 20, ink),
  ...[100, 680].map(x => rectangle(x, 120, 20, 280, ink))];
const read = (paths, texts = [], cmPerUnit = 1) => recognizeVectorPlan({ paths, texts, width: 1000, height: 1000 }, { cmPerUnit });

test("two outlined pens between opposing solid walls are a partition, free or short ones are not", () => {
  const pens = (top, h) => [200, 210].map(x => rectangle(x, top, 0.5, h, ink));
  assert.equal(read([...shell(), ...pens(120, 280)]).walls.length, 5);
  assert.equal(read([...shell(), ...pens(120, 200)]).walls.length, 4, "one end free");
  assert.equal(read([...shell(), ...pens(200, 60)]).walls.length, 4, "stands alone");
  // the same partition with a doorway in it: a lintel line closes each face
  const split = [...pens(120, 85), ...pens(285, 115), ...[205, 285].map(y => rectangle(200, y, 10.5, 0.5, ink))];
  const arc = { stroke: ink, lineWidth: 0.5, subpaths: [{ points: swing(200, 205, 80)[0].subpaths[0].points.slice(0, 9), curved: true }] };
  const plan = read([...shell(), ...split, arc]);
  assert.equal(plan.walls.length, 5);
  assert.equal(plan.openings.length, 1);
});

test("a thin solid piece between two crossing walls stays, a bracket on one wall goes", () => {
  const pair = [...shell(), rectangle(300, 120, 20, 280, ink)];
  const thin = plan => plan.walls.filter(w => w.thickness < 6).length;
  assert.equal(thin(read([...pair, rectangle(320, 250, 60, 5, ink), rectangle(380, 120, 20, 280, ink)])), 1);
  assert.equal(thin(read([...pair, rectangle(320, 250, 60, 5, ink)])), 0);
});

test("a wall tag printed on a pier does not erase it", () => {
  const paths = [...shell(), rectangle(250, 120, 10, 40, ink)];
  const tag = { x: 257, y: 152.5, str: "W-01", angle: -Math.PI / 2, width: 25, size: 8 };
  assert.equal(read(paths).walls.length, 5);
  assert.equal(read(paths, [tag]).walls.length, 5);
});

function framedSheet({ spans = [], open = false } = {}) {
  const paths = [rectangle(100, 100, 600, 20, ink), rectangle(100, 620, 600, 20, ink),
    ...[100, 680].map(x => rectangle(x, 120, 20, 500, ink))], texts = [];
  for (const [y, L, str] of spans) {
    paths.push({ stroke: ink, lineWidth: 0.3, subpaths: [{ points: [{ x: 100, y }, { x: 100 + L, y }] },
      ...[100, 100 + L].map(x => ({ points: [{ x: x - 3, y: y - 3 }, { x: x + 3, y: y + 3 }] }))] });
    texts.push({ str, angle: 0, x: 90 + L / 2, y: y - 2, width: 20, size: 8 });
  }
  for (let i = 0; i < 5; i++) {
    const x = 150 + 100 * i, y = 250, w = 60 + 5 * i;
    for (const dx of [-5, w]) paths.push(rectangle(x + dx, y, 5, 100, grey));
    paths.push(rectangle(x - 5, y - 5, w + 10, 5, grey));
    // an open frame leaks into the hall: only the faces beside its label measure it
    if (open) paths.push(rectangle(x + 20, y + 100, w - 15, 5, grey));
    else paths.push(rectangle(x - 5, y + 100, w + 10, 5, grey));
    texts.push({ x: x + 25, y: y + 50, width: 10, size: 5, str: String(i >= 3 ? 200 : 2 * w), angle: i >= 3 ? Math.PI / 2 : 0 });
  }
  return recognizeVectorPlan({ paths, texts, width: 1000, height: 1000 });
}

test("sizes on small frames never outvote dimension lines that measure exactly", () => {
  const plan = framedSheet({ spans: [[50, 609.6, "20'"], [700, 457.2, "15'"]] });
  assert.ok(Math.abs(plan.cmPerUnit - 1) < 0.01, String(plan.cmPerUnit));
  assert.equal(plan.walls.length, 4);
  // the same labels are the only evidence once the dimension lines are gone
  assert.ok(Math.abs(framedSheet().cmPerUnit - 2) < 0.05);
});

test("two exact matches among many bounded numbers are chance, not dimension lines", () => {
  const segments = [], texts = [];
  const dimension = (y, L, str) => {
    segments.push({ a: { x: 0, y }, b: { x: L, y } }, ...[0, L].map(x => ({ a: { x: x - 3, y: y - 3 }, b: { x: x + 3, y: y + 3 } })));
    texts.push({ str, angle: 0, x: L / 2 - 10, y: y - 2, width: 20, size: 8 });
  };
  dimension(0, 300, "300");
  dimension(60, 410, "410");
  const measured = () => dimensionScale(texts, segments.map(lineOf)).measured;
  assert.equal(measured(), true);
  [[170, 263], [220, 187], [350, 811], [130, 354]].forEach(([L, n], i) => dimension(120 + 60 * i, L, String(n)));
  assert.equal(measured(), false);
});

test("room widths between bands correct a weak, inexact dimension chain", () => {
  const plan = framedSheet({ open: true, spans: [[50, 609.6, "20'"], [700, 463, "15'"]] });
  assert.equal(plan.scale.source, "room-labels");
  assert.ok(Math.abs(plan.cmPerUnit - 2) < 0.05, String(plan.cmPerUnit));
});

test("disagreeing door swings lower the confidence of the scale", () => {
  const strokes = [100, 300, 500].map(x => ({ stroke: ink, lineWidth: 1,
    subpaths: [{ points: swing(x, 200, 80)[0].subpaths[0].points.slice(0, 9), curved: true }] }));
  const scaleOf = paths => recognizeVectorPlan({ paths, texts: [], width: 1000, height: 1000 }).scale;
  const alone = scaleOf(strokes), mixed = scaleOf(strokes.concat([100, 300, 500].flatMap(x => swing(x, 500, 40, true))));
  assert.equal(mixed.cmPerUnit, alone.cmPerUnit);
  assert.ok(mixed.confidence < alone.confidence);
});

const lettering = (count, degrees) => {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  return { width: 1000, height: 1000, paths: [{ fill: ink, subpaths: Array.from({ length: count }, (_, i) => {
    const u = Math.floor(i / 5) * 200 + i % 5 * 16;
    return { closed: true, points: [[0, 0], [5, 0], [5, 15], [13, 15], [13, 20], [0, 20]]
      .map(([x, y]) => ({ x: c * (x + u) - s * y, y: s * (x + u) + c * y })) };
  }) }] };
};

test("lettering is recognised at any angle, and in time that grows with its amount", () => {
  for (const degrees of [0, 32, 90]) assert.equal(collectSegments(lettering(5, degrees)).segments.length, 0, String(degrees));
  const cost = n => {
    const sheet = lettering(n, 0), runs = [];
    for (let i = 0; i < 3; i++) {
      const t = process.cpuUsage();
      collectSegments(sheet);
      runs.push(process.cpuUsage(t).user);
    }
    return Math.min(...runs);
  };
  // eight times the letters: a scan of every pair would cost sixty-four times
  assert.ok(cost(80000) < 32 * Math.max(cost(10000), 4000));
});
