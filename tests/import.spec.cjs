const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deflateRawSync, crc32 } = require('node:zlib');

test.beforeEach(async ({page}) => {
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
});

async function read(page, entries) {
  return page.evaluate(async items => {
    const files = items.map(([name, data]) =>
      new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name));
    return readFiles(files);
  }, entries.map(([name, data]) => [name, Buffer.from(data).toString('base64')]));
}

test('recognize GB18030, numeric filenames, Markdown title and mixed-case extensions', async ({page}) => {
  const bytes = Buffer.from('a1b6c9bdcbaea1b70ad7f7d5dfa3bac2b7d2a30a0ab5dad2bbd5c220ceed0ad4c2c1c1a1a30a2a2a2a0abdadcbaea1a3', 'hex');
  expect(await read(page, [['raw.TXT', bytes]])).toEqual({
    title:'山水', author:'路遥', chapters:[{title:'第一章 雾', blocks:['月亮。', '***', '江水。']}]
  });
  const md = '\ufeff# 山水\r\n\r\n作者：甲\n\n## 序章\n月亮。\n\n* * *\n江水。\n\n## 二\n醒了。';
  expect(await read(page, [['raw.MARKDOWN', md]])).toEqual({
    title:'山水', author:'甲', chapters:[
      {title:'序章', blocks:['月亮。', '***', '江水。']},{title:'二', blocks:['醒了。']}
    ]
  });
  expect((await read(page, [['10-末.txt','天亮了。'], ['02-初.MD', '# 第 2 章　初\n\n山河。']])).chapters)
    .toEqual([{title:'第 2 章　初', blocks:['山河。']}, {title:'第 10 章　末', blocks:['天亮了。']}]);
});

test('preserve Markdown soft breaks, sibling titles, prefaces and Chinese chapter order', async ({page}) => {
  expect(await read(page, [['清风.md','# 春\n\n上行\n下行\n\n# 秋\n\n霜。']])).toEqual({
    title:'清风', author:'', chapters:[
      {title:'春',blocks:['上行\n下行']},{title:'秋',blocks:['霜。']}
    ]
  });
  expect(await read(page, [['测试.txt','秋水\n作者：乙\n\n题记。\n\n第一章\n天青。']])).toEqual({
    title:'秋水', author:'乙', chapters:[
      {title:'引子',blocks:['题记。']},{title:'第一章',blocks:['天青。']}
    ]
  });
  const shuffled = ['第十二章','第二章','第一章','第十章'].map(n => ['风雪-' + n + '.txt','大雪。']);
  const sorted = await read(page, shuffled);
  expect(sorted.title).toBe('风雪');
  expect(sorted.chapters.map(ch => ch.title)).toEqual(['风雪-第一章','风雪-第二章','风雪-第十章','风雪-第十二章']);
});

// Tiny in-memory EPUB fixture. No shell tools, files, browser extensions or network.
function archive(documents) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(documents)) {
    const entry = Buffer.from(name), source = Buffer.from(content);
    const method = name.endsWith('xhtml') ? 8 : 0;
    const data = method ? deflateRawSync(source) : source;
    const header = Buffer.alloc(30), index = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(method,8);
    header.writeUInt32LE(crc32(source),14);
    header.writeUInt32LE(data.length,18);
    header.writeUInt32LE(source.length,22);
    header.writeUInt16LE(entry.length,26);
    index.writeUInt32LE(0x02014b50);
    header.copy(index,6,4);
    index.writeUInt32LE(offset,42);
    local.push(header, entry, data);
    central.push(index, entry);
    offset += header.length + entry.length + data.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(local.length/3,8);
  end.writeUInt16LE(local.length/3,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local, directory, end]);
}

function fixture(body, extra={}) {
  return archive({
    mimetype:'application/epub+zip',
    'META-INF/container.xml':'<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf':`<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>
      <dc:title>短篇</dc:title><dc:creator>乙</dc:creator></metadata>
      <manifest>
        <item id="x" href="end.xhtml" media-type="application/xhtml+xml"/>
        <item id="y" href="../Text/one%20two.xhtml#p" media-type="application/xhtml+xml"/>
      </manifest><spine><itemref idref="y"/><itemref idref="x"/></spine></package>`,
    'OPS/end.xhtml':'<html><head><title>结束</title></head><body><p>晚安。</p></body></html>',
    'Text/one two.xhtml':body, ...extra
  });
}

test('EPUB follows spine, keeps plain text and scene breaks, never loads or executes content', async ({page}) => {
  const requests = [];
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort(); });
  const sample = fixture(`<?xml-stylesheet type="text/css" href="https://example.invalid/x.css"?>
    <!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head>
    <style>@import url(https://example.invalid/style.css);</style></head><body>
    <script>window.fromBook = true</script><img src="https://example.invalid/i.png"/>
    <iframe src="https://example.invalid/f"/><h1><span>第1章</span> 水</h1>
    <p>甲<em>乙</em>&hellip;</p><p hidden="">隐藏</p><hr/><p>丙<br/>丁</p>
    <h2>第二章 山</h2><div>&lt;script&gt;&amp;</div></body></html>`);
  expect(await read(page, [['test.epub', sample]])).toEqual({title:'短篇',author:'乙',chapters:[
    {title:'第1章 水',blocks:['甲乙…','***','丙','丁']},
    {title:'第二章 山',blocks:['<script>&']},
    {title:'结束',blocks:['晚安。']}
  ]});
  expect(await page.evaluate(() => window.fromBook)).toBeUndefined();
  expect(requests).toEqual([]);
});

test('localized errors for empty, invalid, encrypted and oversized contents and recovery', async ({page}) => {
  for (const entries of [[], [['bad.pdf','hello']], [['bad.md','# 标题\n***']], [['bad.txt','\0binary']],
      [['bad.txt','文字'],['bad.epub','x']], [['bad.epub','xxx']], [['bad.epub',fixture('<foo>')]],
      [['bad.epub',fixture('<!DOCTYPE foo [<!ENTITY bar "bad">]><foo/>')]],
      [['bad.epub',fixture('<html/>',{'META-INF/encryption.xml':'<encryption><CipherReference URI="Text/one%20two.xhtml"/></encryption>'})]]]) {
    await expect(read(page, entries)).rejects.toThrow(/[\u4e00-\u9fff]/);
  }
  const data = fixture('<html><body><p>' + 'a'.repeat(1000000) + '</p></body></html>');
  const header = data.lastIndexOf(Buffer.from('504b0102', 'hex'));
  data.writeUInt32LE(13 * 1024 * 1024, header + 24);
  await expect(read(page, [['test.epub', data]])).rejects.toThrow(/12 MB/);
  data.writeUInt32LE(32, header + 24);
  await expect(read(page, [['test.epub', data]])).rejects.toThrow(/损坏/);
  const corrupt = fixture('<html><body><p>test</p></body></html>');
  corrupt[corrupt.indexOf(Buffer.from('短篇')) + 2] ^= 1;
  await expect(read(page, [['broken.epub', corrupt]])).rejects.toThrow(/损坏/);
  expect((await read(page, [['恢复.txt','测试正文。']])).chapters[0].blocks).toEqual(['测试正文。']);
});
