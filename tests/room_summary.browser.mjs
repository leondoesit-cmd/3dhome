import test from 'node:test';
import assert from 'node:assert/strict';
import {openPage,findChrome} from '../tools/browser_harness.mjs';
import {useCentimetres} from './helpers/planner_units.mjs';
const opts=await findChrome()?{}:{skip:'no Chrome'};
test('room labels use the room domain when the plan uses a different unit',opts,async()=>{
 const page=await openPage({width:390,height:844,mobile:true,touch:true,lang:'en'});
 try{
  const result=await page.eval(async()=>{
   const {saveUnitSettings}=await import('/js/unit_settings.js');
   const {S}=await import('/js/state.js'),{detectRooms}=await import('/js/geometry.js');
   const {armRoomStamp,updateRoomGhost,commitRoomStamp}=await import('/js/interaction.js');
   const {select}=await import('/js/ui_props.js'),{openPlanningGuide,renderPlanningGuide}=await import('/js/ui_planning_guide.js');
   document.querySelector('[data-start="recreate"]').click();for(let i=0;i<200&&!S.workspace?.guidance?.intention;i++)await new Promise(r=>setTimeout(r,30));await new Promise(r=>setTimeout(r,60));
   saveUnitSettings({preset:'metric_mm',overrides:{rooms:{unit:'m'},plan:{unit:'mm'}}});
   armRoomStamp('bedroom');updateRoomGhost(0,0);commitRoomStamp();select({kind:'room',ref:detectRooms()[0].key});openPlanningGuide();renderPlanningGuide();
   return ['width','depth'].map(key=>{const input=document.querySelector('[data-guide-field="guide_resize_'+key+'"]');return {label:input.parentElement.firstElementChild.textContent,value:Number(input.value)};});
  });
  assert.deepEqual(result,[{label:'Interior width (m)',value:3.6},{label:'Interior depth (m)',value:3.1}]);
 }finally{await page.close();}
});
for(const lang of ['en','he'])test('selected room details are undoable and fit the mobile guide in '+lang,opts,async()=>{
 const page=await openPage({width:390,height:844,mobile:true,touch:true,lang});
 try{
 await useCentimetres(page);
 const r=await page.eval(async()=>{
  const {S}=await import('/js/state.js');
  const {editPlanningGuide,editRoomDetails,openPlanningGuide,renderPlanningGuide}=await import('/js/ui_planning_guide.js');
  const {armRoomStamp,updateRoomGhost,commitRoomStamp}=await import('/js/interaction.js');
  const {undo,redo}=await import('/js/history.js');
  const {detectRooms}=await import('/js/geometry.js');
  const {select}=await import('/js/ui_props.js');
  document.querySelector('[data-start="recreate"]').click();for(let i=0;i<200&&!S.workspace?.guidance?.intention;i++)await new Promise(r=>setTimeout(r,30));await new Promise(r=>setTimeout(r,60));
  editPlanningGuide({action:'add',id:'r',name:'Bedroom',type:'bedroom'});
  armRoomStamp('bedroom',{checklistId:'r'});updateRoomGhost(0,0);commitRoomStamp();
  const room=detectRooms()[0];select({kind:'room',ref:room.key});openPlanningGuide();renderPlanningGuide();
  const panel=document.querySelector('[data-guide-section="selected-room"]');
  const autoOpen=panel.open;
  const name=panel.querySelector('[data-guide-field="guide_name"]');name.focus();name.value='Quiet room';name.dispatchEvent(new Event('change',{bubbles:true}));
  const nameFocused=document.activeElement.value==='Quiet room';
  const assigned=S.workspace.guidance.rooms[0].name;
  const result=editRoomDetails({roomKey:room.key,floor:'tiles',wall:0x112233});
  undo();const undone=S.roomMeta[room.key].wall!==0x112233;redo();
  select({kind:'room',ref:room.key});openPlanningGuide();renderPlanningGuide();
  document.querySelector('[data-guide-section="selected-room-details"]').open=true;
  await new Promise(requestAnimationFrame);
  const host=document.querySelector('[data-guide-section="selected-room"]');
  const controls=[...host.querySelectorAll('input,select,button')].filter(n=>n.getBoundingClientRect().width).map(n=>{const b=n.getBoundingClientRect();return [b.x,b.right];});
  const text=host.textContent;
  const areaText=host.querySelector('[data-guide-area="room"]').textContent;
  const floorAreaText=document.querySelector('[data-guide-area="floor"]').textContent;
  host.querySelector('[data-guide-action="guide_add_window"]').click();
  return {autoOpen,nameFocused,assigned,result,undone,redone:S.roomMeta[room.key].wall===0x112233,tool:S.tool,text,areaText,floorAreaText,controls,overflow:document.documentElement.scrollWidth>390};
 });
 for(const key of ['autoOpen','nameFocused','undone','redone'])assert.equal(r[key],true,key);
 assert.equal(r.assigned,'Quiet room');assert.equal(r.result.ok,true);assert.equal(r.tool,'window');
 assert.ok(r.areaText.includes('11.16'),r.areaText);assert.ok(r.floorAreaText.includes('11.16'),r.floorAreaText);
 assert.equal(r.overflow,false);assert.ok(r.text.includes('360'));for(const [x,right]of r.controls)assert.ok(x>=-1&&right<=391,JSON.stringify(r.controls));
 }finally{await page.close();}
});
test('room display units convert exact entry without changing the grid or capture geometry',opts,async()=>{
 const page=await openPage({width:390,height:844,mobile:true,touch:true});try{
 const r=await page.eval(async()=>{
  const {S}=await import('/js/state.js');const {detectRooms}=await import('/js/geometry.js');const {roomMeasurements}=await import('/js/room_summary.js');
  const {armRoomStamp,updateRoomGhost,commitRoomStamp}=await import('/js/interaction.js');const {select}=await import('/js/ui_props.js');const {undo}=await import('/js/history.js');
  const {openPlanningGuide,renderPlanningGuide}=await import('/js/ui_planning_guide.js');
  const {getDomainUnit}=await import('/js/unit_settings.js');
  const {t}=await import('/js/i18n.js');
  document.querySelector('[data-start="recreate"]').click();for(let i=0;i<200&&!S.workspace?.guidance?.intention;i++)await new Promise(r=>setTimeout(r,30));await new Promise(r=>setTimeout(r,60));armRoomStamp('bedroom');updateRoomGhost(0,0);commitRoomStamp();const room=detectRooms()[0];select({kind:'room',ref:room.key});
  const before=JSON.stringify([S.nodes,S.walls,S.snapGrid]);
  window.dispatchEvent(new CustomEvent('unit-open-settings'));
  const rows=[...document.querySelectorAll('.settings-units-pane .unit-table-row')];
  const rooms=rows.find(row=>row.querySelector('strong')?.textContent===t('unit_domain_rooms'));
  const units=rooms.querySelector('.col-unit select');
  units.value='m';units.dispatchEvent(new Event('change',{bubbles:true}));
  document.querySelector('.settings-modal .modal-close-x').click();
  openPlanningGuide();renderPlanningGuide();
  const pure=before===JSON.stringify([S.nodes,S.walls,S.snapGrid]),input=document.querySelector('[data-guide-field="guide_resize_width"]'),shown=Number(input.value);
  input.value='3.4125';document.querySelector('[data-guide-action="guide_resize_apply"]').click();[...document.querySelectorAll('#roomResizePreview[open] button')].at(-1)?.click();const width=roomMeasurements(S,detectRooms()[0]).interior.width;undo();
  return {pure,shown,width,restored:roomMeasurements(S,detectRooms()[0]).interior.width,unit:getDomainUnit('rooms')};
 });assert.deepEqual(r,{pure:true,shown:3.6,width:341.25,restored:360,unit:'m'});
 }finally{await page.close();}
});

