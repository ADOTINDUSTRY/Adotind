'use strict';
const assert = require('node:assert/strict');
require('../svg-trace/public/assets/print-metadata.js');

function pngDensity(unit) {
  const header = Buffer.from('89504e470d0a1a0a0000000970485973','hex');
  const values = Buffer.alloc(13);
  values.writeUInt32BE(11811,0);
  values.writeUInt32BE(5906,4);
  values[8] = unit;
  return new Blob([header,values]);
}
function jpegDensity(unit) {
  const header = Buffer.from('ffd8ffe000104a464946000102','hex');
  return new Blob([header,Buffer.from([unit,0,100,0,50,0,0,255,217])]);
}
function tiffExif(little) {
  const buffer = new ArrayBuffer(78), v = new DataView(buffer);
  v.setUint16(0,little ? 0x4949 : 0x4d4d);
  v.setUint16(2,42,little);
  v.setUint32(4,8,little);
  v.setUint16(8,4,little);
  const tags = [[0x112,3,6],[0x11a,5,62],[0x11b,5,70],[0x128,3,3]];
  tags.forEach(([tag,type,value],i)=>{
    const offset = 10+i*12;
    v.setUint16(offset,tag,little);
    v.setUint16(offset+2,type,little);
    v.setUint32(offset+4,1,little);
    if (type===3) v.setUint16(offset+8,value,little);
    else v.setUint32(offset+8,value,little);
  });
  [100,1,50,1].forEach((n,i)=>v.setUint32(62+i*4,n,little));
  return Buffer.from(buffer);
}
function webpExif(exif) {
  const header = Buffer.from('RIFF\0\0\0\0WEBPEXIF\0\0\0\0');
  header.writeUInt32LE(header.length+exif.length-8,4);
  header.writeUInt32LE(exif.length,16);
  return new Blob([header,exif]);
}

async function run() {
  const read = globalThis.svgTracePrintDensity;
  assert.deepEqual((await read(pngDensity(1))).map(Math.round),[300,150]);
  assert.equal(await read(pngDensity(0)),null);
  assert.deepEqual(await read(jpegDensity(1)),[100,50]);
  assert.deepEqual(await read(jpegDensity(2)),[254,127]);
  assert.equal(await read(jpegDensity(0)),null);
  for (const little of [true,false]) assert.deepEqual(await read(webpExif(tiffExif(little))),[127,254]);
  assert.equal(await read(webpExif(Buffer.from('broken'))),null);
  console.log('Original PNG, JPEG and rotated WebP PPI metadata passed.');
}
run().catch(error=>{ console.error(error); process.exitCode = 1; });
