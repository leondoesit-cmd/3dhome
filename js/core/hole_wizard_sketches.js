import { cloneDomain, domainId } from './schema.js';
import { cylindricalHolePlacement } from './cylindrical_hole_placement.js';
import { normalizeHoleWizard } from '../cad_hole_wizard.js';
import {
  POSITION, PROFILE, PROFILE_RELATIONS, profileDimension, requireSketch, solveHoleWizardSketch,
} from "./hole_wizard_sketch_solver.js";
export { isHoleWizardSketch, solveHoleWizardSketch } from "./hole_wizard_sketch_solver.js";

export function createHoleWizardSketchPair(params,document,options={}) {
  const positionId=options.positionId || domainId('sketch3d'),profileId=options.profileId || domainId('holeprofile');
  const normalized=normalizeHoleWizard(params);
  if(normalized.holeType!=='counterbore' || normalized.endCondition!=='through-all')throw new Error('Separate sketches support through-all counterbores only');
  const source=cloneDomain(params.cylindricalSource),branch=params.cylinderConstraintBranch || 'positive-z';
  const graph=cylindricalHolePlacement({...params,cylinderPlacementMethod:'constraints'},document).positionGraph;
  const roleId=role=>positionId+':'+role;
  const support=source?.faceReference?{...cloneDomain(source.faceReference),type:'topology-reference',ownerFeatureId:source.featureId}:undefined;
  const position={id:positionId,name:'3D hole position',kind:POSITION,sketchSchemaVersion:1,units:'cm',frameSpace:'world-3d',referenceId:support?.persistentId || 'plane:top',support,
    source,topDistance:Number(params.cylinderTopDistance),branch,
    points:Object.entries(graph.points).map(([role,point])=>({id:roleId(role),role,...point})),
    entities:[{id:positionId+':construction',type:'line',a:roleId('A'),b:roleId('B'),construction:true},{id:positionId+':point',type:'point',p:roleId('P')}],
    constraints:graph.relations.map(r=>({...r,id:positionId+':'+r.id,points:r.points.map(roleId)})),dimensions:[]};
  const profile={id:profileId,name:'Counterbore profile',kind:PROFILE,sketchSchemaVersion:1,units:'cm',frameSpace:'local',plane:'front',referenceId:'plane:front',
    positionSketchId:positionId,source:cloneDomain(source),params:{...cloneDomain(params),holeType:'counterbore',endCondition:'through-all'},
    points:Array.from({length:6},(_,i)=>({id:profileId+':p'+i,x:0,y:0})),entities:[],
    constraints:PROFILE_RELATIONS.map(type=>({id:profileId+':'+type,type,enabled:true})),
    dimensions:['diameter','cboreDiameter','cboreDepth'].map(name=>({id:profileId+':'+name,name,value:normalized[name],driving:true}))};
  profile.entities=profile.points.map((point,i)=>({id:profileId+':line'+i,type:'line',a:point.id,b:profile.points[(i+1)%6].id}));
  const temporary={...document,sketches:[...(document.sketches || []),position,profile]};
  const run=solveHoleWizardSketch(profile,temporary);if(!run.ok)throw new Error(run.error || 'Hole Wizard sketches are not fully defined');
  return {position,profile,params:{...cloneDomain(params),positionSketchId:positionId,holeProfileSketchId:profileId,sketchId:profileId}};
}
export function resolveHoleWizardInputs(featureOrParams,document) {
  const params=featureOrParams?.type==='hole'?featureOrParams.params:featureOrParams;
  if(!params?.positionSketchId && !params?.holeProfileSketchId)return {params:cloneDomain(params || {}),placement:params?.cylindricalSource?cylindricalHolePlacement(params,document):null};
  if(!params.positionSketchId || !params.holeProfileSketchId)throw new Error('Hole Wizard requires both saved position and profile sketches');
  const position=document?.sketches?.find(s=>s.id===params.positionSketchId),profile=document?.sketches?.find(s=>s.id===params.holeProfileSketchId);
  requireSketch(position,POSITION);requireSketch(profile,PROFILE);
  if(profile.positionSketchId!==position.id || profile.source?.featureId!==position.source?.featureId || profile.source?.circleId!==position.source?.circleId)throw new Error('Hole Wizard sketches have mismatched source dependencies');
  const run=solveHoleWizardSketch(profile,document);if(!run.ok)throw new Error(run.error || 'Hole Wizard sketches are '+run.status);
  const resolved={...cloneDomain(params),...cloneDomain(profile.params),sketchId:profile.id,positionSketchId:position.id,holeProfileSketchId:profile.id,
    cylindricalSource:cloneDomain(position.source),cylinderPlacementMethod:'constraints',cylinderConstraintBranch:position.branch,cylinderTopDistance:position.topDistance,
    cylinderOnSurface:true,cylinderAlongZ:true,cylinderAlongY:true};
  for(const name of ['diameter','cboreDiameter','cboreDepth']){
    let value=profileDimension(profile,name).value;
    if(name==='cboreDepth' && resolved.headClearanceEnabled){value-=normalizeHoleWizard(resolved).headClearance;if(!(value>0))throw new Error('Counterbore profile depth must exceed head clearance');resolved.nominalCboreDepthMm=value*10;}
    resolved[name]=value;resolved[name+'Mm']=value*10;
  }
  return {params:resolved,placement:cylindricalHolePlacement(resolved,document)};
}
