/* Millimetre geometry shared by the browser editor and the server-side proof generator. */
(() => {
  'use strict';

  const TUBE = 6;
  const fonts = [
    {id:'signature', label:'Signature', category:'Script'},
    {id:'atelier', label:'Atelier Brush', category:'Script'},
    {id:'velvet', label:'Velvet Script', category:'Script'},
    {id:'gala', label:'Gala Script', category:'Script'},
    {id:'invitation', label:'Invitation', category:'Script'},
    {id:'flourish', label:'Flourish', category:'Script'},
    {id:'capitol', label:'Capitol Script', category:'Script'},
    {id:'coastline-script', label:'Coastline Script', category:'Script', sample:'Coastal Glow'},
    {id:'hand', label:'Handwritten', category:'Handwritten'},
    {id:'terrace', label:'Terrace Hand', category:'Handwritten'},
    {id:'notebook', label:'Notebook', category:'Handwritten'},
    {id:'architect', label:'Architect', category:'Handwritten'},
    {id:'boardwalk', label:'Boardwalk', category:'Handwritten'},
    {id:'festival', label:'Festival', category:'Display'},
    {id:'parlour', label:'Parlour', category:'Display'},
    {id:'deco', label:'Art Deco', category:'Display'},
    {id:'orbit', label:'Orbit', category:'Display'},
    {id:'slab', label:'Marquee Slab', category:'Serif'},
    {id:'studio', label:'Studio Sans', category:'Sans'},
    {id:'metro-tube', label:'Metro Tube', category:'Sans', sample:'Metro Sign'},
    {id:'aegean', label:'Aegean Greek', category:'Sans', sample:'Καλημέρα'}
  ];
  const parsed = new Map();
  const kernMaps = new Map();
  const number = value => String(Math.round(value * 10000) / 10000);
  const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  // Expand the commands used by the bundled SVG fonts into absolute M/L/C commands.
  function readPath(d) {
    const tokens = d.match(/[a-df-z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi) || [];
    const commands = [];
    let x = 0, y = 0, startX = 0, startY = 0, command;
    let i = 0;
    while (i < tokens.length) {
      if (/^[a-z]$/i.test(tokens[i])) command = tokens[i++];
      const type = command.toUpperCase();
      const relative = command !== type;
      const coordinate = origin => Number(tokens[i++]) + (relative ? origin : 0);
      if (type === 'M' || type === 'L') {
        x = coordinate(x);
        y = coordinate(y);
        commands.push([type, x, y]);
        if (type === 'M') {
          startX = x; startY = y;
          command = relative ? 'l' : 'L';
        }
      } else if (type === 'H' || type === 'V') {
        if (type === 'H') x = coordinate(x); else y = coordinate(y);
        commands.push(['L', x, y]);
      } else if (type === 'C' || type === 'S') {
        const previous = commands[commands.length - 1];
        const reflected = previous && previous[0] === 'C';
        const x1 = type === 'C' ? coordinate(x) : reflected ? 2*x - previous[3] : x;
        const y1 = type === 'C' ? coordinate(y) : reflected ? 2*y - previous[4] : y;
        const x2 = coordinate(x), y2 = coordinate(y);
        x = coordinate(x); y = coordinate(y);
        commands.push(['C', x1, y1, x2, y2, x, y]);
      } else if (type === 'Z') {
        x = startX; y = startY;
        commands.push(['L', x, y]);
      } else {
        throw new Error('Unexpected stroke font path command: ' + type);
      }
    }
    return commands;
  }

  function cubicAt(p, a, b, q, t) {
    const u = 1 - t;
    return u*u*u*p + 3*u*u*t*a + 3*u*t*t*b + t*t*t*q;
  }

  // All interior extrema of one coordinate; control points are generally outside the ink.
  function extrema(p, a, b, q) {
    const A = -p + 3*a - 3*b + q, B = 2*(p - 2*a + b), C = a - p;
    if (Math.abs(A) < 1e-9) return Math.abs(B) < 1e-9 ? [] : [-C/B];
    const disc = B*B - 4*A*C;
    if (disc < 0) return [];
    const s = Math.sqrt(disc);
    return [(-B+s)/(2*A), (-B-s)/(2*A)];
  }

  function emptyBounds() { return {left:Infinity, right:-Infinity, bottom:Infinity, top:-Infinity}; }
  function include(box, x, y) {
    box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
    box.bottom = Math.min(box.bottom, y); box.top = Math.max(box.top, y);
  }

  // Detect proper crossings between two strokes. Shared endpoints and pen
  // retraces are valid in the original lettering.
  function crossingCount(a,b,hits) {
    let count=0;
    for (let i=1;i<a.length;i++) {
      const p=a[i-1], dx=a[i][0]-p[0], dy=a[i][1]-p[1];
      for (let j=1;j<b.length;j++) {
        const q=b[j-1], ex=b[j][0]-q[0], ey=b[j][1]-q[1];
        const det=dx*ey-dy*ex;
        if (Math.abs(det)<1e-8) continue;
        const x=q[0]-p[0], y=q[1]-p[1], t=(x*ey-y*ex)/det, u=(x*dy-y*dx)/det;
        if (t>1e-8 && t<1-1e-8 && u>1e-8 && u<1-1e-8) {
          count++;
          if (hits) hits.push([p[0]+t*dx,p[1]+t*dy]);
        }
      }
    }
    return count;
  }

  // A script can come within a pen sample of a previous stroke; a fitting
  // tolerance alone cannot preserve that clearance. Constrain the source
  // edges only where fitted spans have introduced an actual new crossing.
  function protectCrossings(parts, points, stems, em) {
    const bounds=parts.map(({first,command}) => {
      const box=emptyBounds();
      include(box,...points[first]);
      for (let k=1;k<command.length;k+=2) include(box,command[k],command[k+1]);
      return box;
    });
    const samples=new Map();
    function flattened(part) {
      if (samples.has(part)) return samples.get(part);
      const {first,last,command}=part, p=points[first], q=points[last], line=[p];
      if (command[0]==='C') flattenCubic(line,p,command.slice(1,3),command.slice(3,5),q,0,em*.0001);
      else line.push(q);
      samples.set(part,line);
      return line;
    }
    let changed=false;
    for (let i=0;i<parts.length;i++) for (let j=i+1;j<parts.length;j++) {
      const a=parts[i], b=parts[j], u=bounds[i], v=bounds[j];
      if ((a.command[0]==='L' && b.command[0]==='L') || u.right<v.left || v.right<u.left ||
          u.top<v.bottom || v.top<u.bottom) continue;
      const hits=[];
      const fitted=crossingCount(flattened(a),flattened(b),hits);
      if (!fitted) continue;
      const originalHits=[];
      crossingCount(points.slice(a.first,a.last+1),points.slice(b.first,b.last+1),originalHits);
      // A pen tip meeting an earlier stroke within the source's coordinate
      // precision is a contact; don't enlarge it into an overhanging tail.
      const original=originalHits.filter(hit => distance(hit,points[0])>em*.0001 &&
        distance(hit,points.at(-1))>em*.0001).length;
      if (fitted<=original) continue;
      for (const part of [a,b]) {
        if (part.command[0]!=='C') continue;
        for (const hit of hits) {
          let best=Infinity, edge=part.first;
          for (let k=part.first;k<part.last;k++) {
            const p=points[k], q=points[k+1], dx=q[0]-p[0], dy=q[1]-p[1];
            const t=Math.max(0,Math.min(1,((hit[0]-p[0])*dx+(hit[1]-p[1])*dy)/(dx*dx+dy*dy)));
            const gap=Math.hypot(hit[0]-p[0]-t*dx,hit[1]-p[1]-t*dy);
            if (gap<best) {best=gap;edge=k;}
          }
          if (!stems[edge]) {stems[edge]=true;changed=true;}
        }
      }
    }
    return changed;
  }

  // Sampled centreline fonts use chords between pen positions. Fit a cubic
  // through each smooth span in font coordinates. Tangents agree at internal
  // splits; genuine corners end the span and keep their own incoming/outgoing
  // direction. The original endpoints and pen lifts remain authoritative.
  function smoothPenPaths(commands, em) {
    const result = [];
    // Pen samples were digitised on a coarse grid. Treat them as observations,
    // not vertices which a stroke must pass through to a fraction of a grid cell.
    const tolerance = em * 0.009;
    const direction = (p, q) => {
      const length = distance(p, q);
      return length ? [(q[0] - p[0]) / length, (q[1] - p[1]) / length] : [0, 0];
    };
    const dot = (a, b) => a[0]*b[0] + a[1]*b[1];
    const moved = (p, v, k) => [p[0] + v[0]*k, p[1] + v[1]*k];
    function fit(points) {
      if (points.length < 2) return;
      const end = points.length - 1;
      const closed = end > 2 && distance(points[0], points[end]) < 1e-7;
      const edges = [], lengths = [], cumulative = [0];
      for (let i = 0; i < end; i++) {
        edges.push(direction(points[i], points[i+1]));
        lengths.push(distance(points[i], points[i+1]));
        cumulative.push(cumulative[i] + lengths[i]);
      }
      // A stroke font describes a stem with one long chord, then uses much
      // shorter chords on the shoulder/bowl. Preserve that straight segment
      // exactly and constrain the neighbouring curve's tangent at the join.
      const stems = lengths.map((length, i) => {
        const prev = i>0 || closed ? (i+end-1)%end : -1;
        const next = i+1<end || closed ? (i+1)%end : -1;
        const neighbours = [prev,next].filter(j => j>=0).map(j => lengths[j]);
        const [dx,dy]=edges[i];
        const axial = Math.min(Math.abs(dx),Math.abs(dy))*length <= em*.001;
        // Engraving alphabets often retrace a serif or crossbar before
        // lifting the pen. A fitted curve here would create a second outline.
        if ([prev,next].some(j => j>=0 && dot(edges[j],edges[i])<-.97)) return true;
        const meetsCorner = [prev,next].some(j => j>=0 && dot(edges[j],edges[i])<.38);
        if (axial && (length>=em*.14 || (length>=em*.055 && meetsCorner))) return true;
        if (length>=em*.12 && neighbours.length && neighbours.every(n => length>=n*1.85)) return true;
        if (length<em*.30) return false;
        // Long diagonals can be adjacent to another equally long diagonal
        // (M/W) or a serif. Only round through a long chord when both sides
        // give evidence that it is part of the same, sparsely sampled arc.
        if (prev<0 || next<0 || neighbours.some(n => n<length*.53)) return true;
        const before=edges[prev], after=edges[next];
        const turnIn=Math.atan2(before[0]*dy-before[1]*dx,dot(before,edges[i]));
        const turnOut=Math.atan2(dx*after[1]-dy*after[0],dot(edges[i],after));
        return !(turnIn*turnOut>0 && Math.min(Math.abs(turnIn),Math.abs(turnOut))>.10 &&
          Math.max(Math.abs(turnIn),Math.abs(turnOut))<1);
      });
      function incoming(i) { return edges[i > 0 ? i-1 : end-1]; }
      function outgoing(i) { return edges[i < end ? i : 0]; }
      function corner(i) {
        if (!closed && (i === 0 || i === end)) return true;
        const a = incoming(i), b = outgoing(i), turn = dot(a,b);
        if (turn < 0.04) return true;
        if (turn < .58 && (stems[(i-1+end)%end] || stems[i%end])) return true;
        // Protect V, W, diagonals and right-angled display lettering. A gentle
        // arc may cross the angle threshold at coarse, widely spaced samples.
        const pre = i > 1 ? edges[i-2] : closed ? edges[(i-2+end)%end] : null;
        const post = i+1 < end ? edges[i+1] : closed ? edges[(i+1)%end] : null;
        const longA = distance(points[i],points[i === 0 ? end-1 : i-1]) > em*.055;
        const longB = distance(points[i],points[i === end ? 1 : i+1]) > em*.055;
        return turn < 0.78 && (longA || longB) && (!pre || dot(pre,a)>.987) && (!post || dot(b,post)>.987);
      }
      function tangent(i) {
        const a = incoming(i), b = outgoing(i);
        if (stems[(i-1+end)%end] && (i!==0 || closed)) return a;
        if (stems[i%end] && (i!==end || closed)) return b;
        return direction([0,0],[a[0]+b[0],a[1]+b[1]]);
      }
      let parts;
      function add(first,last,command) { parts.push({first,last,command}); }
      function segment(first, last, startTangent, endTangent) {
        const p = points[first], q = points[last], baseline = distance(p,q);
        let turning = 0;
        for (let i=first+1;i<last;i++) {
          turning += Math.acos(Math.max(-1,Math.min(1,dot(incoming(i),outgoing(i)))));
        }
        // Divide broad bowls and loops before fitting. A nearly half-circle
        // fitted with a single cubic is underconstrained between samples.
        if ((!baseline || turning>Math.PI*.75) && last-first>1) {
          const centre = (cumulative[first]+cumulative[last])/2;
          let mid=first+1;
          while (mid<last-1 && cumulative[mid]<centre) mid++;
          const join = tangent(mid);
          segment(first,mid,startTangent,join);
          segment(mid,last,join,endTangent);
          return;
        }
        const chord = direction(p,q);
        const exactLine = dot(startTangent,chord)>.99999 && dot(endTangent,chord)>.99999 &&
          points.slice(first+1,last).every(v => Math.abs((v[1]-p[1])*chord[0] - (v[0]-p[0])*chord[1])<.01);
        if (exactLine) { add(first,last,['L',...q]); return; }
        const span = cumulative[last] - cumulative[first];
        const parameters = points.slice(first,last+1).map((_, j) => (cumulative[first+j]-cumulative[first])/span);
        // Orthogonal fitting prevents uneven digitiser spacing from creating
        // another, visibly kinked cubic on what is actually one continuous arc.
        function controls() {
          let aa=0, ab=0, bb=0, ar=0, br=0;
          for (let i=first+1;i<last;i++) {
            const t=parameters[i-first], u=1-t, b1=3*u*u*t, b2=3*u*t*t;
            const a=moved([0,0],startTangent,b1), b=moved([0,0],endTangent,-b2);
            const residual = [
              points[i][0] - ((u*u*u+b1)*p[0] + (t*t*t+b2)*q[0]),
              points[i][1] - ((u*u*u+b1)*p[1] + (t*t*t+b2)*q[1])
            ];
            aa+=dot(a,a); ab+=dot(a,b); bb+=dot(b,b); ar+=dot(a,residual); br+=dot(b,residual);
          }
          const det=aa*bb-ab*ab;
          let left=span/3, right=span/3;
          if (det>1e-10) {
            const l=(ar*bb-br*ab)/det, r=(aa*br-ab*ar)/det;
            if (l>0 && r>0 && l<span*.85 && r<span*.85) { left=l; right=r; }
          }
          return [moved(p,startTangent,left),moved(q,endTangent,-right)];
        }
        let [a,b] = controls();
        for (let pass=0;pass<3 && last-first>2;pass++) {
          const next = parameters.slice();
          for (let j=1;j<parameters.length-1;j++) {
            const t=parameters[j], u=1-t;
            let error=0, slope=0;
            for (let axis=0;axis<2;axis++) {
              const at=cubicAt(p[axis],a[axis],b[axis],q[axis],t);
              const derivative=3*(u*u*(a[axis]-p[axis])+2*u*t*(b[axis]-a[axis])+t*t*(q[axis]-b[axis]));
              error+=(at-points[first+j][axis])*derivative;
              slope+=derivative*derivative;
            }
            if (slope>1e-8) next[j]=Math.max((parameters[j-1]+t)/2,Math.min((t+parameters[j+1])/2,t-error/slope));
          }
          for (let j=1;j<parameters.length-1;j++) parameters[j]=next[j];
          [a,b]=controls();
        }
        let worst=Math.min(tolerance,span*.055), split=-1;
        for (let i=first+1;i<last;i++) {
          const t=parameters[i-first];
          const error=distance(points[i],[cubicAt(p[0],a[0],b[0],q[0],t),cubicAt(p[1],a[1],b[1],q[1],t)]);
          if (error>worst) { worst=error; split=i; }
        }
        if (split>=0) {
          const join=tangent(split);
          segment(first,split,startTangent,join);
          segment(split,last,join,endTangent);
        } else {
          add(first,last,['C',...a,...b,...q]);
        }
      }
      do {
        parts=[];
        let first=0;
        for (let i=1;i<=end;i++) {
          if (i<end && !corner(i) && !stems[i-1] && !stems[i]) continue;
          if (i===first+1 && stems[first]) add(first,i,['L',...points[i]]);
          else segment(first,i,corner(first) ? outgoing(first) : tangent(first),corner(i) ? incoming(i) : tangent(i));
          first=i;
        }
      } while (protectCrossings(parts,points,stems,em));
      for (const {command} of parts) result.push(command);
    }
    let run = [];
    function finish() {
      if (!run.length) return;
      // Preserve native Béziers exactly, including their straight tangents.
      // An accent with authored curves should not prevent smoothing the base.
      if (run.some(c => c[0] === 'C')) { result.push(...run); return; }
      result.push(run[0]);
      const points=[];
      for (const [,x,y] of run) {
        if (!points.length || distance(points.at(-1),[x,y])>1e-7) points.push([x,y]);
      }
      fit(points);
    }
    for (const command of commands) {
      if (command[0]==='M') { finish(); run=[]; }
      run.push(command);
    }
    finish();
    return result;
  }

  function cleanStudioTerminals(commands) {
    // Some Relief stems include a separate 2/1000-em cross-tick centred
    // exactly on their endpoint. It would otherwise be quoted as another tube.
    const endpoints = new Set(commands.filter(c => c[0] !== 'M').map(c => c.at(-2)+','+c.at(-1)));
    const output = [];
    for (let i = 0; i < commands.length; i++) {
      const p = commands[i], q = commands[i+1];
      if (p[0] === 'M' && q?.[0] === 'L' && (!commands[i+2] || commands[i+2][0] === 'M') &&
          Math.hypot(q[1]-p[1],q[2]-p[2]) <= 2 && endpoints.has((p[1]+q[1])/2+','+(p[2]+q[2])/2)) {
        i++;
      } else {
        output.push(p);
      }
    }
    return output;
  }

  function simplifyDots(commands, character, em) {
    const parts = [];
    for (const command of commands) {
      if (command[0] === 'M') parts.push([]);
      parts.at(-1).push(command);
    }
    const decomposed = character.normalize('NFD');
    const letterDot = /^[ij]$/u.test(character) || /[\u0307\u0308]/u.test(decomposed);
    const punctuation = /^[.!?:;…¡¿¨÷]$/u.test(character);
    if (!letterDot && !punctuation) return commands;
    const bounds = parts.map(part => {
      const box = emptyBounds();
      for (const command of part) {
        for (let i=1;i<command.length;i+=2) include(box,command[i],command[i+1]);
      }
      return box;
    });
    const base = Math.min(...bounds.map(box=>box.bottom));
    const crown = Math.max(...bounds.map(box=>box.top));
    return parts.flatMap((part,index)=>{
      const {left,right,bottom,top}=bounds[index];
      const width=right-left,height=top-bottom;
      if (part.length<3 || Math.max(width,height)>em*.19 || Math.max(width,height)===0) return part;
      if (letterDot && (parts.length<2 || bottom<base+(crown-base)*.58)) return part;
      const x=(left+right)/2,y=(bottom+top)/2;
      // Retain the dot's original vertical extent and give the tool a single open stroke.
      if (height>=width*.65) return [['M',x,bottom],['L',x,top]];
      return [['M',left,y],['L',right,y]];
    });
  }

  function glyphGeometry(fontId, ch, glyph) {
    const cacheKey = fontId + ch;
    if (parsed.has(cacheKey)) return parsed.get(cacheKey);
    let commands = readPath(glyph[1]);
    if (!globalThis.NeonStrokeFonts[fontId].customGlyphs?.[ch]) {
      if (fontId === 'studio') commands = cleanStudioTerminals(commands);
      commands = simplifyDots(commands, ch, globalThis.NeonStrokeFonts[fontId].em);
      if (fontId !== 'orbit') commands = smoothPenPaths(commands, globalThis.NeonStrokeFonts[fontId].em);
    }
    const box = emptyBounds();
    let x = 0, y = 0;
    for (const c of commands) {
      if (c[0] !== 'M') {
        include(box, x, y);
        include(box, c.at(-2), c.at(-1));
      }
      if (c[0] === 'C') {
        for (const t of [...extrema(x, c[1], c[3], c[5]), ...extrema(y, c[2], c[4], c[6])]) {
          if (0 < t && t < 1) include(box, cubicAt(x,c[1],c[3],c[5],t), cubicAt(y,c[2],c[4],c[6],t));
        }
      }
      x = c.at(-2); y = c.at(-1);
    }
    const g = {commands, box, advance:glyph[0]};
    parsed.set(cacheKey, g);
    return g;
  }

  function kerning(fontId, font) {
    if (!kernMaps.has(fontId)) {
      const table = new Map();
      for (const [left, right, k] of font.kerning) {
        for (const l of left) for (const r of right) table.set(l+r, k);
      }
      kernMaps.set(fontId, table);
    }
    return kernMaps.get(fontId);
  }

  // De Casteljau subdivision; both control points must fit inside a 0.01 mm
  // capsule around the chord. The control polygon excess also detects reversals.
  function flattenCubic(out, p, a, b, q, depth = 0, tolerance = 0.01) {
    const dx = q[0]-p[0], dy = q[1]-p[1], chord = distance(p,q);
    const lineDistance = r => chord ? Math.abs(dx*(p[1]-r[1]) - dy*(p[0]-r[0])) / chord : distance(p,r);
    const excess = distance(p,a) + distance(a,b) + distance(b,q) - chord;
    if (depth >= 18 || (excess < tolerance && Math.max(lineDistance(a),lineDistance(b)) < tolerance)) {
      out.push(q);
      return;
    }
    const pa = midpoint(p,a), ab = midpoint(a,b), bq = midpoint(b,q);
    const l = midpoint(pa,ab), r = midpoint(ab,bq), mid = midpoint(l,r);
    flattenCubic(out, p, pa, l, mid, depth+1,tolerance);
    flattenCubic(out, mid, r, bq, q, depth+1,tolerance);
  }

  function sharpBends(commands) {
    let bends=0, start, previous, incoming, firstDirection;
    const direction=(a,b)=>[b[0]-a[0],b[1]-a[1]];
    const angleIsSharp=(a,b)=>{
      if (!a || !b) return false;
      const size=Math.hypot(...a)*Math.hypot(...b);
      return size>0 && (a[0]*b[0]+a[1]*b[1])/size<=Math.SQRT1_2+1e-9;
    };
    function closeRun() {
      if (start && previous && distance(start,previous)<1e-7 && angleIsSharp(incoming,firstDirection)) bends++;
    }
    for (const [type,...coords] of commands) {
      const end=coords.slice(-2);
      if (type==='M') {
        closeRun();
        start=previous=end;
        incoming=firstDirection=null;
        continue;
      }
      const points=[previous];
      for (let i=0;i<coords.length;i+=2) points.push(coords.slice(i,i+2));
      const vectors=points.slice(1).map((point,index)=>direction(points[index],point))
        .filter(vector=>Math.hypot(...vector)>1e-7);
      if (vectors.length) {
        if (angleIsSharp(incoming,vectors[0])) bends++;
        firstDirection ||= vectors[0];
        incoming=vectors.at(-1);
      }
      previous=end;
    }
    closeRun();
    return bends;
  }

  // This is a screening check, not a substitute for reviewing a shop drawing.
  // Adjacent segments and endpoint-to-endpoint junctions are intentionally
  // excluded from clearance warnings.
  function inspectManufacturing(runs, showLocations = false) {
    // A 6 mm tube with 10 mm clear space has a 16 mm centerline spacing.
    const centerlineClearance = 16;
    const segments = [];
    let shortStrokes = 0;
    let tightCurves = false;
    let sharpReturns = false;
    const locations = [];
    function mark(point, type) {
      if (!showLocations || locations.length >= 60 || locations.some(item => item.type === type && distance(item.point,point) < 16)) return;
      locations.push({point, type});
    }
    for (const [runIndex, run] of runs.entries()) {
      let total = 0;
      // A local curve radius alone is not enough to prove the user's 10 mm
      // clearance rule is violated. A short rounded turn can be tight locally
      // while its returning arm is still far enough away. Check actual opposing
      // arms below instead, and keep sharp V corners as a separate rule.
      for (let i=1;i<run.length-1;i++) {
        const a=run[i-1], b=run[i], c=run[i+1];
        const ab=distance(a,b), bc=distance(b,c), ca=distance(c,a);
        if (ab<.05 || bc<.05 || ca<.05) continue;
        const dot=((b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]))/(ab*bc);
        // The angle inside a return is 180° minus the change in direction.
        if (dot < -Math.SQRT1_2) {
          sharpReturns=true;
          mark(b,'Sharp return under 45°');
        }
      }
      for (let i = 1; i < run.length; i++) {
        const a = run[i-1], b = run[i], length = distance(a,b);
        if (length < 1e-8) continue;
        segments.push({a,b,runIndex,index:i,start:total,end:total+length,
          left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),
          top:Math.min(a[1],b[1]),bottom:Math.max(a[1],b[1])});
        total += length;
      }
      if (total < TUBE) {
        shortStrokes++;
        if (run.length) mark(run[0],'Short stroke');
      }
      for (let i=segments.length-1; i>=0 && segments[i].runIndex===runIndex; i--) {
        segments[i].runLength=total;
        segments[i].closed=distance(run[0],run.at(-1))<.05;
      }
    }
    if (segments.length > 12000) {
      return {shortStrokes,closePaths:false,tightCurves,sharpReturns,incomplete:true,requiresReview:true,locations};
    }
    segments.sort((a,b)=>a.left-b.left);
    let closePaths=false, checks=0, incomplete=false;
    const pointToSegment=(p,a,b)=>{
      const dx=b[0]-a[0],dy=b[1]-a[1],size=dx*dx+dy*dy;
      const t=size ? Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/size)) : 0;
      return distance(p,[a[0]+dx*t,a[1]+dy*t]);
    };
    // Normal crossings can be joined in the shop. Remember transverse
    // intersections so their immediate surroundings are not misidentified as
    // two parallel tubes. Shallow crossings remain subject to clearance review.
    const crossings=[];
    let crossingChecks=0;
    outerCrossings: for (let i=0;i<segments.length;i++) {
      const first=segments[i], dx=first.b[0]-first.a[0],dy=first.b[1]-first.a[1];
      for (let j=i+1;j<segments.length && segments[j].left<=first.right+.05;j++) {
        const second=segments[j];
        if (first.bottom+.05<second.top || second.bottom+.05<first.top) continue;
        if (++crossingChecks>500000) { incomplete=true; break outerCrossings; }
        if (first.runIndex===second.runIndex && Math.abs(first.index-second.index)<=1) continue;
        const ex=second.b[0]-second.a[0],ey=second.b[1]-second.a[1];
        const cross=dx*ey-dy*ex, lengths=Math.hypot(dx,dy)*Math.hypot(ex,ey);
        if (!lengths || Math.abs(cross)/lengths < Math.SQRT1_2-1e-9) continue;
        const px=second.a[0]-first.a[0],py=second.a[1]-first.a[1];
        const t=(px*ey-py*ex)/cross, u=(px*dy-py*dx)/cross;
        if (t<0 || t>1 || u<0 || u>1) continue;
        const point=[first.a[0]+t*dx,first.a[1]+t*dy];
        if (!crossings.some(c=>c.a===first.runIndex && c.b===second.runIndex && distance(c.point,point)<1)) {
          crossings.push({point,a:first.runIndex,b:second.runIndex});
        }
      }
    }
    outer: for (let i=0; i<segments.length; i++) {
      const first=segments[i];
      for (let j=i+1; j<segments.length && segments[j].left<first.right+centerlineClearance; j++) {
        const second=segments[j];
        let uBendPair=false;
        if (first.bottom+centerlineClearance<second.top || second.bottom+centerlineClearance<first.top) continue;
        if (++checks>500000) { incomplete=true; break outer; }
        if (first.runIndex===second.runIndex) {
          let along=Math.max(first.start,second.start)-Math.min(first.end,second.end);
          if (first.closed) along=Math.min(along, first.runLength-Math.max(first.end,second.end)+Math.min(first.start,second.start));
          // Nearby samples on the same continuous bend naturally approach
          // each other. The separate curvature check handles these.
          if (along<centerlineClearance*Math.PI/2) {
            // Long arms joined by a short segment may still run parallel too close.
            // Check positions away from the join, using their actual arc positions.
            const localLimit=centerlineClearance*Math.PI/2;
            let remoteClose=false;
            // Opposing legs of a compact U can be less than localLimit apart
            // along the tube. Measure their actual 6 mm tube centrelines rather
            // than treating an isolated small-radius sample as a bad U-bend.
            // Near-opposite tangents select the two sides of the return, not
            // successive samples on an ordinary smoothly curving tube.
            const fdx=first.b[0]-first.a[0], fdy=first.b[1]-first.a[1];
            const sdx=second.b[0]-second.a[0], sdy=second.b[1]-second.a[1];
            const directionScale=Math.hypot(fdx,fdy)*Math.hypot(sdx,sdy);
            const opposite=directionScale>0 && (fdx*sdx+fdy*sdy)/directionScale <= -.995;
            if (opposite) {
              const separation=Math.min(pointToSegment(first.a,second.a,second.b),
                pointToSegment(first.b,second.a,second.b),pointToSegment(second.a,first.a,first.b),
                pointToSegment(second.b,first.a,first.b));
              uBendPair=separation<centerlineClearance-.05;
              remoteClose=uBendPair;
            }
            const testRemote = (segment,other) => {
              const length=segment.end-segment.start;
              const samples=Math.max(1,Math.ceil(length/4));
              for (let k=0;k<=samples;k++) {
                if (++checks>500000) { incomplete=true; return false; }
                const t=k/samples;
                const point=[segment.a[0]+(segment.b[0]-segment.a[0])*t,
                  segment.a[1]+(segment.b[1]-segment.a[1])*t];
                const dx=other.b[0]-other.a[0],dy=other.b[1]-other.a[1];
                const size=dx*dx+dy*dy;
                const u=size ? Math.max(0,Math.min(1,((point[0]-other.a[0])*dx+(point[1]-other.a[1])*dy)/size)) : 0;
                let arc=Math.abs(segment.start+length*t-(other.start+(other.end-other.start)*u));
                if (segment.closed) arc=Math.min(arc,segment.runLength-arc);
                if (arc>=localLimit && pointToSegment(point,other.a,other.b)<centerlineClearance-.05) return true;
              }
              return false;
            };
            const maximum=Math.max(Math.abs(first.start-second.end),Math.abs(first.end-second.start));
            if (!remoteClose && maximum>=localLimit) remoteClose=testRemote(first,second) || testRemote(second,first);
            if (!remoteClose) continue;
          }
        } else {
          // Shared terminals are normal pen lifts at a letter junction. Overlaps
          // beyond the shared terminal remain candidates for shop inspection.
          const runA=runs[first.runIndex],runB=runs[second.runIndex];
          const terminalA=[runA[0],runA.at(-1)],terminalB=[runB[0],runB.at(-1)];
          const junction=terminalA.some(a=>terminalB.some(b=>distance(a,b)<.1 &&
            Math.min(distance(a,first.a),distance(a,first.b))<centerlineClearance &&
            Math.min(distance(b,second.a),distance(b,second.b))<centerlineClearance)) ||
            terminalA.some(a=>pointToSegment(a,second.a,second.b)<.1 &&
              Math.min(distance(a,first.a),distance(a,first.b))<centerlineClearance) ||
            terminalB.some(b=>pointToSegment(b,first.a,first.b)<.1 &&
              Math.min(distance(b,second.a),distance(b,second.b))<centerlineClearance);
          if (junction) {
            const dx=first.b[0]-first.a[0], dy=first.b[1]-first.a[1];
            const ex=second.b[0]-second.a[0], ey=second.b[1]-second.a[1];
            const length=Math.hypot(dx,dy), otherLength=Math.hypot(ex,ey);
            const cross=dx*ey-dy*ex, scale=length*otherLength;
            const transverse=scale>0 && Math.abs(cross)/scale>=Math.SQRT1_2-1e-9;
            // Two collinear segments meeting end-to-end are a continuation,
            // but segments sharing a terminal and overlapping are not.
            const sharedEnd=[first.a,first.b].some(a=>[second.a,second.b].some(b=>distance(a,b)<.1));
            const project=p=>((p[0]-first.a[0])*dx+(p[1]-first.a[1])*dy)/length;
            const ends=[project(second.a),project(second.b)];
            const overlap=Math.min(length,Math.max(...ends))-Math.max(0,Math.min(...ends));
            const continuation=sharedEnd && scale>0 && Math.abs(cross)/scale<1e-9 && overlap<.1;
            // A shallow turn at a shared endpoint is also a normal continuous
            // join if the two segments lead away from the joint in opposite
            // directions. Do not exempt overlapping segments or acute returns.
            let smoothContinuation=false;
            if (sharedEnd && overlap<.1) {
              for (const a of [first.a,first.b]) for (const b of [second.a,second.b]) {
                if (distance(a,b)>=.1) continue;
                const otherA=a===first.a ? first.b : first.a;
                const otherB=b===second.a ? second.b : second.a;
                const ax=otherA[0]-a[0], ay=otherA[1]-a[1];
                const bx=otherB[0]-b[0], by=otherB[1]-b[1];
                const denom=Math.hypot(ax,ay)*Math.hypot(bx,by);
                if (denom>0 && (ax*bx+ay*by)/denom<=-Math.SQRT1_2) smoothContinuation=true;
              }
            }
            if (transverse || continuation || smoothContinuation) continue;
          }
        }
        const dx=first.b[0]-first.a[0],dy=first.b[1]-first.a[1];
        const ex=second.b[0]-second.a[0],ey=second.b[1]-second.a[1];
        const cross=dx*ey-dy*ex;
        let intersects=false;
        if (Math.abs(cross)>1e-10) {
          const px=second.a[0]-first.a[0],py=second.a[1]-first.a[1];
          const t=(px*ey-py*ex)/cross, u=(px*dy-py*dx)/cross;
          intersects=t>=0 && t<=1 && u>=0 && u<=1;
        }
        const gap=intersects ? 0 : Math.min(
          pointToSegment(first.a,second.a,second.b),pointToSegment(first.b,second.a,second.b),
          pointToSegment(second.a,first.a,first.b),pointToSegment(second.b,first.a,first.b));
        if (gap<centerlineClearance-.05) {
          const sameRuns = entry => (entry.a===first.runIndex && entry.b===second.runIndex) ||
            (entry.b===first.runIndex && entry.a===second.runIndex);
          const segmentLengths=Math.hypot(dx,dy)*Math.hypot(ex,ey);
          const transverse=segmentLengths>0 && Math.abs(cross)/segmentLengths>=Math.SQRT1_2-1e-9;
          const crossing = transverse && crossings.find(entry => sameRuns(entry) &&
            pointToSegment(entry.point,first.a,first.b)<.1 &&
            pointToSegment(entry.point,second.a,second.b)<.1);
          if (crossing) continue;
          // A nearby segment that has turned and runs parallel to the other
          // tube still needs clearance. A real crossing does not exempt the
          // rest of either stroke from the spacing check.
          const nearCrossing = transverse && crossings.some(entry => sameRuns(entry) &&
            pointToSegment(entry.point,first.a,first.b)<centerlineClearance &&
            pointToSegment(entry.point,second.a,second.b)<centerlineClearance &&
            Math.min(distance(entry.point,first.a),distance(entry.point,first.b))<centerlineClearance*2 &&
            Math.min(distance(entry.point,second.a),distance(entry.point,second.b))<centerlineClearance*2);
          if (nearCrossing) continue;
          closePaths=true;
          if (uBendPair) tightCurves=true;
          if (!showLocations) break outer;
          const candidates = [
            [first.a,pointToSegment(first.a,second.a,second.b)],
            [first.b,pointToSegment(first.b,second.a,second.b)],
            [second.a,pointToSegment(second.a,first.a,first.b)],
            [second.b,pointToSegment(second.b,first.a,first.b)]
          ];
          if (intersects) {
            const t=((second.a[0]-first.a[0])*ey-(second.a[1]-first.a[1])*ex)/cross;
            mark([first.a[0]+t*dx,first.a[1]+t*dy],'Paths too close');
          } else {
            candidates.sort((a,b)=>a[1]-b[1]);
            mark(candidates[0][0],uBendPair ? 'Not enough space inside U-bend' : 'Paths too close');
          }
        }
      }
    }
    return {shortStrokes,closePaths,tightCurves,sharpReturns,incomplete,requiresReview:shortStrokes>0 || closePaths || tightCurves || sharpReturns || incomplete,locations};
  }

  function artworkCommands(value) {
    if (!value || !Number.isInteger(value.width) || !Number.isInteger(value.height) ||
        value.width < 1 || value.height < 1 || value.width > 4096 || value.height > 4096 ||
        !Array.isArray(value.commands) || value.commands.length < 2 || value.commands.length > 2400) return null;
    let segments = 0, paths = 0;
    for (const command of value.commands) {
      if (!Array.isArray(command) || command.length !== ({M:3,L:3,C:7})[command[0]] ||
          command.slice(1).some(n => !Number.isFinite(n) || Math.abs(n) > 16000)) return null;
      if (command[0] === 'M') {
        if (paths && !segments) return null;
        paths++;
        segments = 0;
      } else {
        if (!paths) return null;
        segments++;
      }
    }
    return segments && paths <= 180 ? value.commands : null;
  }

  function readTracedArtwork(paths, width, height) {
    const artwork = {width,height,commands:[]};
    for (const d of paths) {
      if (typeof d !== 'string' || d.length > 180000 || !/^M/.test(d.trim()) || /[^MLCZ\d.\-+,eE\s]/.test(d)) return null;
      let start = null;
      for (const [,type,values] of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
        const coords = values.trim() ? values.trim().split(/[ ,\s]+/).map(Number) : [];
        if (coords.length !== ({M:2,L:2,C:6,Z:0})[type]) return null;
        if (type === 'Z') {
          if (!start) return null;
          if (distance(start,artwork.commands.at(-1).slice(-2)) > 1e-8) artwork.commands.push(['L',...start]);
          start = null;
        } else {
          if (type === 'M') start = coords;
          if (!start) return null;
          artwork.commands.push([type,...coords]);
        }
        if (artwork.commands.length > 2400) return null;
      }
    }
    return artworkCommands(artwork) ? artwork : null;
  }

  function layoutArtwork(spec) {
    const result = {valid:false, widthMm:0, heightMm:0, lengthMm:0, paths:[], bendCount:0, errors:[], warnings:[],
      bounds:{width:0,height:0}};
    const commands = artworkCommands(spec.artwork);
    if (!commands || !Number.isFinite(spec.widthMm) || spec.widthMm <= TUBE) {
      result.errors.push('Trace a logo or photo to preview the artwork.');
      return result;
    }
    const box = emptyBounds();
    let previous;
    for (const command of commands) {
      const end = command.slice(-2);
      include(box, ...end);
      if (command[0] === 'C') {
        for (const [axis, includeAxis] of [[0, x => include(box,x,end[1])],[1, y => include(box,end[0],y)]]) {
          const [p,a,b,q] = [previous[axis],command[axis+1],command[axis+3],end[axis]];
          for (const t of extrema(p,a,b,q)) includeAxis(cubicAt(p,a,b,q,t));
        }
      }
      previous = end;
    }
    const span = box.right - box.left, rise = box.top - box.bottom;
    // A perfectly vertical line needs a second distinct X coordinate to size by width.
    const scale = (spec.widthMm - TUBE) / span;
    if (!Number.isFinite(scale) || rise * scale > 10000 ||
        commands.some(command=>command.slice(1).some(n=>Math.abs(n)*scale > 100000))) {
      result.errors.push('This artwork is too narrow or tall to size by width. Adjust the image or trace.');
      return result;
    }
    const runs = [];
    let run, path, length = 0;
    function finish() {
      if (!run || run.length < 2 || length <= 0.00001) return;
      runs.push(run);
      result.paths.push({line:0,d:path.join(' ')});
      result.lengthMm += length;
    }
    for (const command of commands) {
      const coords = [];
      for (let i=1;i<command.length;i+=2) {
        coords.push((command[i]-box.left)*scale+TUBE/2, (command[i+1]-box.bottom)*scale+TUBE/2);
      }
      const type = command[0];
      if (type === 'M') {
        finish();
        run = [coords];
        path = [];
        length = 0;
      } else {
        const from = run.length;
        if (type === 'L') run.push(coords);
        else flattenCubic(run,run.at(-1),coords.slice(0,2),coords.slice(2,4),coords.slice(4),0,0.05);
        for (let i=from;i<run.length;i++) length += distance(run[i-1],run[i]);
      }
      path.push(type+coords.map(number).join(' '));
    }
    finish();
    result.widthMm = result.bounds.width = spec.widthMm;
    result.heightMm = result.bounds.height = rise*scale+TUBE;
    result.bendCount = sharpBends(commands);
    result.valid = result.lengthMm > 0;
    if (!result.valid) result.errors.push('There are no usable tube paths in this trace.');
    Object.defineProperty(result,'runs',{value:runs});
    return result;
  }

  function layout(options = {}) {
    if (options.artwork) return layoutArtwork(options);
    const text = String(options.text ?? '').replace(/\r\n?/g,'\n').normalize('NFC');
    const fontId = options.font ?? fonts[0].id;
    const font = Object.hasOwn(globalThis.NeonStrokeFonts, fontId) ? globalThis.NeonStrokeFonts[fontId] : null;
    const width = Number(options.widthMm ?? 600);
    const tracking = Number(options.letterSpacing ?? 0), leading = Number(options.lineSpacing ?? 1.25);
    const align = options.align ?? 'center';
    const rows = text.split('\n');
    const errors = [], warnings = [], unsupported = [];
    const result = {valid:false, widthMm:0, heightMm:0, lengthMm:0, bendCount:0, tubeMm:TUBE, lineCount:rows.length,
      paths:[], bounds:{x:0,y:0,width:0,height:0}, unsupported, errors, warnings};
    function fail(message) { errors.push(message); warnings.push(message); }
    if (!font) fail('Choose a supported lettering style.');
    if (!text.trim()) fail('Enter the lettering for your sign.');
    if (Array.from(text).length > 80 || rows.length > 8) fail('Use up to 80 characters on a maximum of eight lines.');
    const lineFonts = options.lineFonts ?? [], transforms = options.lineTransforms ?? [];
    if (!Array.isArray(lineFonts) || lineFonts.length > 8 || lineFonts.some(id => id !== null && (typeof id !== 'string' || !Object.hasOwn(globalThis.NeonStrokeFonts,id)))) fail('Choose an available font for each line.');
    if (!Array.isArray(transforms) || transforms.length > 8 || transforms.some(t => t !== null && (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).some(k=>!['x','y','rotation'].includes(k)) || ['x','y','rotation'].some(k=>!Number.isFinite(t[k])) || Math.abs(t.x)>200 || Math.abs(t.y)>200 || Math.abs(t.rotation)>180))) fail('Choose valid line positions and rotation.');
    if (!(width >= 100 && width <= 3000)) fail('Choose a width from 100 to 3000 mm.');
    if (!(tracking >= 0 && tracking <= 0.30 && leading >= 0.5 && leading <= 2)) fail('Choose a valid letter and line spacing.');
    if (!['left','center','right'].includes(align)) fail('Choose left, centre or right alignment.');
    if (errors.length) return result;

    const lines = rows.map((row,index) => {
      const lineFontId=lineFonts[index] || fontId, lineFont=globalThis.NeonStrokeFonts[lineFontId];
      const factor=font.em/lineFont.em, kern=kerning(lineFontId,lineFont);
      const glyphs = [], box = emptyBounds();
      let x = 0, previous = '', word = 0, inWord = false;
      for (const ch of row) {
        if (/\s/u.test(ch)) {
          if (inWord) word++;
          inWord = false;
        } else inWord = true;
        const raw = lineFont.glyphs[ch];
        if (!raw) {
          if (!unsupported.includes(ch)) unsupported.push(ch);
          continue;
        }
        if (previous) x += tracking * font.em - (kern.get(previous + ch) || 0)*factor;
        const original = glyphGeometry(lineFontId, ch, raw);
        const g = factor===1 ? original : {advance:original.advance*factor,box:Object.fromEntries(Object.entries(original.box).map(([k,v])=>[k,v*factor])),commands:original.commands.map(c=>[c[0],...c.slice(1).map(n=>n*factor)])};
        if (Number.isFinite(g.box.left)) {
          glyphs.push({x, g, ch, word});
          include(box, x+g.box.left, g.box.bottom); include(box, x+g.box.right, g.box.top);
        }
        x += g.advance;
        previous = ch;
      }
      return {glyphs, box, span:glyphs.length ? box.right - box.left : 0};
    });
    if (unsupported.length) {
      const greek = fontId !== 'aegean' &&
        unsupported.every(ch => Object.hasOwn(globalThis.NeonStrokeFonts.aegean.glyphs, ch)) &&
        unsupported.some(ch => /\p{Script=Greek}/u.test(ch));
      fail('This style does not contain: ' + unsupported.join(' ') + '. ' +
        (greek ? 'Choose Aegean Greek for Greek lettering.' : 'Change the text or style.'));
      return result;
    }
    const span = Math.max(...lines.map(line => line.span));
    if (span <= 0) {
      fail('This lettering has no measurable horizontal stroke span. Add a character to set its width.');
      return result;
    }
    const bounds = emptyBounds();
    for (const [index,line] of lines.entries()) {
      if (!line.glyphs.length) continue;
      const spare = span - line.span;
      line.x = -line.box.left + (align === 'left' ? 0 : align === 'right' ? spare : spare/2);
      line.y = -index * leading * font.em;
      const t=transforms[index] || {x:0,y:0,rotation:0}, angle=-t.rotation*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
      const cx=line.x+(line.box.left+line.box.right)/2, cy=line.y+(line.box.bottom+line.box.top)/2;
      line.glyphs=line.glyphs.map(({x,g,word})=>{
        const commands=g.commands.map(c=>{const out=[c[0]];for(let j=1;j<c.length;j+=2){const dx=line.x+x+c[j]-cx,dy=line.y+c[j+1]-cy;out.push(cx+dx*cos-dy*sin+t.x*span/100,cy+dx*sin+dy*cos-t.y*span/100);}return out;});
        let px=0,py=0;
        for(const c of commands){if(c[0]!=='M'){include(bounds,px,py);include(bounds,c.at(-2),c.at(-1));}if(c[0]==='C')for(const u of [...extrema(px,c[1],c[3],c[5]),...extrema(py,c[2],c[4],c[6])])if(u>0&&u<1)include(bounds,cubicAt(px,c[1],c[3],c[5],u),cubicAt(py,c[2],c[4],c[6],u));px=c.at(-2);py=c.at(-1);}
        return {g:{commands},word};
      });
    }
    const finalSpan=bounds.right-bounds.left;
    if (!(finalSpan>0)) {fail('This lettering has no measurable horizontal stroke span.');return result;}
    const scale = (width - TUBE) / finalSpan;
    result.lineOffsetMmPerPercent = span * scale / 100;
    const height = (bounds.top - bounds.bottom) * scale + TUBE;
    // Limit pathological aspect ratios (e.g. a nearly vertical glyph at 3 m wide).
    // The shop machine dimensions are independent of this numerical safeguard.
    if (height > 100000) {
      fail('This wording produces a sign over 100 metres tall. Choose another style or add lettering.');
      return result;
    }
    const runs = [], runWords = [];
    for (const [index, line] of lines.entries()) {
      for (const {g, word} of line.glyphs) {
        result.bendCount += sharpBends(g.commands);
        let run = null, d = '';
        function finish() {
          if (run && run.length >= 2) {
            runs.push(run);
            runWords.push(index+':'+word);
            result.paths.push({line:index, d});
          }
        }
        for (const cmd of g.commands) {
          const type = cmd[0], coords = [];
          for (let j = 1; j < cmd.length; j += 2) {
            coords.push((cmd[j]-bounds.left)*scale+TUBE/2, (bounds.top-cmd[j+1])*scale+TUBE/2);
          }
          if (type === 'M') { finish(); run = [coords]; d = ''; }
          if (type === 'L' && distance(run.at(-1),coords) > 1e-8) run.push(coords);
          if (type === 'C') flattenCubic(run, run.at(-1), coords.slice(0,2), coords.slice(2,4), coords.slice(4,6));
          d += type + coords.map(number).join(' ');
        }
        finish();
      }
    }
    for (const run of runs) {
      let length = 0;
      for (let i = 1; i < run.length; i++) length += distance(run[i-1],run[i]);
      result.lengthMm += length;
    }
    result.widthMm = width; result.heightMm = height;
    result.bounds.width = width; result.bounds.height = height;
    result.valid = result.lengthMm > 0;
    if (!result.valid) fail('The lettering has no measurable tube length.');
    // Keep the flattened millimetre runs for CAD export, out of public JSON summaries.
    Object.defineProperty(result, 'runs', {value:runs});
    Object.defineProperty(result, 'runWords', {value:runWords});
    return result;
  }

  // Try reshaping complete letters, never dropping or joining individual tubes.
  // The same returned paths feed the preview, costing and CAD export.
  function repairLayout(spec) {
    const original = layout(spec);
    if (!original.valid) return original;
    original.manufacturing = inspectManufacturing(original.runs);
    original.repair = {changed:false};
    if (!original.manufacturing.requiresReview || original.manufacturing.incomplete ||
        original.runs.reduce((count, run) => count + run.length, 0) > 1200) return original;

    const originalSpacing = Number(spec.letterSpacing ?? 0);
    const spacings = [...new Set([originalSpacing, Math.min(.3, originalSpacing + .15), .3])];
    for (const spacing of spacings) {
      const base = spacing === originalSpacing ? original : layout({...spec, letterSpacing:spacing});
      if (!base.valid) continue;
      for (const verticalScale of [1, 1.25, 1.5, 2]) {
        const height = (base.heightMm - TUBE) * verticalScale + TUBE;
        // Leave room for at least the minimum acrylic border.
        if (height > 1940) continue;
        const revisedRuns = base.runs.map(run => run.map(([x,y])=>[x,3+(y-3)*verticalScale]));
        const joined = revisedRuns.map(run => {
          const gap=distance(run[0],run.at(-1));
          if (run.length<4 || gap<=.05 || gap>=TUBE*.75) return false;
          run.push([...run[0]]);
          return true;
        });
        if (spacing === originalSpacing && verticalScale === 1 && !joined.some(Boolean)) continue;
        const manufacturing = inspectManufacturing(revisedRuns);
        if (manufacturing.requiresReview) continue;
        const candidate = {...base, heightMm:height, bounds:{...base.bounds, height}, manufacturing,
          repair:{changed:true, letterSpacing:spacing, verticalScale, joinedLoops:joined.filter(Boolean).length}};
        candidate.paths = base.paths.map((path,index) => ({
          ...path,
          d:readPath(path.d).map(([type,...coords])=>type + coords.map((value,index)=>
            number(index%2===0 ? value : 3+(value-3)*verticalScale)).join(' ')).join('') +
              (joined[index] ? 'L' + revisedRuns[index][0].map(number).join(' ') : '')
        }));
        candidate.bendCount = candidate.paths.reduce((total,path)=>total+sharpBends(readPath(path.d)),0);
        Object.defineProperty(candidate, 'runs', {value:revisedRuns});
        if (base.runWords) Object.defineProperty(candidate, 'runWords', {value:base.runWords});
        candidate.lengthMm = revisedRuns.reduce((total,run)=>total+run.slice(1).reduce(
          (length,point,index)=>length+distance(run[index],point),0),0);
        const board = backboard(candidate,spec);
        if (!finishedSize(candidate,board,spec).withinLimit ||
            (board?.requestedSpacers && board.holes.length < board.requestedSpacers)) continue;
        return candidate;
      }
    }
    return original;
  }
  function acrylicMargin(widthMm, spec) {
    if (!spec.backing || spec.backing === 'none') return 0;
    const base = spec.boardShape === 'contour' ? (spec.boardGap ?? 30) : 22;
    // The margin doubles between 500 and 3000 mm of nominal finished width.
    const growth = Math.max(0,widthMm+2*base-500)/(2500-2*base);
    return base*(1+Math.min(1,growth));
  }

  function spacerTargets(left,top,right,bottom,inset) {
    const width=right-left, height=bottom-top;
    const columns=width<=800.01?2:width<=2000.01?3:4;
    const targets=[];
    for (let i=0;i<columns;i++) {
      const x=left+inset+(width-2*inset)*i/(columns-1);
      targets.push([x,top+inset],[x,bottom-inset]);
    }
    // Add one spacer on each side from 900 mm, then two per side above
    // 1,300 mm. The height is the finished acrylic outline, not lettering.
    const intermediate=height>1300+1e-7 ? 2 : height>=900-1e-7 ? 1 : 0;
    for (const x of [left+inset,right-inset]) {
      for (let i=1;i<=intermediate;i++) {
        targets.push([x,top+inset+(height-2*inset)*i/(intermediate+1)]);
      }
    }
    return targets;
  }

  function contourPanels(art, gap, factor) {
    const clipper = typeof module === 'object' && module.exports
      ? require('./neon-clipper.js') : globalThis.ClipperLib;
    const scale=100;
    const offset=new clipper.ClipperOffset(2, 0.05*scale);
    for (const run of art.runs) {
      const path=run.map(([x,y])=>({X:Math.round(x*scale),Y:Math.round(y*scale)}));
      offset.AddPath(path,clipper.JoinType.jtRound,clipper.EndType.etOpenRound);
    }
    const result=[];
    // Offset the centreline by the tube radius plus the acrylic clearance.
    offset.Execute(result,(gap+3)*scale);
    function nearest(paths, remaining) {
      let closest, shortest = Infinity;
      for (const [index,island] of remaining.entries()) {
        for (const [pathIndex,path] of paths.entries()) for (const a of path) for (const b of island) {
          const squared = (a.X-b.X)**2+(a.Y-b.Y)**2;
          if (squared < shortest) { shortest = squared; closest = {index,pathIndex,a,b}; }
        }
      }
      return closest;
    }
    function bridgeBetween(a,b,radius) {
      const bridge = new clipper.ClipperOffset(2,0.05*scale);
      // A zero-length Clipper path cannot be offset. A 0.01 mm segment makes
      // a round disk where two word centrelines happen to coincide.
      const end = a.X===b.X && a.Y===b.Y ? {X:b.X+1,Y:b.Y} : b;
      bridge.AddPath([a,end],clipper.JoinType.jtRound,clipper.EndType.etOpenRound);
      const connection = [];
      bridge.Execute(connection,radius*scale);
      return connection;
    }
    // An arched centreline adds material above the straight bridge while the
    // original bridge keeps the lower edge in place.
    function archedBridge(a,b,radius) {
      const rise=Math.min(radius*scale*.65,Math.hypot(b.X-a.X,b.Y-a.Y)*.22);
      const curve=Array.from({length:17},(_,i)=>{
        const t=i/16;
        return {X:Math.round(a.X+(b.X-a.X)*t),Y:Math.round(a.Y+(b.Y-a.Y)*t-4*t*(1-t)*rise)};
      });
      const offset=new clipper.ClipperOffset(2,0.05*scale), out=[];
      offset.AddPath(curve,clipper.JoinType.jtRound,clipper.EndType.etOpenRound);
      offset.Execute(out,radius*scale);
      return out;
    }
    // Fill the overlap between text rows, with rounded corners. The basic
    // connector remains in the union as a fallback for staggered rows.
    function rowPanel(left,right,top,bottom,radius) {
      if (right-left<2 || bottom-top<2) return [];
      const r=Math.min(radius*scale,(right-left)/2,(bottom-top)/2), out=[];
      const corners=[[left+r,top+r,Math.PI],[right-r,top+r,-Math.PI/2],
        [right-r,bottom-r,0],[left+r,bottom-r,Math.PI/2]];
      for (const [cx,cy,start] of corners) for (let i=0;i<=8;i++) {
        const angle=start+Math.PI/2*i/8;
        out.push({X:Math.round(cx+r*Math.cos(angle)),Y:Math.round(cy+r*Math.sin(angle))});
      }
      return [out];
    }
    function unite(paths) {
      const union = new clipper.Clipper();
      union.AddPaths(paths,clipper.PolyType.ptSubject,true);
      const merged = [];
      union.Execute(clipper.ClipType.ctUnion,merged,clipper.PolyFillType.pftNonZero,clipper.PolyFillType.pftNonZero);
      return merged.filter(clipper.Clipper.Orientation);
    }
    const islands = result.filter(clipper.Clipper.Orientation);
    const joined = islands.splice(0,1);
    while (islands.length && joined.length) {
      const {index,a,b} = nearest(joined,islands);
      joined.splice(0,joined.length,...unite([...joined,islands.splice(index,1)[0],...bridgeBetween(a,b,15)]));
    }
    // Word offsets can already touch before island joining, making the
    // connection between them almost invisible. Reinforce between the words'
    // tube centrelines, not every narrow part of an individual letter. The
    // half-width follows the selected acrylic margin, at least 30 mm.
    if (joined.length && art.runWords?.length===art.runs.length) {
      const groups=new Map();
      for (const [index,run] of art.runs.entries()) {
        const id=art.runWords[index];
        if (!groups.has(id)) groups.set(id,[]);
        groups.get(id).push(...run.map(([x,y])=>({X:Math.round(x*scale),Y:Math.round(y*scale)})));
      }
      // Use evenly sampled centreline points per word to keep nearest-neighbour
      // work bounded for long text. The generous connector overlaps each word's
      // own offset, so sub-millimetre nearest-point precision is not required.
      const rowBounds=new Map();
      const words=[...groups.entries()].filter(([,points])=>points.length).map(([id,points])=>{
        const line=Number(id.split(':')[0]);
        const bounds=rowBounds.get(line) || {left:Infinity,right:-Infinity};
        for (const p of points) {bounds.left=Math.min(bounds.left,p.X);bounds.right=Math.max(bounds.right,p.X);}
        rowBounds.set(line,bounds);
        const step=Math.max(1,Math.ceil(points.length/64));
        const sample=points.filter((_,i)=>i%step===0 || i===points.length-1);
        sample.line=line;
        return sample;
      });
      const connected=words.splice(0,1), bridges=[], panelZones=[];
      const best=words.map(word=>{
        const candidate=nearest(connected,[word]);
        candidate.fromLine=connected[candidate.pathIndex].line;
        return candidate;
      });
      while (words.length && connected.length) {
        let choice=0, shortest=Infinity;
        for (const [i,entry] of best.entries()) {
          const squared=(entry.a.X-entry.b.X)**2+(entry.a.Y-entry.b.Y)**2;
          if (squared<shortest) {shortest=squared;choice=i;}
        }
        const edge=best.splice(choice,1)[0], added=words.splice(choice,1)[0];
        bridges.push(...bridgeBetween(edge.a,edge.b,gap+1));
        if (edge.fromLine===added.line) {
          bridges.push(...archedBridge(edge.a,edge.b,gap+1));
        } else {
          const first=rowBounds.get(edge.fromLine),second=rowBounds.get(added.line);
          const left=Math.max(first.left,second.left),right=Math.min(first.right,second.right);
          if (right>left) {
            const top=Math.min(edge.a.Y,edge.b.Y),bottom=Math.max(edge.a.Y,edge.b.Y);
            bridges.push(...rowPanel(left,right,top,bottom,gap*.5));
            if (bottom-top>=2) panelZones.push({left,right,top,bottom});
          }
        }
        connected.push(added);
        for (const [i,word] of words.entries()) {
          const candidate=nearest([added],[word]);
          candidate.fromLine=added.line;
          const newer=(candidate.a.X-candidate.b.X)**2+(candidate.a.Y-candidate.b.Y)**2;
          const older=(best[i].a.X-best[i].b.X)**2+(best[i].a.Y-best[i].b.Y)**2;
          if (newer<older) best[i]=candidate;
        }
      }
      if (bridges.length) joined.splice(0,joined.length,...unite([...joined,...bridges]));
      // The union of the broad row panel and an existing letter outline can
      // leave a square inward step. Round only the two panel-to-letter edges:
      // closing supplies extra material, then local masks keep unrelated
      // letter contours and the selected acrylic margin intact.
      if (panelZones.length && joined.length) {
        const radius=Math.min(gap*.65,24)*scale;
        const expanded=[], closed=[];
        const grow=new clipper.ClipperOffset(2,.05*scale);
        grow.AddPaths(joined,clipper.JoinType.jtRound,clipper.EndType.etClosedPolygon);
        grow.Execute(expanded,radius);
        if (expanded.length) {
          const shrink=new clipper.ClipperOffset(2,.05*scale);
          shrink.AddPaths(expanded,clipper.JoinType.jtRound,clipper.EndType.etClosedPolygon);
          shrink.Execute(closed,-radius);
        }
        if (closed.length) {
          const masks=[];
          for (const zone of panelZones) for (const side of [zone.left,zone.right]) {
            const l=Math.round(side-4*radius),r=Math.round(side+4*radius);
            const t=Math.round(zone.top-4*radius),b=Math.round(zone.bottom+4*radius);
            masks.push([{X:l,Y:t},{X:r,Y:t},{X:r,Y:b},{X:l,Y:b}]);
          }
          const intersect=new clipper.Clipper(), patches=[];
          intersect.AddPaths(closed,clipper.PolyType.ptSubject,true);
          intersect.AddPaths(masks,clipper.PolyType.ptClip,true);
          intersect.Execute(clipper.ClipType.ctIntersection,patches,
            clipper.PolyFillType.pftNonZero,clipper.PolyFillType.pftNonZero);
          if (patches.length) joined.splice(0,joined.length,...unite([...joined,...patches]));
        }
      }
    }
    const outlines=[], holes=[];
    let requestedSpacers=0;
    for(const path of joined) {
      outlines.push(path.map(({X,Y})=>[X/scale,Y/scale]));
      const inset=new clipper.ClipperOffset(2,0.05*scale);
      inset.AddPath(path,clipper.JoinType.jtRound,clipper.EndType.etClosedPolygon);
      const mountArea=[];
      const edge=15*factor;
      inset.Execute(mountArea,-edge*scale);
      const points=outlines.at(-1);
      const xs=points.map(point=>point[0]), ys=points.map(point=>point[1]);
      const targets=spacerTargets(Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys),edge);
      requestedSpacers+=targets.length;
      const candidates=mountArea.flat().map(({X,Y})=>[X/scale,Y/scale]);
      // Search nearer points first because contoured edges may have valleys or no acrylic at a nominal corner.
      for (const target of targets) {
        // Long, straight inset edges may have no vertex near a side target.
        // Project the target onto every inset edge as well as testing the
        // existing vertices, so the middle side spacers can actually appear.
        const projected=[];
        for (const path of mountArea) for (let i=0;i<path.length;i++) {
          const a=path[i], b=path[(i+1)%path.length];
          const ax=a.X/scale,ay=a.Y/scale,dx=(b.X-a.X)/scale,dy=(b.Y-a.Y)/scale;
          const square=dx*dx+dy*dy;
          if (!square) continue;
          const t=Math.max(0,Math.min(1,((target[0]-ax)*dx+(target[1]-ay)*dy)/square));
          projected.push([ax+t*dx,ay+t*dy]);
        }
        const choices=[...candidates,...projected];
        choices.sort((a,b)=>distance(a,target)-distance(b,target));
        const point=choices.find(([X,Y])=>holes.every(hole=>distance(hole,[X,Y])>=20*factor) &&
          art.runs.every(run=>run.every(([x,y],i)=>{
            const [ax,ay]=run[i-1] || run[i], dx=x-ax, dy=y-ay;
            const t=Math.max(0,Math.min(1,((X-ax)*dx+(Y-ay)*dy)/(dx*dx+dy*dy || 1)));
            return Math.hypot(X-ax-t*dx,Y-ay-t*dy)>=11*factor;
          })));
        if (point) holes.push(point);
      }
    }
    return {outline:outlines[0] || [],outlines,holes,wall:true,pad:gap+15,requestedSpacers};
  }

  function backboard(art, spec) {
    if (!spec.backing || spec.backing === 'none') return null;
    const w=art.widthMm, h=art.heightMm, pad=acrylicMargin(w,spec);
    const base=spec.boardShape==='contour' ? (spec.boardGap ?? 30) : 22;
    const factor=pad/base;
    if (spec.boardShape === 'contour') return contourPanels(art,pad,factor);
    const radius=20;
    const corners=[[-pad+radius,-pad+radius],[w+pad-radius,-pad+radius],
      [w+pad-radius,h+pad-radius],[-pad+radius,h+pad-radius]];
    function corner([x,y],i) {
      return Array.from({length:17},(_,j)=>{
        const angle=Math.PI/2*(i+2+j/16);
        return [x+radius*Math.cos(angle),y+radius*Math.sin(angle)];
      });
    }
    const outline=corners.flatMap(corner);
    const wall=spec.mount==='wall', holes=[];
    if (wall) {
      holes.push(...spacerTargets(-pad,-pad,w+pad,h+pad,15*factor));
    } else if (spec.mount==='suspended') {
      for (const x of [w*.16,w*.84]) holes.push([x,-pad+15]);
    }
    return {outline,outlines:[outline],holes,wall,pad};
  }

  function finishedSize(art, board, spec) {
    let left=0, top=0, right=art.widthMm, bottom=art.heightMm, areaMm2=0;
    if (board) {
      left=Infinity; top=Infinity; right=-Infinity; bottom=-Infinity;
      for (const outline of board.outlines) {
        let signedArea=0;
        for (const [index,[x,y]] of outline.entries()) {
          const [nextX,nextY]=outline[(index+1)%outline.length];
          signedArea+=x*nextY-nextX*y;
          left=Math.min(left,x); top=Math.min(top,y);
          right=Math.max(right,x); bottom=Math.max(bottom,y);
        }
        areaMm2+=Math.abs(signedArea)/2;
      }
    }
    const widthMm=right-left, heightMm=bottom-top;
    // The base footprint is a separate part; the assembly method has not been
    // specified, so do not add a made-up amount to the sign's height.
    const finishedHeight=heightMm;
    const withinLimit=widthMm<=3000.00001 && finishedHeight<=2000.00001;
    const tier=widthMm<=1200.00001 ? 120 : widthMm<=2400.00001 ? 240 : 300;
    return {left,top,right,bottom,widthMm,heightMm,finishedHeight,areaMm2,withinLimit,tier};
  }

  // The automatically suggested footprint is an adjustable starting point,
  // not a structural stability calculation or an assembly/slot design.
  function freestandingBase(finished, spec) {
    if (spec.mount !== 'freestanding') return null;
    const widthMm = Number.isFinite(spec.baseWidthMm) && spec.baseWidthMm > 0 ? spec.baseWidthMm : finished.widthMm*.8;
    const depthMm = Number.isFinite(spec.baseDepthMm) && spec.baseDepthMm > 0 ? spec.baseDepthMm : finished.heightMm*.35;
    const gap = Math.max(100,finished.widthMm*.12);
    const left = (finished.left+finished.right-widthMm)/2;
    const top = finished.bottom+gap;
    const outline = [[left,top],[left+widthMm,top],[left+widthMm,top+depthMm],[left,top+depthMm]];
    return {widthMm,depthMm,thicknessMm:8,material:'clear acrylic',left,top,outline};
  }

  function svg(design, spec = {}) {
    let {color = '#262626', cover, power = true} = spec;
    if (!design.valid) throw new Error('Complete the design before exporting it.');
    if (!/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color)) color = '#262626';
    const hasCover = typeof cover === 'string' && /^#[0-9a-f]{6}$/i.test(cover);
    const stroke = hasCover && !power ? cover : color;
    const layer = 'TUBE_CENTERLINE_6MM';
    const description = [];
    if (hasCover) description.push('Indoor use only. Silicone cover: ' + cover + '. LED colour: ' + color + '.');
    const board = backboard(design,spec);
    const pad = board?.pad ?? 0;
    const finished = finishedSize(design,board,spec);
    const base = freestandingBase(finished,spec);
    if (base) description.push('Separate base: '+number(base.widthMm)+' × '+number(base.depthMm)+' mm, clear acrylic 8 mm thick.');
    const left=base ? Math.min(-pad,base.left) : -pad;
    const right=base ? Math.max(design.widthMm+pad,base.left+base.widthMm) : design.widthMm+pad;
    const bottom=base ? Math.max(design.heightMm+pad,base.top+base.depthMm) : design.heightMm+pad;
    const w = number(right-left), h = number(bottom+pad);
    const boardSvg = board ? '<g id="ACRYLIC_OUTLINE" fill="none" stroke="#718398" stroke-width="0.4">' +
      board.outlines.map(outline=>'<polygon points="'+outline.map(([x,y])=>number(x)+','+number(y)).join(' ')+'"/>').join('')+'<g id="MOUNT_HOLES">'+
      board.holes.map(([x,y])=>'<circle cx="'+number(x)+'" cy="'+number(y)+'" r="'+(board.wall?5.5:2.5)+'"/>').join('')+'</g></g>' : '';
    // A CSS backdrop makes white LEDs and silicone visible in standalone proofs
    // without adding an object that a cutting program could interpret as a path.
    const backdrop = hasCover ? ' style="background-color:#25272c"' : '';
    const baseSvg = base ? '<g id="BASE_CLEAR_ACRYLIC_8MM" fill="none" stroke="#718398" stroke-width="0.4"><polygon points="'+base.outline.map(([x,y])=>number(x)+','+number(y)).join(' ')+'"/></g>' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'mm" height="'+h+'mm" viewBox="'+number(left)+' '+(-pad)+' '+w+' '+h+'"'+backdrop+'>\n'
      + (description.length ? '<desc>' + description.join(' ') + '</desc>\n' : '')
      + boardSvg + baseSvg + '<g id="'+layer+'" fill="none" stroke="'+stroke+'" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">\n'
      + design.paths.map(path => {
          const selected = spec.lineColors?.[path.line];
          const lineStroke = power && /^#[0-9a-f]{6}$/i.test(selected || '') ? ' stroke="'+selected+'"' : '';
          return '  <path d="'+path.d+'"'+lineStroke+'/>';
        }).join('\n')+'\n</g>\n</svg>\n';
  }

  function dxf(design, spec = {}) {
    if (!design.valid || !design.runs) throw new Error('Complete the design before exporting it.');
    const tubeLayer = 'TUBE_CENTERLINE_6MM';
    const board = backboard(design,spec);
    const base = freestandingBase(finishedSize(design,board,spec),spec);
    const layers = ['0',tubeLayer];
    if (board) layers.push('ACRYLIC_OUTLINE');
    if (board?.holes.length) layers.push('MOUNT_HOLES');
    if (base) layers.push('BASE_CLEAR_ACRYLIC_8MM');
    const groups = [0,'SECTION',2,'HEADER',9,'$ACADVER',1,'AC1009',9,'$LUNITS',70,2,
      9,'$MEASUREMENT',70,1,0,'ENDSEC',
      0,'SECTION',2,'TABLES',0,'TABLE',2,'LTYPE',70,1,
      0,'LTYPE',2,'CONTINUOUS',70,0,3,'Solid line',72,65,73,0,40,0,0,'ENDTAB',
      0,'TABLE',2,'LAYER',70,layers.length];
    for (const layer of layers) groups.push(0,'LAYER',2,layer,70,0,62,({0:7,TUBE_CENTERLINE_6MM:7,ACRYLIC_OUTLINE:3,MOUNT_HOLES:4,BASE_CLEAR_ACRYLIC_8MM:5})[layer],6,'CONTINUOUS');
    groups.push(0,'ENDTAB',0,'ENDSEC',0,'SECTION',2,'BLOCKS',0,'ENDSEC',0,'SECTION',2,'ENTITIES');
    function polyline(points,layer,closed) {
      groups.push(0,'POLYLINE',8,layer,66,1,10,0,20,0,30,0,70,closed?1:0);
      for (const [x,y] of points) groups.push(0,'VERTEX',8,layer,10,number(x),20,number(design.heightMm-y),30,0,70,0);
      groups.push(0,'SEQEND',8,layer);
    }
    for (const run of design.runs) {
      const closed = run.length>2 && distance(run[0],run.at(-1)) < 0.00001;
      polyline(closed ? run.slice(0,-1) : run,tubeLayer,closed);
    }
    if (board) {
      for (const outline of board.outlines) polyline(outline,'ACRYLIC_OUTLINE',true);
      for (const [x,y] of board.holes) {
        groups.push(0,'CIRCLE',8,'MOUNT_HOLES',10,number(x),20,number(design.heightMm-y),30,0,40,board.wall?5.5:2.5);
      }
    }
    if (base) polyline(base.outline,'BASE_CLEAR_ACRYLIC_8MM',true);
    groups.push(0,'ENDSEC',0,'EOF');
    return groups.join('\r\n')+'\r\n';
  }

  // Minimum distance between centreline segments belonging to different text
  // rows. Curves are already flattened to within 0.01 mm for the DXF.
  function lineClearance(drawing, limit=40) {
    if (!drawing.valid || !drawing.runs || !drawing.runWords) return {distance:Infinity,lines:null};
    const segments=[];
    for (const [r,run] of drawing.runs.entries()) {
      const line=Number(drawing.runWords[r].split(':')[0]);
      for(let i=1;i<run.length;i++) {
        const a=run[i-1], b=run[i];
        segments.push({a,b,line,left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),top:Math.min(a[1],b[1]),bottom:Math.max(a[1],b[1])});
      }
    }
    segments.sort((a,b)=>a.left-b.left);
    let nearest=limit, lines=null;
    const pointDist=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],n=dx*dx+dy*dy,t=n?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/n)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);};
    for(let i=0;i<segments.length;i++) {
      const a=segments[i];
      for(let j=i+1;j<segments.length && segments[j].left<=a.right+nearest;j++) {
        const b=segments[j];
        if(a.line===b.line || a.bottom+nearest<b.top || b.bottom+nearest<a.top)continue;
        const ux=a.b[0]-a.a[0],uy=a.b[1]-a.a[1],vx=b.b[0]-b.a[0],vy=b.b[1]-b.a[1],den=ux*vy-uy*vx;
        let d;
        if(Math.abs(den)>1e-12) {
          const dx=b.a[0]-a.a[0],dy=b.a[1]-a.a[1],t=(dx*vy-dy*vx)/den,u=(dx*uy-dy*ux)/den;
          if(t>=0&&t<=1&&u>=0&&u<=1)d=0;
        }
        if(d===undefined)d=Math.min(pointDist(a.a,b.a,b.b),pointDist(a.b,b.a,b.b),pointDist(b.a,a.a,a.b),pointDist(b.b,a.a,a.b));
        if(d<nearest){nearest=d;lines=[a.line,b.line];if(d===0)return {distance:0,lines};}
      }
    }
    return {distance:nearest,lines};
  }
  const countBends = paths => paths.reduce((count,path)=>count+sharpBends(readPath(path.d)),0);
  function editingGlyph(fontId, ch) {
    const font = globalThis.NeonStrokeFonts[fontId], raw = font?.glyphs?.[ch];
    if (!raw) return null;
    const g = glyphGeometry(fontId, ch, raw);
    return {advance:g.advance, em:font.em, commands:g.commands.map(command => [...command])};
  }
  globalThis.NeonGeometry = {fonts, layout, svg, dxf, backboard, finishedSize, freestandingBase, acrylicMargin, inspectManufacturing, lineClearance, repairLayout, countBends, editingGlyph, artworkCommands, readTracedArtwork};
})();
