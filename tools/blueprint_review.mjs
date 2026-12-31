// node tools/blueprint_review.mjs photo.jpg trace.json [--width 1000] [--evidence readings.json]
// Optional evidence has OCR lines and vision.rooms in original pixels, or
// grid (browser reader boxes on its 0-1000 grid). No upload or image output.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodePNG } from './png.mjs';
import { scorePlan, plannerToRecord } from './plan_metrics.mjs';
import { roomCyclesOf } from '../js/geometry.js';
import { measureBlueprint } from '../js/core/blueprint_measure.js';
import { rasterWorkingImage } from '../js/core/blueprint_raster.js';
import { compileAutomaticBlueprint } from '../js/core/blueprint_vision.js';
import { blueprintVisionRoomsToCanvas } from '../js/core/blueprint_vision_image.js';
import { planRectification, warpImage, scaleRectification } from '../js/core/blueprint_rectify.js';

export function readPhoto(path) {
  const bytes = readFileSync(path);
  if (bytes[0] === 137) return decodePNG(bytes);
  if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error('Expected PNG or JPEG');
  if (process.platform !== 'win32') {
    return decodePNG(execFileSync('magick', [path, 'PNG32:-'], {maxBuffer: 64e6}));
  }
  const script = `Add-Type -AssemblyName System.Drawing
    $photo = [Drawing.Bitmap]::new($env:BLUEPRINT_REVIEW_FILE)
    $bitmap = [Drawing.Bitmap]::new($photo.Width,$photo.Height,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $graphics.DrawImageUnscaled($photo,0,0)
    $stream = [IO.MemoryStream]::new()
    $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
    [Console]::OpenStandardOutput().Write($stream.ToArray(),0,$stream.Length)`;
  return decodePNG(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    env:{...process.env, BLUEPRINT_REVIEW_FILE:resolve(path)},maxBuffer:64e6
  }));
}

function record(graph) {
  if (!graph.nodes) return graph;
  const result = plannerToRecord(graph);
  result.rooms = roomCyclesOf(graph.walls, graph.nodes).map(r=>({points:r.pts}));
  return result;
}

export function review(source, trace, {widthCm=1000, lines=[], vision={},grid}={}) {
  const small = rasterWorkingImage(source);
  const rect = planRectification(small.image);
  const projection = rect && scaleRectification(rect,1/small.factor);
  const image = projection ? warpImage(source,projection) : source;
  const measured = measureBlueprint(image,widthCm);
  const {walls}=measured;
  const input=grid||vision.rooms||[];
  const sent=grid?{width:1000,height:1000}:source;
  const rooms = blueprintVisionRoomsToCanvas(input,sent,{...source,H:projection?.H});
  const result = compileAutomaticBlueprint({image,lines,vision:input.length?{...vision,rooms}:vision,
    measured}, {widthCm});
  const pred = record(result.reconstruction);
  const truth = record(trace);
  const metrics = scorePlan(truth,pred,{align:'similarity'});
  return {metrics,result,walls,image};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,photo,trace,...args]=process.argv;
  const option = name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
  const evidence = option('--evidence');
  const {metrics,result} = review(readPhoto(photo),JSON.parse(readFileSync(trace)),{
    ...evidence && JSON.parse(readFileSync(evidence)), widthCm:Number(option('--width')||1000)
  });
  console.log(JSON.stringify({walls:metrics.walls,rooms:metrics.rooms,alignment:metrics.alignment,
    recognition:result.recognition,labels:result.reconstruction.rooms.length,unclosed:result.unclosedRooms.length},null,2));
}
