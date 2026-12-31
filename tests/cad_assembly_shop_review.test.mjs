import test from 'node:test';
import assert from 'node:assert/strict';
import {firstInsertionContact, firstTravelContact, mateMotionGuides, trialGuidePose} from '../js/core/assembly_travel.js';
import {travelCollisionGeometry, travelSurfaceContact} from '../js/core/travel_collision_geometry.js';
import {topologyReference} from '../js/cad_mate_model.js';
import {solveAssemblyMates} from '../js/cad_mate_solver.js';
import {makeDimensionTolerance} from '../js/core/dimension_tolerance.js';
import {reviewDimensions, toleranceStack} from '../js/core/machining_review.js';
import {cabinetNicheSource, cabinetWidthBinding, previewCabinetWidth} from '../js/core/cabinet_width_binding.js';
import {parseCabinetDimension} from '../js/cabinet_units.js';
import {exportSpatialProject, importSpatialProject} from '../js/core/spatial_project.js';
import {cabinetPartIdentity, cabinetPanelLayoutIds, cabinetProductionParts} from '../js/cabinet_production_parts.js';
import {layoutCab, makeSpec} from '../js/cabinet.js';

const point = (x = 0, y = 0, z = 0) => ({x, y, z});
const near = (result, expected, margin = 1e-6) => assert.ok(Math.abs(result - expected) < margin, `${result} differs from ${expected}`);

test('jog derives a directed slider axis and enforces its existing mate limits on a trial pose', () => {
  const normal = point(1), origin = point();
  const plane = id => topologyReference(id, 'face', `${id}-plane`, {surface:'plane', origin, normal});
  const axis = id => topologyReference(id, 'axis', `${id}-axis`, {surface:'axis', origin, axis:normal});
  const assembly = {components:[{id:'base', grounded:true, transform:point()}, {id:'slide', transform:point(2)}],
    topologyMates:[{id:'bearing', type:'concentric', a:axis('base'), b:axis('slide')},
      {id:'stop', type:'limit', a:plane('base'), b:plane('slide'), aligned:true, min:1, max:4}]};
  assert.equal(solveAssemblyMates(assembly).ok, true);
  const guide = mateMotionGuides(assembly, 'slide').find(candidate => candidate.kind === 'linear');
  assert.equal(guide.id, 'stop');
  assert.deepEqual(guide.axis, normal);
  near(guide.min, -1); near(guide.max, 2);
  const end = trialGuidePose(assembly, 'slide', guide, 80);
  near(end.components[1].transform.x, 4);
  near(assembly.components[1].transform.x, 2);
  assert.deepEqual(mateMotionGuides(assembly, 'base'), []);
});

test('jog follows a hinge mate’s signed axis and clamps at the directed stop', () => {
  const axis = id => topologyReference(id, 'axis', `${id}-axis`, {surface:'axis', origin:point(), axis:point(0,0,1)});
  const plane = id => topologyReference(id, 'face', `${id}-plane`, {surface:'plane', origin:point(), normal:point(0,0,1)});
  const assembly = {components:[{id:'frame', grounded:true, transform:point()}, {id:'door', transform:point()}],
    topologyMates:[{id:'hinge',type:'concentric',a:axis('frame'),b:axis('door')},
      {id:'seat',type:'coincident',a:plane('frame'),b:plane('door'),aligned:true},
      {id:'swing',type:'rotationlimit',a:axis('frame'),b:axis('door'),angleMin:0,angleMax:75,reverse:true}]};
  assert.equal(solveAssemblyMates(assembly).ok, true);
  const guides = mateMotionGuides(assembly, 'door');
  assert.deepEqual(guides.map(guide => guide.id), ['swing']);
  near(guides[0].axis.z, -1);
  const revolved = trialGuidePose(assembly, 'door', guides[0], 110);
  near(revolved.components[1].transform.rz, -75);
  near(assembly.components[1].transform.rz, 0);
});

function bounds(id, x, y = 0, z = 0, size = 1) {
  return {id, bounds:{x0:x, x1:x + size, y0:y, y1:y + size, z0:z, z1:z + size}};
}

test('insertion finds the first thin blocker strictly between two clear poses', () => {
  const moving = [bounds('plug', 0)], obstacles = [bounds('later', 9), bounds('obstructing shelf', 3, 0, 0, .04)];
  const result = firstInsertionContact(moving, obstacles, point(12));
  assert.equal(result.b, 'obstructing shelf');
  near(result.fraction * 12, 2);
  near(result.bounds.x0, 3); near(result.bounds.x1, 3);
  assert.equal(firstInsertionContact(moving, [bounds('grazing', 3, 1)], point(12)), null);
  assert.equal(firstInsertionContact(moving, [bounds('touching behind', -1)], point(12)), null);
});

