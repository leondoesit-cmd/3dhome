import {isSketchAxis, isStandaloneSketchAxisRevolve} from './revolve_geometry.js';

// Increment an operation when its exact algorithm changes. Prefix caches for
// unchanged upstream features remain reusable across kernel updates.
export const nativeOperationRevisions=Object.freeze({
 loft:'associative-terminal-point-cut-1',
 fillet:'supported-corner-repair-3',
 shell:'compound-shell-diagnostics-2',
  rib:'parallel-section-delta-2',
});

// Circle diameters and already-satisfied fixed coordinates cannot move a hole
// centre. Preserve saved mate faces for these ordinary static layouts.
function holePlacementMayMove(feature, document) {
 const params=feature.params || {};
 if(Array.isArray(params.centres) || params.layout && params.layout!=='sketch')return false;
 const sketch=document?.sketches?.find(item=>item.id===params.sketchId);
 if(!sketch)return !!document?.sketches?.length || !document;
 if(sketch.kind || sketch.pierce || sketch.boundaryCopies?.length || sketch.silhouetteCopies?.length ||
    sketch.circleCopies?.length || document.features?.some(item=>item.params?.sheetHingeSource && item.params.sketchId===sketch.id))return true;
 if(!sketch.entities?.every(entity=>entity.type==='circle' || entity.type==='point'))return true;
 return (sketch.constraints || []).some(rule=>{
  if(rule.suppressed || rule.driven || rule.type==='radius' || rule.type==='diameter')return false;
  if(rule.type!=='fixed')return true;
  const point=sketch.points?.find(item=>item.id===rule.point);
  return point && ((rule.x!=null && Number(rule.x)!==point.x) || (rule.y!=null && Number(rule.y)!==point.y));
 });
}

export function nativeOperationRevision(feature, document) {
 const params=feature?.params || {};
 if(feature?.type==='loft'){
  const sources=params.sketchSources?.sections;
  // Sketch circles are exact semicircle pairs. Point ends and multi-section
  // sketch lofts already bypassed the two-rim analytic shortcut.
  if(sources){
   const circlesOnly=sources.every(source=>{
    const sketch=document?.sketches?.find(item=>item.id===source.sketchId);
    return source.entityIds?.length===1 && sketch?.entities?.some(entity=>entity.id===source.entityIds[0] && entity.type==='circle');
   });
   if(sources.length===2 && params.solid!==false && !sources.some(source=>source.pointId!=null) && !circlesOnly)
    return 'authored-section-wires-2';
  } else if(params.sectionSegments?.some(section=>section?.length) ||
            params.sections?.some(section=>section?.segments?.length || section?.[0]?.type))return 'authored-section-wires-2';
 }
 if(feature?.type==='holeTool' && holePlacementMayMove(feature,document))
  return 'execution-sketch-placement-1';
 if((feature?.type==='sweep' || feature?.type==='sweepCut') &&
    ((params.twistAngle!=null && Number(params.twistAngle)!==0) ||
     (params.scale!=null && Number(params.scale)!==1)))
  return 'interpolated-sweep-stations-1';
 if(feature?.type==='revolve' && params.thinFeature && isStandaloneSketchAxisRevolve(params))
  return 'unsupported-standalone-thin-revolve-1';
 if(feature?.type==='revolve' && (isSketchAxis(params.axis) || params.axisBasis))
  return 'sketch-axis-analytic-extrema-2';
 if(feature?.type==='sweepCut' || feature?.type==='sweep' && params.operation==='subtract' && params.helixId)
  return 'contained-helical-sweep-cut-1';
 return nativeOperationRevisions[feature?.type];
}
