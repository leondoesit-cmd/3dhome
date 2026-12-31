import {blueprintRoomKind, blueprintTextFeatures, normalizeBlueprintRoomLabel} from './core/blueprint_text.js';

/* Text on a scanned plan. The plan OCR (js/ml/hebrew_ocr.js, models/hebocr)
   reads Hebrew, Latin and digits: on gold sheets rendered as scans it finds
   65% of dimensions (Tesseract 45%) and 76% of Hebrew words (60%), with ~24
   junk lines to Tesseract's 1,000. On English sheets Tesseract still reads
   more words (78% vs 69%), so its English passes run too and add the Latin
   words the plan OCR did not find (mergeLatinLines), and Cactus Mirage adds
   the dimensions it read better (mergeNumberLines). Tesseract alone stays
   the fallback when the plan OCR's models are not served. */

const LATIN = /[A-Za-zÀ-ɏ]/g, HEBREW = /[֐-׿]/;

/** Overlap of two boxes over the smaller one's area (0–1). */
function overlapShare(a,b){
  const w=Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0),h=Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0);
  if(w<=0||h<=0)return 0;
  const area=(box)=>Math.max(1e-9,(box.x1-box.x0)*(box.y1-box.y0));
  return (w*h)/Math.min(area(a),area(b));
}

/**
 * The plan OCR's lines plus Tesseract's English: a Tesseract line counts when
 * it is Latin text (two letters or more, "W.C." included, no Hebrew, at least
 * 70% letters / digits / ordinary punctuation) and sure of itself (confidence
 * ≥ minConfidence). Clear of every plan OCR line it is added; over a plan OCR
 * read with no more Latin letters it replaces it. Numbers and Hebrew stay
 * the plan OCR's: it reads them
 * better. Lines: { text, confidence (0–100), rotated, bbox }.
 */
