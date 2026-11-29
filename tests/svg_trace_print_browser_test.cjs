'use strict';
const assert = require('node:assert/strict');
const {runTraceBrowser} = require('./helpers/svg_trace_browser.cjs');

async function exercise() {
  const $ = id=>document.getElementById(id);
  const check = (ok,message)=>{ if (!ok) throw Error(message); };
  const wait = async (predicate,message)=>{
    for (let i=0;i<120;i++) {
      if (predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    throw Error(message+' ('+$('print-status').textContent+')');
  };
  const set = (id,value)=>{
    $(id).value = value;
    $(id).dispatchEvent(new Event('input',{bubbles:true}));
  };
  await wait(()=>$('ws').dataset.draftReady==='1','Workspace did not load');
  const module = mode=>document.querySelector('.studio-modes [data-studio-mode="'+mode+'"]').click();
  module('print');
  check($('print-run').disabled,'Enhancement must require an original');
  check($('ws').dataset.printMaxBytes===String(200*1024*1024),'Print must advertise the 200 MB limit');
  module('points');
  const raster = document.createElement('canvas');
  raster.width = 120; raster.height = 60;
  raster.getContext('2d').fillRect(20,10,55,40);
  const files = new DataTransfer();
  files.items.add(new File([await new Promise(resolve=>raster.toBlob(resolve)),new ArrayBuffer(9*1024*1024)],'small.png',{type:'image/png'}));
  $('file').files = files.files;
  $('file').dispatchEvent(new Event('change',{bubbles:true}));
  await wait(()=>!$('print-run').disabled,'Original preview did not load');
  check(!$('print-view').hidden && $('ed').hidden && document.querySelector('.trace-studio').dataset.studioMode==='print',
    'Images above the tracing limit must open in Print Enhance');
  check($('go').disabled,'Large print images must never start a trace upload');
  check($('print-original-size').textContent==='120 × 60 px','Wrong input size');
  await wait(()=>$('print-original-ppi').textContent && !$('print-original-ppi').textContent.startsWith('Reading'),
    'Original PPI status was not shown');
  set('print-scale','width');
  set('print-width','3000');
  check(!$('print-run').disabled && $('print-fit-note').textContent.includes('Automatically resized') &&
    $('print-size').textContent.includes('3,000 × 1,500 mm · 58 PPI'),
    'Oversize output must fit automatically and show the effective PPI at the requested width');
  set('print-width','25.4');
  set('print-ppi','240');
  check($('print-size').textContent.includes('240 × 120 px') && $('print-source-density').textContent.includes('120 PPI'),
    'The target size and original detail should be derived from the source');
  $('print-run').click();
  check(!$('print-progress').hidden,'Processing progress must be visible');
  await wait(()=>!$('print-download').hidden,'No printable image appeared');
  check($('print-result').naturalWidth===240 && $('print-result').naturalHeight===120,'Output must show the actual image dimensions');
  check($('print-download').download==='small-print-240x120.png','Download should include the print dimensions');
  document.querySelector('[data-print-zoom="2"]').click();
  check($('print-view').style.getPropertyValue('--print-preview-width')==='480px','Both previews should zoom by the same factor');
  $('print-zoom-in').click();
  check($('print-zoom-level').textContent==='250%' && $('print-view').style.getPropertyValue('--print-preview-width')==='600px',
    'Plus must zoom both previews and update the zoom readout');
  $('print-zoom-out').click();
  check($('print-zoom-level').textContent==='200%','Minus must zoom out');
  const preview = $('print-original').parentElement, rect = preview.getBoundingClientRect();
  const wheel = new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-100,clientX:rect.left+30,clientY:rect.top+30});
  preview.dispatchEvent(wheel);
  check(wheel.defaultPrevented && parseInt($('print-zoom-level').textContent,10)>200,'The wheel must zoom the preview');
  document.querySelector('[data-print-zoom="fit"]').click();
  check($('print-zoom-level').textContent==='Fit','Fit must reset the preview');
  module('trace');
  module('print');
  check(!$('print-download').hidden,'Moving between tools must keep the existing print result');
  set('print-sharpen','60');
  check($('print-download').hidden,'Changing settings must clear the old print result');
}

// Build a valid PNG for the test response without invoking the print engine.
const {deflateSync} = require('node:zlib');
function chunk(type,content) {
  const payload = Buffer.concat([Buffer.from(type),content]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let i=0;i<8;i++) crc = (crc>>>1)^((crc&1)?0xedb88320:0);
  }
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(content.length);
  checksum.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([size,payload,checksum]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(240,0); header.writeUInt32BE(120,4); header[8] = 8;
const output = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
  chunk('IDAT',deflateSync(Buffer.alloc(241*120))),chunk('IEND',Buffer.alloc(0))]);

let requests = 0, parts = 0, bytes = 0, uploadId, totalBytes;
runTraceBrowser(exercise,async (req,body)=>{
  assert.equal(req.headers['x-csrf-token'],'test-token');
  if (req.url==='/online-quote/svg-trace/enhance-part') {
    assert.equal(req.headers['content-type'],'application/octet-stream');
    uploadId ??= req.headers['x-print-upload'];
    totalBytes ??= +req.headers['x-print-total'];
    assert.match(uploadId,/^[a-f0-9]{32}$/);
    assert.equal(req.headers['x-print-upload'],uploadId);
    assert.equal(+req.headers['x-print-offset'],bytes);
    assert.equal(body.length,Math.min(4*1024*1024,totalBytes-bytes));
    if (parts++===0) return new Response('{"error":"Try again"}',{status:502});
    bytes += body.length;
    return {received:bytes};
  }
  assert.equal(req.url,'/online-quote/svg-trace/enhance');
  requests++;
  const form = await new Response(body,{headers:{'Content-Type':req.headers['content-type']}}).formData();
  assert.equal(form.get('image'),null);
  assert.equal(form.get('upload_id'),uploadId);
  assert.equal(+form.get('upload_size'),bytes);
  assert.equal(bytes,totalBytes);
  assert.equal(form.get('width_mm'),'25.4');
  assert.equal(form.get('ppi'),'240');
  assert.equal(form.get('format'),'png');
  await new Promise(resolve=>setTimeout(resolve,100));
  return new Response(output,{headers:{'Content-Type':'image/png'}});
}).then(()=>{
  assert.equal(requests,1);
  assert.equal(parts,4,'The 9 MB image must be sent in three parts plus one retry');
  console.log('Print module, limits, print size, paired zoom and raster download passed.');
}).catch(error=>{ console.error(error); process.exitCode = 1; });
