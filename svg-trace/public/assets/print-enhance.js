(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('print-controls'), ws = $('ws');
  if (!form || !ws) return;
  const settings = $('print-settings'), view = $('print-view'), original = $('print-original'), result = $('print-result');
  const scale = $('print-scale'), width = $('print-width'), ppi = $('print-ppi'), format = $('print-format');
  const run = $('print-run'), download = $('print-download'), progress = $('print-progress'), status = $('print-status');
  const panes = [...view.querySelectorAll('.print-image-pane')], zoomButtons = [...view.querySelectorAll('[data-print-zoom]')];
  const sourceSideLimit = Number(ws.dataset.printMaxSide), sourcePixelLimit = Number(ws.dataset.printMaxPixels);
  let source = null, request = null, resultUrl = '', zoom = 'fit';

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('err',error);
  }
  function dimensions(w,h,unit = 'px') {
    return w.toLocaleString() + ' × ' + h.toLocaleString() + ' ' + unit;
  }
  function plan() {
    if (!source?.width || !Number.isInteger(+ppi.value) || +ppi.value<72 || +ppi.value>600 ||
        (scale.value==='width' && (!width.validity.valid || +width.value<1))) return null;
    const density = +ppi.value;
    const w = scale.value==='width' ? Math.max(1,Math.round(+width.value*density/25.4)) : source.width*+scale.value;
    const h = Math.max(1,Math.round(source.height*w/source.width));
    return {w,h,density,overLimit:w>8192 || h>8192 || w*h>24000000};
  }
  function refresh() {
    width.disabled = $('print-width-field').hidden = scale.value!=='width';
    $('print-cleanup-value').textContent = $('print-cleanup').value;
    $('print-sharpen-value').textContent = $('print-sharpen').value;
    const target = plan();
    $('print-size').textContent = target ? dimensions(target.w,target.h)+' · '+
      dimensions(Math.round(target.w*25.4/target.density),Math.round(target.h*25.4/target.density),'mm') : '';
    $('print-source-density').textContent = target ? 'Original detail at this print size · '+
      Math.round(source.width*target.density/target.w)+' PPI' : '';
    $('print-size').classList.toggle('err',!!target?.overLimit);
    run.disabled = !!request || !target || target.overLimit;
    return target;
  }
  function clearResult() {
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
  function setZoom(value) {
    zoom = value;
    view.dataset.zoom = value;
    if (value!=='fit' && source?.width) {
      const outputWidth = result.naturalWidth || plan()?.w || source.width;
      view.style.setProperty('--print-preview-width',outputWidth*Number(value)+'px');
    }
    for (const button of zoomButtons) button.setAttribute('aria-pressed',String(button.dataset.printZoom===value));
    for (const pane of panes) pane.scrollTo(0,0);
  }
  function settingsChanged() {
    clearResult();
    const target = refresh();
    setZoom(zoom);
    if (target?.overLimit) message('Reduce the size or PPI. The limit is 8,192 pixels per side and 24 megapixels.',true);
    else if (source?.width) message(target ? 'Ready to enhance.' : 'Enter a valid print width and resolution.',!target);
  }
  form.addEventListener('input',settingsChanged);
  for (const button of zoomButtons) button.addEventListener('click',()=>setZoom(button.dataset.printZoom));
  for (const [index,pane] of panes.entries()) pane.addEventListener('scroll',()=>{
    const other = panes[1-index];
    if (other.scrollLeft!==pane.scrollLeft || other.scrollTop!==pane.scrollTop) other.scrollTo(pane.scrollLeft,pane.scrollTop);
  });

  ws.addEventListener('st:print-source',async event=>{
    request?.abort();
    request = null;
    clearResult();
    source = null;
    original.removeAttribute('src');
    $('print-original-size').textContent = '';
    setBusy(false);
    view.hidden = !event.detail?.url;
    if (view.hidden) { message('Open a PNG, JPEG, or WebP to begin.'); return; }
    const image = {file:event.detail.file,url:event.detail.url};
    source = image;
    original.src = image.url;
    message('Reading the original image…');
    try {
      await original.decode();
      if (source!==image) return;
      if (Math.max(original.naturalWidth,original.naturalHeight)>sourceSideLimit ||
          original.naturalWidth*original.naturalHeight>sourcePixelLimit) {
        $('print-original-size').textContent = dimensions(original.naturalWidth,original.naturalHeight);
        message('Print accepts up to '+sourceSideLimit.toLocaleString()+' pixels per side and '+sourcePixelLimit/1000000+' megapixels.',true);
        return;
      }
      image.width = original.naturalWidth;
      image.height = original.naturalHeight;
      $('print-original-size').textContent = dimensions(image.width,image.height);
      settingsChanged();
      setZoom('fit');
    } catch (_) {
      if (source===image) message('This image could not be opened. Try another PNG, JPEG, or WebP.',true);
    }
  });
  function sendImage(body,signal) {
    return new Promise((resolve,reject)=>{
      const xhr = new XMLHttpRequest();
      xhr.open('POST',ws.dataset.convertUrl.replace(/\/convert$/,'/enhance'));
      xhr.responseType = 'blob';
      xhr.timeout = 300000;
      xhr.setRequestHeader('X-CSRF-Token',document.querySelector('meta[name="csrf-token"]').content);
      xhr.upload.onprogress = event=>{
        if (signal.aborted || !event.lengthComputable) return;
        progress.max = event.total;
        progress.value = event.loaded;
        message('Uploading image… '+Math.round(100*event.loaded/event.total)+'%');
      };
      xhr.upload.onload = ()=>{
        if (signal.aborted) return;
        progress.removeAttribute('value');
        message('Enhancing and resizing the image…');
      };
      xhr.onload = async ()=>{
        if (xhr.status>=200 && xhr.status<300) { resolve(xhr.response); return; }
        let error = 'The server could not enhance this image ('+xhr.status+'). Try again.';
        try { error = JSON.parse(await xhr.response.text()).error || error; } catch (_) { /* Web server response. */ }
        reject(Error(error));
      };
      xhr.onerror = ()=>reject(Error('The connection stopped during the upload or processing. Try again.'));
      xhr.ontimeout = ()=>reject(Error('The upload or processing timed out. Try again.'));
      xhr.onabort = ()=>reject(Error('Upload cancelled.'));
      signal.addEventListener('abort',()=>xhr.abort(),{once:true});
      xhr.send(body);
    });
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const target = refresh();
    if (request || !target || target.overLimit) return;
    const controller = new AbortController();
    const output = format.value, input = source.file;
    const body = new FormData();
    body.append('image',input);
    body.append('scale',scale.value);
    body.append('width_mm',width.value);
    body.append('ppi',target.density);
    body.append('cleanup',$('print-cleanup').value);
    body.append('sharpen',$('print-sharpen').value);
    body.append('format',output);
    request = controller;
    clearResult();
    setBusy(true);
    message('Uploading image…');
    try {
      const blob = await sendImage(body,controller.signal);
      if (request!==controller) return;
      if (blob?.type!=='image/'+output || !blob.size) throw Error('No print image was returned. Try again.');
      result.src = resultUrl = URL.createObjectURL(blob);
      await result.decode();
      if (request!==controller) return;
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
