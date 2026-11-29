(() => {
  'use strict';
  const text = (view,offset,length) => String.fromCharCode(...new Uint8Array(view.buffer,offset,length));
  const read = async (file,start,length) => new DataView(await file.slice(start,start+length).arrayBuffer());
  const pair = (x,y) => Number.isFinite(x) && Number.isFinite(y) && x>0 && y>0 ? [x,y] : null;
  const oriented = (density,rotated) => density && rotated ? [density[1],density[0]] : density || null;
  const metadataLimit = 1024*1024;

  function exif(view) {
    const base = view.byteLength>=6 && text(view,0,6)==='Exif\0\0' ? 6 : 0;
    if (view.byteLength<base+8) return {};
    const order = text(view,base,2), little = order==='II';
    if ((!little && order!=='MM') || view.getUint16(base+2,little)!==42) return {};
    const directory = base+view.getUint32(base+4,little);
    if (directory+2>view.byteLength) return {};
    const end = directory+2+view.getUint16(directory,little)*12;
    if (end>view.byteLength) return {};
    let x, y, unit = 2, rotated = false;
    for (let i=directory+2;i<end;i+=12) {
      const tag = view.getUint16(i,little), type = view.getUint16(i+2,little);
      if (view.getUint32(i+4,little)!==1) continue;
      if (tag===0x112 && type===3) {
        const orientation = view.getUint16(i+8,little);
        rotated = orientation>=5 && orientation<=8;
      } else if (tag===0x128 && type===3) {
        unit = view.getUint16(i+8,little);
      } else if ((tag===0x11a || tag===0x11b) && type===5) {
        const data = base+view.getUint32(i+8,little);
        if (data+8>view.byteLength) continue;
        const value = view.getUint32(data,little)/view.getUint32(data+4,little);
        if (tag===0x11a) x = value;
        else y = value;
      }
    }
    const factor = unit===2 ? 1 : unit===3 ? 2.54 : 0;
    return {density:pair(x*factor,y*factor),rotated};
  }

  async function png(file) {
    let density, metadata = {};
    for (let i=8,count=0;i+12<=file.size && count++<1024;) {
      const header = await read(file,i,8), size = header.getUint32(0), kind = text(header,4,4);
      if (i+size+12>file.size || kind==='IDAT' || kind==='IEND') break;
      if (kind==='pHYs' && size===9) {
        const value = await read(file,i+8,9);
        if (value.getUint8(8)===1) density = pair(value.getUint32(0)*.0254,value.getUint32(4)*.0254);
      }
      if (kind==='eXIf' && size<=metadataLimit) metadata = exif(await read(file,i+8,size));
      i += size+12;
    }
    return oriented(density || metadata.density,metadata.rotated);
  }

  async function jpeg(file) {
    let density, metadata = {};
    for (let i=2,count=0;i+4<=file.size && count++<1024;) {
      const header = await read(file,i,4), kind = header.getUint8(1);
      if (header.getUint8(0)!==255 || kind===0xda || kind===0xd9) break;
      if (kind===255) { i++; continue; }
      const size = header.getUint16(2);
      if (size<2 || i+2+size>file.size) break;
      if (kind===0xe0 && size>=14) {
        const value = await read(file,i+4,12), unit = value.getUint8(7);
        if (text(value,0,5)==='JFIF\0' && (unit===1 || unit===2)) {
          const factor = unit===1 ? 1 : 2.54;
          density = pair(value.getUint16(8)*factor,value.getUint16(10)*factor);
        }
      }
      if (kind===0xe1 && size>=8) {
        const value = await read(file,i+4,size-2);
        if (text(value,0,6)==='Exif\0\0') metadata = exif(value);
      }
      i += size+2;
    }
    return oriented(metadata.density || density,metadata.rotated);
  }

  async function webp(file,head) {
    const end = Math.min(file.size,head.getUint32(4,true)+8);
    for (let i=12,count=0;i+8<=end && count++<1024;) {
      const header = await read(file,i,8), size = header.getUint32(4,true);
      if (i+size+8>end) break;
      if (text(header,0,4)==='EXIF' && size<=metadataLimit) {
        const {density,rotated} = exif(await read(file,i+8,size));
        return oriented(density,rotated);
      }
      i += 8+size+(size%2);
    }
    return null;
  }

  globalThis.svgTracePrintDensity = async function (file) {
    const head = await read(file,0,12);
    if (head.byteLength>=8 && head.getUint32(0)===0x89504e47 && head.getUint32(4)===0x0d0a1a0a) return png(file);
    if (head.byteLength>=2 && head.getUint16(0)===0xffd8) return jpeg(file);
    if (head.byteLength===12 && text(head,0,4)==='RIFF' && text(head,8,4)==='WEBP') return webp(file,head);
    return null;
  };
})();
