/* Local text-only import. No files are extracted to disk, and no document nodes
   from an EPUB are ever attached to the reader. */
(() => {
  'use strict';

  const MiB = 1024 * 1024;
  const stem = name => name.replace(/\.[^.]+$/, '').trim() || '未命名';
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const chapter = /^(?:第\s*[0-9０-９一二三四五六七八九十百千万〇零两廿卅壹贰叁肆伍陆柒捌玖拾佰仟]+\s*[章节回话篇幕]|(?:序章|楔子|序言|前言|终章|尾声|后记|番外[一二三四五六七八九十\d]*)(?:$|[\s:：·（(、-])|(?:chapter\s+\S+|prologue|epilogue)\b)/i;
  const isChapter = s => s.length <= 100 && chapter.test(s) && !/[。，；]$/.test(s);
  const separator = s => /^[*＊_·-]/.test(s) && /^(?:\*{3,}|＊{3,}|-{3,}|_{3,}|·{3,})$/.test(s.replace(/\s/g, ''));
  const unquote = s => s.replace(/^《(.+)》$/, '$1').trim();
  const author = s => s.match(/^(?:作\s*者|原著|著者|by|author)(?:\s*[:：/]\s*|\s+)(.+)$/i)?.[1].trim();

  function check(ok, message = 'EPUB 文件结构异常或内容损坏，请重新选择。') {
    if (!ok) throw new Error(message);
  }

  function plainText(bytes) {
    let s;
    try {
      s = utf8.decode(bytes);
    } catch {
      try {
        s = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('无法识别文字编码，请将文本另存为 UTF-8 或 GB18030。');
      }
    }
    check(!/[\x00-\x08\x0e-\x1f\ufffd]/.test(s) &&
          !/^\s*(?:%PDF-|<!doctype\s+html|<html\b|<\?xml\b)/i.test(s),
          '文件内容不是可阅读的纯文本，请选择 TXT 或 Markdown 文件。');
    return s.trim();
  }

  function addChapter(book, title, blocks) {
    if (!blocks.some(b => b !== '***')) return;
    check(book.chapters.length < 10000, '章节超过 10000 章，请分卷导入。');
    book.chapters.push({ title, blocks });
  }

  // Intl.Collator handles Arabic numerals. Translate only Chinese ordinals,
  // leaving unrelated text in filenames alone.
  function sortKey(name) {
    return name.normalize('NFKC').replace(/第\s*([零〇一二两三四五六七八九十百千]+)\s*(?=[章节卷回话])/g, (_, digits) => {
      let total = 0, n = 0;
      for (const c of digits.replaceAll('〇', '零').replaceAll('两', '二')) {
        const unit = { 十: 10, 百: 100, 千: 1000 }[c];
        if (unit) { total += (n || 1) * unit; n = 0; }
        else n = 10 * n + '零一二三四五六七八九'.indexOf(c);
      }
      return '第' + (total + n);
    });
  }

  function fromName(name) {
    const m = name.match(/^(\d{1,6})(?:[\s._、-]+(.+))?$/);
    return m ? '第 ' + Number(m[1]) + ' 章' + (m[2] ? '　' + m[2] : '') : name;
  }

  function readText(book, file, text, single) {
    const md = /\.(?:md|markdown)$/i.test(file.name);
    const name = stem(file.name);
    const start = book.chapters.length;
    const lines = text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').split('\n', 600001);
    check(lines.length <= 600000, '文本行数过多，请分卷导入。');
    let title = '', heading = '', blocks = [], wrapped = false;
    const second = lines.slice(1, 10).find(s => s.trim())?.trim() || '';
    const sibling = lines[0].match(/^(#{1,6})\s/)?.[1];
    const sameLevel = sibling && lines.some((s, i) => i && s.trim().startsWith(sibling + ' '));

    for (const raw of lines) {
      let line = raw.trim();
      if (!line) { wrapped = false; continue; }
      const atx = /^#{1,6}\s+/.test(line);
      if (atx) line = line.replace(/^#+\s+/, '').replace(/\s+#+$/, '');
      if (md) line = line.replace(/\*\*([^*\n]+)\*\*/g, '$1');
      if (!heading && !blocks.length && line.length < 180) {
        const label = line.match(/^(?:书名|title)\s*[:：]\s*(.+)$/i);
        if (label || /^《[^》]+》$/.test(line)) {
          title = unquote(label?.[1] || line);
          continue;
        }
        const by = author(line);
        if (by) { book.author ||= by; continue; }
        if (/^第\s*[\d一二三四五六七八九十百]+\s*卷/.test(line) ||
            /^(?:.*?(?:试读本|试阅版|节选本).*?)?第\s*\d+\s*[-–至到~]\s*\d+\s*章$/.test(line)) continue;
        if (!isChapter(line) && single && !title &&
            ((atx && !sameLevel) || (raw === lines[0] && author(second)))) {
          title = line;
          continue;
        }
        if (single && second && !atx && !isChapter(line) && line === name) { title = line; continue; }
      }
      if (atx || isChapter(line)) {
        addChapter(book, heading || '引子', blocks);
        heading = line;
        blocks = [];
        wrapped = false;
      } else if (separator(line)) {
        blocks.push('***');
        wrapped = false;
      } else {
        if (wrapped) blocks[blocks.length - 1] += '\n' + line;
        else blocks.push(line);
        wrapped = md && !/ {2}$/.test(raw);
      }
    }
    addChapter(book, heading || title || fromName(name), blocks);
    check(book.chapters.length > start, '「' + file.name + '」中没有找到可阅读的正文。');
    book.title ||= title;
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });
  function checkedText(bytes, expectedCrc) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
    check((~crc >>> 0) === expectedCrc);
    return utf8.decode(bytes);
  }

  // Only the package, spine and optional navigation are inflated. Charge each read (even
  // repeated references) and bound the stream independently of declared sizes.
  async function zip(file) {
    check(file.size <= 128 * MiB, 'EPUB 文件不能超过 128 MB。');
    const buf = await file.arrayBuffer();
    const view = new DataView(buf);
    const u16 = p => view.getUint16(p, true);
    const u32 = p => view.getUint32(p, true);
    let end = buf.byteLength - 22;
    const min = Math.max(0, end - 65535);
    while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buf.byteLength)) end--;
    check(end >= min, '无法识别 EPUB，请检查文件是否完整。');
    const count = u16(end + 10);
    const directory = u32(end + 16);
    check(!u32(end + 4) && u16(end + 8) === count && count <= 20000 && directory + u32(end + 12) === end);
    const entries = new Map();
    let p = directory;
    for (let i = 0; i < count; i++) {
      check(p + 46 <= end && u32(p) === 0x02014b50);
      const len = u16(p + 28);
      const next = p + 46 + len + u16(p + 30) + u16(p + 32);
      check(next <= end && len <= 4096);
      const name = utf8.decode(new Uint8Array(buf, p + 46, len));
      check(!entries.has(name));
      entries.set(name, p);
      p = next;
    }
    check(p === end);
    let remaining = 48 * MiB;

    async function read(name, maxBytes = 12 * MiB) {
      const at = entries.get(name);
      check(at !== undefined, 'EPUB 缺少书目信息或章节文件。');
      const method = u16(at + 10), length = u32(at + 20), size = u32(at + 24), pos = u32(at + 42);
      check(pos + 30 <= directory && u32(pos) === 0x04034b50 && u16(pos + 8) === method);
      check(!((u16(pos + 6) | u16(at + 8)) & 1), '暂不支持加密的 EPUB。');
      const data = pos + 30 + u16(pos + 26) + u16(pos + 28);
      check(data + length <= directory);
      check(size <= maxBytes && size <= remaining, 'EPUB 中单个文本不能超过 12 MB，解压后读取的文本合计不能超过 48 MB。');
      remaining -= size;
      const bytes = new Uint8Array(buf, data, length);
      if (method === 0) {
        check(size === length);
        return checkedText(bytes, u32(at + 16));
      }
      check(method === 8, '暂不支持这种 EPUB 压缩方式。');
      let inflate;
      try { inflate = new DecompressionStream('deflate-raw'); }
      catch { throw new Error('当前浏览器不支持 EPUB 解压，请更新浏览器或导入 TXT。'); }
      const stream = new Blob([bytes]).stream().pipeThrough(inflate).getReader();
      const output = new Uint8Array(size);
      let n = 0;
      try {
        while (true) {
          const { done, value } = await stream.read();
          if (done) break;
          check(n + value.length <= size);
          output.set(value, n);
          n += value.length;
        }
      } finally {
        await stream.cancel().catch(() => {});
      }
      check(n === size);
      return checkedText(output, u32(at + 16));
    }
    return { read, entries };
  }

  function resolve(base, href) {
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    check(path && !/^(?:\/|[a-z][\w+.-]*:)/i.test(path) && !path.includes('\\'),
          'EPUB 正文必须是书内的本地文件。');
    const parts = base.split('/').slice(0, -1);
    for (const part of path.split('/')) {
      if (part === '..') check(parts.pop());
      else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
  }

  const nodes = (el, tag) => el.getElementsByTagNameNS('*', tag);
  const first = (el, tag) => nodes(el, tag)[0];
  const value = (el, tag) => first(el, tag)?.textContent.trim() || '';
  // Typical EPUB 2 punctuation, without loading external XHTML DTDs.
  const entities = { nbsp:160, copy:169, reg:174, middot:183, times:215, ensp:8194, emsp:8195,
    thinsp:8201, ndash:8211, mdash:8212, lsquo:8216, rsquo:8217, ldquo:8220, rdquo:8221,
    bull:8226, hellip:8230, laquo:171, raquo:187 };
  function xml(s) {
    check(!/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(s), 'EPUB 中包含不受支持的 XML 实体。');
    let tags = 0;
    for (let i = s.indexOf('<'); i >= 0; i = s.indexOf('<', i + 1)) {
      check(++tags <= 240000, 'EPUB 单个文档内标签过多，请分章导入。');
    }
    const safe = s.replace(/<!DOCTYPE[^>]*>|<\?xml-stylesheet[\s\S]*?\?>/gi, '')
                  .replace(/&([a-z]{2,6});/g, (raw, key) => entities[key] ? '&#' + entities[key] + ';' : raw);
    const doc = new DOMParser().parseFromString(safe, 'application/xml');
    check(!first(doc, 'parsererror'), 'EPUB 中的书目信息或章节格式不正确。');
    return doc;
  }

  const skip = new Set('script style noscript iframe object embed nav audio video svg rt rp template'.split(' '));
  const breaks = new Set('p div section article aside br li blockquote pre tr hr'.split(' '));

  function readPage(book, doc) {
    const body = first(doc, 'body');
    if (!body || /\b(?:cover|toc)\b/.test(body.getAttribute('epub:type'))) return;
    let heading = '', blocks = [], line = '';
    const fallback = value(doc, 'title') || '第 ' + (book.chapters.length + 1) + ' 章';
    function flush(asHeading = false) {
      const text = line.replace(/[\r\n\t ]+/g, ' ').trim();
      line = '';
      if (!text) return;
      if (asHeading || isChapter(text) || (!heading && !blocks.length && text === fallback)) {
        if (blocks.length) {
          addChapter(book, heading || fallback, blocks);
          blocks = [];
          heading = '';
        }
        heading = heading ? heading + '　' + text : text;
      } else blocks.push(separator(text) ? '***' : text);
    }
    function walk(el, depth) {
      check(depth < 128, 'EPUB 章节嵌套层级过多。');
      if (el.nodeType === 3 || el.nodeType === 4) { line += el.data; return; }
      if (el.nodeType !== 1) return;
      const tag = el.localName.toLowerCase();
      if (skip.has(tag) || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
      const h = /^h[1-6]$/.test(tag);
      const block = h || breaks.has(tag);
      if (block) flush();
      if (tag === 'hr') blocks.push('***');
      for (const child of el.childNodes) walk(child, depth + 1);
      if (block) flush(h);
    }
    walk(body, 0);
    flush();
    addChapter(book, heading || fallback, blocks);
  }

  // The spine remains authoritative. Only annotate one-chapter documents
  // linked once under an explicit top-level heading in the EPUB 3 TOC.
  function applyGroups(doc, path, singles) {
    const tocs = Array.from(nodes(doc, 'nav')).filter(nav =>
      nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type')?.split(/\s+/).includes('toc'));
    if (tocs.length !== 1 || first(doc, 'base')) return;
    const lists = Array.from(tocs[0].children).filter(el => el.localName === 'ol');
    if (lists.length !== 1) return;
    const groups = new Map();
    for (const li of lists[0].children) {
      if (li.localName !== 'li' || li.childElementCount !== 2) continue;
      const [label, list] = li.children;
      if (label.localName !== 'span' || list.localName !== 'ol') continue;
      const title = label.textContent.replace(/[\r\n\t ]+/g, ' ').trim();
      if (title && title.length <= 100) groups.set(list, title);
    }
    const links = nodes(lists[0], 'a');
    if (!groups.size || links.length > 10000) return;
    const labels = new Map();
    for (const link of links) {
      let target;
      try { target = resolve(path, link.getAttribute('href') || ''); }
      catch { continue; }
      const chapter = singles.get(target);
      if (!chapter) continue;
      const li = link.parentElement;
      const group = li.localName === 'li' && groups.get(li.parentElement);
      labels.set(chapter, labels.has(chapter) ? null : group);
    }
    for (const [chapter, group] of labels) if (group) chapter.group = group;
  }

  async function readEPUB(book, file) {
    const { read, entries } = await zip(file);
    const root = first(xml(await read('META-INF/container.xml')), 'rootfile');
    const opf = resolve('', root?.getAttribute('full-path') || '');
    const encrypted = new Set();
    if (entries.has('META-INF/encryption.xml')) {
      const enc = xml(await read('META-INF/encryption.xml'));
      for (const ref of nodes(enc, 'CipherReference')) encrypted.add(resolve('', ref.getAttribute('URI') || ''));
    }
    const documentAt = async (path, maxBytes) => {
      check(!encrypted.has(path), '暂不支持有数字版权保护（DRM）或加密正文的 EPUB。');
      return xml(await read(path, maxBytes));
    };
    const pkg = await documentAt(opf);
    const metadata = first(pkg, 'metadata'), manifest = first(pkg, 'manifest'), spine = first(pkg, 'spine');
    check(metadata && manifest && spine, 'EPUB 书目或阅读顺序不完整。');
    book.title = value(metadata, 'title') || stem(file.name);
    book.author = value(metadata, 'creator') || author(value(metadata, 'source').replace(/^《[^》]+》\s*/, '')) || '';
    const files = Array.from(nodes(manifest, 'item'));
    const items = new Map(files.map(item => [item.id, item]));
    const nav = files.filter(item => item.getAttribute('properties')?.split(/\s+/).includes('nav'));
    const singles = new Map();
    const refs = nodes(spine, 'itemref');
    check(refs.length <= 10000, '章节过多，请分卷导入。');
    for (const ref of refs) {
      if (ref.getAttribute('linear') === 'no') continue;
      const item = items.get(ref.getAttribute('idref'));
      check(item, 'EPUB 阅读顺序与清单不匹配。');
      if (/\bnav\b/.test(item.getAttribute('properties')) ||
          /^(?:cover|nav|toc)$/i.test(item.id) ||
          !/^(?:application\/xhtml\+xml|text\/html)$/i.test(item.getAttribute('media-type'))) continue;
      const path = resolve(opf, item.getAttribute('href') || '');
      const before = book.chapters.length;
      readPage(book, await documentAt(path));
      singles.set(path, !singles.has(path) && book.chapters.length === before + 1 ? book.chapters[before] : null);
    }
    check(book.chapters.length, 'EPUB 中未找到可阅读的文字章节，暂不支持纯图片书。');
    // Read metadata last so even a corrupt TOC cannot consume the spine budget.
    if (nav.length === 1) {
      try {
        const path = resolve(opf, nav[0].getAttribute('href') || '');
        if (path.length <= 4096) applyGroups(await documentAt(path, 2 * MiB), path, singles);
      } catch { /* Optional navigation is unusable. Keep the flat chapter list. */ }
    }
  }

  window.readFiles = async files => {
    const list = Array.from(files || []);
    const book = { title: '', author: '', chapters: [] };
    check(list.length, '请先选择要导入的书。');
    const epub = list.some(f => /\.epub$/i.test(f.name));
    check(!epub || list.length === 1, '每次请选择一本 EPUB，或一组 TXT、Markdown 章节。');
    try {
      if (epub) await readEPUB(book, list[0]);
      else {
        check(list.every(f => /\.(?:md|markdown|txt)$/i.test(f.name)), '仅支持 EPUB、TXT 和 Markdown 文件。');
        check(list.length <= 10000 && list.reduce((n, f) => n + f.size, 0) <= 32 * MiB,
              '一次最多导入 10000 个文本文件，合计不能超过 32 MB。');
        const order = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
        const keys = new Map(list.map(f => [f, sortKey(f.name)]));
        list.sort((a, b) => order.compare(keys.get(a), keys.get(b)));
        for (const f of list) readText(book, f, plainText(await f.arrayBuffer()), list.length === 1);
        const base = stem(list[0].name);
        const prefix = stem(keys.get(list[0])).match(/^(.*?)[\s._-]*第?\d+(?:[章节回\s._-]|$)/)?.[1]?.trim();
        book.title ||= list.length === 1 ? base :
          (prefix && list.every(f => f.name.startsWith(prefix)) ? prefix : '章节合集');
      }
      return book;
    } catch (error) {
      if (error.constructor === Error) throw error;
      throw new Error(epub ? '读取 EPUB 失败，请检查文件完整性、编码及加密状态。' : '读取文本失败，请检查文件是否可用。');
    }
  };
})();
