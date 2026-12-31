import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSpec} from '../js/cabinet.js';
import {createCabinetProductionJob,cabinetProductionStaleness} from '../js/cabinet_production_workflow.js';
import {createCabinetReviewPackage,validateCabinetReviewPackage} from '../js/cabinet_review_package.js';
import {rebuildItem} from '../js/core/project.js';
import {FURN} from '../js/furniture_models.js';
import {createCabinetInspectionPlan,addCabinetInspectionCharacteristic,recordCabinetInspection,validateCabinetInspectionPlan,importCabinetInspectionPlan,cabinetInspectionReport,cabinetInspectionHTML,cabinetInspectionCSV} from '../js/cabinet_inspection.js';
function fixture(){const items=[{id:'inspection-cab',type:'cabsys',w:80,h:160,d:60,cab:makeSpec('w_classic',80,160,60)}],job=createCabinetProductionJob(items),part=job.manifest.parts.find(p=>p.finished);const characteristic={id:'length-check',partId:part.id,basis:'finished',dimension:'length',minusMm:0.5,plusMm:0.3};return {items,job,part,characteristic,plan:createCabinetInspectionPlan(job,{characteristics:[characteristic]})};}
const measurement=(plan,overrides={})=>({characteristicId:'length-check',measuredMm:plan.characteristics[0].nominalMm,instrumentId:'Caliper-1',calibrationReference:'Cert-123',operator:'Operator',timestamp:'2026-09-22T10:00:00.000Z',note:'Checked',...overrides});
test('building only one item in a multi-cabinet job leaves the other unbound',()=>{
 const items=['a','b'].map(id=>({id,type:'cabsys',w:60,h:80,d:60,cab:makeSpec('k_base',60,80,60)}));
 const job=createCabinetProductionJob(items);
 rebuildItem({items},items[1],FURN.cabsys);
 assert.equal(cabinetProductionStaleness(job,items).stale,false);
 assert.equal(items[0].definitionId,undefined);
});
test('a cabinet with only some sizes set stays valid after its first build',()=>{
 for(const parameterOverrides of [{width:80},{}]){
  const items=[{id:'partly-set',type:'cabsys',w:80,h:160,d:60,cab:makeSpec('w_classic',80,160,60),parameterOverrides}],job=createCabinetProductionJob(items);
  rebuildItem({items},items[0],FURN.cabsys);
  assert.equal(cabinetProductionStaleness(job,items).stale,false);
  assert.equal(cabinetProductionStaleness(job,[{...items[0],parameterOverrides:{...items[0].parameterOverrides,width:81}}]).stale,true);
 }
});
test('first furniture build between snapshot and inspection still permits the measured package',()=>{
 const item={id:'inspection-package',type:'cabsys',x:0,z:0,w:60,h:80,d:60,cab:makeSpec('k_base',60,80,60)};
 const items=[item],job=createCabinetProductionJob(items),part=job.manifest.parts.find(p=>p.finished&&p.geometry==='rectangle');
 assert.equal(item.definitionId,undefined);
 rebuildItem({items},item,FURN.cabsys);
 assert.equal(item.definitionId,'cabinet:inspection-package');
 const before=structuredClone(item);
 const state=cabinetProductionStaleness(job,items);
 assert.equal(state.stale,false);
 assert.equal(state.currentRevision,job.revision);
 const plan=createCabinetInspectionPlan(job,{characteristics:[{id:'length-check',partId:part.id,basis:'finished',dimension:'length',minusMm:0.25,plusMm:0.25}]});
 const inspectionPlan=recordCabinetInspection(plan,job,items,measurement(plan));
 const result=createCabinetReviewPackage(job,items,{inspectionPlan});
 assert.equal(result.inspection.status,'pass');
 assert.equal(result.files.length,15);
 assert.equal(validateCabinetReviewPackage(result).valid,true);
 assert.deepEqual(item,before);
 for(const change of [i=>i.w+=0.000001,i=>i.configuration.doorCount++,i=>i.parameterOverrides.width++,i=>i.definitionId='different',i=>i.cab.panel+=0.01]){
  const edited=structuredClone(item);
  change(edited);
  assert.equal(cabinetProductionStaleness(job,[edited]).stale,true);
  assert.throws(()=>createCabinetReviewPackage(job,[edited],{inspectionPlan}),/revision/);
 }
});
test('explicit nominal and tolerances yield not-measured, inclusive pass and fail without certification',()=>{const {items,job,plan}=fixture();assert.equal(cabinetInspectionReport(plan,job,items).status,'not-measured');assert.throws(()=>plan.characteristics.push({}),TypeError);const pass=recordCabinetInspection(plan,job,items,measurement(plan,{measuredMm:plan.characteristics[0].nominalMm+0.3}));assert.equal(cabinetInspectionReport(pass,job,items).status,'pass');const fail=recordCabinetInspection(pass,job,items,measurement(plan,{measuredMm:plan.characteristics[0].nominalMm-0.6,timestamp:'2026-09-22T10:01:00Z'}));const report=cabinetInspectionReport(fail,job,items);assert.equal(report.status,'fail');assert.equal(report.certified,false);assert.equal(report.history.length,2);assert.equal(pass.records.length,1);});
test('unknown basis, duplicate characteristics and invalid tolerances are rejected',()=>{const {job,characteristic}=fixture();for(const change of [{basis:'rough'},{partId:'missing'},{minusMm:-1},{plusMm:NaN},{plusMm:undefined}])assert.throws(()=>createCabinetInspectionPlan(job,{characteristics:[{...characteristic,...change}]}));assert.throws(()=>createCabinetInspectionPlan(job,{characteristics:[characteristic,{...characteristic,id:'other'}]}),/Duplicate/);});
test('measurements require current live revision and complete instrument evidence',()=>{const {items,job,plan}=fixture();for(const change of [{measuredMm:0},{measuredMm:Infinity},{instrumentId:''},{calibrationReference:''},{operator:''},{timestamp:'2026-02-31T10:00:00Z'},{characteristicId:'unknown'}])assert.throws(()=>recordCabinetInspection(plan,job,items,measurement(plan,change)));const measured=recordCabinetInspection(plan,job,items,measurement(plan));items[0].h+=10;assert.throws(()=>recordCabinetInspection(measured,job,items,measurement(plan)),/stale/);const report=cabinetInspectionReport(measured,job,items);assert.equal(report.status,'stale');assert.equal(report.characteristics[0].status,'stale');});
test('appending a characteristic retains bound history; tampered tolerances or nominal invalidate import',()=>{const {items,job,plan,characteristic}=fixture(),measured=recordCabinetInspection(plan,job,items,measurement(plan)),extended=addCabinetInspectionCharacteristic(measured,job,{...characteristic,id:'width-check',dimension:'width'});assert.equal(extended.records.length,1);assert.equal(cabinetInspectionReport(extended,job,items).status,'not-measured');const imported=importCabinetInspectionPlan(JSON.stringify(extended),job,items);assert.equal(imported.records[0].imported,true);assert.equal(validateCabinetInspectionPlan(imported,job,items).valid,true);for(const key of ['nominalMm','plusMm']){const altered=JSON.parse(JSON.stringify(extended));altered.characteristics[0][key]+=1;assert.throws(()=>importCabinetInspectionPlan(altered,job,items),/binding/);}});
test('remeasurements keep ordered history and HTML/CSV escape operator supplied text',()=>{const {items,job,plan}=fixture(),first=recordCabinetInspection(plan,job,items,measurement(plan,{operator:'=SUM(1,2)<script>',note:'<img src=x>'}));assert.throws(()=>recordCabinetInspection(first,job,items,measurement(plan,{timestamp:'2026-09-22T09:00:00Z'})),/precede/);const html=cabinetInspectionHTML(first,job,items),csv=cabinetInspectionCSV(first,job,items);assert.ok(!html.includes('<img src=x>'));assert.ok(html.includes('&lt;img'));assert.ok(csv.includes("'=SUM"));assert.ok(html.includes('NOT CERTIFICATION'));assert.ok(csv.includes('OPERATOR REVIEW ONLY'));});
test('decimal limits absorb binary noise without rounding authored tolerances',()=>{const items=[{id:'decimal',type:'cabsys',w:80.123,h:160.123,d:60,cab:makeSpec('w_classic',80.123,160.123,60)}],job=createCabinetProductionJob(items),part=job.manifest.parts.find(p=>p.finished&&p.finished.length%1!==0);assert.ok(part);const plan=createCabinetInspectionPlan(job,{characteristics:[{id:'length-check',partId:part.id,basis:'finished',dimension:'length',minusMm:0.123456789,plusMm:0.234567891}]});for(const measuredMm of [Number((part.finished.length+0.234567891).toFixed(9)),Number((part.finished.length-0.123456789).toFixed(9))])assert.equal(cabinetInspectionReport(recordCabinetInspection(plan,job,items,measurement(plan,{measuredMm})),job,items).status,'pass');const over=recordCabinetInspection(plan,job,items,measurement(plan,{measuredMm:part.finished.length+0.234567891+1e-7}));assert.equal(cabinetInspectionReport(over,job,items).status,'fail');assert.equal(plan.characteristics[0].plusMm,0.234567891);});
test('malformed imported content reports stale without rendering a pass',()=>{const {job,items,plan}=fixture(),invalid=JSON.parse(JSON.stringify(plan));invalid.characteristics=[null];invalid.records=[null];assert.equal(cabinetInspectionReport(invalid,job,items).status,'stale');assert.ok(cabinetInspectionHTML(invalid,job,items).includes('Status stale'));});