test('a continuous surface test distinguishes an open door frame from a thin stop inside it', () => {
  const placement = {origin:point(), x:point(1), y:point(0,1), z:point(0,0,1)};
  const board = (x0,x1,y0,y1,z0,z1) => ({kind:'box',x0,x1,y0,y1,z0,z1});
  const occurrence = (id, box, parts) => ({id, bounds:box, geometry:travelCollisionGeometry(parts, placement)});
  const movingBody = board(0,1,-.5,.5,-.5,.5);
  const moving = occurrence('insert', movingBody, [movingBody]);
  const frame = board(3,4,-2,2,-2,2);
  const jambs = [board(3,4,-2,-1,-2,2), board(3,4,1,2,-2,2), board(3,4,-1,1,1,2)];
  const options = {surfaceContact:travelSurfaceContact};
  const direction = point(10);
  assert.equal(firstInsertionContact([moving], [occurrence('open frame', frame, jambs)], direction, options), null);
  const filled = [...jambs, board(3.1,3.101,-.1,.1,-.1,.1)];
  const result = firstInsertionContact([moving], [occurrence('frame with stop', frame, filled)], direction, options);
  near(result.fraction * 10, 2.1);
  assert.equal(result.precision, 'solid-boxes');
  const rect = (lo, hi) => [{u:lo,v:lo},{u:hi,v:lo},{u:hi,v:hi},{u:lo,v:hi}];
  const extrudedFrame = {kind:'ext',axis:'x',from:3,to:4,pts:rect(-2,2),holes:[rect(-1,1)]};
  assert.equal(firstInsertionContact([moving], [occurrence('extruded frame', frame, [extrudedFrame])], direction, options), null);
  const widerBody = board(0,1,-1.5,1.5,-.5,.5);
  const junction = firstInsertionContact([occurrence('wide insert', widerBody, [widerBody])], [occurrence('extruded frame', frame, [extrudedFrame])], direction, options);
  near(junction.fraction * 10, 2);
  assert.equal(junction.precision, 'tessellated');
});

test('a baseline contact is eligible to collide again once it separates', () => {
  const poseAt = t => [bounds('door', 2 * Math.sin(t * Math.PI)), bounds('frame', 0)];
  const result = firstTravelContact(poseAt, 1, 120);
  assert.deepEqual([result.hit.a, result.hit.b], ['door', 'frame']);
  assert.equal(result.baselineOverlaps, 1);
  near(result.time, 5 / 6, 1e-5);
  assert.ok(result.safeTime < result.time);
});

test('a signed tolerance stack uses asymmetric deviations of real model dimensions', () => {
  const document = {sketches:[{id:'layout',constraints:[{id:'opening',type:'distance',value:1,
    tolerance:makeDimensionTolerance(.2, -.1)}, {id:'angle',type:'angle',value:90}]}],
    features:[{id:'plug',type:'extrude',params:{depth:.98},dimensionTolerances:{depth:makeDimensionTolerance(.3,-.05)}}]};
  const dimensions = reviewDimensions(document);
  assert.deepEqual(dimensions.map(dimension => dimension.id), ['sketch:layout:constraint:opening','feature:plug:depth']);
  const terms = dimensions.map((dimension, index) => ({nominal:dimension.nominal, ...dimension.tolerance, sign:index ? -1 : 1}));
  const result = toleranceStack(terms);
  near(result.nominal * 10, .2);
  near(result.min * 10, -.2);
  near(result.max * 10, .45);
  assert.equal(result.status, 'at-risk');
  assert.equal(toleranceStack(terms, .05).status, 'impossible');
});

test('a tolerance chain reads native hole units and omits through depths and suppressed dimensions', () => {
  const constraints = [{id:'hidden',type:'distance',value:10,suppressed:true}];
  const document = {sketches:[{id:'sketch',constraints}],features:[
    {id:'blind',type:'hole',params:{diameterMm:8,depthMm:25,endCondition:'blind'}},
    {id:'through',type:'hole',params:{diameterMm:6,depth:12,endCondition:'through-all'}}]};
  assert.deepEqual(reviewDimensions(document).map(item=>[item.id,item.nominal]), [
    ['feature:blind:depth',2.5], ['feature:blind:diameter',.8], ['feature:through:diameter',.6]
  ]);
});

test('a named width binding previews changed and missing wall sources in canonical lengths', () => {
  const cabinet = {w:98, d:30, h:80};
  const binding = cabinetWidthBinding('Wall minus clearance', {kind:'wall',id:7}, parseCabinetDimension('20 mm','in'));
  assert.equal(binding.clearanceCm, 2);
  binding.appliedSourceCm = 100;
  const preview = previewCabinetWidth(binding, cabinet, [{id:7,lengthCm:120}]);
  assert.deepEqual(preview, {status:'source-changed',width:118,measurement:120,previous:100});
  assert.equal(cabinet.w, 98);
  assert.equal(previewCabinetWidth(binding, cabinet, []).status, 'missing-source');
  const wall = {id:7, lengthCm:120, a:{x:0,z:0}, b:{x:120,z:0}, t:10};
  const niche = cabinetWidthBinding('Niche minus clearance', cabinetNicheSource(wall, {x:80,z:18}), 2);
  const gap = previewCabinetWidth(niche, cabinet, [wall]);
  assert.ok(gap.width > 110 && gap.width <= 118);
  const project = exportSpatialProject({items:[{...cabinet, id:1, cabinetWidthBinding:binding}]});
  const restored = {};
  importSpatialProject(restored, JSON.parse(JSON.stringify(project)));
  assert.deepEqual(restored.items[0].cabinetWidthBinding, binding);
});

test('equal boards have separate identities resolved from the same layout in each view', () => {
  const item = {id:'unit-A', type:'cabsys', w:120, h:220, d:60};
  item.cab = makeSpec('wardrobe_simple', item.w, item.h, item.d);
  const layout = layoutCab(item), ids = cabinetPanelLayoutIds(layout);
  const parts = cabinetProductionParts([item]).parts;
  assert.ok(parts.length > 2);
  assert.equal(new Set(parts.map(part => part.id)).size, parts.length);
  assert.ok(parts.every(part => ids.includes(part.partId) && cabinetPartIdentity(item.id, part.partId) === part.id));
  const repeated = parts.find((part,i) => parts.slice(i+1).some(other => other.role === part.role && JSON.stringify(other.finished) === JSON.stringify(part.finished)));
  assert.ok(repeated, 'fixture should contain at least two identically sized boards');
  const resized = {...item, h:item.h + .5, cab:structuredClone(item.cab)};
  assert.ok(cabinetProductionParts([resized]).parts.some(part => part.id === repeated.id));
});
