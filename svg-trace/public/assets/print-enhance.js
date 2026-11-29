(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('print-controls'), ws = $('ws');
  if (!form || !ws) return;
  const settings = $('print-settings'), view = $('print-view'), original = $('print-original'), result = $('print-result');
  const scale = $('print-scale'), width = $('print-width'), ppi = $('print-ppi'), format = $('print-format');
  const run = $('print-run'), download = $('print-download'), progress = $('print-progress'), status = $('print-status');
  const panes = [...view.querySelectorAll('.print-image-pane')], zoomButtons = [...view.querySelectorAll('[data-print-zoom]')];
  const zoomIn = $('print-zoom-in'), zoomOut = $('print-zoom-out'), zoomLevel = $('print-zoom-level');
  const originalPpi = $('print-original-ppi');
  const maxSide = 8192, maxPixels = 24000000;
  const partBytes = Number(ws.dataset.printPartBytes) || 4194304;
  const endpoint = ws.dataset.convertUrl.replace(/\/convert$/,'/enhance');
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  let source = null, request = null, resultUrl = '', completed = null, zoom = 'fit';

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('err',error);
  }
  function dimensions(w,h,unit = 'px') {
    return w.toLocaleString() + ' × ' + h.toLocaleString() + ' ' + unit;
  }
  function plan() {
    if (!source?.ready || !Number.isInteger(+ppi.value) || +ppi.value<72 || +ppi.value>600 ||
        (scale.value==='width' && (!width.validity.valid || +width.value<1))) return null;
    let density = +ppi.value;
    if (!source.width) return {density};
    const ratio = source.width/source.height;
    const heightFor = w=>Math.max(1,Math.min(maxSide,Math.round(source.height*w/source.width)));
    const requested = scale.value==='width' ? Math.max(1,Math.round(+width.value*density/25.4)) : source.width*+scale.value;
    let w = Math.min(requested,Math.max(1,Math.floor(Math.min(maxSide,maxSide*source.width/source.height,
      Math.sqrt(maxPixels*source.width/source.height)))));
    while (w*heightFor(w)>maxPixels) w--;
    const fitted = w<requested;
    if (scale.value==='width' && fitted) {
      density = Math.max(1,Math.floor(w*25.4/+width.value));
      w = Math.min(w,Math.max(1,Math.round(+width.value*density/25.4)));
    }
    const h = heightFor(w);
    return {w,h,density,fitted:fitted || Math.round(w/ratio)>h};
  }
  function refresh() {
    width.disabled = $('print-width-field').hidden = scale.value!=='width';
    $('print-cleanup-value').textContent = $('print-cleanup').value;
    $('print-sharpen-value').textContent = $('print-sharpen').value;
    const target = plan(), display = completed || target;
    $('print-size').textContent = display?.w ? dimensions(display.w,display.h)+' · '+
      dimensions(Math.round(display.w*25.4/display.density),Math.round(display.h*25.4/display.density),'mm')+
      ' · '+display.density+' PPI' : display ? 'Output size will be calculated on the server.' : '';
    $('print-fit-note').textContent = display?.fitted ? 'Automatically resized to fit the print output limits.' : '';
    $('print-source-density').textContent = display?.w && source.width ? 'Original detail at this print size · '+
      Math.round(source.width*display.density/display.w)+' PPI' : '';
    run.disabled = !!request || !target;
    return target;
  }
  function clearResult() {
    completed = null;
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = '';
    result.removeAttribute('src');
    result.hidden = download.hidden = true;
    download.removeAttribute('href');
    $('print-result-size').textContent = '';
    $('print-awaiting').hidden = false;
  }
  function setBusy(busy) {
    settings.disabled = busy;
    progress.removeAttribute('value');
    progress.hidden = !busy;
    refresh();
  }
  function comparisonSize() {
    if (completed) return completed;
    const target = plan();
    return target?.w ? target : source;
  }
  function fitFactor(pane) {
    const size = comparisonSize();
    const w = size?.w || size?.width, h = size?.h || size?.height;
    return w && h ? Math.min(pane.clientWidth/w,pane.clientHeight/h) : 1;
  }
  function imageRect(pane) {
    const img = pane.querySelector('img');
    if (img.hidden || !img.naturalWidth) return null;
    const rect = img.getBoundingClientRect();
    if (zoom!=='fit') return rect;
    const factor = Math.min(rect.width/img.naturalWidth,rect.height/img.naturalHeight);
    const w = img.naturalWidth*factor, h = img.naturalHeight*factor;
    return {left:rect.left+(rect.width-w)/2,top:rect.top+(rect.height-h)/2,width:w,height:h};
  }
  function setZoom(value,pivot) {
    zoom = value;
    view.dataset.zoom = value;
    const size = comparisonSize(), width = size?.w || size?.width;
    if (value!=='fit' && width) view.style.setProperty('--print-preview-width',width*Number(value)+'px');
    zoomLevel.textContent = value==='fit' ? 'Fit' : Math.round(Number(value)*100)+'%';
    zoomIn.disabled = zoomOut.disabled = !width;
    for (const button of zoomButtons) button.setAttribute('aria-pressed',String(button.dataset.printZoom===value));
    for (const pane of panes) {
      const img = pivot && imageRect(pane);
      if (!img) { pane.scrollTo(0,0); continue; }
      const rect = pane.getBoundingClientRect();
      pane.scrollTo({
        left:pane.scrollLeft+img.left-rect.left+pivot.x*img.width-pivot.localX,
        top:pane.scrollTop+img.top-rect.top+pivot.y*img.height-pivot.localY,
      });
    }
  }
  function adjustZoom(multiplier,pane,clientX,clientY) {
    const img = imageRect(pane);
    if (!img?.width || !img.height) return;
    const fit = fitFactor(pane);
    const current = zoom==='fit' ? fit : Number(zoom);
    const next = Math.max(Math.min(fit/2,.125),Math.min(8,current*multiplier));
    const rect = pane.getBoundingClientRect();
    const x = clientX ?? rect.left+pane.clientWidth/2;
    const y = clientY ?? rect.top+pane.clientHeight/2;
    setZoom(String(next),{
      x:Math.max(0,Math.min(1,(x-img.left)/img.width)), y:Math.max(0,Math.min(1,(y-img.top)/img.height)),
      localX:x-rect.left, localY:y-rect.top,
    });
  }
  function settingsChanged() {
    clearResult();
    const target = refresh();
    setZoom(zoom);
    if (source?.ready) message(target ? 'Ready to enhance.' : 'Enter a valid print width and resolution.',!target);
  }
  form.addEventListener('input',settingsChanged);
  for (const button of zoomButtons) button.addEventListener('click',()=>setZoom(button.dataset.printZoom));
  const previewPane = () => original.hidden ? panes[1] : panes[0];
  zoomIn.addEventListener('click',()=>adjustZoom(1.25,previewPane()));
  zoomOut.addEventListener('click',()=>adjustZoom(1/1.25,previewPane()));
  for (const [index,pane] of panes.entries()) {
    pane.addEventListener('scroll',()=>{
      const other = panes[1-index];
      if (other.scrollLeft!==pane.scrollLeft || other.scrollTop!==pane.scrollTop) other.scrollTo(pane.scrollLeft,pane.scrollTop);
    });
    pane.addEventListener('wheel',event=>{
      if (!event.deltaY || !imageRect(pane)) return;
      event.preventDefault();
      const delta = event.deltaY*(event.deltaMode===1 ? 16 : event.deltaMode===2 ? pane.clientHeight : 1);
      const factor = Math.exp(Math.max(-.45,Math.min(.45,-delta*.002)));
      adjustZoom(factor,pane,event.clientX,event.clientY);
    },{passive:false});
    let pan;
    pane.addEventListener('pointerdown',event=>{
      if (event.button!==0 || event.pointerType==='touch' || zoom==='fit' ||
          !imageRect(pane) || (pane.scrollWidth<=pane.clientWidth && pane.scrollHeight<=pane.clientHeight)) return;
      const rect = pane.getBoundingClientRect();
      if (event.clientX>=rect.left+pane.clientWidth || event.clientY>=rect.top+pane.clientHeight) return;
      pan = {id:event.pointerId,x:event.clientX,y:event.clientY,left:pane.scrollLeft,top:pane.scrollTop};
      pane.setPointerCapture(event.pointerId);
      pane.classList.add('panning');
    });
    pane.addEventListener('pointermove',event=>{
      if (!pan || event.pointerId!==pan.id) return;
      pane.scrollTo(pan.left+pan.x-event.clientX,pan.top+pan.y-event.clientY);
    });
    pane.addEventListener('lostpointercapture',()=>{ pan = null; pane.classList.remove('panning'); });
  }

  ws.addEventListener('st:print-source',async event=>{
    request?.abort();
    request = null;
    clearResult();
    source = null;
    original.removeAttribute('src');
    original.hidden = $('print-original-unavailable').hidden = true;
    $('print-original-size').textContent = '';
    originalPpi.textContent = '';
    setZoom('fit');
    setBusy(false);
    view.hidden = !event.detail?.url;
    if (view.hidden) { message('Open a PNG, JPEG, or WebP to begin.'); return; }
    const image = {file:event.detail.file,url:event.detail.url};
    source = image;
    original.src = image.url;
    originalPpi.textContent = 'Reading PPI…';
    Promise.resolve(window.svgTracePrintDensity?.(image.file)).catch(()=>null).then(density=>{
      if (source!==image) return;
      if (!density) { originalPpi.textContent = 'PPI not embedded'; return; }
      const [x,y] = density.map(number=>(Math.round(number*10)/10).toLocaleString());
      originalPpi.textContent = (x===y ? x : x+' × '+y)+' PPI';
    });
    message('Reading the original image…');
    try {
      await original.decode();
      if (source!==image) return;
      image.width = original.naturalWidth;
      image.height = original.naturalHeight;
      original.hidden = false;
      $('print-original-size').textContent = dimensions(image.width,image.height);
    } catch (_) {
      if (source!==image) return;
      $('print-original-unavailable').hidden = false;
    }
    image.ready = true;
    settingsChanged();
    setZoom('fit');
  });
  function sendPrint(url,body,signal,headers,onUpload,onUploaded) {
    return new Promise((resolve,reject)=>{
      if (signal.aborted) { reject(Error('Upload cancelled.')); return; }
      const xhr = new XMLHttpRequest();
      xhr.open('POST',url);
      xhr.responseType = 'blob';
      xhr.timeout = 75000;
      xhr.setRequestHeader('X-CSRF-Token',csrf);
      for (const [name,value] of Object.entries(headers)) xhr.setRequestHeader(name,value);
      if (onUpload) xhr.upload.onprogress = event=>{ if (!signal.aborted && event.lengthComputable) onUpload(event); };
      if (onUploaded) xhr.upload.onload = ()=>{ if (!signal.aborted) onUploaded(); };
      const fail = (message,retryable)=>reject(Object.assign(Error(message),{retryable}));
      xhr.onload = async ()=>{
        if (xhr.status>=200 && xhr.status<300) {
          resolve({blob:xhr.response,density:Number(xhr.getResponseHeader('X-Print-PPI')),
            originalWidth:Number(xhr.getResponseHeader('X-Print-Source-Width')),
            originalHeight:Number(xhr.getResponseHeader('X-Print-Source-Height'))});
          return;
        }
        let error = 'The server could not enhance this image ('+xhr.status+'). Try again.';
        try { error = JSON.parse(await xhr.response.text()).error || error; } catch (_) { /* Web server response. */ }
        fail(error,xhr.status>=500);
      };
      xhr.onerror = ()=>fail('The connection stopped during the upload or processing. Try again.',true);
      xhr.ontimeout = ()=>fail('The upload or processing timed out. Try again.',true);
      xhr.onabort = ()=>fail('Upload cancelled.',false);
      const cancel = ()=>xhr.abort();
      signal.addEventListener('abort',cancel,{once:true});
      xhr.onloadend = ()=>signal.removeEventListener('abort',cancel);
      xhr.send(body);
    });
  }
  function uploadProgress(loaded,total) {
    progress.max = total;
    progress.value = loaded;
    message('Uploading image… '+Math.floor(100*loaded/total)+'%');
  }
  function processing() {
    progress.removeAttribute('value');
    message('Enhancing and resizing the image…');
  }
  async function enhanceImage(input,body,signal) {
    if (input.size<=1048576) {
      body.append('image',input);
      return sendPrint(endpoint,body,signal,{},event=>uploadProgress(event.loaded,event.total),processing);
    }
    const id = crypto.randomUUID().replaceAll('-','');
    const partUrl = endpoint+'-part';
    const headers = {'X-Print-Upload':id,'X-Print-Total':input.size};
    try {
      for (let offset=0;offset<input.size;offset+=partBytes) {
        const end = Math.min(input.size,offset+partBytes);
        const part = input.slice(offset,end,'application/octet-stream');
        const partHeaders = {...headers,'X-Print-Offset':offset};
        const report = event=>uploadProgress(offset+event.loaded,input.size);
        for (let attempt=0; ;attempt++) {
          try {
            const reply = await sendPrint(partUrl,part,signal,partHeaders,report);
            const {received} = JSON.parse(await reply.blob.text());
            if (received<end) throw Error('The server did not receive this part of the image.');
            break;
          } catch (error) {
            if (!error.retryable || attempt>=2 || signal.aborted) throw error;
            message('Retrying this part of the upload…');
            await new Promise(resolve=>setTimeout(resolve,500));
          }
        }
      }
      body.append('upload_id',id);
      body.append('upload_size',input.size);
      processing();
      return await sendPrint(endpoint,body,signal,{});
    } catch (error) {
      fetch(partUrl,{method:'POST',headers:{...headers,'X-CSRF-Token':csrf,'X-Print-Cancel':'1'},keepalive:true}).catch(()=>{});
      throw error;
    }
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const target = refresh();
    if (request || !target) return;
    const controller = new AbortController();
    const output = format.value, input = source.file;
    const body = new FormData();
    body.append('scale',scale.value);
    body.append('width_mm',width.value);
    body.append('ppi',ppi.value);
    body.append('cleanup',$('print-cleanup').value);
    body.append('sharpen',$('print-sharpen').value);
    body.append('format',output);
    request = controller;
    clearResult();
    setBusy(true);
    message('Uploading image…');
    try {
      const {blob,density,originalHeight,originalWidth} = await enhanceImage(input,body,controller.signal);
      if (request!==controller) return;
      if (originalWidth>0 && originalHeight>0) {
        source.width = originalWidth;
        source.height = originalHeight;
        $('print-original-size').textContent = dimensions(originalWidth,originalHeight);
      }
      if (blob?.type!=='image/'+output || !blob.size) throw Error('No print image was returned. Try again.');
      result.src = resultUrl = URL.createObjectURL(blob);
      await result.decode();
      if (request!==controller) return;
      completed = {w:result.naturalWidth,h:result.naturalHeight,density:density || target.density,fitted:plan()?.fitted};
      result.hidden = download.hidden = false;
      $('print-awaiting').hidden = true;
      $('print-result-size').textContent = dimensions(result.naturalWidth,result.naturalHeight);
      download.href = resultUrl;
      const basename = input.name.replace(/\.[^.]+$/,'') || 'image';
      download.download = basename+'-print-'+result.naturalWidth+'x'+result.naturalHeight+'.'+(output==='png'?'png':'jpg');
      setZoom(zoom);
      message('Ready to compare and download.');
    } catch (error) {
      if (request!==controller) return;
      clearResult();
      message(error.message,true);
    } finally {
      if (request===controller) { request = null; setBusy(false); }
    }
  });
})();
