(() => {
  'use strict';
  const ws = document.getElementById('ws');
  if (!ws) return;
  const base = '/svg-trace';
  const convertUrl = ws.dataset.convertUrl;
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
  const presets = JSON.parse(ws.dataset.presets || '{}');
  const maxBytes = parseInt(ws.dataset.maxBytes || '0', 10);
  const $ = (id) => document.getElementById(id);
  const guide = $('trace-guide');
  if (guide) {
    const search = $('trace-guide-search'), results = $('trace-guide-results');
    const sections = [...results.querySelectorAll('[data-guide-section]')].map(section=>({
      section,
      title:section.querySelector('h3').textContent.toLowerCase(),
      entries:[...section.querySelectorAll('dl > div')].map(row=>({row,text:row.textContent.toLowerCase()})),
    }));
    function filterGuide() {
      const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
      let count = 0;
      for (const {section,title,entries} of sections) {
        const visible = entries.filter(({row,text})=> {
          row.hidden = !terms.every(term=>text.includes(term) || title.includes(term));
          return !row.hidden;
        }).length;
        section.hidden = !visible;
        count += visible;
      }
      $('trace-guide-empty').hidden = count>0;
      results.scrollTop = 0;
    }
    function openGuide() {
      if (guide.open || document.querySelector('dialog[open]')) return;
      search.value = '';
      filterGuide();
      guide.showModal();
    }
    document.querySelectorAll('[data-trace-guide]').forEach(button=>button.addEventListener('click',openGuide));
    search.addEventListener('input',filterGuide);
    document.addEventListener('keydown', event=>{
      if (event.key!=='?' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
          event.target.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (guide.open) guide.close();
      else if (!document.querySelector('dialog[open]')) openGuide();
      else return;
      event.preventDefault();
    });
  }
  const fileInput = $('file'), drop = $('drop'), go = $('go'), statusEl = $('status');
  const presetSel = $('preset'), view = $('view'), canvas = $('canvas'), auto = $('auto'), wire = $('wire');
  const imgO = $('img-original'), imgV = $('img-vector'), stats = $('stats'), dl = $('download');
  const figV = imgV.closest('figure');
  const imgBitmap = $('img-bitmap');
  const bitmapTab = ws.querySelector('[data-show="bitmap"]');
  const bitmapTools = $('bitmap-tools');
  const bitmapMode = $('bitmap-mode');
  const cutoff = ws.querySelector('[name="threshold"]');
  const previewBackground = $('preview-background'), previewBgColour = $('preview-bg-colour');
  const vectorColourMode = $('vector-colour-mode'), previewInk = $('preview-ink-colour');
  const editingBitmap = () => canvas.classList.contains('bitmap');
  const inspecting = () => canvas.classList.contains('inspect');
  const smooth = ws.querySelector('[name="segment_length"]');
  const compareSmooth = $('compare-smooth');
  let lastTraceRevision = -1;
  let bitmapUrl = '', bitmapRevision = -1;
  let detectedMode = '';
  const exts = JSON.parse(ws.dataset.exts || '[]');
  const previewable = JSON.parse(ws.dataset.preview || '[]');
  const progress = $('progress');
  const log = $('trace-log'), reset = $('trace-reset');
  const studio = ws.closest('.trace-studio');
  const studioModes = studio?.querySelectorAll('.studio-modes button');
  const studioExport = $('studio-export'), studioReset = $('studio-reset');
  const printMaxBytes = Number(ws.dataset.printMaxBytes) || maxBytes;
  const extOf = (name) => (name.split('.').pop() || '').toLowerCase();
  const fmtSize = (n) => n >= 1073741824 ? +(n / 1073741824).toFixed(1) + ' GB' : +(n / 1048576).toFixed(1) + ' MB';

  let pendingFile = null;   // chosen but not uploaded yet
  const needsPrint = file => !!(studio && maxBytes && file && file.size>maxBytes);
  const traceLimitMessage = () => 'Trace accepts images up to ' + fmtSize(maxBytes) + '. Open a smaller image or return to Print.';
  let sourceFileId = null;  // uploaded original, reused for re-traces
  let busy = false;
  let activeUpload = null, artworkSession = 0;
  let preparingBitmap = false;
  let again = false;        // settings changed while a trace was running
  let pollTimer = null, autoTimer = null;
  let svgUrl = '', wireUrl = '', sourceUrl = '';
  let vectorText = '', colouredUrl = '';
  let revision = 0;
  let vectorData = null, restoring = false, resumeTrace = false;
  let settingsTimer, lastSettings = '';
  const draft = convertUrl && window.createSvgTraceTabDraft?.(() => {
    if (document.getElementById('draft-warning')) return;
    const warning = document.createElement('p');
    warning.id = 'draft-warning'; warning.className = 'ws-status err'; warning.setAttribute('role','status');
    warning.textContent = 'This browser could not save the tab draft. Download your SVG before leaving.';
    statusEl.after(warning);
  });
  const save = patch => { if (draft && !restoring) draft.set(patch); };
  if (draft) window.svgTraceDraft = {editorChanged: snapshot => save({editor:snapshot})};
  function setStudioMode(mode) {
    if (!studio) return;
    studio.dataset.studioMode = mode;
    for (const button of studioModes) {
      if (button.dataset.studioMode===mode) button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
    $('studio-inspector-title').textContent = mode==='bitmap' ? 'Bitmap adjustments' : mode==='print' ? 'Print Enhance' : 'Trace settings';
  }
  function switchStudioMode(mode) {
    if (!studio) return;
    if (mode!=='points' && !$('ed').hidden) $('ed-apply').click();
    setStudioMode(mode);
    if (mode==='points' && !$('edit').hidden) {
      keepCurrentDrawing();
      ws.dispatchEvent(new Event('st:enter-points'));
    }
    if (mode==='bitmap' && !editingBitmap()) bitmapTab.click();
    if (mode==='compare' && !inspecting()) ws.querySelector('[data-show="inspect"]').click();
    if (mode==='trace' && (editingBitmap() || inspecting())) ws.querySelector('[data-show="split"]').click();
    if (mode!=='print' && needsPrint(pendingFile)) setStatus(traceLimitMessage(),'err');
    requestAnimationFrame(zoom.layout);
    saveSettings();
  }
  for (const button of studioModes || []) button.addEventListener('click',()=>switchStudioMode(button.dataset.studioMode));
  studio?.querySelectorAll('[data-studio-open]').forEach(button=>button.addEventListener('click',()=>fileInput.click()));
  studioExport?.addEventListener('click',()=>($('ed').hidden ? dl : $('ed-download')).click());
  studioReset?.addEventListener('click',()=>reset.click());
  ws.addEventListener('st:editor-open',()=>setStudioMode('points'));
  ws.addEventListener('st:editor-exit',()=>{
    if (!studio) return;
    setStudioMode('compare');
    requestAnimationFrame(zoom.layout);
    saveSettings();
  });
  const release = (url) => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); };
  const clearVector = () => {
    release(svgUrl); release(wireUrl);
    release(colouredUrl);
    vectorText = colouredUrl = '';
    if (vectorColourMode) $('preview-svg-colour').hidden = true;
    svgUrl = ''; wireUrl = '';
    imgV.removeAttribute('src');
    dl.removeAttribute('href'); dl.hidden = true;
    if (studioExport) studioExport.disabled = true;
    stats.textContent = '';
    ws.dispatchEvent(new CustomEvent('st:reset'));
  };

  const setStatus = (msg, kind = '') => {
    statusEl.textContent = msg;
    statusEl.className = 'ws-status' + (kind ? ' ' + kind : '');
  };
  const fmtBytes = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
  const refreshGo = () => {
    const printOnly = needsPrint(pendingFile);
    go.disabled = printOnly || (busy && !preparingBitmap) || (!pendingFile && !sourceFileId);
    if (printOnly && aiTrace) aiTrace.disabled = true;
    if (reset) reset.disabled = !pendingFile && !log.children.length && !editingBitmap();
    if (studioReset) studioReset.disabled = reset.disabled;
  };
  function addLog(message, error = false) {
    if (!log || log.lastElementChild?.textContent===message) return;
    const row = document.createElement('li');
    row.textContent = message;
    if (error) row.className = 'err';
    log.append(row);
    if (log.children.length>80) log.firstElementChild.remove();
    $('trace-activity').hidden = false;
    log.scrollTop = log.scrollHeight;
    refreshGo();
    saveSettings();
  }
  const aiTrace = $('ai-trace');
  async function openAiTrace(saved) {
    const file = pendingFile;
    if (!file) return;
    try {
      await window.svgTraceAI.traceImage(file, (text, width, height) => {
        if (pendingFile !== file) return;
        revision++; again = false; clearTimeout(autoTimer);
        clearVector();
        const blob = new Blob([text], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        render({status:'completed', duration_ms:0, input:{width,height}, output:{text,view_url:url,download_url:url,name:'ai-traced.svg',size_bytes:blob.size}});
        setStatus('AI drawing applied. Open Edit points to adjust its curves.', 'ok');
      }, saved);
    } catch (error) { setStatus(error.message || 'Could not open this image for AI tracing.', 'err'); }
  }
  aiTrace?.addEventListener('click', () => openAiTrace());

  // ---- settings ----
  const fields = () => ws.querySelectorAll('input[name][type="range"], input[name][type="radio"], input[name][type="color"],select[name="replace_from"]');
  const value = (name) => ws.querySelector(`input[name="${name}"]:checked`)?.value;
  const applyPreset = (name) => {
    const p = presets[name];
    if (!p) return;
    fields().forEach((el) => {
      if (!(el.name in p)) return;
      if (el.type === 'radio') el.checked = String(p[el.name]) === el.value;
      else el.value = p[el.name];
    });
    syncOutputs();
  };
  const syncOutputs = () => {
    if (compareSmooth) {
      compareSmooth.value = smooth.value;
      $('compare-level').textContent = smooth.value;
    }
    ws.querySelectorAll('input[name][type="range"]').forEach((el) => {
      const o = $('o-' + el.name);
      if (o) o.textContent = el.name === 'colors' && el.value === '0' ? 'Auto' : el.value;
    });
    const smart = presetSel.value === 'smart';
    const selectedMode = value('colormode');
    const mode = selectedMode === 'auto' ? detectedMode : selectedMode;
    if (bitmapTools) {
      bitmapTools.hidden = !editingBitmap();
      $('edit-bitmap').setAttribute('aria-expanded',String(editingBitmap()));
      bitmapMode.value = selectedMode;
      bitmapMode.options[0].disabled = !smart;
      $('bitmap-cutoff').value = cutoff.value;
      $('bitmap-cutoff-value').textContent = cutoff.value;
      canvas.classList.toggle('bitmap-bw',selectedMode==='bw');
    }
    const show = { smart, color: mode !== 'bw', palette: mode === 'color', bw: mode === 'bw',
      shapes: value('output') !== 'centerline', font: presetSel.value === 'font' && mode === 'bw',
      solid: presetSel.value === 'solid' && mode === 'bw' };
    go.textContent = editingBitmap() ? 'Trace this bitmap' :
      smart ? (dl.hidden ? 'Trace logo' : 'Trace again') : show.solid ? 'Trace solid logo' : 'Convert to SVG';
    ws.querySelectorAll('[data-only]').forEach((el) => { el.hidden = !show[el.dataset.only]; });
  };
  const scheduleAuto = () => {
    if (convertUrl) revision++;
    resumeTrace = !!pendingFile && (auto.checked || inspecting()) && !editingBitmap();
    saveSettings();
    clearTimeout(autoTimer);
    if (!(sourceFileId || pendingFile)) return;
    if (editingBitmap()) autoTimer = setTimeout(() => convert('bitmap'),350);
    else if (auto.checked || inspecting()) {
      if (inspecting()) setStatus('Updating the trace…');
      autoTimer = setTimeout(convert,650);
    }
  };
  presetSel.addEventListener('change', () => { applyPreset(presetSel.value); scheduleAuto(); });
  fields().forEach((el) => el.addEventListener('input', () => {
    syncOutputs();
    if (pendingFile && el.closest('.bitmap-tools') && !editingBitmap()) {
      revision++;
      bitmapTab.click();
    } else scheduleAuto();
  }));
  applyPreset(presetSel.value);
  bitmapMode?.addEventListener('change', () => {
    const radio = ws.querySelector(`input[name="colormode"][value="${bitmapMode.value}"]`);
    radio.checked = true;
    radio.dispatchEvent(new Event('input'));
  });
  $('bitmap-cutoff')?.addEventListener('input', e => {
    cutoff.value = e.target.value;
    cutoff.dispatchEvent(new Event('input'));
  });
  compareSmooth?.addEventListener('input', () => {
    smooth.value = compareSmooth.value;
    smooth.dispatchEvent(new Event('input'));
  });
  function applyOverlayDisplay() {
    if (!compareSmooth) return;
    $('compare-ink').style.opacity = Number($('compare-opacity').value)/100;
    $('compare-ink').classList.toggle('hide-points',!$('compare-points').checked);
  }
  for (const id of ['compare-opacity','compare-points']) $(id)?.addEventListener('input', () => {
    applyOverlayDisplay(); saveSettings();
  });
  applyOverlayDisplay();

  // ---- file selection ----
  const choose = (file) => {
    if (!file) return;
    const ext = extOf(file.name);
    if (exts.length && !exts.includes(ext)) { setStatus('This file type is not supported. You can upload: ' + ws.dataset.labels + '.', 'err'); return; }
    const uploadLimit = studio ? printMaxBytes : maxBytes;
    if (uploadLimit && file.size > uploadLimit) { setStatus('This file is too large (' + fmtSize(file.size) + '). The maximum is ' + fmtSize(uploadLimit) + '.', 'err'); return; }
    if (studio && window.svgTraceEditorSnapshot?.()?.edits.length &&
        !confirm('Open a new image and discard the current point edits?')) { fileInput.value = ''; return; }
    if (needsPrint(file)) setStudioMode('print');
    pendingFile = file; vectorData = null;
    detectedMode = '';
    release(bitmapUrl); bitmapUrl = ''; bitmapRevision = -1;
    imgBitmap?.removeAttribute('src');
    ws.querySelector('select[name="replace_from"]')?.replaceChildren(new Option('Keep original colours',''));
    if (aiTrace) aiTrace.disabled = needsPrint(file);
    revision++;
    sourceFileId = null;
    clearVector();
    release(sourceUrl);
    sourceUrl = '';
    $('drop-label').textContent = file.name;
    if (previewable.includes(ext)) imgO.src = sourceUrl = URL.createObjectURL(file);
    else imgO.removeAttribute('src'); // shown after the server converts it
    ws.dispatchEvent(new CustomEvent('st:print-source',{detail:{file,url:sourceUrl}}));
    view.hidden = false;
    zoom.fit();
    const printing = studio?.dataset.studioMode==='print';
    const automaticUpload = !printing && !editingBitmap() && (presetSel.value === 'smart' || auto.checked);
    setStatus(printing ? 'Image opened for print enhancement.' : automaticUpload ? 'Uploading artwork…' :
      'Ready. Choose a style and press Convert.',automaticUpload ? 'working' : '');
    refreshGo();
    if (draft) {
      resumeTrace = automaticUpload;
      const settings = currentSettings();
      lastSettings = JSON.stringify(settings);
      save({source:{id:crypto.randomUUID(),name:file.name,file}, vector:null, editor:null, ai:null, settings});
    }
    if (printing) {
      ws.querySelector('[data-show="original"]').click();
    } else if (editingBitmap()) {
      bitmapTab.click();
    } else if (presetSel.value === 'smart') {
      ws.querySelector('[data-show="split"]').click();
      convert();
    } else if (bitmapTab && (!auto.checked || editingBitmap())) bitmapTab.click();
    else if (auto.checked) convert();
  };
  const freshDropLabel = $('drop-label').textContent;
  reset?.addEventListener('click', () => {
    if (studio && window.svgTraceEditorSnapshot?.()?.edits.length &&
        !confirm('Start over and discard the current point edits?')) return;
    artworkSession++;
    revision++;
    again = false;
    activeUpload?.abort();
    clearTimeout(autoTimer);
    clearTimeout(pollTimer);
    pendingFile = null;
    sourceFileId = null;
    busy = preparingBitmap = resumeTrace = false;
    vectorData = null;
    bitmapRevision = lastTraceRevision = -1;
    detectedMode = '';
    fileInput.value = '';
    release(sourceUrl); release(bitmapUrl);
    sourceUrl = bitmapUrl = '';
    imgO.removeAttribute('src');
    imgBitmap.removeAttribute('src');
    ws.dispatchEvent(new Event('st:print-source'));
    clearVector();
    $('drop-label').textContent = freshDropLabel;
    progress.hidden = true;
    figV.classList.remove('updating');
    view.hidden = true;
    setStudioMode('points');
    log.replaceChildren();
    $('trace-activity').hidden = true;
    presetSel.value = 'smart';
    ws.querySelector('[name="cleanup"]').value = '50';
    ws.querySelector('[name="sharpen"]').value = '0';
    ws.querySelector('[name="ink_color"]').value = '#000000';
    ws.querySelector('[name="replace_to"]').value = '#1465ba';
    ws.querySelector('[name="replace_from"]').replaceChildren(new Option('Keep original colours',''));
    auto.checked = wire.checked = false;
    $('compare-opacity').value = '90';
    $('compare-points').checked = true;
    previewBackground.value = 'auto';
    previewBgColour.value = '#263342';
    vectorColourMode.value = 'original';
    previewInk.value = '#000000';
    paintPreviewBackground();
    previewInk.hidden = true;
    applyOverlayDisplay();
    $('swipe').value = '50';
    $('swipe').dispatchEvent(new Event('input'));
    ws.querySelector('.adv').open = false;
    if (aiTrace) aiTrace.disabled = true;
    ws.querySelector('[data-show="split"]').click();
    zoom.fit();
    applyPreset('smart');
    setStatus('Choose an image to begin.');
    refreshGo();
    const settings = currentSettings();
    lastSettings = JSON.stringify(settings);
    save({source:null,vector:null,editor:null,ai:null,settings});
    draft?.journal();
  });
  fileInput.addEventListener('change', () => choose(fileInput.files[0]));
  function keepCurrentDrawing() {
    // Work on the visible SVG when an automatic re-trace is still pending.
    // Its late response must not replace the drawing under an active editor.
    if (!draft || !resumeTrace || !vectorData) return;
    revision++; again = false; clearTimeout(autoTimer);
    resumeTrace = false; saveSettings();
  }
  $('edit').addEventListener('click', keepCurrentDrawing);
  $('review-traced-points')?.addEventListener('click', keepCurrentDrawing);
  for (const target of [drop,studio?.querySelector('[data-studio-drop]')].filter(Boolean)) {
    ['dragenter','dragover'].forEach(type=>target.addEventListener(type,e=>{ e.preventDefault(); target.classList.add('over'); }));
    ['dragleave','drop'].forEach(type=>target.addEventListener(type,e=>{ e.preventDefault(); target.classList.remove('over'); }));
    target.addEventListener('drop',e=>choose(e.dataTransfer.files[0]));
  }

  // ---- view modes ----
  ws.querySelectorAll('.ws-tabs button').forEach((b) => b.addEventListener('click', () => {
    ws.querySelectorAll('.ws-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    canvas.className = 'ws-canvas ' + b.dataset.show;
    syncOutputs();
    refreshGo();
    if ($('compare-tools')) $('compare-tools').hidden = !inspecting();
    if ($('result-caption')) $('result-caption').textContent = editingBitmap() ? 'Prepared bitmap' : 'Vector (SVG)';
    if (editingBitmap() && pendingFile && bitmapRevision !== revision && !restoring) convert('bitmap');
    if (inspecting() && pendingFile && lastTraceRevision !== revision && !restoring) convert();
    zoom.layout();
    saveSettings();
  }));
  $('edit-bitmap')?.addEventListener('click', () => {
    // An in-flight One-Click result must not switch the workspace out of bitmap editing.
    if (busy && !preparingBitmap && !editingBitmap()) {
      revision++;
      resumeTrace = false;
    }
    if (studio) switchStudioMode('bitmap');
    else bitmapTab.click();
    if (!pendingFile) fileInput.click();
  });
  $('swipe').addEventListener('input', (e) => {
    canvas.style.setProperty('--swipe', e.target.value + '%'); saveSettings();
  });
  canvas.style.setProperty('--swipe', '50%');

  // ---- zoom / pan (shared by both panes so they stay aligned) ----
  const zoom = (() => {
    let z = 1, ox = 0, oy = 0;
    const vps = [...canvas.querySelectorAll('.vp')];
    const natural = () => {
      const w = imgO.naturalWidth || imgV.naturalWidth || 1, h = imgO.naturalHeight || imgV.naturalHeight || 1;
      return [w, h];
    };
    const fitScale = (vp) => { const [w, h] = natural(); return Math.min(vp.clientWidth / w, vp.clientHeight / h) || 1; };
    const box = (vp) => {
      const [w, h] = natural(), s = fitScale(vp) * z;
      const W = w * s, H = h * s;
      return { W, H, left: (vp.clientWidth - W) / 2 + ox, top: (vp.clientHeight - H) / 2 + oy };
    };
    const layout = () => {
      vps.forEach((vp) => {
        const b = box(vp);
        vp.querySelectorAll('img,#compare-ink').forEach(img => Object.assign(img.style, { width: b.W + 'px', height: b.H + 'px', left: b.left + 'px', top: b.top + 'px' }));
      });
      const vp = vps.find((v) => v.clientWidth) || vps[0];
      $('zoom-level').textContent = z === 1 && !ox && !oy ? 'Fit' : Math.round(fitScale(vp) * z * 100) + '%';
      if (inspecting()) ws.dispatchEvent(new Event('st:viewport'));
    };
    const at = (vp, k, cx, cy) => {
      const b = box(vp), nz = Math.min(64, Math.max(0.2, z * k));
      k = nz / z;
      const W2 = b.W * k, H2 = b.H * k;
      const left = cx - (cx - b.left) * k, top = cy - (cy - b.top) * k;
      z = nz; ox = left - (vp.clientWidth - W2) / 2; oy = top - (vp.clientHeight - H2) / 2;
      layout();
      queueSettings();
    };
    vps.forEach((vp) => {
      vp.addEventListener('wheel', (e) => {
        e.preventDefault();
        const r = vp.getBoundingClientRect();
        at(vp, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      }, { passive: false });
      let drag = null;
      vp.addEventListener('pointerdown', (e) => { drag = { x: e.clientX - ox, y: e.clientY - oy }; vp.setPointerCapture(e.pointerId); vp.classList.add('grab'); });
      vp.addEventListener('pointermove', (e) => { if (!drag) return; ox = e.clientX - drag.x; oy = e.clientY - drag.y; layout(); });
      const end = () => { if (drag) saveSettings(); drag = null; vp.classList.remove('grab'); };
      vp.addEventListener('pointerup', end);
      vp.addEventListener('pointercancel', end);
      vp.addEventListener('dblclick', (e) => { const r = vp.getBoundingClientRect(); at(vp, 2, e.clientX - r.left, e.clientY - r.top); });
    });
    ws.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
      const vp = vps.find((v) => v.clientWidth) || vps[0];
      const c = [vp.clientWidth / 2, vp.clientHeight / 2];
      const a = b.dataset.zoom;
      if (a === 'in') at(vp, 1.5, ...c);
      else if (a === 'out') at(vp, 1 / 1.5, ...c);
      else if (a === 'fit') { z = 1; ox = oy = 0; layout(); saveSettings(); }
      else { const k = 1 / (fitScale(vp) * z); at(vp, k, ...c); }
    }));
    [imgO, imgV].forEach((img) => img.addEventListener('load', layout));
    window.addEventListener('resize', layout);
    return { layout, fit: () => { z = 1; ox = oy = 0; layout(); },
      snapshot: () => ({z,ox,oy}),
      restore: state => {
        if (state && [state.z,state.ox,state.oy].every(Number.isFinite) && state.z>=.2 && state.z<=64) {
          ({z,ox,oy} = state); layout();
        }
      }
    };
  })();

  // ---- "lines only" view: every shape drawn as a thin outline ----
  const showVector = () => {
    if (!svgUrl) return;
    imgV.src = wire.checked && wireUrl ? wireUrl : colouredUrl || svgUrl;
  };
  const makeWire = (text) => {
    try {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror')) return '';
      doc.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line').forEach((el) => {
        const fill = el.getAttribute('fill');
        const col = fill && fill !== 'none' ? fill : (el.getAttribute('stroke') || '#000');
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', col);
        el.setAttribute('stroke-width', '1');
        el.setAttribute('vector-effect', 'non-scaling-stroke');
      });
      return URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
    } catch (_) { return ''; }
  };
  wire.addEventListener('change', () => { showVector(); saveSettings(); });
  function paintPreviewBackground() {
    if (!previewBackground) return;
    const mode = previewBackground.value;
    if (mode === 'auto') delete canvas.dataset.previewBg;
    else canvas.dataset.previewBg = mode;
    canvas.style.setProperty('--preview-bg', previewBgColour.value);
    previewBgColour.hidden = mode !== 'custom';
  }
  function recolourSvg(text, colour) {
    const doc = new DOMParser().parseFromString(text,'image/svg+xml');
    if (doc.querySelector('parsererror')) return text;
    function effectivePaint(shape,name) {
      for (let el=shape;el;el=el.parentElement) {
        const paint = el.style?.[name] || el.getAttribute(name);
        if (paint && paint!=='inherit') return paint;
      }
      return name==='fill' ? 'black' : 'none';
    }
    const shapes = doc.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line');
    const root = doc.documentElement;
    const [, , width, height] = (root.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
    for (const shape of shapes) {
      if (shape.closest('defs,mask,clipPath,pattern,marker')) continue;
      // Keep the optional full-canvas paper layer distinct from the ink.
      if (shapes.length>1 && shape===root.firstElementChild && shape.localName==='rect' &&
          Number(shape.getAttribute('x'))===0 && Number(shape.getAttribute('y'))===0 &&
          Number(shape.getAttribute('width'))===width && Number(shape.getAttribute('height'))===height) continue;
      for (const name of ['fill','stroke']) {
        if (effectivePaint(shape,name)==='none') continue;
        if (shape.style?.[name]) shape.style[name] = colour;
        shape.setAttribute(name,colour);
      }
    }
    return new XMLSerializer().serializeToString(doc);
  }
  function paintVector() {
    if (previewInk) previewInk.hidden = vectorColourMode.value !== 'custom';
    if (!vectorText || !svgUrl) return;
    release(colouredUrl);
    const custom = vectorColourMode?.value === 'custom';
    const colour = custom ? previewInk.value : null;
    const applyColour = colour ? text => recolourSvg(text,colour) : null;
    const text = applyColour ? applyColour(vectorText) : vectorText;
    ws.dispatchEvent(new CustomEvent('st:vector-paint',{detail:{colour,applyColour}}));
    colouredUrl = custom ? URL.createObjectURL(new Blob([text],{type:'image/svg+xml'})) : '';
    release(wireUrl);
    wireUrl = makeWire(text);
    if (vectorColourMode) {
      $('preview-svg-colour').hidden = false;
      dl.href = colouredUrl || svgUrl;
    }
    showVector();
  }
  for (const input of [previewBackground,previewBgColour]) input?.addEventListener('input', () => {
    paintPreviewBackground(); saveSettings();
  });
  for (const input of [vectorColourMode,previewInk]) input?.addEventListener('input', () => {
    paintVector(); saveSettings();
  });
  auto.addEventListener('change', () => {
    if (!auto.checked) { clearTimeout(autoTimer); resumeTrace = busy; }
    saveSettings();
  });
  ws.querySelector('.adv')?.addEventListener('toggle', saveSettings);
  ws.addEventListener('st:ai-draft', () => save({ai:window.svgTraceAI?.snapshot?.() ?? null}));

  // ---- edited in the point editor ----
  ws.addEventListener('st:point-marks', (e) => {
    if (!vectorData) return;
    vectorData = {...vectorData, pointMarks:e.detail};
    save({vector:vectorData,editor:null});
  });
  ws.addEventListener('st:edited', (e) => {
    lastTraceRevision = revision;
    release(svgUrl);
    const editUrl = URL.createObjectURL(new Blob([e.detail.text], { type: 'image/svg+xml' }));
    svgUrl = editUrl;
    vectorText = e.detail.text;
    dl.href = editUrl;
    dl.setAttribute('download', 'traced-edited.svg');
    if (draft) {
      vectorData = {...vectorData, id:crypto.randomUUID(), name:'traced-edited.svg', text:e.detail.text, pointMarks:e.detail.pointMarks};
      save({vector:vectorData,editor:null});
    }
    paintVector();
    setStatus('Your edits are applied. Download SVG now saves the edited version.', 'ok');
  });

  // ---- convert ----
  const convert = async (intent = 'trace') => {
    if (needsPrint(pendingFile)) { setStatus(traceLimitMessage(),'err'); return; }
    const bitmap = intent === 'bitmap';
    clearTimeout(autoTimer);
    if (busy) { again = bitmap ? 'bitmap' : 'trace'; return; }
    const fd = new FormData();
    if (bitmap) fd.append('intent','bitmap');
    fd.append('preset', presetSel.value);
    fields().forEach((el) => {
      if (el.type === 'radio' && !el.checked) return;
      if (el.name === 'ink_color' && presetSel.value === 'smart') return;
      fd.append(el.name, el.value);
    });
    if (pendingFile) fd.append('image', pendingFile);
    else if (sourceFileId) fd.append('source_file_id', String(sourceFileId));
    else return;

    busy = true; preparingBitmap = bitmap; again = false; refreshGo();
    resumeTrace = !bitmap; saveSettings();
    const submittedRevision = revision;
    const submittedSession = artworkSession;
    const isCurrent = () => submittedSession===artworkSession && (!convertUrl || submittedRevision===revision);
    figV.classList.add('updating');
    setStatus(pendingFile ? 'Uploading artwork…' : 'Starting trace…','working');
    addLog(bitmap ? 'Uploading image for bitmap preview' : 'Uploading image for tracing');
    try {
      const res = await send(fd, !!pendingFile, bitmap, isCurrent);
      if (submittedSession!==artworkSession) return;
      const data = res.data;
      if (convertUrl && submittedRevision !== revision) { finish(); return; }
      if (bitmap && res.ok) {
        detectedMode = res.mode;
        syncOutputs();
        release(bitmapUrl);
        imgBitmap.src = bitmapUrl = URL.createObjectURL(data);
        bitmapRevision = revision;
        const colours=ws.querySelector('select[name="replace_from"]');
        if (colours && detectedMode==='color') {
          const selected=colours.value;
          colours.replaceChildren(new Option('Keep original colours',''),...res.palette.map(hex=>new Option(hex.toUpperCase(),hex)));
          if (res.palette.includes(selected)) colours.value=selected;
        }
        if (editingBitmap()) setStatus('Bitmap ready. Adjust the image or trace it to SVG.','ok');
        addLog('Bitmap preview ready');
        zoom.layout();
        finish();
        return;
      }
      if (!res.ok || !(convertUrl ? data.svg : data.job)) throw new Error(data.error ||
        (res.status === 413 ? 'This file is too large for the server.' : 'The server stopped before returning a result (' + res.status + ').'));
      if (convertUrl) {
        detectedMode = data.mode || '';
        if (editingBitmap() && again!=='bitmap') {
          if (studio) setStudioMode('points');
          ws.querySelector('[data-show="split"]').click();
        }
        clearVector();
        const blob = new Blob([data.svg], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        lastTraceRevision = submittedRevision;
        await render({ status: 'completed', duration_ms: data.duration_ms, input: data,
          output: { text: data.svg, view_url: url, download_url: url, name: pendingFile.name.replace(/\.[^.]+$/, '') + '.svg', size_bytes: blob.size } });
        if (submittedSession!==artworkSession) return;
        addLog('SVG ready to download');
        finish();
        if (studio?.dataset.studioMode==='points' && !inspecting() && !$('edit').hidden) ws.dispatchEvent(new Event('st:enter-points'));
        return;
      }
      if (pendingFile) imgO.src = data.job.input.view_url;
      pendingFile = null;
      sourceFileId = data.job.input.file_id;
      track(data.job);
    } catch (err) {
      if (submittedSession!==artworkSession) return;
      if (!convertUrl || submittedRevision === revision) {
        setStatus(err.message, 'err'); resumeTrace = false; addLog(err.message,true); saveSettings();
      }
      finish();
    }
  };
  go.addEventListener('click', convert);

  // XMLHttpRequest instead of fetch so large uploads can show progress.
  const send = (fd, withProgress, bitmap, isCurrent) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', convertUrl || base + '/api/jobs');
    activeUpload = xhr;
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-CSRF-Token', csrf);
    if (log) xhr.setRequestHeader('X-Trace-Progress','1');
    let streamed = false, readUntil = 0, result = null;
    xhr.onreadystatechange = () => {
      if (xhr.readyState!==2) return;
      const type = xhr.getResponseHeader('Content-Type') || '';
      streamed = type.startsWith('application/x-ndjson');
      if (bitmap && type.startsWith('image/png')) xhr.responseType = 'blob';
    };
    const readEvents = () => {
      if (!streamed || !isCurrent()) return;
      const text = xhr.responseText;
      const end = text.lastIndexOf('\n');
      if (end<readUntil) return;
      for (const line of text.slice(readUntil,end).split('\n')) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line);
          if (event.step) {
            addLog(event.step);
            setStatus(event.step+'…','working');
          }
          if (event.result) result = event;
        } catch (_) { /* A truncated response is reported if the result never arrives. */ }
      }
      readUntil = end+1;
    };
    xhr.onprogress = readEvents;
    const bar = progress.firstElementChild;
    if (withProgress) {
      xhr.upload.onprogress = (e) => {
        if (!isCurrent()) return;
        if (!e.lengthComputable) return;
        const pc = Math.round(e.loaded / e.total * 100);
        progress.hidden = false;
        bar.style.width = pc + '%';
        setStatus(pc < 100 ? `Uploading… ${pc}% of ${fmtSize(e.total)}` : bitmap ? 'Preparing bitmap…' : 'Cleaning artwork and fitting curves…','working');
      };
      xhr.upload.onload = () => {
        if (!isCurrent()) return;
        addLog('Upload sent · waiting for the server');
        setStatus('Waiting for the server…','working');
      };
    }
    xhr.onload = async () => {
      if (isCurrent()) progress.hidden = true;
      if (streamed) {
        readEvents();
        const status = result?.status ?? (xhr.status>=400 ? xhr.status : 502);
        const data = result?.result ?? {error:'The server connection ended before this step finished.'};
        if (bitmap && data.bitmap) {
          try {
            const bytes = Uint8Array.from(atob(data.bitmap),char=>char.charCodeAt(0));
            resolve({ok:true,status,data:new Blob([bytes],{type:'image/png'}),mode:data.mode,palette:data.palette});
          } catch (_) { reject(new Error('The server returned an invalid bitmap preview.')); }
        } else resolve({ok:status<400,status,data});
        return;
      }
      if (bitmap && xhr.status === 200 && xhr.response instanceof Blob) {
        const palette=(xhr.getResponseHeader('X-Trace-Palette') || '').split(',').filter(hex=>/^#[0-9a-f]{6}$/i.test(hex));
        resolve({ok:true, status:200, data:xhr.response, palette, mode:xhr.getResponseHeader('X-Trace-Mode')});
        return;
      }
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch (_) { /* not JSON */ }
      resolve({ ok: !bitmap && xhr.status >= 200 && xhr.status < 300, status: xhr.status, data });
    };
    xhr.onerror = () => {
      readEvents();
      if (isCurrent()) progress.hidden = true;
      reject(new Error(result?.result.error || 'The connection ended during this step. Try again.'));
    };
    xhr.onabort = () => reject(new Error('Trace cancelled.'));
    xhr.onloadend = () => {
      if (activeUpload===xhr) activeUpload=null;
    };
    xhr.send(fd);
  });

  const finish = () => {
    busy = false; preparingBitmap = false; startedAt.t = 0; refreshGo();
    figV.classList.remove('updating');
    if (again) { const intent = again; again = false; convert(intent); }
  };

  const startedAt = { t: 0 };
  const track = (job) => {
    clearTimeout(pollTimer);
    if (!startedAt.t) startedAt.t = Date.now();
    render(job);
    if (job.status === 'queued' || job.status === 'processing') {
      const elapsed = Date.now() - startedAt.t;
      pollTimer = setTimeout(async () => {
        try {
          const res = await fetch(base + '/api/jobs/' + job.id, { credentials: 'same-origin' });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Status check failed.');
          track(data.job);
        } catch (err) {
          finish();
          setStatus(err.message, 'err');
        }
      }, elapsed < 5000 ? 500 : elapsed < 30000 ? 1200 : 3000);
      return;
    }
    finish();
  };

  const render = async (job) => {
    const secs = startedAt.t ? Math.round((Date.now() - startedAt.t) / 1000) : 0;
    if (job.status === 'queued') {
      setStatus(job.queue_position > 0 ? `Waiting in queue (${job.queue_position} ahead)… ${secs}s` : `Starting the tracer… ${secs}s`);
    } else if (job.status === 'processing') {
      setStatus(`Tracing your image… ${secs}s`);
    } else if (job.status === 'failed' || job.status === 'cancelled') {
      setStatus(job.error || 'The conversion failed.', 'err');
    } else if (job.status === 'completed' && job.output) {
      setStatus('Done in ' + ((job.duration_ms || 0) / 1000).toFixed(1) + ' s.', 'ok');
      dl.href = job.output.download_url;
      dl.setAttribute('download', job.output.name || '');
      dl.hidden = false;
      if (studioExport) studioExport.disabled = false;
      syncOutputs();
      svgUrl = job.output.view_url;
      if (wireUrl) { URL.revokeObjectURL(wireUrl); wireUrl = ''; }
      try {
        const text = job.output.text || await (await fetch(job.output.view_url, { credentials: 'same-origin' })).text();
        vectorText = text;
        paintVector();
        if (draft && !restoring) {
          resumeTrace = false;
          vectorData = {id:crypto.randomUUID(),text,width:job.input.width,height:job.input.height,name:job.output.name,mode:detectedMode};
          const settings = currentSettings();
          lastSettings = JSON.stringify(settings);
          save({vector:vectorData,editor:null,settings});
        }
        ws.dispatchEvent(new CustomEvent('st:result', { detail: {
          text, original: sourceUrl || imgO.currentSrc || imgO.src, pointMarks:restoring ? vectorData?.pointMarks : null,
        } }));
        const paths = (text.match(/<path\b/g) || []).length;
        const cols = new Set((text.match(/(?:fill|stroke)="(#[0-9a-fA-F]{3,8})"/g) || []).map((m) => m.split('"')[1].toLowerCase()));
        const lines = /fill="none"/.test(text) && !/fill="#/.test(text);
        stats.innerHTML = '';
        [[lines ? 'Lines' : 'Shapes', paths.toLocaleString()], ['Colours', cols.size], ['SVG size', fmtBytes(job.output.size_bytes)],
         ['Original', job.input.width + '×' + job.input.height + ' px']].forEach(([k, v]) => {
          const d = document.createElement('div');
          const b = document.createElement('strong'); b.textContent = String(v);
          const s = document.createElement('span'); s.textContent = k;
          d.append(b, s); stats.append(d);
        });
      } catch (_) { /* stats and line view are optional */ }
      showVector();
    }
  };

  function currentSettings() {
    const inputs = {};
    fields().forEach(el => { if (el.type !== 'radio' || el.checked) inputs[el.name] = el.value; });
    return {preset:presetSel.value, inputs, auto:auto.checked, wire:wire.checked,
      advanced:!!ws.querySelector('.adv')?.open, mode:ws.querySelector('.ws-tabs .on')?.dataset.show, studioMode:studio?.dataset.studioMode,
      swipe:$('swipe').value, opacity:$('compare-opacity')?.value, points:$('compare-points')?.checked,
      zoom:zoom.snapshot(), resume:resumeTrace, progress:log ? Array.from(log.children,row=>[row.textContent,row.classList.contains('err')]) : undefined,
      previewColours:previewBackground ? [previewBackground.value,previewBgColour.value,vectorColourMode.value,previewInk.value] : undefined};
  }
  function saveSettings() {
    clearTimeout(settingsTimer);
    if (!draft || restoring || (!pendingFile && !ws.dataset.draftReady)) return;
    const settings = currentSettings(), token = JSON.stringify(settings);
    if (token !== lastSettings) { lastSettings = token; save({settings}); }
  }
  function queueSettings() {
    if (!draft || restoring) return;
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(saveSettings,100);
  }
  function restoreSettings(s) {
    if (!s) return;
    if (['points','trace','bitmap','compare','print'].includes(s.studioMode)) setStudioMode(s.studioMode);
    if (previewBackground && Array.isArray(s.previewColours)) {
      const [background,bgColour,vectorMode,inkColour] = s.previewColours;
      previewBackground.value = ['auto','none','custom'].includes(background) ? background : 'auto';
      if (/^#[0-9a-f]{6}$/i.test(bgColour)) previewBgColour.value=bgColour;
      vectorColourMode.value = vectorMode==='custom' ? 'custom' : 'original';
      if (/^#[0-9a-f]{6}$/i.test(inkColour)) previewInk.value=inkColour;
      paintPreviewBackground();
    }
    if (log && Array.isArray(s.progress)) {
      for (const [message,error] of s.progress.slice(-80)) addLog(message,error);
    }
    if (presets[s.preset]) { presetSel.value = s.preset; applyPreset(s.preset); }
    fields().forEach(el => {
      if (!(el.name in (s.inputs || {}))) return;
      if (el.type === 'radio') el.checked = s.inputs[el.name] === el.value;
      else {
        if (el.name==='replace_from' && /^#[0-9a-f]{6}$/i.test(s.inputs[el.name])) {
          el.add(new Option(s.inputs[el.name],s.inputs[el.name]));
        }
        el.value = s.inputs[el.name];
      }
    });
    syncOutputs();
    auto.checked = !!s.auto; wire.checked = !!s.wire;
    const advanced = ws.querySelector('.adv');
    if (advanced) advanced.open = !!s.advanced;
    const tab = [...ws.querySelectorAll('.ws-tabs button')].find(b => b.dataset.show === s.mode);
    if (tab) tab.click();
    if (compareSmooth) {
      $('compare-opacity').value=s.opacity ?? 90;
      $('compare-points').checked=s.points ?? true;
      applyOverlayDisplay();
    }
    $('swipe').value = s.swipe ?? '50';
    canvas.style.setProperty('--swipe',$('swipe').value + '%');
    zoom.restore(s.zoom);
  }
  async function restoreDraft() {
    let resume = false;
    try {
      const saved = await draft.load();
      // Explicit artwork chosen during startup takes precedence over the old draft.
      if (pendingFile || revision || svgUrl || ws.inert) return;
      restoring = true;
      const source = saved.source;
      if (source?.file instanceof Blob) {
        pendingFile = source.file instanceof File && source.file.name ? source.file :
          new File([source.file],source.name,{type:source.file.type});
        sourceUrl = URL.createObjectURL(pendingFile);
        imgO.src = sourceUrl;
        ws.dispatchEvent(new CustomEvent('st:print-source',{detail:{file:pendingFile,url:sourceUrl}}));
        $('drop-label').textContent = pendingFile.name;
        try {
          const files = new DataTransfer(); files.items.add(pendingFile); fileInput.files = files.files;
        } catch (_) { /* Drag and drop continues to work without a FileList setter. */ }
        if (aiTrace) aiTrace.disabled = false;
        view.hidden = false; refreshGo();
      }
      restoreSettings(saved.settings);
      if (needsPrint(pendingFile) && !saved.vector) setStudioMode('print');
      if (saved.vector?.text && pendingFile) {
        lastTraceRevision = revision;
        vectorData = saved.vector;
        detectedMode = vectorData.mode || '';
        const {text,width,height,name} = vectorData;
        const blob = new Blob([text],{type:'image/svg+xml'}), url = URL.createObjectURL(blob);
        await render({status:'completed',input:{width,height},output:{text, name, size_bytes:blob.size, view_url:url, download_url:url}});
        setStatus('Your tab draft has been restored.','ok');
        if (saved.editor) ws.dispatchEvent(new CustomEvent('st:restore-editor',{detail:saved.editor}));
        else if (studio?.dataset.studioMode==='points' && !editingBitmap()) ws.dispatchEvent(new Event('st:enter-points'));
      } else if (pendingFile) {
        setStatus('Your image is ready to trace.');
      }
      if (saved.ai && pendingFile && !saved.editor) await openAiTrace(saved.ai);
      resume = !!(pendingFile && !saved.editor && !saved.ai && saved.settings?.resume && (presetSel.value==='smart' || auto.checked || inspecting()));
      lastSettings = JSON.stringify(currentSettings());
    } catch (_) {
      setStatus('The tab draft could not be fully restored. You can select an image to continue.','err');
    } finally {
      restoring = false;
      ws.dataset.draftReady = '1';
      ws.dispatchEvent(new Event('st:draft-ready'));
    }
    if (studio?.dataset.studioMode!=='print') {
      if (editingBitmap() && pendingFile) convert('bitmap');
      else if (resume) convert();
    }
  }
  if (draft) {
    function flush() {
      if (restoring || !ws.dataset.draftReady) return;
      saveSettings();
      if (window.svgTraceEditorSnapshot && pendingFile && (window.svgTraceEditorCheckpointPending?.() ?? !$('ed').hidden)) {
        save({editor:window.svgTraceEditorSnapshot()});
      }
      draft.journal();
    }
    window.addEventListener('pagehide',flush);
    document.addEventListener('visibilitychange',() => { if (document.hidden) flush(); });
    // The editor and its restore listener are installed by a later deferred script.
    if (document.readyState === 'loading' || document.readyState === 'interactive') {
      document.addEventListener('DOMContentLoaded',restoreDraft,{once:true});
    } else restoreDraft();
  }
})();
