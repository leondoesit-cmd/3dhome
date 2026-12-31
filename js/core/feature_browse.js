import {linearPatternAxisDefinitions} from './pattern_geometry.js';
import {sketchReferenceIds} from './tree_model.js';

export function featureBrowseNodes(model) {
  const out=[],seen=new Set();
  function visit(nodes){for(const node of nodes || []){
    if(['feature','sketch'].includes(node.kind)&&!seen.has(node.id)){out.push(node);seen.add(node.id);}
    visit(node.children);
  }}
  visit(model?.nodes);
  return out.sort((a,b)=>(a.index??Infinity)-(b.index??Infinity));
}

/* The parameters a row may quote. A pattern keeps the count and angle of every
   mode it could switch to, so only those of its own mode say anything. */
export function displayFeatureParams(feature) {
  const params = { ...feature.params };
  if (feature.type === "hole" && !params.endCondition)
    params.endCondition = "through-all";
  if (params.endCondition === "through-all") {
    delete params.depth;
    delete params.depthMm;
  } else if (feature.type === "hole" && Number.isFinite(params.depthMm)) {
    params.depth = params.depthMm / 10;
    delete params.depthMm;
  }
  return params;
}

function quotedParams(feature) {
  const params=displayFeatureParams(feature);
  if(feature.type!=='pattern')return params;
  const mode=params.mode || 'linear';
  const count=mode==='circular'?params.count:mode==='curve'?params.curveCount
    :linearPatternAxisDefinitions(params).reduce((total,axis)=>total*axis.count,1);
  return {...params,count,angle:mode==='circular'?params.angle:null};
}

export function featureTreeContext(feature,definition,formatLength=value=>String(value),typeLabel=type=>type,say=text=>text) {
  const params=quotedParams(feature),details=[typeLabel(feature.type)];
  if(params.endCondition && !['blind','mid-plane'].includes(params.endCondition))details.push(say(String(params.endCondition).replaceAll('-',' ')));
  for(const [key,label] of [['depth','Depth'],['h','Height'],['r','R'],['diameter','Ø'],['angle','Angle'],['count','Count']]){
    const value=params[key];if(value==null||value==='')continue;
    const numeric=typeof value==='number'&&Number.isFinite(value);
    details.push(say(label)+' '+(numeric?(key==='angle'?value+'°':key==='count'?String(value):formatLength(value)):String(value)));
    if(details.length>=3)break;
  }
  const sketch=(definition.sketches || []).find(item=>sketchReferenceIds(feature).includes(item.id));
  if(sketch){
    const reference=(definition.references || []).find(item=>item.id===sketch.referenceId);
    const plane=reference?.name || (/^plane:/.test(sketch.referenceId || '')?sketch.referenceId.slice(6)+' plane':sketch.support?'Face sketch':sketch.plane?sketch.plane+' plane':'');
    if(plane)details.push(say(plane));
  }
  return details.join(' · ');
}