export function mergeLatinLines(planLines,tesseractLines,{minConfidence=70}={}){
  const latinCount=(text)=>(String(text||'').match(LATIN)||[]).length;
  const out=[...planLines];
  for(const line of tesseractLines){
    const text=String(line.text||'').trim(),chars=text.replace(/\s/g,'');
    if(!chars||HEBREW.test(text)||line.confidence<minConfidence)continue;
    const clean=(chars.match(/[A-Za-zÀ-ɏ0-9.,:;'’()&/+\-–]/g)||[]).length;
    if(clean<0.7*chars.length||latinCount(text)<2)continue;
    const i=out.findIndex((p)=>overlapShare(p.bbox,line.bbox)>0);
    if(i<0){out.push(line);continue;}
    // the same spot read twice: Tesseract's word replaces a plan OCR read
    // with no more Latin letters (a misread English word), never a number or
    // Hebrew (English plans: 65% → 69% of words, no extra junk)
    const t=String(out[i].text||'').trim();
    if(!HEBREW.test(t)&&!/^[\d\s.,/x×-]+$/.test(t)&&latinCount(text)>=latinCount(t))out[i]=line;
  }
  return out;
}

/**
 * The text lines plus Mirage's dimension readings (js/ml/mirage_numbers.js):
 * a reading where no line was read is added; over a number the line OCR read
 * it replaces that number when it has more digits (a dropped digit is the
 * common misread); a word stays. Gold sheets: 66% of dimensions → 76%.
 */
export function mergeNumberLines(lines,numbers){
  const out=[...lines],isNumber=(text)=>/^[\d\s.,/x×-]+$/.test(String(text||'').trim());
  const digits=(text)=>String(text||'').replace(/[^0-9]/g,'').length;
  for(const n of numbers){
    const over=out.map((line,i)=>i).filter((i)=>overlapShare(out[i].bbox,n.bbox)>0);
    if(!over.length){out.push(n);continue;}
    for(const i of over)if(isNumber(out[i].text)&&digits(n.text)>digits(out[i].text))out[i]=n;
  }
  return out;
}

/* Tesseract over the canvas for the given passes ({ rotated, language }),
   lines in the canvas's pixels. useWorker hands the worker out so a cancel
   can terminate it. */
function textSurface(){
  return typeof document==='undefined'?new OffscreenCanvas(1,1):document.createElement('canvas');
}

async function tesseractLines(canvas,passes,{aborted,abort,cancelled,useWorker}){
  const {default:Tesseract}=await import('../vendor/tesseract/tesseract.esm.min.js');
  const {createWorker}=Tesseract;
  let worker=null;
  const create=createWorker(passes[0].language,1,{
    workerPath:new URL('../vendor/tesseract/worker.min.js',import.meta.url).href,
    corePath:new URL('../vendor/tesseract/core/',import.meta.url).href,
    langPath:new URL('../vendor/tesseract/lang/',import.meta.url).href,gzip:false,
  }).then(value=>{if(aborted()){value.terminate();throw cancelled();}worker=value;useWorker(value);return value;});
  await Promise.race([create,abort]);
  await Promise.race([worker.setParameters({tessedit_pageseg_mode:'11',preserve_interword_spaces:'1'}),abort]);
  const lines=[];
  // Small listing images often contain 6–10 px type. Enlarge before OCR,
  // then return all boxes to the original image coordinate system.
  const factor=Math.min(3,Math.max(1,1600/Math.max(canvas.width,canvas.height)));
  const textCanvas=textSurface();textCanvas.width=Math.round(canvas.width*factor);textCanvas.height=Math.round(canvas.height*factor);
  textCanvas.getContext('2d').drawImage(canvas,0,0,textCanvas.width,textCanvas.height);
  let language=passes[0].language;
  for(const pass of passes){
    const {rotated}=pass;
    if(aborted())throw cancelled();
    if(pass.language!==language){
      language=pass.language;
      await Promise.race([worker.reinitialize(language),abort]);
      await Promise.race([worker.setParameters({tessedit_pageseg_mode:'11'}),abort]);
    }
    let input=textCanvas;
    if(rotated){input=textSurface();input.width=textCanvas.height;input.height=textCanvas.width;
      const ctx=input.getContext('2d');ctx.translate(textCanvas.height,0);ctx.rotate(Math.PI/2);ctx.drawImage(textCanvas,0,0);}
    const result=await Promise.race([worker.recognize(input.convertToBlob?await input.convertToBlob():input,{}, {blocks:true,text:true}),abort]);
    for(const block of result.data.blocks || [])for(const paragraph of block.paragraphs || [])for(const line of paragraph.lines || []){
      const words=(line.words||[]).filter(word=>/[A-Za-z0-9֐-׿]/.test(word.text));
      if(!words.length)continue;
      const b={x0:Math.min(...words.map(w=>w.bbox.x0)),y0:Math.min(...words.map(w=>w.bbox.y0)),
        x1:Math.max(...words.map(w=>w.bbox.x1)),y1:Math.max(...words.map(w=>w.bbox.y1))};
      const box=rotated?{x0:b.y0,y0:textCanvas.height-b.x1,x1:b.y1,y1:textCanvas.height-b.x0}:b;
      for(const key of ['x0','x1','y0','y1'])box[key]/=factor;
      lines.push({text:words.map(w=>w.text).join(' '),confidence:words.reduce((sum,w)=>sum+w.confidence,0)/words.length,rotated,bbox:box});
    }
  }
  return lines;
}

// A faint room header can be missed while its adjacent dimensions survive.
// Re-read a few high-resolution strips around those numbers and ambiguous
// Hebrew room abbreviations using the already loaded plan OCR recognizer.
async function recoverHebrewHeaders(canvas,lines,readPlanText,aborted){
  const headers=lines.filter(l=>!l.rotated&&HEBREW.test(l.text));
  const targets=[];
  for(const line of lines){
    if(line.rotated||line.confidence<60)continue;
    const b=line.bbox,h=b.y1-b.y0,x=(b.x0+b.x1)/2;
    const pair=/^\d{3,4}\s*[/×x]\s*\d{3,4}$/.test(line.text);
    if(pair&&!headers.some(r=>r.bbox.y1<=b.y0+2&&b.y0-r.bbox.y1<h*2&&Math.abs((r.bbox.x0+r.bbox.x1)/2-x)<24)){
      targets.push({x:x-35,y:b.y0-h*2.3,w:70,h:h*2.3});
    }else if(HEBREW.test(line.text)&&(!blueprintRoomKind(line.text)||/[A-Za-z]/.test(line.text)||line.text!==normalizeBlueprintRoomLabel(line.text))){
      targets.push({x:b.x0-5,y:b.y0-4,w:b.x1-b.x0+10,h:h+8,line});
    }
  }
  if(!targets.length)return lines;
  const scale=3.5,source=canvas.ocrSource||canvas,k=source.width/canvas.width;
  const strips=targets.slice(0,8).map(t=>({...t,x:Math.max(0,t.x),y:Math.max(0,t.y)}));
  const montage=textSurface();
  montage.width=Math.ceil(Math.max(...strips.map(t=>t.w))*scale+24);
  montage.height=strips.reduce((sum,t)=>sum+Math.ceil(t.h*scale)+24,0)+12;
  const ctx=montage.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,montage.width,montage.height);
  let top=12;
  for(const t of strips){
    t.top=top;
    ctx.drawImage(source,t.x*k,t.y*k,t.w*k,t.h*k,12,top,t.w*scale,t.h*scale);
    top+=Math.ceil(t.h*scale)+24;
  }
  const pixels=ctx.getImageData(0,0,montage.width,montage.height);
  for(let i=0;i<pixels.data.length;i+=4){
    const gray=(pixels.data[i]+pixels.data[i+1]+pixels.data[i+2])/3;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=(gray-145)*2.55;
  }
  ctx.putImageData(pixels,0,0);
  const extra=await readPlanText(montage,{aborted,rec:'server_rec.onnx'});
  const merged=[...lines];
  for(const r of extra){
    const b=r.bbox,y=(b.y0+b.y1)/2,t=strips.find(t=>y>=t.top&&y<=t.top+t.h*scale);
    if(!t||r.rotated||!HEBREW.test(r.text)||!blueprintRoomKind(r.text))continue;
    const next={...r,bbox:{x0:t.x+(b.x0-12)/scale,x1:t.x+(b.x1-12)/scale,
      y0:t.y+(b.y0-t.top)/scale,y1:t.y+(b.y1-t.top)/scale}};
    if(!t.line)merged.push(next);
    else if(blueprintRoomKind(r.text)===blueprintRoomKind(t.line.text)||blueprintRoomKind(r.text)==='safe')merged[merged.indexOf(t.line)]=next;
  }
  return merged;
}

/* engine: 'auto' (plan OCR + Tesseract's English, merged), 'plan' (plan OCR
   alone) or 'tesseract' (the old path: English, turned English, Hebrew). */
function scaleNumbers(numbers,k){
  return numbers.map(n=>k===1?n:{...n,bbox:{x0:n.bbox.x0*k,y0:n.bbox.y0*k,x1:n.bbox.x1*k,y1:n.bbox.y1*k}});
}

export async function readBlueprintText(canvas,walls,{signal,onProgress,onTextLines,onPartialLines,returnLines=false,engine='auto'}={}){
  let worker=null,aborted=false;
  const cancelled=()=>{const error=new Error('Image analysis cancelled.');error.name='AbortError';return error;};
  let rejectAbort;
  const abort=new Promise((_,reject)=>{rejectAbort=reject;});
  abort.catch(()=>{});
  const cancel=()=>{aborted=true;Promise.resolve(worker?.terminate()).catch(()=>{});rejectAbort(cancelled());};
  if(signal?.aborted)throw cancelled();
  signal?.addEventListener('abort',cancel,{once:true});
  const ctx={aborted:()=>aborted,abort,cancelled,useWorker:(w)=>{worker=w;}};
  const finish=(lines)=>{onTextLines?.(lines);return returnLines?lines:blueprintTextFeatures(lines,canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height),walls);};
  try{
    onProgress?.('ocr');
    if(engine!=='tesseract'){
      let planLines=null,readPlanText;
      // Mirage reads dimensions in its own worker meanwhile (auto only)
      const source0=canvas.ocrSource||canvas;
      const numbers=engine==='auto'?import('./ml/mirage_numbers.js').then(({readNumbers})=>readNumbers(source0,{aborted:()=>aborted}))
        .catch(error=>{if(error.name!=='AbortError')console.warn('Mirage numbers unavailable',error);return [];}):Promise.resolve([]);
      try{
        ({readPlanText}=await import('./ml/hebrew_ocr.js'));
        // the SVTRv2 recognizer (20 MB) reads far more Hebrew than the 7 MB
        // one (76% vs 53% of words); the small one stands in
        // a larger copy when the caller kept one (js/blueprint.js decodeBlueprint):
        // small type reads far better at twice the size; boxes come back
        // in this canvas's pixels
        const source=canvas.ocrSource||canvas,k=canvas.width/source.width;
        planLines=await readPlanText(source,{aborted:()=>aborted,rec:'server_rec.onnx'})
          .catch(error=>{if(error.name==='AbortError')throw error;return readPlanText(source,{aborted:()=>aborted});});
        if(k!==1)planLines=planLines.map(line=>({...line,bbox:{x0:line.bbox.x0*k,y0:line.bbox.y0*k,x1:line.bbox.x1*k,y1:line.bbox.y1*k}}));
      }catch(error){if(error.name==='AbortError')throw error;console.warn('plan OCR unavailable, using Tesseract',error);}
      if(aborted)throw cancelled();
      if(planLines&&engine==='plan')return finish(planLines);
      if(planLines){
        onPartialLines?.(planLines);
        numbers.then(read=>{
          if(!aborted)onPartialLines?.(mergeNumberLines(planLines,scaleNumbers(read,canvas.width/source0.width)));
        });
        const hebrewPlan=returnLines&&planLines.filter(line=>line.confidence>=70&&HEBREW.test(line.text)&&blueprintRoomKind(line.text)).length>=2;
        const headers=hebrewPlan?recoverHebrewHeaders(canvas,planLines,readPlanText,()=>aborted).catch(()=>planLines):Promise.resolve(planLines);
        let latin=[];
        try{if(!hebrewPlan)latin=await tesseractLines(canvas,[{rotated:false,language:'eng'},{rotated:true,language:'eng'}],ctx);}
        catch(error){if(error.name==='AbortError')throw error;console.warn('Tesseract English pass failed',error);}
        if(aborted)throw cancelled();
        const k0=canvas.width/source0.width;
        const read=scaleNumbers(await Promise.race([numbers,abort]),k0);
        if(aborted)throw cancelled();
        return finish(mergeNumberLines(mergeLatinLines(await Promise.race([headers,abort]),latin),read));
      }
    }
    return finish(await tesseractLines(canvas,[{rotated:false,language:'eng'},{rotated:true,language:'eng'},{rotated:false,language:'heb'}],ctx));
  }finally{signal?.removeEventListener('abort',cancel);await Promise.resolve(worker?.terminate()).catch(()=>{});}
}
