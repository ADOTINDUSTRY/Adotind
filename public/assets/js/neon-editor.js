/* The sign is drawn in millimetres. Preview and exports use the same paths;
   camera zoom, wall scenes and lighting only affect the proof. */
(() => {
  'use strict';
  const root = document.querySelector('[data-neon-editor]');
  if (!root) return;
  const canvas = root.querySelector('[data-neon-canvas]');
  const stage = root.querySelector('.neon-view');
  const expandedProof = root.querySelector('.neon-expanded-proof');
  const engine = window.NeonGeometry;
  const sessionPhoto = window.NeonSessionPhoto;
  const NS = 'http://www.w3.org/2000/svg';
  const MAX_FILE_BYTES = 262144;
  const WHITE_COVER = '#ffffff';
  const fields = Array.from(root.querySelectorAll('[data-neon-field]'));
  const choices = root.querySelector('[data-neon-fonts]');
  const fontDialog = root.querySelector('.neon-font-dialog');
  const fontSearch = root.querySelector('[data-neon-font-search]');
  const fontCategory = root.querySelector('[data-neon-font-category]');
  const fontCards = new Map();
  const fileInput = root.querySelector('[data-neon-import]');
  const artworkInput = root.querySelector('[data-neon-artwork-file]');
  const artworkStatus = root.querySelector('[data-neon-artwork-status]');
  const artworkReferences = new WeakMap();
  let artworkGeneration = 0;
  const spec = root.querySelector('[data-neon-spec]');
  const requestIntent = root.querySelector('input[name="intent"]');
  const submit = root.querySelector('[data-neon-submit]');
  const outputs = new Map();
  for (const node of root.querySelectorAll('[data-neon-output]')) {
    const key = node.dataset.neonOutput;
    if (!outputs.has(key)) outputs.set(key, []);
    outputs.get(key).push(node);
  }
  function output(key, value) {
    for (const el of outputs.get(key) || []) el.textContent = value;
  }
  const shop = window.NeonShop || {};
  const fonts = (engine?.fonts || []).filter(font => !Array.isArray(shop.fonts) || shop.fonts.includes(font.id));
  const swatches = Array.from(root.querySelectorAll('[data-neon-choice="color"]'));
  const colors = swatches.map(sw => sw.dataset.value).filter(color => !Array.isArray(shop.colors) || shop.colors.includes(color));
  const coverSwatches = Array.from(root.querySelectorAll('[data-neon-choice="cover"]'));
  const covers = coverSwatches.map(sw => sw.dataset.value).filter(value => value === WHITE_COVER || colors.includes(value));
  for (const swatch of [...swatches, ...coverSwatches]) {
    const available = swatch.dataset.neonChoice === 'cover' ? covers : colors;
    swatch.hidden = !available.includes(swatch.dataset.value);
    swatch.disabled = swatch.hidden;
  }
  const minWidth = Number.isFinite(shop.minWidth) ? Math.max(100, shop.minWidth) : 100;
  const maxWidth = Number.isFinite(shop.maxWidth) ? Math.min(3000, shop.maxWidth) : 3000;
  if (!canvas || typeof engine?.layout !== 'function' || !engine.fonts.length) {
    output('warnings', 'The lettering engine could not load. Refresh the page to try again.');
    if (submit) submit.disabled = true;
    return;
  }
  if (!covers.includes(WHITE_COVER) || !outputs.has('pairing')) {
    output('warnings', 'The neon colour options have changed. Reload the page to open the updated designer.');
    if (submit) submit.disabled = true;
    return;
  }
  if (!root.querySelector('[data-neon-base-controls]') || !root.querySelector('[data-neon-base-measure]') ||
      !root.querySelector('[data-neon-base-pricing]') || !root.querySelector('[data-neon-surface-note]')) {
    output('warnings', 'The designer has been updated. Refresh this page to load the latest controls.');
    if (submit) submit.disabled = true;
    return;
  }
  if (!fonts.length || !colors.length || maxWidth < minWidth) {
    output('warnings', 'The shop has no lettering options available for this project.');
    if (submit) submit.disabled = true;
    return;
  }
  for (const node of fields.filter(el => el.dataset.neonField === 'widthMm')) {
    node.min = minWidth;
    node.max = maxWidth;
  }
  for (const btn of root.querySelectorAll('[data-neon-choice="widthMm"]')) {
    btn.disabled = Number(btn.dataset.value) < minWidth || Number(btn.dataset.value) > maxWidth;
  }
  const defaults = {
    version: 2, text: 'Hello', font: fonts[0].id, widthMm: Math.min(maxWidth, Math.max(minWidth, 600)),
    align: 'center', letterSpacing: 0, lineSpacing: 1.25, color: colors[0], lineColors: [], lineFonts: [], lineTransforms: [], cover: WHITE_COVER,
    boardShape: 'rectangle', boardGap: 30, backing: 'clear', mount: 'wall', scene: 'studio', power: true, brightness: 85,
    baseWidthMm: 0, baseDepthMm: 0, standSurface: 'table',
  };
  const options = {
    font: fonts.map(f => f.id), color: colors, cover: covers, align: ['left', 'center', 'right'],
    boardShape: ['rectangle','contour'], backing: ['clear', 'black', 'none'], mount: ['wall', 'suspended', 'freestanding'],
    scene: ['brick', 'studio', 'concrete', 'drawing'], standSurface: ['table', 'shelf', 'floor'],
  };
  const limits = {widthMm: [minWidth, maxWidth], boardGap: [30, 150], letterSpacing: [0, 0.3], lineSpacing: [.5, 2], brightness: [10, 100], baseWidthMm:[0,3000], baseDepthMm:[0,2000]};
  let design = {...defaults};
  let manualLineSpacing = false;
  const designStorageKey = 'adotind.neon.design.v1';
  const textStorageKey = 'adotind.neon.sign-text.v1';
  let restoredDesign = false;
  try {
    const raw = window.sessionStorage.getItem(designStorageKey);
    const stored = raw ? JSON.parse(raw) : null;
    if (stored?.version === 1 && stored.design && typeof stored.design === 'object' && !Array.isArray(stored.design)) {
      const saved = stored.design;
      if (typeof saved.text === 'string' && saved.text.length <= 160) design.text = saved.text;
      for (const [key, values] of Object.entries(options)) if (values.includes(saved[key])) design[key] = saved[key];
      for (const [key, [low, high]] of Object.entries(limits)) {
        if (Number.isFinite(saved[key])) design[key] = Math.max(low,Math.min(high,saved[key]));
      }
      if (typeof saved.power === 'boolean') design.power = saved.power;
      if (design.cover !== WHITE_COVER) {
        design.color = design.cover;
        design.lineColors = [];
      } else if (Array.isArray(saved.lineColors) && saved.lineColors.length <= 8) {
        design.lineColors = saved.lineColors.map(color => colors.includes(color) ? color : null);
      }
      if (Array.isArray(saved.lineFonts) && saved.lineFonts.length<=8) design.lineFonts=saved.lineFonts.map(id=>fonts.some(f=>f.id===id)?id:null);
      if (Array.isArray(saved.lineTransforms) && saved.lineTransforms.length<=8) design.lineTransforms=saved.lineTransforms.map(t=>t && ['x','y','rotation'].every(k=>Number.isFinite(t[k])) && Math.abs(t.x)<=200 && Math.abs(t.y)<=200 && Math.abs(t.rotation)<=180 ? {x:t.x,y:t.y,rotation:t.rotation} : null);
      if (design.mount !== 'wall' && design.boardShape === 'contour') design.boardShape = 'rectangle';
      if (engine.artworkCommands?.(saved.artwork)) {
        design.artwork = saved.artwork;
        if (typeof stored.reference?.url === 'string' && stored.reference.url.length <= 1800000 &&
            /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/.test(stored.reference.url)) {
          artworkReferences.set(design.artwork, stored.reference);
        }
      }
      manualLineSpacing = stored.manualLineSpacing === true;
      restoredDesign = true;
    } else {
      const savedText = window.sessionStorage.getItem(textStorageKey);
      if (savedText !== null && savedText.length <= 160) design.text = savedText;
    }
  } catch {
    // Storage may be unavailable or contain an invalid draft. Old text-only
    // drafts are still worth recovering if they can be read.
    try {
      const savedText = window.sessionStorage.getItem(textStorageKey);
      if (savedText !== null && savedText.length <= 160) design.text = savedText;
    } catch { /* The designer remains usable without storage. */ }
  }
  function suggestedLineSpacing(value) {
    try { return window.NeonLineSpacing?.recommend(engine,value) ?? null; } catch { return null; }
  }
  if (!restoredDesign) {
    const suggested = suggestedLineSpacing(design);
    if (suggested !== null) design.lineSpacing = suggested;
  }
  let widthAllowance = 0;
  let geometry;
  let geometryKey;
  let paintedBoardKey;
  let paintedBoard;
  let currentSampleKey;
  let compatibleFonts = fonts;
  let pendingImport;
  let returnFocus;
  let moveLinesMode=false, lineDrag=null;
  let zoom = 1;
  const maxZoom = 3;
  const minZoom = () => wallURL ? .25 : .65;
  let pan = {x: 0, y: 0};
  let frame;
  let wallURL = '';
  let wallGeneration = 0;
  const cameraStorageKey = 'adotind.neon.camera.v1';
  try {
    const photo = sessionPhoto?.load(window.sessionStorage);
    if (photo) {
      wallURL = photo;
      root.dataset.wallPhoto = 'true';
      root.style.setProperty('--neon-wall-image', 'url("' + photo + '")');
      zoom = .75;
    }
    const camera = JSON.parse(window.sessionStorage.getItem(cameraStorageKey) || 'null');
    if (camera && Number.isFinite(camera.zoom) && Number.isFinite(camera.x) && Number.isFinite(camera.y)) {
      zoom = Math.min(maxZoom, Math.max(minZoom(), camera.zoom));
      pan = {x: camera.x, y: camera.y};
    }
  } catch { /* The designer remains usable without browser storage. */ }
  const past = [];
  const future = [];
  let sequence;
  const mm = value => new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(value) + ' mm';
  function prepareDrawing(spec) {
    return engine.layout(spec);
  }

  function svg(tag, attrs = {}, content = '') {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (content) node.textContent = content;
    return node;
  }
  function buttonState(action, disabled) {
    for (const el of root.querySelectorAll('[data-neon-action="' + action + '"]')) el.disabled = disabled;
  }
  function greekLineFonts(spec) {
    return window.NeonLines.autoGreek(spec,fonts,window.NeonStrokeFonts);
  }
  for (const select of root.querySelectorAll('[data-neon-line-color]')) {
    for (const option of select.options) {
      option.disabled = Boolean(option.value && !colors.includes(option.value));
    }
    select.addEventListener('change',()=>{
      const line = Number(select.dataset.neonLineColor);
      const next = Array.from({length:Math.max(line+1,design.lineColors.length)},(_,index)=>
        index===line ? select.value || null : design.lineColors[index] || null);
      changed('lineColors',next,false);
    });
  }
  for (const select of root.querySelectorAll('[data-neon-line-font]')) {
    for(const font of fonts) select.add(new Option(font.label,font.id));
    select.addEventListener('change',()=>{
      const line=Number(select.dataset.neonLineFont), next=design.lineFonts.slice();
      next[line]=select.value || null;changed('lineFonts',next,false);
    });
  }
  for (const input of root.querySelectorAll('[data-neon-line-text]')) {
    input.addEventListener('input',()=>{
      const line=Number(input.dataset.neonLineText), rows=design.text.split('\n');
      if(line>=rows.length)return;
      rows[line]=input.value;
      if([...rows.join('\n')].length>80){input.value=design.text.split('\n')[line] || '';output('status','Use up to 80 characters across the sign.');return;}
      changed('text',rows.join('\n'),true);
    });
    input.addEventListener('blur',()=>{sequence=undefined;});
  }
  for (const button of root.querySelectorAll('[data-neon-remove-line]')) {
    button.addEventListener('click',()=>{
      const index=Number(button.dataset.neonRemoveLine), rows=design.text.split('\n');if(rows.length<=1 || index>=rows.length)return;
      past.push({design,manualLineSpacing});if(past.length>100)past.shift();future.length=0;sequence=undefined;
      rows.splice(index,1);const fields={};
      for(const key of ['lineFonts','lineColors','lineTransforms']){fields[key]=design[key].slice();fields[key].splice(index,1);}
      design={...design,...fields,text:rows.join('\n')};
      if(!manualLineSpacing){const suggested=suggestedLineSpacing(design);if(suggested!==null)design.lineSpacing=suggested;}
      render();
    });
  }
  for (const key of ['x','y','rotation']) for (const input of root.querySelectorAll('[data-neon-line-'+key+']')) {
    input.addEventListener('input',()=>{
      const line=Number(input.getAttribute('data-neon-line-'+key)), value=Number(input.value), max=key==='rotation'?180:200;
      if(input.value==='' || !Number.isFinite(value) || Math.abs(value)>max)return;
      const next=design.lineTransforms.slice();next[line]={x:0,y:0,rotation:0,...next[line],[key]:value};
      if(changed('lineTransforms',next,true)===false) input.value=Number((design.lineTransforms[line]?.[key] ?? 0).toFixed(1));
    });
    input.addEventListener('blur',()=>{sequence=undefined;input.value=design.lineTransforms[Number(input.getAttribute('data-neon-line-'+key))]?.[key] ?? 0;});
  }
  for (const slider of root.querySelectorAll('[data-neon-line-slider]')) {
    slider.addEventListener('input',()=>{
      const line=Number(slider.dataset.line),key=slider.dataset.neonLineSlider,next=design.lineTransforms.slice();
      next[line]={x:0,y:0,rotation:0,...next[line],[key]:Number(slider.value)};
      changed('lineTransforms',next,true);
      slider.value=Number((design.lineTransforms[line]?.[key] ?? 0).toFixed(1));
    });
    slider.addEventListener('change',()=>{sequence=undefined;});
  }
  function changed(key, value, group) {
    const beforeManual = manualLineSpacing;
    if (key === 'lineSpacing') manualLineSpacing = true;
    if (design[key] === value) {
      if (manualLineSpacing !== beforeManual) render();
      return;
    }
    if (key === 'color' && design.cover !== WHITE_COVER && value !== design.cover) return;
    let candidate = {...design, [key]: value};
    let previousView, referenceLine, previousPoint, movementBlocked=false, editedLine;
    if (key === 'lineTransforms') {
      const edited=Array.from({length:Math.max(value.length,design.lineTransforms.length)},(_,i)=>i)
        .find(i=>JSON.stringify(value[i] || null)!==JSON.stringify(design.lineTransforms[i] || null));
      if (edited===undefined) return;
      editedLine=edited;
      const movement=window.NeonLines.limitMovement(design,value,edited,engine,{min:minWidth,max:maxWidth});
      candidate=movement.design;movementBlocked=movement.blocked;
      if (!candidate) { output('line-clearance','This position is outside the available sign width.'); return false; }
      referenceLine=geometry?.paths.find(p=>p.line!==edited)?.line;
      previousPoint=lineAnchor(geometry,referenceLine);
      previousView=(canvas.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
    }
    const now = performance.now();
    if (!group || !sequence || sequence.key !== key || now - sequence.at > 850) {
      past.push({design,manualLineSpacing:beforeManual});
      if (past.length > 100) past.shift();
    }
    sequence = group ? {key, at: now} : undefined;
    future.length = 0;
    const oldText=design.text;
    design = candidate;
    if (key === 'text') {
      // Keep settings attached to their line when the user inserts or removes a newline.
      [design.lineFonts,design.lineColors,design.lineTransforms]=window.NeonLines.reconcile(oldText,value,[design.lineFonts,design.lineColors,design.lineTransforms]);
      const greek=greekLineFonts(design);
      if(greek.switched){design.lineFonts=greek.next;output('auto-font','Greek lettering switched to Aegean Greek. You can choose another compatible font for each line.');}
      else if(!/\p{Script=Greek}/u.test(value))output('auto-font','');
    }
    if (design.mount !== 'wall' && design.boardShape === 'contour') design.boardShape = 'rectangle';
    if (key === 'cover' && value !== WHITE_COVER) {
      design.color = value;
      design.lineColors = [];
    }
    if (!manualLineSpacing && ['text','font','lineFonts','widthMm','letterSpacing'].includes(key)) {
      const suggested = suggestedLineSpacing(design);
      if (suggested !== null) design.lineSpacing = suggested;
    }
    output('status', '');
    render();
    if(movementBlocked) {
      const notice='Stopped to keep at least 16 mm between neon lines, or to stay within the sign size limit.';
      output('line-clearance',notice);
      const local=root.querySelector('[data-neon-line-notice="'+editedLine+'"]');if(local)local.textContent=notice;
    }
    // Keep an unchanged line in place on screen while positioning another one,
    // provided the updated sign still fits. Larger signs automatically fit again.
    const nextPoint=lineAnchor(geometry,referenceLine);
    if (previousPoint && nextPoint && previousView?.length===4 && previousView.every(Number.isFinite) && frame) {
      const [x,y,w,h]=previousView, vx=x+nextPoint.x-previousPoint.x, vy=y+nextPoint.y-previousPoint.y;
      const padding=design.text.includes('\n') ? .12/1.24 : 0, px=frame.width*padding, py=frame.height*padding;
      const rect=canvas.getBoundingClientRect(), oldScale=Math.min(rect.width/w,rect.height/h), fittedScale=Math.min(rect.width/frame.width,rect.height/frame.height);
      if (oldScale>=fittedScale*.75 && frame.x+px>=vx && frame.y+py>=vy && frame.x+frame.width-px<=vx+w && frame.y+frame.height-py<=vy+h)
        canvas.setAttribute('viewBox',[vx,vy,w,h].join(' '));
    }
    return !movementBlocked;
  }
  function lineAnchor(drawing,line) {
    if (line===undefined) return null;
    const d=drawing?.paths.find(path=>path.line===line)?.d || '';
    const match=/^\s*M\s*([-+\d.eE]+)[ ,]+([-+\d.eE]+)/.exec(d);
    return match ? {x:Number(match[1]),y:Number(match[2])} : null;
  }
  function projectError(value) {
    if (!value || value.version !== 2 || typeof value.text !== 'string' || [...value.text].length > 80 ||
        value.text.split('\n').length > 8 || /[\x00-\x09\x0b-\x1f\x7f]/.test(value.text)) {
      return 'Use up to 80 characters and eight lines of text.';
    }
    if (value.artwork && !engine.artworkCommands(value.artwork)) return 'Trace usable neon centre lines first.';
    for (const [key, values] of Object.entries(options)) {
      if (!values.includes(value[key])) return 'Choose one of the available ' + key + ' options.';
    }
    if (!Array.isArray(value.lineColors) || value.lineColors.length > 8 ||
        value.lineColors.some(color => color !== null && (!colors.includes(color) || value.cover !== WHITE_COVER))) {
      return 'Choose available line colours with a white silicone cover.';
    }
    if (!Array.isArray(value.lineFonts) || value.lineFonts.length>8 || value.lineFonts.some(id=>id!==null&&!options.font.includes(id))) return 'Choose an available font for each line.';
    if (!Array.isArray(value.lineTransforms) || value.lineTransforms.length>8 || value.lineTransforms.some(t=>t!==null && (!t || typeof t!=='object' || Array.isArray(t) || Object.keys(t).some(k=>!['x','y','rotation'].includes(k)) || ['x','y','rotation'].some(k=>!Number.isFinite(t[k])) || Math.abs(t.x)>200 || Math.abs(t.y)>200 || Math.abs(t.rotation)>180))) return 'Choose valid line positions and rotation.';
    if (value.cover !== WHITE_COVER && value.cover !== value.color) {
      return 'A coloured silicone cover requires a matching LED. Choose a white cover to use a different LED.';
    }
    for (const [key, [lo, hi]] of Object.entries(limits)) {
      if (!Number.isFinite(value[key]) || value[key] < lo || value[key] > hi) return 'Choose a value within the control limits.';
      if ((key === 'baseWidthMm' || key === 'baseDepthMm') && value[key] > 0 && value[key] < 1) return 'Base dimensions must be at least 1 mm.';
    }
    if (typeof value.power !== 'boolean') {
      return 'Choose a valid power setting.';
    }
    if (value.boardShape === 'contour' && value.mount !== 'wall') return 'Cut-around acrylic is available for wall mounting only.';
    return '';
  }
  function previewText(font, text) {
    const line = text.split('\n').map(row => row.trim()).find(Boolean);
    const word = Array.from(line || font.sample || 'Neon').slice(0, 18).join('');
    return word.normalize('NFC');
  }
  function drawSpecimen(container, font, text) {
    const sample = engine.layout({...defaults, text, font: font.id, widthMm: 600});
    container.replaceChildren();
    if (!sample.valid) return;
    const icon = svg('svg', {viewBox: [-4, -4, sample.widthMm + 8, sample.heightMm + 8].join(' '), 'aria-hidden': true});
    icon.append(svg('path', {d: sample.paths.map(p => p.d).join(' '), fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.6, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}));
    container.append(icon);
  }
  function initFontBrowser() {
    const categories = new Set();
    for (const font of fonts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.neonChoice = 'font';
      btn.dataset.value = font.id;
      btn.setAttribute('aria-label', font.label);
      const specimen = document.createElement('span');
      specimen.className = 'neon-type-specimen';
      const label = document.createElement('span');
      label.textContent = font.label;
      label.className = 'neon-type-name';
      const meta = document.createElement('span');
      meta.className = 'neon-type-meta';
      btn.append(specimen, label, meta);
      choices.append(btn);
      fontCards.set(font.id, {btn, specimen, meta});
      if (font.category) categories.add(font.category);
    }
    for (const name of Array.from(categories).sort()) fontCategory.add(new Option(name, name));
    fontCategory.closest('label').hidden = categories.size < 2;
    fontSearch.addEventListener('input', filterFontCards);
    fontCategory.addEventListener('change', filterFontCards);
    fontDialog.addEventListener('close', () => {
      if (fontDialog.open) return;
      pendingImport = null;
      if (document.activeElement === document.body || fontDialog.contains(document.activeElement)) {
        returnFocus?.focus({preventScroll: true});
      }
    });
    fontDialog.addEventListener('click', event => {
      if (event.target !== fontDialog) return;
      const rect = fontDialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) fontDialog.close();
    });
  }
  function compatibleStyles(text) {
    const letters = [...new Set(text.normalize('NFC').replace(/\n/g, ''))];
    return fonts.filter(font => letters.every(ch => Object.hasOwn(window.NeonStrokeFonts[font.id].glyphs, ch)));
  }
  function mainStyleText(spec) {
    return spec.text.split('\n').filter((_,index)=>!spec.lineFonts?.[index]).join('\n');
  }
  function filterFontCards() {
    const query = fontSearch.value.trim().toLowerCase();
    const target = pendingImport || design;
    const compatible = pendingImport ? compatibleStyles(mainStyleText(target)) : compatibleFonts;
    let matches = 0;
    for (const font of fonts) {
      const card = fontCards.get(font.id);
      const {btn, specimen, meta} = card;
      const visible = (!fontCategory.value || font.category === fontCategory.value) &&
        (font.label + ' ' + (font.category || '') + ' ' + (font.sample || '')).toLowerCase().includes(query);
      btn.hidden = !visible;
      if (!visible) continue;
      ++matches;
      const fits = compatible.includes(font);
      btn.disabled = !fits;
      btn.style.order = fits ? 0 : 1;
      const text = fits ? previewText(font, mainStyleText(target)) : font.sample || 'Neon';
      if (card.sample !== text) {
        drawSpecimen(specimen, font, text);
        card.sample = text;
      }
      meta.textContent = fits ? font.category || '' : 'Missing letters in your text';
      btn.setAttribute('aria-pressed', String(target.font === font.id));
    }
    const noun = matches === 1 ? 'style' : 'styles';
    const count = root.querySelector('[data-neon-font-count]');
    count.textContent = matches ? matches + ' ' + noun : 'No matching styles. Try another search or category.';
  }
  function renderFontSummary() {
    const active = fonts.find(font => font.id === design.font);
    compatibleFonts = compatibleStyles(mainStyleText(design));
    const matches = compatibleFonts.includes(active);
    const sample = matches ? previewText(active, mainStyleText(design)) : active.sample || 'Neon';
    const key = active.id + '/' + sample;
    if (key !== currentSampleKey) {
      drawSpecimen(root.querySelector('[data-neon-current-sample]'), active, sample);
      currentSampleKey = key;
    }
    root.querySelector('[data-neon-browse-label]').textContent = 'Browse ' + fonts.length + (fonts.length === 1 ? ' style' : ' styles');
    const hint = root.querySelector('[data-neon-action="match-font"]');
    hint.hidden = matches || !compatibleFonts.length;
    if (!hint.hidden) hint.textContent = 'Use ' + compatibleFonts[0].label + ' for this text';
    for (const action of ['previous-font', 'next-font']) buttonState(action, compatibleFonts.length <= (matches ? 1 : 0));
    if (fontDialog.open) filterFontCards();
  }
  function browseFonts(replacement) {
    pendingImport = replacement;
    const notice = root.querySelector('[data-neon-font-replacement]');
    notice.hidden = !replacement;
    const title = fontDialog.querySelector('h3');
    if (replacement) {
      const original = engine.fonts.find(font => font.id === replacement.font);
      notice.textContent = original.label + ' is no longer offered. Choose a replacement to open this design with its saved wording and settings.';
      title.textContent = 'Choose a replacement style';
    } else {
      title.textContent = 'Choose a letter style';
    }
    returnFocus = root.querySelector('[data-neon-action="' + (replacement ? 'import-project' : 'browse-fonts') + '"]');
    fontSearch.value = '';
    fontCategory.value = '';
    filterFontCards();
    fontDialog.showModal();
    fontDialog.querySelector('.neon-font-list').scrollTop = 0;
  }
  function cycleFont(direction) {
    if (!compatibleFonts.length) return;
    const index = compatibleFonts.findIndex(font => font.id === design.font);
    const next = index < 0 ? 0 : (index + direction + compatibleFonts.length) % compatibleFonts.length;
    changed('font', compatibleFonts[next].id, false);
  }
  function currentBoard() {
    const boardKey = JSON.stringify([geometryKey, design.backing, design.boardShape, design.boardGap, design.mount]);
    if (boardKey !== paintedBoardKey) {
      paintedBoard = engine.backboard(geometry, design);
      paintedBoardKey = boardKey;
    }
    return paintedBoard;
  }
  // Reuse one vector path for the shadow, halo, and physical 6 mm tube.
  function paint() {
    const w = geometry.widthMm, h = geometry.heightMm;
    canvas.replaceChildren();
    if (!geometry.paths.length || !(w > 0 && h > 0)) {
      frame = undefined;
      return;
    }
    const technical = !wallURL && design.scene === 'drawing';
    const lit = design.power && !technical;
    const color = design.color;
    const board = currentBoard();
    const size = engine.finishedSize(geometry,board,design);
    const base = engine.freestandingBase(size,design);
    const padding = board?.pad ?? 22;
    const chartSize = Math.max(w / 52, h / 33, 6);
    const dimOffset = padding + chartSize * 2.4;
    const mountTop = design.backing !== 'none' && design.mount === 'suspended' ? Math.max(45, h * .21) : 0;
    const frameLeft=Math.min(-dimOffset-chartSize,base ? base.left-chartSize : 0);
    const frameRight=Math.max(w+dimOffset+chartSize*2,base ? base.left+base.widthMm+chartSize*3 : w);
    const frameTop=-dimOffset-mountTop;
    const frameBottom=Math.max(h+dimOffset+chartSize*1.6,base ? base.top+base.depthMm+chartSize*3 : h);
    frame = {x:frameLeft,y:frameTop,width:frameRight-frameLeft,height:frameBottom-frameTop};
    if (design.text.includes('\n')) {
      const extraX=frame.width*.12,extraY=frame.height*.12;
      frame={x:frame.x-extraX,y:frame.y-extraY,width:frame.width+extraX*2,height:frame.height+extraY*2};
    }
    camera();
    const defs = svg('defs');
    const d = geometry.paths.map(path => path.d).join(' ');
    defs.append(svg('path', {id: 'neon-tube-centerlines', d, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}));
    const previewSpread = Math.sqrt(w / 600);
    for (const [name, blur] of [['halo', 7 * previewSpread], ['bloom', 2 * previewSpread], ['shadow', 1.5]]) {
      const filter = svg('filter', {id: 'neon-' + name, filterUnits: 'userSpaceOnUse', x: -52, y: -52, width: w + 104, height: h + 104});
      filter.append(svg('feGaussianBlur', {stdDeviation: blur}));
      defs.append(filter);
    }
    canvas.append(defs);
    if (base && !technical && window.NeonStandingScenes) {
      for (const item of window.NeonStandingScenes.build(design.standSurface,size,base,chartSize)) {
        canvas.append(svg(item.tag,item.attrs));
      }
    }
    const fixture = technical ? '#72808d' : '#c1cdd7';
    if (design.backing !== 'none') {
      for (const outline of board.outlines) canvas.append(svg('polygon', {points:outline.map(p=>p.join(',')).join(' '), fill: technical ? 'none' : design.backing === 'black' ? '#0d1017' : '#cee1f7',
        'fill-opacity': design.backing === 'clear' ? .08 : .94, stroke:fixture, 'stroke-width':1.2}));
      for (const [x,y] of board.holes) {
        if (!board.wall) canvas.append(svg('line',{x1:x,x2:x,y1:-padding-mountTop,y2:y,stroke:fixture,'stroke-width':1.4}));
        if (board.wall) canvas.append(svg('circle',{cx:x,cy:y,r:8,fill:technical?'none':'#8b939b',stroke:fixture,'stroke-width':.6}));
        if (technical || !board.wall) canvas.append(svg('circle',{cx:x,cy:y,r:board.wall?5.5:2.5,fill:'none',stroke:fixture,'stroke-width':.6}));
      }
    }
    if (base) {
      canvas.append(svg('polygon',{points:base.outline.map(p=>p.join(',')).join(' '),
        fill:technical?'none':'#cee1f7','fill-opacity':.12,stroke:fixture,'stroke-width':1.2}));
      const labelY=base.top-chartSize*.55;
      canvas.append(svg('text',{x:base.left+base.widthMm/2,y:labelY,fill:technical?'#364958':'#e2e7ea',
        'text-anchor':'middle','font-family':'system-ui,sans-serif','font-size':chartSize*.78},'Base top view · '+mm(base.widthMm)+' × '+mm(base.depthMm)+' · 8 mm clear acrylic'));
      const baseAxisY=base.top+base.depthMm+chartSize*.65,baseAxisX=base.left+base.widthMm+chartSize*.7;
      canvas.append(svg('path',{d:'M'+base.left+' '+baseAxisY+'H'+(base.left+base.widthMm)+' M'+baseAxisX+' '+base.top+'V'+(base.top+base.depthMm),
        fill:'none',stroke:fixture,'stroke-width':Math.max(.5,chartSize*.065)}));
      canvas.append(svg('text',{x:base.left+base.widthMm/2,y:baseAxisY+chartSize,fill:technical?'#364958':'#e2e7ea',
        'text-anchor':'middle','font-family':'system-ui,sans-serif','font-size':chartSize*.8},mm(base.widthMm)));
      canvas.append(svg('text',{transform:'translate('+(baseAxisX+chartSize*.9)+' '+(base.top+base.depthMm/2)+') rotate(-90)',
        fill:technical?'#364958':'#e2e7ea','text-anchor':'middle','font-family':'system-ui,sans-serif','font-size':chartSize*.8},mm(base.depthMm)));
    }
    const useTube = attrs => svg('use', {href: '#neon-tube-centerlines', 'stroke-width': 6, ...attrs});
    if (technical) {
      // The narrow edge keeps white silicone and pale light visible on drafting paper.
      canvas.append(svg('path', {d, fill: 'none', stroke: '#536478', 'stroke-width': 7,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round'}));
    } else {
      canvas.append(useTube({transform: 'translate(1.2 3.3)', stroke: '#050609', opacity: .75, filter: 'url(#neon-shadow)'}));
    }
    const level = design.brightness / 100;
    const linePaths = new Map();
    for (const path of geometry.paths) linePaths.set(path.line,(linePaths.get(path.line) || '') + ' ' + path.d);
    for (const [line,pathData] of linePaths) {
      const lineColor = design.power ? (design.lineColors[line] || color) : design.cover;
      const path = attrs => svg('path',{d:pathData,fill:'none',stroke:lineColor,'stroke-width':6,
        'stroke-linecap':'round','stroke-linejoin':'round',...attrs});
      if (lit) {
        canvas.append(path({'stroke-width':16*previewSpread,opacity:.65*level,filter:'url(#neon-halo)'}));
        canvas.append(path({'stroke-width':8+2*previewSpread,opacity:.9*level,filter:'url(#neon-bloom)'}));
        canvas.append(path({opacity:.55+.45*level}));
      } else canvas.append(path());
      if(moveLinesMode) canvas.append(svg('path',{d:pathData,fill:'none',stroke:'transparent','stroke-width':20,'stroke-linecap':'round','stroke-linejoin':'round','pointer-events':'stroke','data-neon-move-line':line,style:'cursor:move'}));
    }
    const measure = svg('g', {stroke: technical ? '#526371' : '#d2dadf', 'stroke-width': Math.max(.5, chartSize * .065), fill: 'none', opacity: .85});
    const axisLabel=board ? 'Acrylic ' : '';
    const tick=chartSize*.33, axisY=h+dimOffset, axisX=w+dimOffset;
    measure.append(svg('path',{d:'M'+size.left+' '+axisY+'H'+size.right+' M'+axisX+' '+size.top+'V'+size.bottom}));
    for (const x of [size.left,size.right]) measure.append(svg('path',{d:'M'+x+' '+(axisY-tick)+'v'+(2*tick)}));
    for (const y of [size.top,size.bottom]) measure.append(svg('path',{d:'M'+(axisX-tick)+' '+y+'h'+(2*tick)}));
    const type={fill:technical?'#364958':'#e2e7ea','text-anchor':'middle','font-family':'system-ui,sans-serif','font-size':chartSize};
    canvas.append(measure,svg('text',{...type,x:(size.left+size.right)/2,y:axisY+chartSize*1.2},axisLabel+mm(size.widthMm)),
      svg('text',{...type,transform:'translate('+(axisX+chartSize*1.2)+' '+((size.top+size.bottom)/2)+') rotate(-90)'},axisLabel+mm(size.heightMm)));

  }
  let previewWindow, previewPanel;
  function syncDetachedPreview() {
    if (!previewWindow || previewWindow.closed || !previewPanel) return;
    const host=previewPanel.parentElement;
    host.dataset.scene=root.dataset.scene;
    host.dataset.wallPhoto=root.dataset.wallPhoto || 'false';
    host.style.setProperty('--neon-wall-image',root.style.getPropertyValue('--neon-wall-image'));
    const copy=canvas.cloneNode(true);
    copy.removeAttribute('tabindex');
    copy.style.cursor='';
    previewPanel.replaceChildren(copy,root.querySelector('[data-neon-preview-price]').cloneNode(true));
  }
  const previewObserver=new MutationObserver(syncDetachedPreview);
  function restorePreview() {
    previewObserver.disconnect();
    previewPanel=null;
    delete stage.dataset.previewPopped;
    stage.querySelector('.neon-preview-away').hidden=true;
  }
  function detachPreview() {
    if (previewWindow && !previewWindow.closed) {
      previewWindow.focus();
      return;
    }
    previewWindow=window.open('','adotNeonPreview','popup,width=1100,height=760');
    if (!previewWindow) {
      output('status','Allow pop-ups for this site to open the live preview.');
      return;
    }
    const doc=previewWindow.document;
    doc.title='Neon sign · Live preview';
    const meta=doc.createElement('meta');
    meta.name='viewport'; meta.content='width=device-width, initial-scale=1';
    const stylesheet=doc.createElement('link');
    stylesheet.rel='stylesheet';
    stylesheet.href=[...document.querySelectorAll('link[rel="stylesheet"]')].find(link=>link.href.includes('/neon-editor.css'))?.href
      || new URL('/public/assets/css/neon-editor.css',location.origin).href;
    const styles=doc.createElement('style');
    styles.textContent='body{margin:0;background:#181a20}.neon-studio.neon-detached{max-width:none;padding:0;margin:0}.neon-detached .neon-view{height:100dvh;border:0;border-radius:0;grid-template-rows:minmax(0,1fr)}.neon-detached svg{width:100%;height:100%;display:block}@media(max-width:600px){.neon-detached .neon-view:has(.neon-preview-price:not([hidden])){grid-template-rows:minmax(0,1fr) auto}}';
    doc.head.replaceChildren(meta,stylesheet,styles);
    const host=doc.createElement('main');
    host.className='neon-studio neon-detached';
    previewPanel=doc.createElement('div');
    previewPanel.className='neon-view neon-drawing-area';
    host.append(previewPanel);
    doc.body.replaceChildren(host);
    previewObserver.observe(canvas,{attributes:true,childList:true,subtree:true});
    previewObserver.observe(root.querySelector('[data-neon-preview-price]'),{attributes:true,childList:true});
    syncDetachedPreview();
    stage.dataset.previewPopped='';
    stage.querySelector('.neon-preview-away').hidden=false;
    previewWindow.addEventListener('pagehide',restorePreview,{once:true});
  }
  window.addEventListener('pagehide',()=>{
    previewObserver.disconnect();
    if (previewWindow && !previewWindow.closed) previewWindow.close();
  });

  function camera() {
    if (!frame) return;
    const cx = frame.x + frame.width / 2, cy = frame.y + frame.height / 2;
    const vw = frame.width / zoom, vh = frame.height / zoom;
    const limitX = wallURL ? vw * .48 : Math.max(0, (frame.width - vw) / 2);
    const limitY = wallURL ? vh * .48 : Math.max(0, (frame.height - vh) / 2);
    pan.x = Math.min(limitX, Math.max(-limitX, pan.x));
    pan.y = Math.min(limitY, Math.max(-limitY, pan.y));
    canvas.setAttribute('viewBox', [cx + pan.x - vw / 2, cy + pan.y - vh / 2, vw, vh].join(' '));
    const movable = zoom > 1 || Boolean(wallURL);
    canvas.style.cursor = movable ? 'grab' : '';
    canvas.setAttribute('tabindex', movable ? '0' : '-1');
    canvas.setAttribute('aria-label', movable ?
      'Sign preview. Scroll or pinch to zoom. Drag or use arrow keys to reposition the sign.' :
      'Preview of your sign with 6 mm neon tubing. Scroll or pinch to zoom.');
    output('zoom', Math.round(zoom * 100) + '%');
    buttonState('zoom-in', zoom >= maxZoom);
    buttonState('zoom-out', zoom <= minZoom());
    try { window.sessionStorage.setItem(cameraStorageKey,JSON.stringify({zoom,x:pan.x,y:pan.y})); }
    catch { /* Preview controls still work if storage is unavailable. */ }
  }
  const clampZoom = value => Math.min(maxZoom, Math.max(minZoom(), value));
  function render() {
    const longestLine = Math.max(0,...design.text.normalize('NFC').split('\n').map(line=>Array.from(line.replace(/\s/gu,'')).length));
    const requiredWidth = design.artwork ? minWidth : Math.max(minWidth, longestLine*(shop.mmPerCharacter ?? 100));
    const effectiveMin = Math.min(requiredWidth, maxWidth);
    const sizeError = requiredWidth > maxWidth ? 'Split the lettering over more lines to fit the maximum width of '+maxWidth+' mm.' : '';
    if (design.widthMm < effectiveMin) {
      design = {...design,widthMm:effectiveMin};
      if (!manualLineSpacing) {
        const suggested = suggestedLineSpacing(design);
        if (suggested !== null) design.lineSpacing = suggested;
      }
    }
    // Save this tab's editable design, including in-progress invalid text,
    // on all changes, undo/redo and opening a project. The wall preview is
    // stored separately; checkout details and filenames are not stored here.
    try {
      const reference = design.artwork ? artworkReferences.get(design.artwork) : null;
      window.sessionStorage.setItem(designStorageKey,JSON.stringify({version:1,design,manualLineSpacing,reference}));
      window.sessionStorage.setItem(textStorageKey,design.text);
    } catch { /* Storage can be disabled without breaking the editor. */ }
    const nextKey = JSON.stringify([design.text, design.font, design.lineFonts, design.lineTransforms, design.widthMm, design.align, design.letterSpacing, design.lineSpacing,
      design.backing, design.boardShape, design.boardGap, design.mount, design.artwork]);
    if (nextKey !== geometryKey) {
      geometry = prepareDrawing(design);
      geometryKey = nextKey;
      renderFontSummary();
    }
    root.dataset.scene = design.scene;
    const lettering = root.querySelector('[data-neon-lettering]');
    if (lettering) lettering.hidden = Boolean(design.artwork);
    const returnToLettering = root.querySelector('[data-neon-action="remove-artwork"]');
    if (returnToLettering) returnToLettering.hidden = !design.artwork;
    root.dataset.power = design.power ? 'on' : 'off';
    root.dataset.backing = design.backing;
    root.querySelector('[data-neon-field="boardShape"]').disabled = design.backing === 'none';
    const gap = root.querySelector('[data-neon-field="boardGap"]');
    gap.disabled = design.backing === 'none' || design.boardShape !== 'contour';
    gap.closest('label').hidden = gap.disabled;
    root.querySelector('[data-neon-field="boardShape"] option[value="contour"]').disabled = design.mount !== 'wall';
    root.dataset.mount = design.mount;
    root.style.setProperty('--neon-color', design.color);
    for (const node of fields) {
      const key = node.dataset.neonField;
      if (!(key in design)) continue;
      if (key === 'widthMm' || key === 'baseWidthMm' || key === 'baseDepthMm') continue;
      if (node.type === 'checkbox') node.checked = design[key];
      else if (node.type === 'radio') node.checked = node.value === String(design[key]);
      else if (!(node.type === 'number' && node === document.activeElement) && node.value !== String(design[key])) node.value = design[key];
    }
    for (const btn of root.querySelectorAll('[data-neon-choice]')) {
      const key = btn.dataset.neonChoice;
      if (key === 'color') btn.disabled = btn.hidden || (design.cover !== WHITE_COVER && btn.dataset.value !== design.cover);
      if (key === 'standSurface') btn.disabled = design.scene === 'drawing';
      const selected = key === 'power' ? design.power === (btn.dataset.value === 'on') :
        !(wallURL && key === 'scene') && String(design[key]) === btn.dataset.value;
      btn.setAttribute('aria-pressed', String(selected));
      btn.classList.toggle('is-active', selected);
    }
    for (const select of root.querySelectorAll('[data-neon-line-color]')) {
      const line = Number(select.dataset.neonLineColor);
      const active = design.cover === WHITE_COVER && line < design.text.split('\n').length;
      select.disabled = !active;
      select.closest('label').hidden = !active;
      select.value = design.lineColors[line] || '';
    }
    const rows=design.text.split('\n');
    for(const note of root.querySelectorAll('[data-neon-line-notice]'))note.textContent='';
    for(const fieldset of root.querySelectorAll('[data-neon-line-options]')) {
      const line=Number(fieldset.dataset.neonLineOptions), present=line<rows.length;
      fieldset.hidden=!present;
      if(!present)continue;
      const lineText=fieldset.querySelector('[data-neon-line-text]');if(lineText!==document.activeElement)lineText.value=rows[line];
      fieldset.querySelector('[data-neon-remove-line]').disabled=rows.length<=1;
      const select=fieldset.querySelector('[data-neon-line-font]');select.value=design.lineFonts[line] || '';
      for(const option of select.options) if(option.value) option.disabled=!compatibleStyles(rows[line]).some(f=>f.id===option.value);
      for(const key of ['x','y','rotation']) {
        const value=Number((design.lineTransforms[line]?.[key] ?? 0).toFixed(1));
        const input=fieldset.querySelector('[data-neon-line-'+key+']'),slider=fieldset.querySelector('[data-neon-line-slider="'+key+'"]');
        if(input!==document.activeElement)input.value=value;
        if(slider!==document.activeElement)slider.value=value;
      }
    }
    buttonState('add-line',rows.length>=8 || [...design.text].length>=80);
    const ledLabel = swatches.find(el => el.dataset.value === design.color).dataset.label;
    const coverLabel = coverSwatches.find(el => el.dataset.value === design.cover).dataset.label;
    output('color', ledLabel);
    output('cover', coverLabel);
    const pairingHelp = design.cover === WHITE_COVER
      ? 'White silicone shows when the lights are off. Choose any available LED colour for when they are on.'
      : coverLabel + ' silicone uses a matching LED. Choose a white cover to use a different light colour.';
    if (outputs.get('pairing')[0].textContent !== pairingHelp) output('pairing', pairingHelp);
    output('font', engine.fonts.find(f => f.id === design.font)?.label || design.font);
    output('chars', [...design.text].length + ' / 80');
    output('brightness', design.brightness + '%');
    output('spacing', design.letterSpacing.toFixed(2) + ' em');
    output('letterSpacing', design.letterSpacing.toFixed(2) + ' em');
    output('lineSpacing', design.lineSpacing.toFixed(2) + '×');
    const board = geometry.valid ? currentBoard() : null;
    const finished = geometry.valid ? engine.finishedSize(geometry,board,design) : null;
    const baseControls = root.querySelector('[data-neon-base-controls]');
    const baseMeasure = root.querySelector('[data-neon-base-measure]');
    const basePricing = root.querySelector('[data-neon-base-pricing]');
    const standing = design.mount === 'freestanding';
    root.querySelector('[data-neon-surface-note]').hidden = !standing || design.scene !== 'drawing';
    baseControls.hidden = baseControls.disabled = !standing;
    for (const input of baseControls.querySelectorAll('input')) input.disabled = !standing;
    baseMeasure.hidden = basePricing.hidden = !standing;
    const base = standing && finished ? engine.freestandingBase(finished,design) : null;
    if (base) {
      for (const [key,value] of [['baseWidthMm',base.widthMm],['baseDepthMm',base.depthMm]]) {
        const field=root.querySelector('[data-neon-field="'+key+'"]');
        if (field !== document.activeElement) field.value=Number(value.toFixed(1));
      }
      output('base-size',mm(base.widthMm)+' × '+mm(base.depthMm)+' × 8 mm');
    } else output('base-size','—');
    widthAllowance = board ? Math.max(0,finished.widthMm-design.widthMm) : 0;
    const freestandingOption = root.querySelector('[data-neon-field="mount"] option[value="freestanding"]');
    freestandingOption.disabled = Boolean(finished && finished.widthMm > 1200.00001 && design.mount !== 'freestanding');
    const signWidthLabel = design.artwork ? 'Artwork width' : 'Lettering width';
    root.querySelector('label[for="neon-width"]').textContent = design.backing === 'none' ? signWidthLabel : 'Finished acrylic width';
    for (const control of fields.filter(field => field.dataset.neonField === 'widthMm')) {
      const allowanceCorrection=widthAllowance-2*engine.acrylicMargin(design.widthMm,design);
      const maximum = Math.min(design.mount === 'freestanding' ? 1200 : 3000,maxWidth+2*engine.acrylicMargin(maxWidth,design)+allowanceCorrection);
      control.max = maximum;
      control.min = Math.min(maximum,Math.floor(Math.min(3000,effectiveMin+2*engine.acrylicMargin(effectiveMin,design)+allowanceCorrection)*10)/10);
      control.setAttribute('aria-label',design.backing === 'none' ? signWidthLabel+' in millimetres' : 'Finished acrylic width in millimetres');
      if (control.type === 'range' || control !== document.activeElement) control.value = Number((design.widthMm+widthAllowance).toFixed(1));
    }
    const limitError = finished && !finished.withinLimit ? 'The finished sign must fit within 3,000 × 2,000 mm. Reduce the lettering size or acrylic gap.' : '';
    const freestandingError = design.mount === 'freestanding' && finished && finished.widthMm > 1200.00001
      ? 'Freestanding signs are available up to 1,200 mm finished width. Reduce the width or choose another mounting option.' : '';
    const spacerError = board?.wall && board.requestedSpacers && board.holes.length < board.requestedSpacers
      ? 'The acrylic needs a manual spacer layout. Adjust the backing or contact the shop.' : '';
    const clearance = geometry.valid ? engine.lineClearance(geometry,22.02) : null;
    const clearanceError = clearance?.lines && clearance.distance < 22.02-1e-7 ? 'Keep at least 16 mm between neon on different lines. Move the lines apart or increase line spacing.' : '';
    output('line-clearance',clearanceError);
    const structuralError = sizeError || limitError || freestandingError || spacerError || clearanceError || projectError(design);
    output('acrylic-size',board ? mm(finished.widthMm)+' × '+mm(finished.heightMm) : '—');
    const ready = !structuralError && geometry.valid && fields.every(field =>
      field.type !== 'number' || field.disabled || (field.value !== '' && field.validity.valid));
    const warningText = [...new Set([structuralError, ...geometry.errors, ...geometry.warnings].filter(Boolean))].join(' ');
    output('warnings', warningText);
    output('warning', warningText);
    root.dataset.neonValid = String(ready);
    const w = geometry.widthMm, h = geometry.heightMm;
    const hasPaths = geometry.paths.length > 0;
    output('width', hasPaths ? mm(w) : '—');
    output('height', hasPaths ? mm(h) : '—');
    output('size', hasPaths ? mm(w) + ' × ' + mm(h) : '—');
    const metres = (geometry.lengthMm) / 1000;
    output('electrical', hasPaths ? '≈ ' + (metres*7.2).toFixed(1)+' W · '+(metres*.6).toFixed(2)+' A · '+Math.round(metres*120)+' LEDs' : '—');
    output('length', hasPaths ? mm(geometry.lengthMm) : '—');
    output('runs', String(geometry.paths.length));
    output('strokes', String(geometry.paths.length));
    output('bends', String(geometry.bendCount));
    const spacerCount = board?.wall ? board.holes.length : 0;
    output('spacers',String(spacerCount));
    if (spec) spec.value = ready ? JSON.stringify(design) : '';
    const intent = design.artwork ? 'review' : 'production';
    if (requestIntent) requestIntent.value = intent;
    if (submit) submit.disabled = !ready;
    for (const action of ['export', 'export-svg', 'export-dxf']) buttonState(action, !ready || Boolean(design.artwork));
    buttonState('undo', !past.length);
    buttonState('redo', !future.length);
    paint();
    root.dispatchEvent(new CustomEvent('neon:design', {bubbles: true,
      detail: {spec: ready ? {...design} : null, intent, finished, strokeCount:geometry.paths.length, bendCount:geometry.bendCount, spacerCount, lengthMm: geometry.lengthMm,
        reference: design.artwork ? artworkReferences.get(design.artwork) : null}}));
  }
  function edit(key, input, group) {
    if (!(key in defaults) || key === 'version') return;
    const value = key in limits ? Number(input) : key === 'power' ? (input === true || input === 'on') : input;
    if (key in limits && (!Number.isFinite(value) || input === '' || value < limits[key][0] || value > limits[key][1] ||
        ((key === 'baseWidthMm' || key === 'baseDepthMm') && value > 0 && value < 1))) {
      render();
      return;
    }
    if (design[key] === value && key in limits) render();
    else changed(key, value, group);
  }
  for (const node of fields) {
    if (node.dataset.neonField === 'widthMm') {
      const applyWidth = () => {
        if (!Number.isFinite(node.valueAsNumber)) return;
        const width = Math.min(Number(node.max),Math.max(Number(node.min),node.valueAsNumber));
        const correction=widthAllowance-2*engine.acrylicMargin(design.widthMm,design);
        let lettering=width-widthAllowance;
        for (let pass=0;pass<6;pass++) lettering=width-correction-2*engine.acrylicMargin(lettering,design);
        changed('widthMm',Math.min(maxWidth,Math.max(minWidth,lettering)),true);
      };
      if (node.type === 'range') node.addEventListener('input',applyWidth);
      node.addEventListener('change',applyWidth);
      node.addEventListener('blur',()=>{
        sequence = undefined;
        render();
      });
      continue;
    }
    const update = () => edit(node.dataset.neonField, node.type === 'checkbox' ? node.checked : node.value, true);
    node.addEventListener('input', update);
    node.addEventListener('change', update);
    node.addEventListener('blur', () => {
      sequence = undefined;
      if (node.type === 'number' && (node.value === '' || !node.validity.valid)) {
        node.value = design[node.dataset.neonField];
        render();
      }
    });
  }
  function download(contents, type, ext) {
    const url = URL.createObjectURL(new Blob([contents], {type}));
    const link = document.createElement('a');
    const stem = design.text.normalize('NFKD').replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 48) || 'sign';
    link.href = url;
    link.download = stem + '-' + design.widthMm + 'mm.' + ext;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function history(direction) {
    const [from, to] = direction === 'undo' ? [past, future] : [future, past];
    if (!from.length) return;
    sequence = undefined;
    to.push({design,manualLineSpacing});
    const previous = from.pop();
    design = previous.design;
    manualLineSpacing = previous.manualLineSpacing;
    render();
  }
  function clearWall() {
    ++wallGeneration;
    if (wallURL.startsWith('blob:')) URL.revokeObjectURL(wallURL);
    wallURL = '';
    try { sessionPhoto?.clear(window.sessionStorage); } catch { /* Storage may be disabled. */ }
    root.dataset.wallPhoto = 'false';
    root.style.removeProperty('--neon-wall-image');
    zoom = 1;
    pan = {x: 0, y: 0};
    output('status', '');
  }
  root.querySelector('[data-neon-wall]')?.addEventListener('change', async ev => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
      output('status', 'Choose a JPG, PNG or WebP photo under 12 MB.');
      return;
    }
    const attempt = ++wallGeneration;
    const url = URL.createObjectURL(file);
    const photo = new Image();
    photo.src = url;
    try {
      await photo.decode();
      if (attempt !== wallGeneration) { URL.revokeObjectURL(url); return; }
      if (photo.naturalWidth * photo.naturalHeight > 60_000_000) throw Error('oversize');
      if (wallURL.startsWith('blob:')) URL.revokeObjectURL(wallURL);
      wallURL = url;
      // Remove the previous saved photo before preparing its replacement.
      try { sessionPhoto?.clear(window.sessionStorage); } catch { /* Storage may be disabled. */ }
      root.style.setProperty('--neon-wall-image', 'url("' + url + '")');
      root.dataset.wallPhoto = 'true';
      zoom = .75; pan = {x: 0, y: 0};
      render();
      output('status', 'Preparing this photo for the current tab…');
      let saved = false;
      try {
        const data = await sessionPhoto?.encode(file, photo);
        if (attempt !== wallGeneration) return;
        saved = sessionPhoto?.save(window.sessionStorage, data) === true;
      } catch { /* The live preview still works even if storage is unavailable. */ }
      if (attempt === wallGeneration) output('status', saved
        ? 'Drag to position your sign. Photo scale is approximate. This photo stays on your device.'
        : 'Your wall photo is visible now, but could not be saved for a refresh.');
    } catch {
      URL.revokeObjectURL(url);
      if (attempt === wallGeneration) output('status', 'This photo could not be displayed. Try a smaller JPG, PNG or WebP.');
    }
  });
  root.addEventListener('click', async ev => {
    const btn = ev.target.closest('[data-neon-choice],[data-neon-action]');
    if (!btn || btn.disabled) return;
    if (btn.hasAttribute('data-neon-choice')) {
      if (btn.dataset.neonChoice === 'font' && pendingImport) {
        const imported = {...pendingImport, font: btn.dataset.value};
        pendingImport = null;
        fontDialog.close();
        openDesign(imported);
        return;
      }
      if (wallURL && btn.dataset.neonChoice === 'scene') {
        clearWall();
        render();
      }
      edit(btn.dataset.neonChoice, btn.dataset.value, false);
      if (btn.dataset.neonChoice === 'font' && fontDialog.open) fontDialog.close();
      return;
    }
    const action = btn.dataset.neonAction;
    if (action === 'start-over') {root.querySelector('[data-neon-reset-dialog]').showModal();return;}
    if (action === 'cancel-reset') {root.querySelector('[data-neon-reset-dialog]').close();return;}
    if (action === 'confirm-reset') {
      artworkGeneration++;
      if (artworkStatus) artworkStatus.textContent = '';
      root.querySelector('[data-neon-reset-dialog]').close();
      past.push({design,manualLineSpacing}); if(past.length>100)past.shift(); future.length=0; sequence=undefined;
      design={...defaults,lineColors:[],lineFonts:[],lineTransforms:[]}; manualLineSpacing=false;
      moveLinesMode=false; const move=root.querySelector('[data-neon-action="move-lines"]');
      if(move){move.setAttribute('aria-pressed','false');move.textContent='Move lines: off';}
      clearWall(); render(); output('status','Started a new design.'); return;
    }
    if(action==='move-lines'){moveLinesMode=!moveLinesMode;btn.setAttribute('aria-pressed',String(moveLinesMode));btn.textContent='Move lines: '+(moveLinesMode?'on':'off');paint();return;}
    if (action === 'remove-artwork') {
      artworkGeneration++;
      past.push({design,manualLineSpacing});
      if (past.length>100) past.shift();
      future.length=0; sequence=undefined;
      design={...design};
      delete design.artwork;
      artworkStatus.textContent='';
      render();
      return;
    }
    if (action === 'add-line') { if(design.text.split('\n').length<8 && [...design.text].length<80) { changed('text',design.text+'\n',false); root.querySelector('[data-neon-line-text="'+(design.text.split('\n').length-1)+'"]')?.focus(); } return; }
    if (action === 'auto-base-size') {
      past.push({design,manualLineSpacing});
      if (past.length > 100) past.shift();
      future.length = 0;
      sequence = undefined;
      design = {...design,baseWidthMm:0,baseDepthMm:0};
      render();
    }
    if (action === 'auto-line-spacing') {
      const suggested = suggestedLineSpacing(design);
      if (suggested === null) {
        output('status','Enter supported lettering to adjust line spacing automatically.');
      } else {
        past.push({design,manualLineSpacing});
        if (past.length > 100) past.shift();
        future.length = 0;
        sequence = undefined;
        manualLineSpacing = false;
        design = {...design,lineSpacing:suggested};
        render();
        output('status','Line spacing adjusted for this lettering.');
      }
    }
    if (action === 'view-sign') {
      canvas.focus({preventScroll: true});
      stage.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }
    if (action === 'detach') detachPreview();
    if (action === 'restore-preview') {
      if (previewWindow && !previewWindow.closed) previewWindow.close();
      restorePreview();
    }
    if (action === 'expand') {
      if (expandedProof.open) {
        expandedProof.close();
      } else {
        expandedProof.append(stage);
        expandedProof.showModal();
        btn.setAttribute('aria-expanded', 'true');
        btn.title = 'Close expanded preview';
        btn.setAttribute('aria-label', btn.title);
        btn.focus({preventScroll: true});
      }
    }
    if (action === 'browse-fonts') browseFonts();
    if (action === 'close-fonts') fontDialog.close();
    if (action === 'previous-font' || action === 'next-font') cycleFont(action === 'previous-font' ? -1 : 1);
    if (action === 'match-font' && compatibleFonts.length) changed('font', compatibleFonts[0].id, false);
    if (action === 'clear-wall') { clearWall(); render(); }
    if (action === 'undo' || action === 'redo') history(action);
    if (action === 'zoom-in' || action === 'zoom-out' || action === 'fit') {
      zoom = action === 'fit' ? (wallURL ? .75 : 1) : clampZoom(+(zoom * (action === 'zoom-in' ? 1.25 : .8)).toFixed(2));
      if (action === 'fit') pan = {x: 0, y: 0};
      camera();
    }
    if (action === 'export-svg' || action === 'export') {
      if (design.artwork || root.dataset.neonValid !== 'true') return;
      download(engine.svg(geometry, design), 'image/svg+xml', 'svg');
      output('status', 'Centerline drawing downloaded.');
    }
    if (action === 'export-dxf' && !design.artwork && root.dataset.neonValid === 'true') {
      download(engine.dxf(geometry,design), 'application/dxf', 'dxf');
      output('status', 'DXF centerlines downloaded in millimetres.');
    }
    if (action === 'export-project' || action === 'save') {
      const error = projectError(design);
      if (error) { output('status', error); return; }
      download(JSON.stringify(design, null, 2), 'application/json', 'neon.json');
      output('status', 'Editable design downloaded.');
    }
    if (action === 'import-project' || action === 'load') fileInput?.click();
  });
  function openDesign(imported) {
    past.push({design,manualLineSpacing});
    if (past.length > 100) past.shift();
    future.length = 0;
    sequence = undefined;
    design = Object.fromEntries(Object.keys(defaults).map(key => [key, imported[key]]));
    if (imported.artwork) design.artwork = imported.artwork;
    const greek=greekLineFonts(design);if(greek.switched)design.lineFonts=greek.next;
    manualLineSpacing = true;
    clearWall();
    render();
    output('status', 'Design opened.');
  }
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES) throw Error('This file is too large for a neon project.');
      let imported = JSON.parse(await file.text());
      if (!imported || ![1, 2].includes(imported.version) || (imported.version === 1 && Object.hasOwn(imported, 'cover'))) {
        throw Error('Choose a .neon.json design exported by this editor.');
      }
      if (imported.boardShape === undefined) imported.boardShape = 'rectangle';
      if (imported.lineColors === undefined) imported.lineColors = [];
      if (imported.lineFonts === undefined) imported.lineFonts = [];
      if (imported.lineTransforms === undefined) imported.lineTransforms = [];
      if (imported.boardGap === undefined) imported.boardGap = 30;
      if (imported.baseWidthMm === undefined) imported.baseWidthMm = 0;
      if (imported.baseDepthMm === undefined) imported.baseDepthMm = 0;
      if (imported.standSurface === undefined) imported.standSurface = 'table';
      if (imported.version === 1) imported = {...imported, version: 2, cover: WHITE_COVER};
      const disabledFont = !options.font.includes(imported.font) && engine.fonts.some(f => f.id === imported.font);
      if (disabledFont) {
        const error = projectError({...imported, font: fonts[0].id});
        if (error) throw Error(error);
        if (!compatibleStyles(imported.text).length) throw Error('The original style is unavailable and the offered styles do not contain all the letters in this design.');
        browseFonts(imported);
        return;
      }
      const error = projectError(imported);
      if (error) throw Error(error);
      openDesign(imported);
    } catch (err) {
      output('status', err instanceof SyntaxError ? 'Choose a valid .neon.json design file.' : err.message);
    }
  });

  artworkInput?.addEventListener('change', async () => {
    const file = artworkInput.files[0];
    artworkInput.value = '';
    if (!file) return;
    const generation = ++artworkGeneration;
    const message = text => { if (generation === artworkGeneration) artworkStatus.textContent = text; };
    if (!/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size > 12*1024*1024) {
      message('Choose a PNG, JPEG or WebP image up to 12 MB.');
      return;
    }
    message('Preparing your image…');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth*image.naturalHeight>60000000) {
        throw new Error('Try a smaller image or crop closer to the sign.');
      }
      const scale = Math.min(1,1400/Math.max(image.naturalWidth,image.naturalHeight));
      const bitmap = document.createElement('canvas');
      bitmap.width = Math.max(1,Math.round(image.naturalWidth*scale));
      bitmap.height = Math.max(1,Math.round(image.naturalHeight*scale));
      bitmap.getContext('2d').drawImage(image,0,0,bitmap.width,bitmap.height);
      const reference = bitmap.toDataURL('image/webp',.9);
      if (reference.length>1800000) throw new Error('Try cropping closer to the sign or using a smaller image.');
      const [,mime,base64] = /^data:(image\/(?:png|webp));base64,(.+)$/.exec(reference) || [];
      if (!mime) throw new Error('The image could not be prepared.');
      if (generation !== artworkGeneration) return;
      const upload = new FormData();
      upload.set('image',new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:mime}),'neon-artwork');
      const csrf = root.querySelector('[data-neon-quote-form] [name="csrf_token"]')?.value;
      message('Tracing the centre lines…');
      const response = await fetch('/online-quote/neon-trace',{
        method:'POST',body:upload,headers:{'X-CSRF-Token':csrf || '',Accept:'application/json'},credentials:'same-origin'
      });
      const result = await response.json();
      if (!response.ok || typeof result.svg !== 'string') throw new Error(result.error || 'The trace could not be created.');
      const parsed = new DOMParser().parseFromString(result.svg,'image/svg+xml');
      const [, , width, height] = (parsed.documentElement.getAttribute('viewBox') || '').split(/[,\s]+/).map(Number);
      const paths = [...parsed.querySelectorAll('path[d]')].map(path=>path.getAttribute('d'));
      const artwork = engine.readTracedArtwork(paths,width,height);
      if (!artwork) throw new Error('The trace is too detailed. Crop to the sign or upload a simpler image.');
      if (generation !== artworkGeneration) return;
      past.push({design,manualLineSpacing});
      if (past.length>100) past.shift();
      future.length=0; sequence=undefined; moveLinesMode=false;
      artworkReferences.set(artwork,{url:reference,id:crypto.getRandomValues(new Uint32Array(2)).join('-')});
      design={...design,artwork,lineColors:[],lineFonts:[],lineTransforms:[]};
      render();
      message('6 mm preview ready. Check the finished size and send it for shop review.');
    } catch (error) {
      message(error.message || 'The image could not be traced. Try a clearer crop.');
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  // Keep the same point on the sign under the cursor or the moving finger midpoint.
  // The inverse SVG transform accounts for empty space around a letterboxed drawing.
  function signPoint(point) {
    const matrix = canvas.getScreenCTM();
    if (!frame || !matrix || !matrix.a || !matrix.d) return null;
    return new DOMPoint(point.x, point.y).matrixTransform(matrix.inverse());
  }
  function cameraAt(value, anchor, screenPoint) {
    const under = signPoint(screenPoint);
    if (!anchor || !under) return;
    const next = clampZoom(value), ratio = zoom / next;
    const cx = frame.x + frame.width / 2, cy = frame.y + frame.height / 2;
    pan.x = anchor.x - cx - (under.x - cx - pan.x) * ratio;
    pan.y = anchor.y - cy - (under.y - cy - pan.y) * ratio;
    zoom = next;
    camera();
  }
  const clientPoint = event => ({x: event.clientX, y: event.clientY});
  const pointers = new Map();
  let gesture, nativePinch;
  function pointerPose() {
    const [a, b] = pointers.values();
    if (!a) return null;
    if (!b) return {point: a, distance: 0};
    return {point: {x: (a.x+b.x)/2, y: (a.y+b.y)/2}, distance: Math.hypot(a.x-b.x, a.y-b.y)};
  }
  function startGesture() {
    const pose = pointerPose();
    gesture = pose && {anchor: signPoint(pose.point), distance: pose.distance, zoom};
  }
  canvas.addEventListener('pointerdown', ev => {
    const lineTarget=moveLinesMode && ev.target.closest?.('[data-neon-move-line]');
    if(lineTarget && frame && ev.button===0 && geometry?.lineOffsetMmPerPercent>0) {
      const matrix=canvas.getScreenCTM();if(!matrix)return;
      const inverse=matrix.inverse(),point=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(inverse), index=Number(lineTarget.getAttribute('data-neon-move-line'));
      lineDrag={pointer:ev.pointerId,index,inverse,point,original:{x:0,y:0,rotation:0,...design.lineTransforms[index]},factor:geometry.lineOffsetMmPerPercent};
      canvas.setPointerCapture(ev.pointerId);ev.preventDefault();return;
    }
    if (!frame || ev.button !== 0 || (ev.pointerType !== 'touch' && !wallURL && zoom <= 1)) return;
    nativePinch = null;
    pointers.set(ev.pointerId, clientPoint(ev));
    canvas.setPointerCapture(ev.pointerId);
    startGesture();
  });
  canvas.addEventListener('pointermove', ev => {
    if(lineDrag && lineDrag.pointer===ev.pointerId){
      const point=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(lineDrag.inverse), next=design.lineTransforms.slice();
      const clamp=v=>Math.max(-200,Math.min(200,Math.round(v*10)/10));
      next[lineDrag.index]={...lineDrag.original,x:clamp(lineDrag.original.x+(point.x-lineDrag.point.x)/lineDrag.factor),y:clamp(lineDrag.original.y+(point.y-lineDrag.point.y)/lineDrag.factor)};
      changed('lineTransforms',next,true);ev.preventDefault();return;
    }
    if (!gesture || !pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, clientPoint(ev));
    const pose = pointerPose();
    if (pointers.size > 1 && gesture.distance < 1) { startGesture(); return; }
    if (pointers.size === 1 && !wallURL && zoom <= 1) return;
    const scale = pointers.size > 1 ? pose.distance / gesture.distance : 1;
    cameraAt(gesture.zoom * scale, gesture.anchor, pose.point);
  });
  function endPointer(ev) {
    if(lineDrag?.pointer===ev.pointerId){lineDrag=null;sequence=undefined;return;}
    if (pointers.delete(ev.pointerId)) startGesture();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, endPointer);
  canvas.addEventListener('wheel', ev => {
    if (!frame || !ev.deltaY) return;
    ev.preventDefault();
    if (nativePinch || pointers.size > 1) return;
    const unit = ev.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      ev.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1;
    const exponent = -ev.deltaY * unit * (ev.ctrlKey ? .01 : .0025);
    const point = clientPoint(ev);
    cameraAt(zoom * Math.exp(Math.max(-1, Math.min(1, exponent))), signPoint(point), point);
    if (pointers.size) startGesture();
  }, {passive: false});
  // Desktop Safari trackpads deliver GestureEvents. Direct touches already use
  // Pointer Events; consume Safari's duplicate events without applying them twice.
  function safariPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    if (ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom) return clientPoint(ev);
    return {x: rect.left + rect.width/2, y: rect.top + rect.height/2};
  }
  canvas.addEventListener('gesturestart', ev => {
    if (!frame) return;
    ev.preventDefault();
    if (!pointers.size) nativePinch = {anchor: signPoint(safariPoint(ev)), zoom};
  }, {passive: false});
  canvas.addEventListener('gesturechange', ev => {
    if (!frame) return;
    ev.preventDefault();
    if (nativePinch && Number.isFinite(ev.scale) && ev.scale > 0) {
      cameraAt(nativePinch.zoom * ev.scale, nativePinch.anchor, safariPoint(ev));
    }
  }, {passive: false});
  canvas.addEventListener('gestureend', ev => { ev.preventDefault(); nativePinch = null; }, {passive: false});
  window.addEventListener('blur', () => { pointers.clear(); gesture = nativePinch = null; });
  canvas.addEventListener('keydown', ev => {
    if ((!wallURL && zoom <= 1) || !frame) return;
    const step = frame.width / (zoom * (ev.shiftKey ? 15 : 75));
    const move = {ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}[ev.key];
    if (!move) return;
    ev.preventDefault();
    pan.x += move[0]; pan.y += move[1];
    camera();
  });
  root.addEventListener('keydown', ev => {
    if (ev.target.closest('textarea,input,select,[contenteditable]')) return;
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      history(ev.shiftKey ? 'redo' : 'undo');
    }
  });
  root.querySelector('[data-neon-quote-form]')?.addEventListener('submit', ev => {
    render();
    if (!spec?.value) ev.preventDefault();
  });
  const expand = root.querySelector('[data-neon-action="expand"]');
  expandedProof.addEventListener('close', () => {
    root.querySelector('.neon-proof').prepend(stage);
    expand.setAttribute('aria-expanded', 'false');
    expand.title = 'Expand preview';
    expand.setAttribute('aria-label', expand.title);
    expand.focus({preventScroll: true});
  });
  const initialGreek=greekLineFonts(design);
  if(initialGreek.switched){design.lineFonts=initialGreek.next;output('auto-font','Greek lettering switched to Aegean Greek.');}
  initFontBrowser();
  render();
})();
