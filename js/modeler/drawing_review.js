import { sceneToSvg, effectiveViewSource } from "../cad_sheet.js";
import { checkSheetAtPrintScale, drawingRevisionSnapshot, drawingRevisionSheet } from "../core/cad_sheet_review.js";
import { drawingDimensionEditSource } from "../core/cad_edit_preview.js";
import { printSheetSVG } from "../sheet_print.js";
import { uid } from "../state.js";
import { E, root } from "../modeler.js";
import { currentHistoryNode, pushUndo } from "./document_history.js";
import { prepareConfiguredDrawingExport } from "./drawing_sheet.js";
import { sheetForm } from "./drawing_sheet_forms.js";
import { drawingDocument, drawingSheet } from "./drawing_sheet_render.js";
import { flash, report, showPickList } from "./drawing_sheet_touch.js";
import { btn, el } from "./editor_dom.js";
import { modelParameterOverrides } from "./inspector.js";
import { editReviewText, openModelEditPreview } from "./cad_edit_review.js";

function drawingReviewLabel(action) {
  return ({preflight:editReviewText('Print preflight','בדיקה לפני הדפסה'), revisions:editReviewText('Drawing revisions','גרסאות השרטוט'),
    driving:editReviewText('Edit driving dimension','עריכת מידה מניעה')})[action];
}

export function mountDrawingReviewControls(host) {
  const review=el('div','md-sheet-head-actions md-sheet-review-actions');
  for(const [id,action,run] of [['mdSheetPreflight','preflight',showSheetPreflight],['mdSheetRevisions','revisions',showDrawingRevisions],
    ['mdSheetDrivingDimension','driving',editSelectedSheetDimension]]) {
    const control=btn(drawingReviewLabel(action),run);
    control.id=id;review.appendChild(control);
  }
  host.appendChild(review);
}

export function sheetDrivingDimension() {
  if(E.docType!=='part' || !E.def || !E.sheet)return null;
  const selection=E.sheet.selection();
  if(selection?.kind!=='dim')return null;
  const doc=drawingDocument(),dim=doc.dims.find(item=>item.id===selection.id);
  const view=dim && doc.views.find(item=>item.id===dim.viewId);
  if(!view || view.configurationId || effectiveViewSource(doc,view) || E.sheet.scene().dims.get(dim.id)?.dangling)return null;
  const source=drawingDimensionEditSource(E.def,dim,modelParameterOverrides());
  return source && {...source,viewId:view.id};
}

export function editSelectedSheetDimension() {
  const source=sheetDrivingDimension();
  if(source)openModelEditPreview(source);
  else flash(editReviewText('This drawing measurement has no editable driving sketch dimension.','למדידת שרטוט זו אין מידה מניעה הניתנת לעריכה בסקיצה.'));
}

export async function showSheetPreflight() {
  const doc=drawingDocument(), title=drawingReviewLabel('preflight');
  try { await prepareConfiguredDrawingExport(); } catch(error) { flash(String(error.message || error)); return; }
  if(drawingDocument()!==doc || E.mode!=='drawing')return;
  const sheet=drawingSheet(), context=E.cx;
  context.save();
  let issues;
  try {
    issues=checkSheetAtPrintScale(sheet.scene(),{measure(item){
      context.font=`${item.weight || ''} ${item.size*10}px "ISOCPEUR","Helvetica Neue",Arial,sans-serif`.trim();
      return context.measureText(item.text).width/10+item.size*.02*item.text.length;
    }});
  } finally { context.restore(); }
  const caption=editReviewText('Paper scale · Minimum annotation text 2.5 mm','קנה מידה להדפסה · גובה טקסט מזערי 2.5 מ״מ');
  if(!issues.length){report(title,editReviewText('No issues found','לא נמצאו בעיות'),caption);return;}
  const issueName=(item)=>({
    'text-size':editReviewText(`Small text · ${item.size} mm`, `טקסט קטן · ${item.size} מ״מ`),
    overlap:editReviewText('Overlapping labels','תוויות חופפות'),
    'arrow-detail':editReviewText('Arrow crosses drawing detail','חץ מכסה פרט בשרטוט'),
  })[item.code];
  showPickList(title,caption,issues.map(item=>({...item,label:`${issueName(item)} · ${item.label}`,hint:item.other})),
    item=>sheet.revealIssue(item));
}

