'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {measure} = require('../app/cli/neon-measure.cjs');
const engine = globalThis.NeonGeometry;
const artwork = engine.readTracedArtwork(['M10 15 C30 5 70 35 90 15 M30 45 L50 55 L60 45 Z'],100,70);
const design = {
  version:2,text:'',artwork,font:engine.fonts[0].id,widthMm:600,align:'center',letterSpacing:0,lineSpacing:1.25,
  color:'#ff488d',cover:'#ffffff',lineColors:[],lineFonts:[],lineTransforms:[],boardShape:'rectangle',boardGap:30,
  backing:'clear',mount:'wall',scene:'studio',power:true,brightness:85,baseWidthMm:0,baseDepthMm:0,standSurface:'table'
};

test('artwork uses physical 6 mm tubing and keeps separate strokes and cubic curves', () => {
  const drawing = engine.layout(design);
  assert.ok(drawing.valid);
  assert.equal(drawing.widthMm,600);
  assert.equal(drawing.paths.length,2);
  assert.match(drawing.paths[0].d,/C/);
  assert.match(engine.svg(drawing,design),/stroke-width="6"/);
  assert.ok(drawing.lengthMm>600);
});

test('a submitted photo stays review-only until measured for the admin approval', () => {
  for (const intent of ['review','production']) {
    const draft = measure(design,intent);
    assert.equal(draft.reviewOnly,true);
    assert.equal(draft.dxf,'');
    assert.match(draft.svg,/TUBE_CENTERLINE_6MM/);
  }
  const proof = measure(design,'approval');
  assert.equal(proof.reviewOnly,false);
  assert.match(proof.dxf,/TUBE_CENTERLINE_6MM/);
  assert.match(proof.dxf,/EOF\r\n$/);
  assert.ok(proof.finished.widthMm>600);
});

test('trace parser rejects malformed commands and duplicate moves with no drawable segment', () => {
  assert.equal(engine.readTracedArtwork(['M1 2 Z 4 5'],100,100),null);
  assert.equal(engine.readTracedArtwork(['M1 2 M2 3 L4 5'],100,100),null);
  assert.equal(engine.readTracedArtwork(['M1 2 A2 0 0 0 3 6 8'],100,100),null);
  assert.ok(measure({...design,artwork:{...artwork,commands:[['M',0,0],['L',1,Infinity]]}},'approval').error);
});
