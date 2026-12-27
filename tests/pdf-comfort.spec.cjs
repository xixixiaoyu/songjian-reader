const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function openPdf(page, prepare, init) {
  const source = await page.context().newPage();
  await source.setContent('<style>@page { margin:0; size:500px 700px } body{margin:0} p+p{break-before:page}</style>' +
    ['Larch', 'Cedar', 'Spruce', 'Pine'].map(s => '<p>' + s + '</p>').join(''));
  const buffer = await source.pdf({ preferCSSPageSize: true });
  await source.close();
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  if (prepare) await page.evaluate(prepare, init);
  await page.setInputFiles('#files', { name: 'trees.pdf', mimeType: 'application/pdf', buffer });
  await page.locator('#modal').getByRole('button', { name: '开始阅读' }).click();
}

test('双页放大保留画面中心，上下键读完页内内容才翻页，左右键直接翻屏', async ({ page }) => {
  await openPdf(page);
  const layers = page.locator('#pdfView .textLayer');
  const win = page.locator('#window');
  const centerError = () => win.evaluate(w => Math.max(
    Math.abs(w.scrollLeft * 2 + w.clientWidth - w.scrollWidth),
    Math.abs(w.scrollTop * 2 + w.clientHeight - w.scrollHeight)
  ));
  const bottom = () => win.evaluate(w => w.scrollHeight - w.clientHeight - w.scrollTop);
  await expect(layers).toHaveText(['Larch','Cedar']);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect(page.locator('#zoomInfo')).toHaveText('140%');
  await expect.poll(() => win.evaluate(w => w.scrollWidth > w.clientWidth + 40 && w.scrollHeight > w.clientHeight + 100)).toBe(true);
  await expect.poll(centerError).toBeLessThan(4);
  await page.keyboard.press('PageDown');
  await expect.poll(bottom).toBeLessThan(2);
  await expect(layers).toHaveText(['Larch','Cedar']);
  await page.keyboard.press('ArrowDown');
  await expect(layers).toHaveText(['Spruce','Pine']);
  await page.keyboard.press('PageUp');
  await expect(layers).toHaveText(['Larch','Cedar']);
  await expect.poll(bottom).toBeLessThan(2);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => win.evaluate(w => w.scrollTop)).toBeLessThan(2);
  await page.keyboard.press('ArrowRight');
  await expect(layers).toHaveText(['Spruce','Pine']);
});

test('单张 PDF 暂时绘制失败时，可在原页重试并复用另一页', async ({ page }) => {
  await openPdf(page, () => {
    const open = window.openPdf;
    window.openPdf = async (...args) => {
      const doc = await open(...args), paint = doc.paint;
      let fail = true;
      doc.paint = async (i, ...params) => {
        if (i === 1 && fail) { fail = false; throw new Error('暂时无法渲染'); }
        return paint(i, ...params);
      };
      return doc;
    };
  });
  const failed = page.locator('.pdfpage.failed');
  await expect(failed).toContainText('暂时无法渲染');
  const left = await page.locator('#pdfView canvas').elementHandle();
  const retry = failed.getByRole('button', {name:'重新加载'});
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.locator('#pdfView .textLayer')).toHaveText(['Larch','Cedar']);
  expect(await left.evaluate(c => c === document.querySelector('#pdfView canvas'))).toBe(true);
  await expect(failed).toHaveCount(0);
});

// Hold one page's dimensions until it has been scrolled into view.
function delayLandscape(index) {
  const open = window.openPdf;
  window.openPdf = async (...args) => {
    const doc = await open(...args), size = doc.size;
    const gate = new Promise(resolve => {window.finishMeasure = resolve});
    doc.size = async (i, options) => {
      const box = await size(i, options);
      if (i !== index || !document.querySelector('#pdfView.stacked')) return box;
      await gate;
      return {width:box.height, height:box.width};
    };
    return doc;
  };
}

test('连续滚动时上一页迟到的横版尺寸不应带走当前行，缩放和刷新保留页内位置', async ({ page }) => {
  await openPdf(page, delayLandscape, 1);
  const target = page.locator('.pdfpage[data-index="2"]');
  const spot = () => target.evaluate(s => {
    const w=document.querySelector('#window');
    return (w.scrollTop + w.clientHeight / 2 - s.offsetTop) / s.offsetHeight;
  });
  await expect(page.locator('#pdfView .textLayer')).toHaveCount(2);
  await page.keyboard.press('3');
  await expect(page.locator('#pdfView.stacked .pdfpage')).toHaveCount(4);
  await target.evaluate(s => { document.querySelector('#window').scrollTop=s.offsetTop+120; });
  await expect(target.locator('.textLayer')).toHaveText('Spruce');
  await expect(page.locator('#pages')).toHaveText('3 / 4 页');
  const before = await spot();
  await page.evaluate(() => finishMeasure());
  const previous = page.locator('.pdfpage[data-index="1"]');
  await expect.poll(() => previous.evaluate(s => s.offsetWidth > s.offsetHeight)).toBe(true);
  await expect.poll(async () => Math.abs((await spot())-before)).toBeLessThan(.005);
  await page.keyboard.press('+');
  await expect(page.locator('#zoomInfo')).toHaveText('120%');
  await expect.poll(() => target.evaluate(s => s.offsetWidth > document.querySelector('#window').clientWidth)).toBe(true);
  await expect.poll(async () => Math.abs((await spot())-before)).toBeLessThan(.005);
  await page.reload();
  await expect(target.locator('.textLayer')).toHaveText('Spruce');
  await expect.poll(async () => Math.abs((await spot())-before)).toBeLessThan(.005);
});

test('跳到未测量的页面时，真实高度返回后仍停在原来的页内比例', async ({ page }) => {
  await openPdf(page, delayLandscape, 2);
  await expect(page.locator('#pdfView .textLayer')).toHaveCount(2);
  await page.keyboard.press('3');
  const target = page.locator('#pdfView.stacked .pdfpage[data-index="2"]');
  await expect(target).toBeAttached();
  await target.evaluate(s => { document.querySelector('#window').scrollTop=s.offsetTop+s.offsetHeight*.4; });
  await expect(page.locator('#pages')).toHaveText('3 / 4 页');
  await page.evaluate(() => finishMeasure());
  await expect(target.locator('.textLayer')).toHaveText('Spruce');
  await expect.poll(() => target.evaluate(s =>
    Math.abs((document.querySelector('#window').scrollTop - s.offsetTop) / s.offsetHeight - .4)
  )).toBeLessThan(.005);
});
