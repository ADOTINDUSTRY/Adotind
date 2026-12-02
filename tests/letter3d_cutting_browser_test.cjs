'use strict';
// Isolated real-browser regression for the integrated cutting editor. No real
// account, server, database or customer data is accessed.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const chrome=process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(fs.existsSync);
if(!chrome || !fs.existsSync(chrome) || typeof WebSocket!=='function'){console.log('Skipped cutting browser integration: Chrome and Node WebSocket are required (set CHROME_PATH).');process.exit(0)}
const standard={version:1,front:{material:'white opal acrylic',thickness_mm:3,offset_outside_mm:1,overhang_reference:'outside'},side:{material:'aluminium',thickness_mm:.6,acrylic_groove_depth_mm:1.2,groove_width_mm:1.2},back:{material:'white PVC',thickness_mm:10},front_and_side_film:'Avery Dennison 500 Event Film'};
const fixture=`<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>.quote-workspace [hidden]{display:none!important}.letter3d-preview{width:700px;height:300px}.letter3d-three{position:absolute;width:700px;height:300px}svg{width:700px;height:300px}</style></head><body><div class="quote-workspace"><section data-letter3d data-csrf="fixture" data-geometry-src="/public/assets/js/letter3d-manufacturing.js" data-dxf-src="/public/assets/js/letter3d-dxf.js" data-clipper-src="/public/assets/js/neon-clipper.js" data-renderer-src="/public/assets/js/letter3d-renderer.js">
<script type="application/json" data-letter-construction>${JSON.stringify(standard)}</script>
<div data-letter-stage><div class="letter3d-preview"><span data-letter-preview></span><div data-letter-three></div></div></div><span data-letter-render-status></span>
<details data-letter-cutting open><svg data-letter-cutting-svg hidden></svg><span data-letter-cutting-status></span><span data-letter-cutting-dimensions></span><span data-letter-cutting-instructions></span><select data-letter-export-format><option value="dxf">DXF</option><option value="pdf">PDF</option></select><button data-letter-export-dxf disabled>Export</button><button data-letter-tech-view disabled aria-pressed="false">Inspect</button></details>
<select data-letter-product><option value="1" data-min-width="1" data-max-width="10000" data-min-height="1" data-max-height="10000" data-max-chars="100" data-max-quantity="10">Fixture</option></select>
<textarea data-letter-text>O</textarea><select data-letter-font><option value="sans">Sans</option></select><input type="color" data-letter-colour value="#ffffff"><input data-letter-width type="number" value=""><input data-letter-height type="number"><input data-letter-quantity type="number" value="1">
<div data-letter-line="0"><input data-letter-line-text value="O"><select data-letter-line-font><option value="sans">Sans</option></select><input type="color" data-letter-line-colour value="#ffffff"><input type="color" data-letter-line-side-colour value="#777777"><input data-letter-line-x value="0"><input data-letter-line-y value="0"><input data-letter-line-rotation value="0"><button data-letter-remove-line>Remove</button></div>
<p data-letter-limits></p><span data-letter-price></span><span data-letter-tax></span><button data-letter-send disabled>Send</button><span data-letter-status></span><input data-letter-name><input data-letter-email><input data-letter-phone>
</section></div><script>window.exported=null;window.downloadName='';const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.exported=blob;return create(blob)};HTMLAnchorElement.prototype.click=function(){window.downloadName=this.download}</script><script defer src="/public/assets/js/letter3d-editor.js"></script></body></html>`;
function layeredPdf() {
 const content='/OC /Visible BDC\n72 72 144 72 re\n108 90 36 18 re\nf*\nEMC\n' +
   '/OC /Hidden BDC\n/Span BMC\n10 10 350 280 re S\nEMC\nEMC\n';
 const objects=[
   '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R] /D << /Order [5 0 R 6 0 R] /BaseState /ON /OFF [6 0 R] >> >> >>',
   '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
   '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Properties << /Visible 5 0 R /Hidden 6 0 R >> >> /Contents 4 0 R >>',
   `<< /Length ${content.length} >>\nstream\n${content}endstream`,
   '<< /Type /OCG /Name (Letter outlines) >>',
   '<< /Type /OCG /Name (Hidden reference) >>',
 ];
 let pdf='%PDF-1.5\n';
 const offsets=objects.map((obj,i)=>{
   const offset=pdf.length;
   pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;
   return `${String(offset).padStart(10,'0')} 00000 n \n`;
 });
 return pdf+`xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}
let revision=1,offset=1,estimatePayloads=[],fetchCount=0;
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(fixture);return}
 if(pathname==='/__change' && req.method==='POST'){revision=2;offset=2;res.writeHead(200).end('ok');return}
 if(pathname==='/online-quote/letters3d/construction'){fetchCount++;res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({construction:{...standard,version:revision,front:{...standard.front,offset_outside_mm:offset}}}));return}
 if(pathname==='/online-quote/letters3d/estimate'&&req.method==='POST'){let data='';req.on('data',s=>data+=s);req.on('end',()=>{try{estimatePayloads.push(JSON.parse(data))}catch(_){}res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({estimate:{total:100,vat_percent:19,quote_token:'fixture'},request_key:'fixture'}))});return}
 if(!pathname.startsWith('/public/') && pathname!=='/tests/fixtures/aspire10-letter-a.pdf'){res.writeHead(404).end();return}
 const f=path.resolve(root,'.'+pathname);if(!f.startsWith(root+path.sep)){res.writeHead(403).end();return}
 try{const body=fs.readFileSync(f);res.writeHead(200,{'Content-Type':f.endsWith('.js')?'text/javascript':f.endsWith('.ttf')?'font/ttf':'application/octet-stream'});res.end(body)}catch(_){res.writeHead(404).end()}
});
const pause=ms=>new Promise(r=>setTimeout(r,ms));let proc,ws,tempDir;
server.listen(0,'127.0.0.1',async()=>{try{
 const port=server.address().port;tempDir=fs.mkdtempSync(path.join(os.tmpdir(),'adotind-cutting-browser-'));
 proc=spawn(chrome,['--headless=new','--disable-gpu-sandbox','--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--remote-debugging-port=0','--user-data-dir='+tempDir,'about:blank'],{windowsHide:true,stdio:'ignore'});
 let debugPort;for(let i=0;i<100;i++){try{debugPort=fs.readFileSync(path.join(tempDir,'DevToolsActivePort'),'utf8').split('\n')[0];break}catch(_){await pause(100)}}if(!debugPort)throw Error('Chrome failed to start');
 const target=await(await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent('http://127.0.0.1:'+port+'/')}`,{method:'PUT'})).json();ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}};const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};await send('Page.enable');await send('Runtime.enable');await pause(900);
 await evalJs(`(()=>{const e=document.querySelector('[data-letter-width]');e.value='500';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 const waitFor=async(fn,label)=>{for(let i=0;i<100;i++){const value=await evalJs(fn);if(value)return value;await pause(100)}throw Error('Timed out: '+label+'; status='+await evalJs(`document.querySelector('[data-letter-cutting-status]').textContent`))};
 await waitFor(`!document.querySelector('[data-letter-export-dxf]').disabled`,'initial cutting geometry');
 let view=await evalJs(`(()=>{const svg=document.querySelector('[data-letter-cutting-svg]'),paths=svg.querySelectorAll('path'),face=paths[0]?.getBBox(),groove=paths[1]?.getBBox();return {hidden:svg.hasAttribute('hidden'),display:getComputedStyle(svg).display,height:document.querySelector('[data-letter-height]').value,dimensions:document.querySelector('[data-letter-cutting-dimensions]').textContent,faceX:face?.x,grooveX:groove?.x,pathCount:paths.length}})()`);
 assert.equal(view.hidden,false,'SVG hidden attribute must be removed');assert.notEqual(view.display,'none','SVG must be visible');assert.equal(view.pathCount,2);assert.ok(Number(view.height)>0,'Height must be calculated automatically');assert.match(view.dimensions,/reference: 2 mm/);assert.match(view.dimensions,/leaves 0.8 mm/);assert.ok(Math.abs((view.grooveX-view.faceX)-2)<.03,'Reference must be 2 mm inside face: '+JSON.stringify(view));
 await waitFor(`document.querySelector('[data-letter-render-status]').textContent.includes('3D preview')`,'3D renderer');await waitFor(`!document.querySelector('[data-letter-tech-view]').disabled`,'technical view ready');
 await evalJs(`document.querySelector('[data-letter-tech-view]').click()`);await waitFor(`document.querySelector('[data-letter-tech-view]').getAttribute('aria-pressed')==='true' && document.querySelector('[data-letter-render-status]').textContent.includes('Acrylic inspection')`,'technical 3D view');
 await evalJs(`document.querySelector('[data-letter-export-dxf]').click()`);await waitFor('!!window.exported','first DXF export');const first=await evalJs(`(async()=>({name:window.downloadName,text:await window.exported.text()}))()`);assert.match(first.text,/FACE_CUT/);assert.match(first.text,/GROOVE_REFERENCE/);assert.match(first.text,/AC1009/);assert.match(first.name,/\.dxf$/i);
 await evalJs(`window.exported=null;document.querySelector('[data-letter-export-format]').value='pdf';document.querySelector('[data-letter-export-dxf]').click()`);
 await waitFor('window.downloadName.endsWith(".pdf") && !!window.exported','full-size PDF export');
 const roundtrip=await evalJs(`(async()=>{const pdf=window.exported;const {pdfCuttingDxf}=await import('/public/assets/js/cutting-pdf.js');return pdfCuttingDxf(new Uint8Array(await pdf.arrayBuffer()))})()`);
 assert.match(roundtrip,/FACE_CUT/);assert.match(roundtrip,/GROOVE_REFERENCE/);
 const coords=(d,code)=>{const rows=d.trimEnd().split(/\r?\n/),v=[];let entity='';for(let i=0;i<rows.length;i+=2){if(rows[i]==='0')entity=rows[i+1];if(rows[i]===code && ['VERTEX','LWPOLYLINE'].includes(entity))v.push(Number(rows[i+1]));}return v};
 for(const code of ['10','20']){const source=coords(first.text,code),pdf=coords(roundtrip,code);assert.equal(pdf.length,source.length);assert.ok(source.every((v,i)=>Math.abs(pdf[i]-v)<.002),'PDF import reproduces each vertex in millimetres');}
 const aspireDxf=await evalJs(`(async()=>{const r=await fetch('/tests/fixtures/aspire10-letter-a.pdf');const {pdfCuttingDxf}=await import('/public/assets/js/cutting-pdf.js');return pdfCuttingDxf(new Uint8Array(await r.arrayBuffer()));})()`);
 for(const [code,expected] of [['10',151.657],['20',178.633]]){const vertices=coords(aspireDxf,code);assert.ok(Math.abs(Math.max(...vertices)-Math.min(...vertices)-expected)<.01,'Aspire PDF preserves the authored size');}
 const layeredDxf=await evalJs(`(async()=>{const {pdfCuttingDxf}=await import('/public/assets/js/cutting-pdf.js');return pdfCuttingDxf(new TextEncoder().encode(${JSON.stringify(layeredPdf())}));})()`);
 assert.equal((layeredDxf.match(/\nLWPOLYLINE\n/g) || []).length,2,'Visible even-odd fill exports both the outline and hole, excluding hidden paths');
 for (const [code, expected] of [['10',50.8],['20',25.4]]) {
   const vertices=coords(layeredDxf,code);
   assert.ok(Math.abs(Math.max(...vertices)-Math.min(...vertices)-expected)<.002,'Hidden artwork must not affect cutting bounds');
 }
 await evalJs(`document.querySelector('[data-letter-export-format]').value='dxf'`);
 await evalJs(`(async()=>{window.exported=null;await fetch('/__change',{method:'POST'});document.querySelector('[data-letter-export-dxf]').click()})()`);await waitFor(`document.querySelector('[data-letter-cutting-dimensions]').textContent.includes('Groove reference: 2 mm') && !document.querySelector('[data-letter-export-dxf]').disabled`,'recomputed revised construction');assert.equal(await evalJs('window.exported'),null,'Changed settings must not export the stale DXF');
 view=await evalJs(`(()=>{let p=document.querySelector('[data-letter-cutting-svg]').querySelectorAll('path');return {face:p[0].getBBox().x,groove:p[1].getBBox().x,hidden:document.querySelector('[data-letter-cutting-svg]').hasAttribute('hidden')}})()`);assert.equal(view.hidden,false);assert.ok(Math.abs((view.groove-view.face)-2)<.03,'The 2 mm reference offset must remain fixed for this method');
 await evalJs(`document.querySelector('[data-letter-export-dxf]').click()`);await waitFor('!!window.exported','updated DXF export');const second=await evalJs(`window.exported.text()`);assert.match(second,/GROOVE_REFERENCE/);assert.ok(fetchCount>=3,'Construction must be rechecked before export');for(let i=0;i<40&&!estimatePayloads.some(x=>x.construction_revision===2);i++)await pause(100);assert.ok(estimatePayloads.some(x=>x.construction_revision===2),'Revised settings must reprice using the new revision');
 const setDimension=(key,value)=>evalJs(`(()=>{const input=document.querySelector('[data-letter-'+${JSON.stringify(key)}+']');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await setDimension('height','178.6');
 await waitFor("!document.querySelector('[data-letter-export-dxf]').disabled",'height-driven geometry');
 const computedWidth=Number(await evalJs("document.querySelector('[data-letter-width]').value"));
 assert.ok(computedWidth>0 && computedWidth!==500);
 await evalJs("window.exported=null;document.querySelector('[data-letter-export-dxf]').click()");
 await waitFor('!!window.exported','height-driven DXF');
 const fitted=await evalJs('window.exported.text()');
 for (const [code,dimension] of [['10',computedWidth],['20',178.6]]) {
   const vertices=coords(fitted,code);assert.ok(Math.abs(Math.max(...vertices)-Math.min(...vertices)-dimension)<.02);
 }
 for(let i=0;i<40&&!estimatePayloads.some(p=>Number(p.height_mm)===178.6 && Number(p.width_mm)===computedWidth);i++)await pause(100);
 assert.ok(estimatePayloads.some(p=>Number(p.height_mm)===178.6 && Number(p.width_mm)===computedWidth),'Estimate uses both linked dimensions');
 await setDimension('width','600');await setDimension('height','');
 assert.ok(await evalJs("document.querySelector('[data-letter-width]').value==='' && document.querySelector('[data-letter-export-dxf]').disabled"),'Clearing the active dimension invalidates the previous cut');
 console.log('3D cutting editor passed width- and height-driven quoting and exports.');
 }catch(e){console.error(e);process.exitCode=1}finally{if(ws)ws.close();if(proc)proc.kill();server.close();if(tempDir){try{const base=fs.realpathSync(os.tmpdir()),target=fs.realpathSync(tempDir);if(target.startsWith(base+path.sep)&&path.basename(target).startsWith('adotind-cutting-browser-'))fs.rmSync(target,{recursive:true,force:true})}catch(_){}}}});
