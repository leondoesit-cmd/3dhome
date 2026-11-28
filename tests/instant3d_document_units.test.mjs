import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHandleDrag, dragStepFor, dragStepText, instant3dDisplayValue, instant3dModelValue,
  instant3dValueLabel, sidewaysPixels, snapInstant3dParameter,
} from '../js/modeler_instant3d.js';
import {featureControlValue} from '../js/modeler_feature_form.js';

const [
  instant3dAuthoringStateSource,
  syncFeatureFormValueSource,
  instant3dValueChipSource,
  beginInstant3dDragSource,
  syncInstant3dValueSource,
] = modelerFunctionTexts([
  "instant3dAuthoringState",
  "syncFeatureFormValue",
  "instant3dValueChip",
  "beginInstant3dDrag",
  "syncInstant3dValue",
]);
for(const [unit,display] of [['mm',6],['cm',.6],['in',.6/2.54]])test('Instant3D depth display and model roundtrip in '+unit,()=>{
  assert.ok(Math.abs(instant3dDisplayValue(.6,'depth',unit)-display)<1e-12);
  assert.ok(Math.abs(instant3dModelValue(display,'depth',unit)-.6)<1e-12);
  assert.equal(instant3dDisplayValue(45,'angle',unit),45);assert.equal(instant3dModelValue(45,'angle',unit),45);
});
test('actual chip typing and handle drag publish document values to the numeric feature form exactly once',()=>{
  const params = { depth: .6, direction: 'forward' };
  const pose = { key: 'depth', direction: { x: 0, y: 1, z: 0 } };
  const E = { _instant3dPose: pose, authoring: { featureType: 'extrude', featurePreviewState: { params } } };
  const direction = { value: params.direction }, updates = [];
  const field = { type: 'number', unit: 'length', inputUnit: 'mm' };
  const input = Object.assign(new EventTarget(), { type: 'text', value: '' });
  input.addEventListener('input', () => {
    params.depth = featureControlValue({ field, input });
    params.direction = direction.value;
    updates.push({ display: input.value, depth: params.depth, direction: params.direction });
  });
  const chip = Object.assign(new EventTarget(), { validity: { valid: true } });
  let mountedChip = null;
  const wrap = { querySelector: () => mountedChip, appendChild(node) { mountedChip = node; } };
  const view = { rr: { domElement: { parentElement: wrap, style: {} } } };
  const window = new EventTarget();
  const bindings = {
    E, Event, window, document: { activeElement: null }, el: () => chip,
    instant3dFormControl: key => ({ depth: input, direction })[key],
    modelLengthUnit: () => 'mm', fullRoundActive: () => false, activeFilletParams: () => null,
    hitInstant3d: () => pose, screenDeltaToWorld: () => ({ x: 0, y: -1.5, z: 0 }),
    arrowScreenDirection: () => ({ x: 0, y: -1 }),
    syncInstant3dStepLabel: () => {}, hideInstant3dStepLabel: () => {},
    instant3dDisplayValue, instant3dModelValue, applyHandleDrag,
    dragStepFor, dragStepText, sidewaysPixels, snapInstant3dParameter,
  };
  const functions = ['instant3dAuthoringState', 'syncFeatureFormValue', 'instant3dValueChip', 'beginInstant3dDrag'];
  const { syncFeatureFormValue, instant3dValueChip, beginInstant3dDrag } = new Function(
    ...Object.keys(bindings),
    [instant3dAuthoringStateSource, syncFeatureFormValueSource, instant3dValueChipSource, beginInstant3dDragSource].join('\n') + '\nreturn {' + functions.join(', ') + '};',
  )(...Object.values(bindings));
  const expectUpdate = (count, display, depth, direction) => {
    assert.equal(updates.length, count);
    assert.equal(updates.at(-1).display, display);
    assert.ok(Math.abs(updates.at(-1).depth - depth) < 1e-12);
    assert.equal(updates.at(-1).direction, direction);
  };

  syncFeatureFormValue('depth', .6);
  expectUpdate(1, '6', .6, 'forward');
  assert.equal(instant3dValueChip(view), chip);
  chip.valueAsNumber = 6;
  chip.dispatchEvent(new Event('input'));
  expectUpdate(2, '6', .6, 'forward');
  chip.valueAsNumber = 10.414123;
  chip.dispatchEvent(new Event('input'));
  expectUpdate(3, '10.414123', 1.0414123, 'forward');

  assert.equal(beginInstant3dDrag({ clientX: 0, clientY: 0, preventDefault() {} }, view), true);
  window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 0, clientY: 15 }));
  window.dispatchEvent(new Event('pointerup'));
  expectUpdate(4, '4.585877', .4585877, 'reverse');
});
test('actual chip renderer shows6mm for0.6cm, clean caption and matching bounds while preserving focused text',()=>{
  const chip={value:'0.6',style:{},attributes:{},setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k];}};
  const pose={key:'depth',value:.6,direction:{x:0,y:1,z:0},origin:{x:0,y:0,z:0}},E={_instant3dPose:pose};
  const document={activeElement:null},control={min:'0.00001',max:'',dataset:{parameterLabel:'Depth'}};
  function vector(){return {x:0,y:0,z:0,set(){return this;},length(){return 1;},normalize(){return this;},addScaledVector(){return this;},project(){return this;}};}
  const sync=new Function('E','document','syncFilletEndpoints','instant3dValueChip','instant3dAuthoringState','instantScratch','modelLengthUnit','instant3dFormControl','instant3dDisplayValue','instant3dValueLabel','featureTypeLabel',syncInstant3dValueSource+';return syncInstant3dValue;')(E,document,()=>{},()=>chip,()=>({type:'extrude'}),()=>({dir:vector(),anchor:vector()}),()=> 'mm',()=>control,instant3dDisplayValue,instant3dValueLabel,()=> 'Extrude / Boss');
  const view={cam:{updateMatrixWorld(){}},rr:{domElement:{offsetLeft:0,offsetTop:0,clientWidth:100,clientHeight:100}}};
  sync(view);assert.equal(chip.value,'6');assert.equal(chip.attributes['aria-label'],'Extrude / Boss · Depth (mm)');assert.equal(chip.min,control.min);
  document.activeElement=chip;chip.value='6.123456789';sync(view);assert.equal(chip.value,'6.123456789');
});