test('plan dimensions draw the overall and chain witnesses from a curved facade',opts,async()=>{
 const page=await openPage({width:1100,height:800,lang:'en'});
 try{
  await useCentimetres(page);
  const result=await page.eval(async()=>{
   const {S}=await import('/js/state.js'),{render2DNow,pc}=await import('/js/plan2d.js');
   const {sx,sz}=await import('/js/plan_view.js'),{fmtLen}=await import('/js/display_units.js');
   document.querySelector('[data-start="recreate"]').click();for(let i=0;i<200&&!S.workspace?.guidance?.intention;i++)await new Promise(r=>setTimeout(r,30));await new Promise(r=>setTimeout(r,60));
   const center={x:180,z:0};
   const at=deg=>({x:center.x+100*Math.cos(deg*Math.PI/180),z:100*Math.sin(deg*Math.PI/180)});
   S.nodes=[at(-157),at(-37),{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}];
   S.walls=[[2,3],[3,4],[4,5],[5,2]].map(([a,b],i)=>({id:i+2,a,b,thickness:10,height:270}));
   S.walls.push({id:1,a:0,b:1,thickness:22,height:270,datum:'side-b',geometry:{type:'arc',center,sweep:2*Math.PI/3}});
   S.SC=1;S.OX=240;S.OY=240;S.showDims=true;
   const moveTo=pc.moveTo,lineTo=pc.lineTo,fillText=pc.fillText;
   const strokes=[],labels=[];
   let start;
   pc.moveTo=function(x,z){start=[x,z];return moveTo.call(this,x,z);};
   pc.lineTo=function(x,z){if(start)strokes.push([start,[x,z]]);start=null;return lineTo.call(this,x,z);};
   pc.fillText=function(label,...args){labels.push(label);return fillText.call(this,label,...args);};
   try{render2DNow();}finally{Object.assign(pc,{moveTo,lineTo,fillText});}
   const near=(a,b)=>Math.abs(a-b)<1e-6;
   const witness=x=>strokes.some(([a,b])=>near(a[0],sx(180))&&near(a[1],sz(-122))&&near(b[0],x)&&near(b[1],sz(-122)));
   return {overall:witness(sx(-5)-51),chain:witness(sx(-5)-22),label:labels.includes(fmtLen(427,{domain:'plan',suffix:false}))};
  });
  assert.deepEqual(result,{overall:true,chain:true,label:true});
 }finally{await page.close();}
});
