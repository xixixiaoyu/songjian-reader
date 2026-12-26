const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('夜间双页翻阅 PDF 时每帧都是完整的一对页面，快速回翻不会被旧请求覆盖', async ({ page, context }) => {
  const source = await context.newPage();
  const colors = ['red', 'lime', 'blue', 'cyan', 'magenta', 'yellow'];
  await source.setContent('<style>@page { size: 400px 600px; margin: 0 } body { margin: 0 }' +
    'div { height: 600px; break-after: page; print-color-adjust: exact }</style>' +
    colors.map(color => `<div style="background:${color}"></div>`).join(''));
  const buffer = await source.pdf({ preferCSSPageSize: true, printBackground: true });
  await source.close();

  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await page.keyboard.press('d');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await page.evaluate(() => {
    // 让第 4、6 页比左页慢，直至主动放行。即使阅读器提前渲染，测试仍可检查等待期间的每一帧。
    window.waiting = {};
    window.releasePage = {};
    window.finished = {};
    const gates = {};
    for (const i of [3, 5]) gates[i] = new Promise(resolve => { releasePage[i] = resolve; });
    const open = window.openPdf;
    window.openPdf = async (...args) => {
      const doc = await open(...args), paint = doc.paint;
      doc.paint = async (i, ...params) => {
        if (!gates[i]) return paint(i, ...params);
        waiting[i] = true;
        await gates[i];
        try { return await paint(i, ...params); }
        finally { finished[i] = true; }
      };
      return doc;
    };
    // 按实际像素识别页码，白色、透明和未绘制的画布都会被记为无效页。
    window.spread = () => [...document.querySelectorAll('#pdfView canvas')]
      .filter(c => c.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map(c => {
        const [r, g, b, a] = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
        const rgb = 4 * (r > 127) + 2 * (g > 127) + (b > 127);
        return a === 255 ? [4, 2, 1, 3, 5, 6].indexOf(rgb) + 1 : 0;
      }).join('');
  });
  await page.setInputFiles('#files', { name: 'colors.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: '开始阅读' }).click();
  await page.waitForFunction(() => spread() === '12');
  await page.evaluate(() => {
    window.framesSeen = [];
    function sample() {
      const pair = spread();
      if (framesSeen.at(-1) !== pair) framesSeen.push(pair);
      requestAnimationFrame(sample);
    }
    sample();
  });
  const twoFrames = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => waiting[3]);
  await twoFrames();
  expect(await page.evaluate(() => framesSeen)).toEqual(['12']);
  await page.evaluate(() => releasePage[3]());
  await page.waitForFunction(() => framesSeen.at(-1) === '34');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => waiting[5]);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => releasePage[5]());
  await page.waitForFunction(() => finished[5]);
  await twoFrames();
  await expect(page.locator('#pages')).toHaveText('1–2 / 6 页');
  await page.waitForFunction(() => framesSeen.at(-1) === '12');
  const frames = await page.evaluate(() => framesSeen);
  expect(frames).toEqual(['12', '34', '12']);
});

test('单页预绘下一页，回翻复用画布，缩放后按新尺寸绘制', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const source = await context.newPage();
  await source.setContent('<style>p+p { break-before:page }</style><p>Maple</p><p>Birch</p><p>Oak</p>');
  const buffer = await source.pdf({ format: 'A4' });
  await source.close();
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await page.keyboard.press('1');
  await page.evaluate(() => {
    window.painted = [];
    const open = window.openPdf;
    window.openPdf = async (...args) => {
      const doc = await open(...args), paint = doc.paint;
      doc.paint = async (i, ...params) => {
        await paint(i, ...params);
        painted.push(i);
      };
      return doc;
    };
  });
  await page.setInputFiles('#files', { name: 'trees.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: '开始阅读' }).click();
  const view = page.locator('#pdfView');
  await page.waitForFunction(() => painted.includes(1));
  await expect(view.locator('.textLayer')).toHaveText('Maple');
  await expect(view.locator('canvas')).toHaveCount(1);
  const first = await view.locator('canvas').elementHandle();
  const pixels = await first.evaluate(c => c.width);
  await page.keyboard.press('ArrowRight');
  await expect(view.locator('.textLayer')).toHaveText('Birch');
  await page.keyboard.press('ArrowLeft');
  await expect(view.locator('.textLayer')).toHaveText('Maple');
  expect(await first.evaluate(c => c === document.querySelector('#pdfView canvas'))).toBe(true);
  expect(await page.evaluate(() => painted.filter(i => i < 2))).toEqual([0, 1]);
  await page.locator('#zoomIn').click();
  await expect.poll(() => view.locator('canvas').evaluate(c => c.width)).toBeGreaterThan(pixels * 1.18);
  await expect(view.locator('.textLayer')).toHaveText('Maple');
});