function revisionPreview(before,after) {
  const title=editReviewText('Drawing change sheet','גיליון שינויים בשרטוט');
  const t=(a,b)=>editReviewText(a,b);
  const legend = t('Brown outlines · previous  |  Blue outlines · current  |  Dimensions · previous → current',
    'קווי מתאר חומים · קודם  |  קווי מתאר כחולים · נוכחי  |  מידות · קודם ← נוכחי');
  const sheet=drawingRevisionSheet(before,after,{title,legend,missing:t('Absent','חסר'),unavailable:t('value unavailable','ערך לא זמין'),
    geometry:t('View outline changed','קווי המתאר במבט השתנו'),noChanges:t('No dimension or outline changes','אין שינוי במידות או בקווי המתאר')});
  const svg=sceneToSvg(sheet), dialog=document.createElement('dialog');
  dialog.id='mdDrawingChangeSheet';dialog.setAttribute('aria-label',title);
  dialog.style.cssText='width:min(94vw,110rem);max-height:92vh;overflow:auto;padding:1rem';
  const heading=document.createElement('h2'), image=document.createElement('img');
  heading.textContent=title;
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  image.src=url;image.alt=title;image.style.cssText='display:block;width:100%;height:auto';
  const download=document.createElement('a');download.href=url;download.download='drawing-changes.svg';download.textContent=t('Download change sheet','הורדת גיליון השינויים');
  const button=(text,action)=>{const element=document.createElement('button');element.textContent=text;element.onclick=action;return element;};
  dialog.append(heading,button(t('Close','סגירה'),()=>dialog.close()),button(t('Print change sheet','הדפסת גיליון שינויים'),()=>printSheetSVG(svg,title)),download);
  if(before.hasImages || after.hasImages) {
    const note=document.createElement('p');note.textContent=t('Drawing images were omitted from the saved revision snapshots.','תמונות השרטוט הושמטו מתצלומי הגרסאות שנשמרו.');dialog.append(note);
  }
  dialog.append(image);
  dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);dialog.remove();},{once:true});
  root.append(dialog);dialog.showModal();
}

export function showDrawingRevisions() {
  const doc=drawingDocument(), node=currentHistoryNode(), title=drawingReviewLabel('revisions');
  const revisions=doc.revisions || [];
  const current=()=>E.mode==='drawing' && drawingDocument()===doc && currentHistoryNode()===node;
  const rows=[{id:'capture',label:editReviewText('Save current drawing revision','שמירת גרסת השרטוט הנוכחית'),hint:editReviewText('Keep a local snapshot with this model.','שמרו תצלום מקומי עם המודל.') }];
  if(revisions.length>=2) rows.push({id:'compare',label:editReviewText('Compare saved revisions','השוואת גרסאות שמורות'),hint:`${revisions.length}`});
  showPickList(title,title,rows,async item=>{
    if(!current())return;
    if(item.id==='capture') {
      const answer=await sheetForm(title,[{key:'name',label:editReviewText('Revision label','שם הגרסה'),value:doc.title?.revision || String(revisions.length+1)}],
        editReviewText('Capture the printed sheet with the current dimension values.','שמירת הגיליון להדפסה עם הערכים הנוכחיים של המידות.'));
      if(!answer?.name || !current())return;
      try { await prepareConfiguredDrawingExport(); } catch(error){flash(String(error.message || error));return;}
      if(!current())return;
      const snapshot=drawingRevisionSnapshot(doc,drawingSheet().scene(),{id:uid(),name:answer.name});
      pushUndo(title);(doc.revisions ||= []).push(snapshot);
      flash(editReviewText('Drawing revision saved','גרסת השרטוט נשמרה'));
      showDrawingRevisions();
      return;
    }
    const choices=revisions.map((revision,index)=>({id:revision.id,label:revision.name,hint:String(index+1),revision}));
    showPickList(title,editReviewText('Choose the previous revision','בחרו בגרסה הקודמת'),choices,before=>{
      if(drawingDocument()!==doc)return;
      showPickList(title,editReviewText('Choose the current revision','בחרו בגרסה הנוכחית'),choices.filter(choice=>choice.id!==before.id),after=>{
        if(drawingDocument()!==doc || !doc.revisions?.includes(before.revision) || !doc.revisions.includes(after.revision))return;
        try {revisionPreview(before.revision,after.revision);}
        catch(error){report(title,editReviewText('Change sheet unavailable','גיליון השינויים אינו זמין'),String(error.message || error));}
      });
    });
  });
}
