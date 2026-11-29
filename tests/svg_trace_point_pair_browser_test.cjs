'use strict';
const {runTraceBrowser} = require('./helpers/svg_trace_browser.cjs');

async function exercise() {
  const $ = id => document.getElementById(id);
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (test, message) => {
    for (let i=0;i<150;i++) {
      if (test()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error(message);
  };
  await until(()=>$('ws').dataset.draftReady==='1','Draft did not initialise');
  const studio = document.querySelector('.trace-studio');
  const module = mode => studio.querySelector('.studio-modes [data-studio-mode="'+mode+'"]').click();
  check(studio.dataset.studioMode==='points' && !!document.querySelector('.studio-empty').offsetWidth,
    'The workspace must open on the blank Points canvas');
  const guide = $('trace-guide'), guideSearch = $('trace-guide-search');
  studio.querySelector('[data-trace-guide]').click();
  check(guide.open && guide.textContent.includes('One-Click Trace'),'Workspace tools guide did not open');
  guideSearch.value='shift arrow';
  guideSearch.dispatchEvent(new Event('input'));
  const matches=[...guide.querySelectorAll('dl > div:not([hidden])')];
  check(matches.length===1 && matches[0].textContent.includes('1-pixel'),'Guide search did not find the arrow shortcut');
  guideSearch.value='absent tool name';
  guideSearch.dispatchEvent(new Event('input'));
  check(!$('trace-guide-empty').hidden,'Guide search needs an empty state');
  guide.querySelector('button').click();
  check(!guide.open,'Guide Close button failed');
  const raster=document.createElement('canvas');
  const files=new DataTransfer();
  files.items.add(new File([await new Promise(resolve=>raster.toBlob(resolve))],'curved.png',{type:'image/png'}));
  $('file').files=files.files;
  $('file').dispatchEvent(new Event('change'));
  await until(()=>!$('ed').hidden,'Tracing must open the inline Points canvas');
  check(!studio.querySelector('#ws').inert && $('ed').getAttribute('role')==='region','The editor must share the workspace');
  module('compare');
  check($('ed').hidden && $('canvas').classList.contains('inspect'),'Compare must use the shared preview');
  module('bitmap');
  check($('canvas').classList.contains('bitmap') && !$('bitmap-tools').hidden,'Bitmap must expose preprocessing tools');
  module('trace');
  check(studio.dataset.studioMode==='trace' && !$('canvas').classList.contains('bitmap'),'Trace must restore its own preview and settings');
  module('compare');
  $('vector-colour-mode').value='custom';
  $('preview-ink-colour').value='#cc3971';
  $('preview-ink-colour').dispatchEvent(new Event('input'));
  module('points');
  const svg=$('ed-svg'), path=svg.querySelector('.ed-path');
  check(svg.classList.contains('ed-grid-on') && getComputedStyle(svg).backgroundImage.includes('linear-gradient'),
    'The Points canvas must show the cross grid by default');
  $('ed-grid').click();
  check(getComputedStyle(svg).backgroundImage==='none','Grid toggle must hide both grid axes');
  $('ed-grid').click();
  check(path.getAttribute('fill')==='#cc3971','Editor lost the chosen vector colour');
  const open=svg.querySelector('.ed-path[data-pi="1"]');
  const mixed=svg.querySelector('.ed-path[data-pi="2"]');
  const closedFill=svg.querySelector('.ed-closed-fill[data-pi="2"]');
  check(getComputedStyle(open).fill==='none' && getComputedStyle(mixed).fill==='none','Open curves must not have a fill');
  check(closedFill.getAttribute('d').split('Z').length===3 && !closedFill.getAttribute('d').includes('M155') &&
    closedFill.getAttribute('fill-rule')==='evenodd','Only closed subpaths should contribute to the compound fill and holes');
  $('ed-lines-only').click();
  check($('ed-lines-only').getAttribute('aria-pressed')==='true' &&
    getComputedStyle(path).fill==='none' && getComputedStyle(closedFill).display==='none','Lines only left a vector fill visible');
  $('ed-lines-only').click();
  check(getComputedStyle(path).fill==='rgb(204, 57, 113)' && getComputedStyle(open).fill==='none' &&
    getComputedStyle(closedFill).display!=='none','Filled view did not restore only the closed outlines');
  const click = (target,x,y,ctrlKey=false) => {
    const p=new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
    for (const type of ['pointerdown','pointerup']) {
      const receiver = type==='pointerdown' ? target : svg;
      receiver.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,button:0,ctrlKey,pointerId:1,clientX:p.x,clientY:p.y}));
    }
  };
  const clear = () => svg.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  function drag(points,{button=0,shiftKey=false}={}) {
    const matrix=svg.getScreenCTM();
    points.forEach(([x,y],i)=>{
      const p=new DOMPoint(x,y).matrixTransform(matrix);
      const last=i===points.length-1;
      svg.dispatchEvent(new PointerEvent(i===0?'pointerdown': last?'pointerup':'pointermove',{
        bubbles:true,cancelable:true,pointerId:1,button,buttons:last?0:button===1?4:1,
        clientX:p.x,clientY:p.y,shiftKey,
      }));
    });
  }
  const showPoints = $('ed-show-points');
  check(!svg.querySelector('.ed-node,.ed-box-anchors'),'Unselected points should be hidden by default');
  showPoints.click();
  check(showPoints.getAttribute('aria-pressed')==='true' && svg.querySelector('.ed-box-anchors'),
    'Always show points must reveal unselected letters');
  click(svg,6,96);
  check(svg.querySelector('.ed-box-anchors'),'Clicking empty space must keep the points visible when pinned');
  showPoints.click();
  check(!svg.querySelector('.ed-node,.ed-box-anchors'),'Turning off the toggle must hide unselected points again');
  function clickNear(x,y,dx,dy) {
    const matrix = svg.getScreenCTM(), p = new DOMPoint(x,y).matrixTransform(matrix);
    const q = new DOMPoint(p.x+dx,p.y+dy).matrixTransform(matrix.inverse());
    click(svg,q.x,q.y);
  }
  $('ed-lines-only').click();
  for (const zoom of ['ed-fit','ed-in']) {
    $(zoom).click();
    clear();
    clickNear(92.5,20,0,-8);
    check(svg.querySelectorAll('.ed-node').length===3,'Clicking beside an open stroke must select its letter');
    clickNear(92.5,20,0,-8);
    check(svg.querySelector('.ed-seg'),'Clicking beside the selected stroke must select its segment');
    clickNear(85,20,0,-10);
    check(svg.querySelector('.ed-node.on[data-ni="0"]'),'Clicking beside a point must select it at either zoom');
  }
  $('ed-lines-only').click(); $('ed-fit').click(); clear();
  const fitView=svg.getAttribute('viewBox');
  const gridOrigin=svg.style.getPropertyValue('--grid-x');
  const freehand=$('ed-free-select');
  const doubleClick = (x,y) => {
    click(svg,x,y); click(svg,x,y);
    const p = new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
    svg.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,button:0,clientX:p.x,clientY:p.y}));
  };
  check(svg.classList.contains('box-selecting') && freehand.getAttribute('aria-pressed')==='false',
    'Box selection must be the default drag mode');
  const initialLine = open.getAttribute('d');
  for (const mode of ['box','freehand']) {
    clear();
    doubleClick(92.5,20);
    const withPoint = open.getAttribute('d');
    check((withPoint.match(/L/g) || []).length===3,'Double-clicking the line must add one node in '+mode);
    doubleClick(92.5,20);
    check(open.getAttribute('d')===initialLine,'Double-clicking the existing point must remove it in '+mode);
    $('ed-undo').click();
    check(open.getAttribute('d')===withPoint,'Undo must restore the removed point');
    $('ed-undo').click();
    check(open.getAttribute('d')===initialLine,'One undo must reverse insertion');
    freehand.click();
  }
  freehand.click();
  check(freehand.getAttribute('aria-pressed')==='true' && !svg.classList.contains('box-selecting'),'Freehand button did not switch modes');
  clear();
  drag([[2,12],[76,12],[76,35],[28,35],[28,81],[2,81],[2,12]]);
  check(svg.querySelectorAll('.ed-box-selected').length===3 && svg.getAttribute('viewBox')===fitView,
    'Freehand drag must select only the points inside the loop and keep the view fixed');
  drag([[44,67],[63,67],[65,87],[44,88],[44,67]],{shiftKey:true});
  check(svg.querySelectorAll('.ed-box-selected').length===4,'Shift-lasso should add the enclosed point');
  clear();
  freehand.click();
  drag([[2,12],[76,80],[76,81]]);
  check(svg.querySelectorAll('.ed-box-selected').length===4 && svg.getAttribute('viewBox')===fitView,
    'Box select must use the rectangle and keep the view fixed');
  drag([[20,40],[45,50],[47,51]],{button:1});
  check(svg.getAttribute('viewBox')!==fitView && svg.querySelectorAll('.ed-box-selected').length===4,
    'Middle-drag must pan even in box mode and keep the selection');
  check(svg.style.getPropertyValue('--grid-x')!==gridOrigin,'The grid must pan with artwork');
  clear(); $('ed-fit').click();
  function markerPositions() {
    return [...svg.querySelectorAll('.ed-box-selected')].map(marker=>{
      const x=Number(marker.getAttribute('x'))+Number(marker.getAttribute('width'))/2;
      const y=Number(marker.getAttribute('y'))+Number(marker.getAttribute('height'))/2;
      return new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
    });
  }
  function nudge(key,dx,dy,shiftKey=false) {
    const before=markerPositions();
    svg.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,shiftKey}));
    const after=markerPositions();
    check(before.length>1 && after.length===before.length,'Arrow key lost the selected points');
    after.forEach((p,i)=>check(Math.abs(p.x-before[i].x-dx)<.01 && Math.abs(p.y-before[i].y-dy)<.01,
      'Keyboard movement must use the same screen distance at every zoom'));
  }
  click(svg,10,20,true); click(svg,70,30,true);
  const curveBefore=path.getAttribute('d');
  svg.dispatchEvent(new KeyboardEvent('keydown',{key:'?',bubbles:true,cancelable:true}));
  check(guide.open && guideSearch.value==='','Question mark did not reopen the full guide from Edit points');
  svg.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
  check(path.getAttribute('d')===curveBefore,'Arrow key edited the drawing under the open guide');
  guide.querySelector('button').click();
  const coordinates = d => d.match(/[-\d.]+/g).map(Number);
  nudge('ArrowRight',5,0);
  const initial=coordinates(curveBefore), shifted=coordinates(path.getAttribute('d')), distance=shifted[0]-initial[0];
  [2,4,6,8].forEach(i=>check(Math.abs(shifted[i]-initial[i]-distance)<.00001,'One of the selected endpoints or handles failed to move with the group'));
  check(shifted[10]===initial[10],'An unselected handle moved');
  $('ed-undo').click();
  check(path.getAttribute('d')===curveBefore,'Undo did not restore both anchors');
  $('ed-in').click(); $('ed-in').click();
  nudge('ArrowUp',0,-5);
  nudge('ArrowLeft',-1,0,true);
  $('ed-undo').click(); $('ed-undo').click();
  check(path.getAttribute('d')===curveBefore,'Undo did not restore zoomed nudges');
  $('ed-fit').click();
  clear();
  const openBefore = open.getAttribute('d');
  click(svg,10,20,true); click(svg,85,20,true);
  nudge('ArrowDown',0,5);
  check(path.getAttribute('d')!==curveBefore && open.getAttribute('d')!==openBefore,'Points on separate shapes did not move together');
  $('ed-undo').click();
  check(path.getAttribute('d')===curveBefore && open.getAttribute('d')===openBefore,'One undo must restore both shapes');
  clear();
  click(svg,100,40); click(svg,85,20);
  check(svg.querySelectorAll('.ed-box-selected').length===2,'Plain clicks must add multiple anchors');
  function key(key) {
    svg.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  }
  key('s'); key('v');
  check(open.getAttribute('d')==='M100 20L100 40','S then V must pin the first selected point');
  $('ed-undo').click();
  check(open.getAttribute('d')===openBefore,'Undo must restore both alignment and removed points');
  key('s'); key('h');
  check(open.getAttribute('d')==='M85 40L100 40','S then H must pin the first selected point');
  $('ed-undo').click();
  click(svg,6,96);
  check(!svg.querySelector('.ed-box-selected, .ed-node.on'),'Clicking empty space did not clear the selection');
  const p=new DOMPoint(10,20).matrixTransform(svg.getScreenCTM());
  svg.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:p.x,clientY:p.y}));
  check(svg.classList.contains('hovering-anchor'),'An anchor did not respond to hover');
  drag([[10,20],[15,24],[15,24]]);
  check(path.getAttribute('d').startsWith('M15 24C') && svg.getAttribute('viewBox')===fitView,
    'Left-drag on an anchor should move that point without panning or drawing a selection');
  $('ed-undo').click();
  check(path.getAttribute('d')===curveBefore,'Undo did not restore a directly dragged anchor');
  click(svg,6,96);
  click(path,35,40);
  const anchor=svg.querySelector('.ed-node[data-ni="0"]');
  check(anchor,'Shape selection did not show anchors');
  click(anchor,10,20);
  click(svg,70,30,true);
  check(svg.querySelectorAll('.ed-box-selected').length===2 && !$('ed-straight').disabled,'Ctrl-click did not add the second anchor');
  svg.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true}));
  const straight='M10 20L70 30C90 43 70 73 52 78L11 75L10 20Z';
  check(path.getAttribute('d')===straight,'S should straighten exactly the selected segment');
  $('ed-undo').click();
  check(path.getAttribute('d').startsWith('M10 20C') && svg.querySelectorAll('.ed-box-selected').length===2,'Undo lost the curve or selection');
  $('ed-straight').click();
  check(path.getAttribute('d')===straight,'Straighten segment button did not replace the curve');
  clear();
  click(svg,100,40,true); click(svg,85,20,true);
  check(!$('ed-straight').disabled,'Non-adjacent endpoints should enable straightening');
  $('ed-straight').click();
  check(open.getAttribute('d')==='M85 20L100 40','Open path kept an intermediate point');
  clear();
  const loop=svg.querySelector('.ed-path[data-pi="3"]');
  click(svg,180,60,true); click(svg,145,60,true);
  svg.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true}));
  const wrapped='M180 60L180 96L145 96L145 60L180 60Z';
  check(loop.getAttribute('d')===wrapped,'Closed contour did not straighten the shorter route through its start');
  $('ed-undo').click();
  check(loop.getAttribute('d').startsWith('M155 60L165 60') &&
    svg.querySelectorAll('.ed-box-selected').length===2,'Undo failed to restore intermediate points');
  $('ed-straight').click();
  $('ed-apply').click();
  const downloaded=await (await fetch($('download').href)).text();
  check(downloaded.includes(straight) && downloaded.includes(wrapped) && downloaded.includes('M85 20L100 40') &&
    downloaded.includes('fill="#cc3971"'),'Edited download lost geometry or custom colour');
}

const svg='<svg xmlns="http://www.w3.org/2000/svg" width="180" height="100" viewBox="0 0 180 100">'+
  '<path d="M10 20C30 11 56 7 70 30C90 43 70 73 52 78L11 75Z" fill="#122047"/>'+
  '<path d="M85 20L100 20L100 40" fill="#122047"/>'+
  '<path d="M110 20H150V70H110Z M120 30H140V60H120Z M155 20L170 30L155 40" fill="#122047" fill-rule="evenodd"/>'+
  '<path d="M155 60L165 60L180 60L180 96L145 96L145 60Z" fill="#122047"/></svg>';
runTraceBrowser(exercise,async()=>({svg,width:180,height:100,duration_ms:20}))
  .then(()=>console.log('Tools guide, freehand/box and click selection, anchor dragging, fixed nudges, straightening, axis alignment, undo and colour export passed.'))
  .catch(error=>{console.error(error);process.exitCode=1;});
