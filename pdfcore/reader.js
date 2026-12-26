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

  async function makeReader(lib, task, doc) {
    const [meta, outline] = await Promise.all([doc.getMetadata().catch(() => null), getOutline(doc)]);
    const info = meta?.info;
    const author = meta?.metadata?.get('dc:creator');
    const title = label(info?.Title) || label(meta?.metadata?.get('dc:title'));
    const cache = new Map();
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
    async function size(i) {
      const {width,height} = (await pageAt(i)).getViewport({scale:1});
      return {width,height};
    }
    async function text(i) {
      const data = await content(await pageAt(i));
      return data.items.map(item => item.str).join('');
    }
    async function paint(i, container, width, signal) {
      signal?.throwIfAborted();
      const page = await pageAt(i);
      signal?.throwIfAborted();
      const scale = width / page.getViewport({scale:1}).width;
      const viewport = page.getViewport({scale});
      const height = viewport.height;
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
      const transform = [canvas.width / width, 0, 0, canvas.height / height, 0, 0];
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
        if (!data.items.length || closed) return;
        textLayer = new lib.TextLayer({container:layer,viewport,textContentSource:data});
        const rotated = viewport.rotation % 180 !== 0;
        layer.style.width = (rotated ? height : width) + 'px';
        layer.style.height = (rotated ? width : height) + 'px';
        await textLayer.render();
      } finally {
        signal?.removeEventListener('abort', cancel);
        if (!closed) page.cleanup();
      }
    }
    function destroy() {
      if (!closed) {
        cache.clear();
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
