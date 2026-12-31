import { readBlueprintText } from './blueprint_ocr.js';
import { rasterWorkingImage, recognizeRaster, WALL_MATERIAL_WARNING } from './core/blueprint_raster.js';
import { measureBlueprint } from './core/blueprint_measure.js';
import { planRectification, scaleRectification, warpImage } from './core/blueprint_rectify.js';
import { compileAutomaticBlueprint } from './core/blueprint_vision.js';
import { blueprintVisionSymbols, refineBlueprintFurniture } from './core/blueprint_furniture.js';
import { refineBlueprintOpenings } from './core/blueprint_openings.js';

function surface(image,width=image.width,height=image.height){
  const canvas=new OffscreenCanvas(width,height);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(image.data)ctx.putImageData(new ImageData(image.data,image.width,image.height),0,0);
  else ctx.drawImage(image,0,0,width,height);
  return canvas;
}
const pixels=canvas=>canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);

async function jpeg(canvas,quality){
  const blob=await canvas.convertToBlob({type:'image/jpeg',quality});
  return new self.FileReaderSync().readAsDataURL(blob);
}

async function straighten({canvas,ocr}){
  const f=Math.min(1,1000/Math.max(canvas.width,canvas.height));
  const small=surface(canvas,Math.round(canvas.width*f),Math.round(canvas.height*f));
  const rect=planRectification(pixels(small));
  const correct=input=>{
    const image=pixels(surface(input));
    return rect?warpImage(image,scaleRectification(rect,input.width/small.width)):image;
  };
  const image=correct(canvas);
  return {width:image.width,height:image.height,pixels:image,ocr:ocr&&correct(ocr),
    straightened:rect&&scaleRectification(rect,canvas.width/small.width),
    sourceDataUrl:await jpeg(surface(image),.9)};
}

function compile({image,measured,vision,lines,warnings,options}){
  const run=geometry=>compileAutomaticBlueprint({image,measured:geometry,vision,lines,warnings},options);
  const useMeasured=measured?.enclosed||!vision.walls?.length;
  let result;
  try{result=run(useMeasured?measured:null);}
  catch(error){
    if(!measured||!vision.walls?.length)throw error;
    result=run(useMeasured?null:measured);
  }
  if(vision.measuredSymbols&&result.reconstruction.items.length)result.recognition.symbolGeometry='measured';
  refineBlueprintOpenings(result,image);
  if(result.recognition.geometry==='raster'&&measured?.materials.some(Boolean))result.warnings.push(WALL_MATERIAL_WARNING);
  return refineBlueprintFurniture(result,image);
}

const tasks={
  straighten,compile,
  measure:({pixels,widthCm})=>measureBlueprint(pixels,widthCm),
  symbols:({pixels,walls})=>blueprintVisionSymbols(pixels,walls),
  ocr:({pixels,ocr,walls})=>{
    const canvas=surface(pixels);
    if(ocr)canvas.ocrSource=surface(ocr);
    return readBlueprintText(canvas,walls,{returnLines:true,onPartialLines:partial=>self.postMessage({partial})});
  },
  async raster({pixels,widthCm}){
    const {image}=rasterWorkingImage(pixels);
    const result=recognizeRaster(image,{widthCm});
    result.sourceDataUrl=await jpeg(surface(surface(pixels),image.width,image.height),.88);
    return result;
  }
};

self.onmessage=async({data:{task,payload}})=>{
  try{
    const result=await tasks[task](payload);
    const transfer=task==='straighten'?[result.pixels.data.buffer]:[];
    if(task==='straighten'&&result.ocr)transfer.push(result.ocr.data.buffer);
    self.postMessage({result},transfer);
  }catch(error){self.postMessage({error:error.message});}
};
