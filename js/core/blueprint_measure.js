import { bevelCorners,refineBandWidths } from './blueprint_bands.js';
import { rasterWorkingImage, recognizeRaster } from './blueprint_raster.js';

export function measureBlueprint(pixels,widthCm){
  const {image,factor}=rasterWorkingImage(pixels);
  const raster=recognizeRaster(image,{widthCm,requireRooms:false});
  const {bounds}=raster,scale=raster.layout.w/(bounds.x1-bounds.x0);
  const walls=raster.segments.map(s=>s.vertical?[s.c/factor,s.a/factor,s.c/factor,s.b/factor,s.thickness/factor]
    :[s.a/factor,s.c/factor,s.b/factor,s.c/factor,s.thickness/factor]);
  const openings=['door','window'].flatMap(type=>raster.cad[type+'s'].map(o=>{
    const x=(o.center.x/scale+bounds.x0)/factor,y=(o.center.z/scale+bounds.y0)/factor,width=o.width/scale/factor;
    const wallIndex=raster.segments.findIndex(s=>Math.abs(s.c-(s.vertical?x:y)*factor)<.1
      &&(s.vertical?y:x)*factor>=s.a&&(s.vertical?y:x)*factor<=s.b);
    return {type,x,y,width,wallIndex};
  }));
  const materials=raster.wallMaterials;
  if(raster.filled){
    const mask=new Uint8Array(pixels.width*pixels.height);
    for(let p=0;p<mask.length;p++)mask[p]=Math.min(pixels.data[4*p],pixels.data[4*p+1],pixels.data[4*p+2])<145;
    refineBandWidths(pixels,mask,walls);
    bevelCorners(pixels,mask,walls,materials);
  }
  return {walls,openings,materials,filled:raster.filled,enclosed:raster.floorplan.rooms.length>0};
}
