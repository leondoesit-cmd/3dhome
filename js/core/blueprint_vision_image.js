export const BLUEPRINT_VISION_LONG_SIDE = 1200;
export const BLUEPRINT_OCR_BUDGET_MS = 42000;
export const BLUEPRINT_VISION_BUDGET_MS = 42000;
export const BLUEPRINT_BASALT_BUDGET_MS = 24000;
export const BLUEPRINT_BASALT_SYMBOL_BUDGET_MS = 8000;
export const BLUEPRINT_INKLING_BUDGET_MS = 90000;
export const BLUEPRINT_VISION_LOAD_MS = 120000;

export function blueprintVisionSize(width,height){
  const scale=Math.max(1,BLUEPRINT_VISION_LONG_SIDE/Math.max(width,height));
  return {width:Math.round(width*scale),height:Math.round(height*scale)};
}

export function blueprintVisionRoomsToCanvas(rooms,sent,{width,height,H}){
  const sx=width/sent.width,sy=height/sent.height;
  return rooms.map(room=>{
    const [x0,y0,x1,y1]=room.box.map((coord,i)=>coord*(i%2?sy:sx));
    let box=[x0,y0,x1,y1];
    if(H){
      const corners=[[x0,y0],[x0,y1],[x1,y0],[x1,y1]].map(([x,y])=>applyHomography(H,x,y));
      const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y);
      box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
    }
    return {...room,box,x:(box[0]+box[2])/2,y:(box[1]+box[3])/2};
  });
}
import {applyHomography} from './blueprint_rectify.js';
