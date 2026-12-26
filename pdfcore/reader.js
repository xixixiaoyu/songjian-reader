(() => {
  'use strict';
  // Both modules are decompressed only when the first PDF is opened.
  let engine;
  async function moduleUrl(base64) {
    let bytes;
    if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(base64);
    else {
      const s = atob(base64);
      bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return URL.createObjectURL(await new Response(stream, {headers:{'Content-Type':'text/javascript'}}).blob());
  }
  async function load() {
    const main = await moduleUrl('@@MAIN@@');
    try {
      const lib = await import(main);
      lib.GlobalWorkerOptions.workerSrc = await moduleUrl('@@WORKER@@');
      return lib;
    } finally {
      URL.revokeObjectURL(main);
    }
  }

  function label(value) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim() : '';
  }

  async function getOutline(doc) {
    const list = await doc.getOutline().catch(() => null);
    const queue = list ? [...list].reverse() : [];
    const rows = [];
    while (queue.length) {
      const item = queue.pop();
      if (!item) continue;
      for (let i = (item.items?.length || 0) - 1; i >= 0; --i) queue.push(item.items[i]);
      const title = label(item.title);
      if (title && item.dest != null) rows.push({title, dest:item.dest});
    }
    // Resolve local page destinations only. Broken bookmarks are optional.
    const result = [];
    for (let i = 0; i < rows.length; i += 32) {
      const part = await Promise.all(rows.slice(i,i + 32).map(async ({title,dest}) => {
        try {
          if (typeof dest === 'string') dest = await doc.getDestination(dest);
          if (!Array.isArray(dest)) return;
          const ref = dest[0];
          const page = Number.isInteger(ref) ? ref : await doc.getPageIndex(ref);
          if (page >= 0 && page < doc.numPages) return {title,page};
        } catch {}
      }));
      result.push(...part.filter(Boolean));
    }
    return result;
  }

  // Measure margins on a small proof of the *oriented* page. Inspect the
  // whole surface so that footnotes, pictures and unselectable scans count.
  async function inspectPage(page, full, signal) {
    const scale = 512 / Math.max(full.width, full.height);
    const viewport = page.getViewport({scale});
    const proof = document.createElement('canvas');
    const w = proof.width = Math.max(1, Math.ceil(viewport.width));
    const h = proof.height = Math.max(1, Math.ceil(viewport.height));
    const task = page.render({canvas:proof, viewport, background:'#fff', recordImages:true});
    const cancel = () => task.cancel();
    signal?.addEventListener('abort', cancel, {once:true});
    try {
      await task.promise;
      signal?.throwIfAborted();
      const pixels = proof.getContext('2d').getImageData(0,0,w,h).data;
      const shades = new Uint32Array(256);
      for (let k=0; k<pixels.length; k+=4) {
        shades[Math.min(pixels[k],pixels[k+1],pixels[k+2])]++;
      }
      // Full-bleed artwork or a dark cover should stay as published.
      let light = 0, paper = 255;
      for (let i=255; i>=205; i--) {
        light += shades[i];
        if (shades[i] > shades[paper]) paper = i;
      }
      if (light < w*h*.48) return {paper:0};
      const cutoff = paper - 12;
      let left=w, right=0, top=h, bottom=0;
      for (let y=0, k=0; y<h; y++) {
        for (let x=0; x<w; x++, k+=4) {
          if (Math.min(pixels[k],pixels[k+1],pixels[k+2]) >= cutoff) continue;
          left=Math.min(left,x);right=Math.max(right,x+1);
          top=Math.min(top,y);bottom=Math.max(bottom,y+1);
        }
      }
      // Retain a safety margin. Cap each cut, and never magnify a nearly
      // empty page just because it contains a heading or page number.
      const cut = (n,side) => Math.max(0,Math.min(.16,n/side-.035));
      const margins = right-left>w*.22 && bottom-top>h*.22
        ? [cut(left,w),cut(top,h),cut(w-right,w),cut(h-bottom,h)] : [0,0,0,0];
      // PDF.js records three normalized corners for each embedded raster.
      // Keep inset pictures in color. Full-page scans need the paper palette.
      const images=[], coords=page.imageCoordinates || [];
      for (let i=0; i+5<coords.length; i+=6) {
        const [a,b,c,d,e,f]=coords.subarray(i,i+6);
        const x=[a,c,e,c+e-a], y=[b,d,f,d+f-b];
        const x0=Math.min(...x),x1=Math.max(...x),y0=Math.min(...y),y1=Math.max(...y);
        if ((x1-x0)*(y1-y0)<.80) images.push([x0,y0,x1,y1]);
      }
      return {paper,margins,images};
    } finally {
      signal?.removeEventListener('abort',cancel);
      proof.width=proof.height=0;
    }
  }

  const palettes = {
    paper:[[42,42,36],[250,244,221]],
    green:[[33,52,43],[227,238,220]],
    night:[[222,225,211],[26,39,40]]
  };
  function tint(canvas,box) {
    const palette=palettes[box.theme];
    if (!palette || !box.paper) return;
    const [ink,paper]=palette, night=box.theme==='night';
    const {width:w,height:h}=canvas, ctx=canvas.getContext('2d');
    const lut=new Uint8ClampedArray(256*3);
    for (let i=0;i<256;i++) {
      const t=Math.min(1, i/box.paper);
      for(let j=0;j<3;j++) lut[i*3+j]=ink[j]+(paper[j]-ink[j])*t;
    }
    const pictures=box.images.map(([x,y,r,b])=>[
      Math.max(0,Math.floor((x*box.fullWidth-box.left)*w/box.width)),
      Math.floor((y*box.fullHeight-box.top)*h/box.height),
      Math.min(w,Math.ceil((r*box.fullWidth-box.left)*w/box.width)),
      Math.ceil((b*box.fullHeight-box.top)*h/box.height)
    ]);
    // Work in strips, keeping temporary pixel storage small at high zoom.
    const rows=Math.max(1,Math.floor(524288/w));
    for (let top=0;top<h;top+=rows) {
      const count=Math.min(rows,h-top);
      const image=ctx.getImageData(0,top,w,count),data=image.data;
      const mask=pictures.length ? new Uint8Array(count*w) : null;
      for(const [x,y,r,b] of pictures) {
        if (r<=x) continue;
        for(let line=Math.max(top,y);line<Math.min(top+count,b);line++){
          const start=(line-top)*w;
          mask.fill(1,start+x,start+r);
        }
      }
      for (let k=0;k<data.length;k+=4) {
        if (mask && mask[k>>2]) continue;
        const r=data[k],g=data[k+1],b=data[k+2];
        const peak=Math.max(r,g,b),range=peak-Math.min(r,g,b);
        // Lift muted colored type as well as black type at night. Blend
        // gradually at antialiased edges, retaining vivid chart colors.
        if (night ? range>=128 && peak>=160 : range>=36) continue;
        const grey=(r+2*g+b)>>2, v=grey*3;
        if (range<10) {
          data[k]=lut[v];data[k+1]=lut[v+1];data[k+2]=lut[v+2];
          continue;
        }
        const keep=night ? Math.max(0,Math.min(1,(range-80)/48,(peak-112)/48)) : (range-10)/26;
        for (let channel=0;channel<3;channel++) {
          const value=data[k+channel];
          const mapped=lut[v+channel]+(night ? .35*(value-grey) : 0);
          data[k+channel]=mapped+(value-mapped)*keep;
        }
      }
      ctx.putImageData(image,0,top);
    }
  }

  async function makeReader(lib, task, doc) {
    const [meta, outline] = await Promise.all([doc.getMetadata().catch(() => null), getOutline(doc)]);
    const info = meta?.info;
    const author = meta?.metadata?.get('dc:creator');
    const title = label(info?.Title) || label(meta?.metadata?.get('dc:title'));
    const cache = new Map(), proofs = new Map();
    let closed;
    function pageAt(i) {
      if (closed) throw Error('PDF 已关闭');
      if (!Number.isInteger(i) || i < 0 || i >= doc.numPages) throw Error('找不到这一页');
      return doc.getPage(i + 1);
    }
    function content(page) {
      if (cache.has(page)) return cache.get(page);
      // Match PDF.js TextLayer's own per-page limit. Search and selection use
      // the same sequence, including literal whitespace but excluding breaks.
      const pending = page.getTextContent({includeMarkedContent:false}).then(data => {
        data.items = data.items.filter(item => typeof item.str === 'string').slice(0,100001);
        return data;
      }).catch(() => ({items:[],styles:{}}));
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(page,pending);
      return pending;
    }
    async function size(i, options={}) {
      const page=await pageAt(i);
      const {width,height}=page.getViewport({scale:1});
      const {crop,theme,signal}=options;
      signal?.throwIfAborted();
      if (!crop && !palettes[theme]) return {width,height};
      let proof=proofs.get(i);
      if (!proof) {
        try {
          proof=await inspectPage(page,{width,height},signal);
        } catch (error) {
          if (signal?.aborted || closed) throw error;
          // Margin detection is optional. Never block the real page on a failed proof.
          return {width,height};
        }
        if (proofs.size>=96) proofs.delete(proofs.keys().next().value);
        proofs.set(i,proof);
      }
      const [l,t,r,b]=crop&&proof.margins || [0,0,0,0];
      return {width:width*(1-l-r),height:height*(1-t-b),left:l*width,top:t*height,
        fullWidth:width,fullHeight:height,theme,paper:proof.paper,images:proof.images};
    }
    async function text(i) {
      const data = await content(await pageAt(i));
      return data.items.map(item => item.str).join('');
    }
    async function paint(i, container, width, signal, box) {
      signal?.throwIfAborted();
      const page = await pageAt(i);
      signal?.throwIfAborted();
      box ??= page.getViewport({scale:1});
      const scale = width / box.width;
      const dx=(box.left||0)*scale, dy=(box.top||0)*scale;
      const viewport = page.getViewport({scale});
      const height = box.height*scale;
      if (!(width > 0 && height > 0 && Number.isFinite(width + height))) throw Error('PDF 页面尺寸无效');
      const ratio = Math.min(Math.max(2,devicePixelRatio || 1), 3,
        8192 / Math.max(width,height), Math.sqrt(12582912 / (width * height)));
      const sheet = document.createElement('div');
      sheet.className = 'pdfSheet';
      sheet.style.width = width + 'px';
      sheet.style.height = height + 'px';
      sheet.style.setProperty('--total-scale-factor',scale * viewport.userUnit);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(width * ratio));
      canvas.height = Math.max(1,Math.round(height * ratio));
      canvas.setAttribute('aria-hidden','true');
      const layer = document.createElement('div');
      layer.className = 'textLayer';
      sheet.append(canvas,layer);
      container.replaceChildren(sheet);
      const sx=canvas.width/width, sy=canvas.height/height;
      const transform = [sx, 0, 0, sy, -dx*sx, -dy*sy];
      let renderTask, textLayer;
      const cancel = () => {
        renderTask?.cancel();
        textLayer?.cancel();
      };
      signal?.addEventListener('abort', cancel, {once:true});
      try {
        renderTask = page.render({canvas,viewport,transform,background:'#fff'});
        const [,data] = await Promise.all([renderTask.promise, content(page)]);
        signal?.throwIfAborted();
        if (closed) return;
        tint(canvas,box);
        if (!data.items.length) return;
        textLayer = new lib.TextLayer({container:layer,viewport,textContentSource:data});
        const rotated = viewport.rotation % 180 !== 0;
        // The selectable layer keeps its original viewport, translated by
        // exactly the same amount as the bitmap, including on rotated pages.
        layer.style.left = -dx + 'px';
        layer.style.top = -dy + 'px';
        layer.style.width = (rotated ? viewport.height : viewport.width) + 'px';
        layer.style.height = (rotated ? viewport.width : viewport.height) + 'px';
        await textLayer.render();
      } finally {
        signal?.removeEventListener('abort', cancel);
        if (!closed) page.cleanup();
      }
    }
    function destroy() {
      if (!closed) {
        cache.clear();proofs.clear();
        lib.TextLayer.cleanup();
        closed = task.destroy();
      }
      return closed;
    }
    return {
      count:doc.numPages,
      title:title.toLowerCase() === 'untitled' ? '' : title,
      author:label(info?.Author) || label(Array.isArray(author) ? author.join('、') : author),
      outline,size,text,paint,destroy
    };
  }

  window.openPdf = async function openPdf(file, passwordFn) {
    if (!(file instanceof Blob) || !file.size) throw Error('PDF 文件为空或无法读取');
    let lib;
    try { lib = await (engine ??= load()); }
    catch {
      engine = null;
      throw Error('无法启动离线 PDF 阅读器，请使用新版浏览器打开此文件');
    }
    const data = await file.arrayBuffer();
    const task = lib.getDocument({
      data, disableWorkerRendering:true, enableXfa:false, isEvalSupported:false,
      useWorkerFetch:true, useSystemFonts:false, cMapPacked:true,
      cMapUrl:'cmaps/', standardFontDataUrl:'standard_fonts/', wasmUrl:'wasm/', iccUrl:'iccs/',
      canvasMaxAreaInBytes:64 * 1024 * 1024, verbosity:0
    });
    let stopped;
    task.onPassword = async (update,reason) => {
      let password;
      try { password = await passwordFn?.(reason === lib.PasswordResponses.INCORRECT_PASSWORD); }
      catch { stopped = Error('无法输入 PDF 密码'); }
      if (typeof password !== 'string') stopped ??= Error('已取消打开加密 PDF');
      update(stopped || password);
    };
    try {
      const doc = await task.promise;
      task.onPassword = null;
      return await makeReader(lib,task,doc);
    } catch {
      await task.destroy().catch(() => {});
      throw stopped || Error('无法读取 PDF，请检查文件是否完整或加密方式是否受支持');
    }
  };
})();
