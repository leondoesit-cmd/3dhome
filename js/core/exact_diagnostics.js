import {withKernelFailures} from './parametric_rebuild.js';

const ownsExactDiagnostics=(anchor,document,node,editRevision)=>
  anchor && anchor.document===document && anchor.node===node && anchor.editRevision===editRevision;

// Retain only diagnostic data, never the native bodies of a released run.
export function captureExactDiagnostics(document,node,editRevision,kernelRun,previous) {
  const byFeature=issue=>issue.feature || issue.featureId;
  const issues=(kernelRun?.issues || []).filter(issue=>byFeature(issue) &&
    (issue.code==='regeneration-failed' || issue.severity==='warning')).map(issue=>({...issue}));
  const buildMs={...kernelRun?.buildMs};
  if(ownsExactDiagnostics(previous,document,node,editRevision)){
    // The viewport can request a single head. Timings identify the upstream
    // steps it visited even when the worker transfers only the final body.
    const visited=new Set([...Object.keys(buildMs),...issues.map(byFeature),...(kernelRun?.results?.keys() || [])]);
    for(const issue of previous.kernelRun.issues)if(!visited.has(byFeature(issue)))issues.push(issue);
    for(const [id,ms] of Object.entries(previous.kernelRun.buildMs || {}))if(!visited.has(id))buildMs[id]=ms;
  }
  return issues.length || Object.keys(buildMs).length ? {document,node,editRevision,kernelRun:{issues,buildMs}} : null;
}

export function applyCurrentExactDiagnostics(coreRun,anchor,document,node,editRevision) {
  return ownsExactDiagnostics(anchor,document,node,editRevision)
    ? withKernelFailures(coreRun,anchor.kernelRun) : coreRun;
}
