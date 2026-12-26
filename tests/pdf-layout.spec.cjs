const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const desktop = { width: 1360, height: 900 };
test.use({ viewport: desktop });

async function openBook(page, landscape) {
  const source = await page.context().newPage();
  const sections = Array.from({ length: 6 }, (_, i) =>
    `<section><h1>Scene0${i + 1}</h1><p>${'The river runs from the mountains to the sea. '.repeat(30)}</p><footer>Arrival at dawn.</footer></section>`
  );
  await source.setContent(`<style>
    @page { margin: 18mm }
    body { margin: 0; font: 12pt/1.45 serif }
    section { display: flex; flex-direction: column; min-height: ${landscape ? 150 : 225}mm }
    footer { margin-top: auto }
    section + section { break-before: page }
    h1 { margin: 0 }
  </style>${sections.join('')}`);
  const buffer = await source.pdf({ format: 'A4', landscape });
  await source.close();

  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await page.setInputFiles('#files', { name: 'river.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: '开始阅读' }).click();
}

async function visiblePages(page, ...numbers) {
  // 检查已显示的内容，避免页码已变但画面仍停在上一屏时误判。
  const layers = page.locator('#pdfView .textLayer:visible');
  await expect(layers).toHaveCount(numbers.length);
  for (const [i, number] of numbers.entries()) {
    await expect(layers.nth(i)).toContainText(`Scene0${number}`);
    await expect(layers.nth(i)).toBeInViewport();
  }
}

async function chooseSmart(page) {
  await page.getByRole('button', { name: '阅读设置' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '智能', exact: true }).click();
  await page.keyboard.press('Escape');
}

test('竖版 PDF 智能双页，窗口变窄后单页续读，恢复宽度后仍在原页', async ({ page }) => {
  await openBook(page, false);
  await visiblePages(page, 1, 2);
  await page.keyboard.press('ArrowRight');
  await visiblePages(page, 3, 4);
  await page.setViewportSize({ width: 740, height: 900 });
  await visiblePages(page, 3);
  await page.keyboard.press('ArrowRight');
  await visiblePages(page, 4);
  await page.setViewportSize(desktop);
  await visiblePages(page, 3, 4);
  await page.locator('#modes [data-mode="single"]').click();
  await visiblePages(page, 4);
  await page.reload();
  await visiblePages(page, 4);
  await chooseSmart(page);
  await visiblePages(page, 3, 4);
});

test('横版 PDF 智能单页，手动双页刷新保留，可从阅读设置恢复智能模式', async ({ page }) => {
  await openBook(page, true);
  await visiblePages(page, 1);
  await page.locator('#modes [data-mode="double"]').click();
  await visiblePages(page, 1, 2);
  await page.keyboard.press('ArrowRight');
  await visiblePages(page, 3, 4);
  await page.reload();
  await visiblePages(page, 3, 4);
  await chooseSmart(page);
  await visiblePages(page, 3);
});

test('裁白边与配色保持文字层对齐，保护贴边文字和图表颜色', async ({ page, context }) => {
  const source = await context.newPage();
  await source.setContent(`<style>
    @page { size: 600px 840px; margin: 0 }
    body { margin:0; font:24px/1.1 sans-serif; color:#184950 }
    section { height:840px; position:relative; break-after:page }
    span { position:absolute; left:120px; top:125px }
    i { position:absolute; left:120px; top:380px; width:360px; height:80px; background:#e44238 }
    .last { top:670px }
    .edge { top:4px; left:4px }
  </style>
  <section><span>RIVER</span><i></i><span class="last">BOAT</span></section>
  <section><span class="edge">CORNER</span><i></i><span class="last">BRIDGE</span></section>`);
  const buffer = await source.pdf({ printBackground: true, preferCSSPageSize: true });
  await source.close();
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await page.setInputFiles('#files', { name: 'margin.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: '开始阅读' }).click();
  // Resolve the active canvas and sample it in one turn, even while a new spread is swapping in.
  const measure = () => page.evaluate(() => {
    const c = document.querySelector('#pdfView canvas');
    const ctx = c.getContext('2d'), box = c.getBoundingClientRect();
    const word = c.parentElement.querySelector('.textLayer span').getBoundingClientRect();
    const sx = c.width / box.width, sy = c.height / box.height;
    const pixels = ctx.getImageData((word.left-box.left)*sx, (word.top-box.top)*sy, word.width*sx, word.height*sy).data;
    const pixel = (x,y) => Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
    const bg = pixel(1,1);
    let contrast = 0;
    for (let k=1; k<pixels.length; k+=4) contrast = Math.max(contrast, Math.abs(pixels[k]-bg[1]));
    return { bg, color:pixel(c.width/2,c.height/2), contrast, size:word.height };
  });
  await expect(page.locator('#pdfView .textLayer')).toHaveCount(2);
  const before = await measure();
  expect(before.bg[0]).toBeGreaterThan(before.bg[2]+15);
  expect(before.contrast).toBeGreaterThan(100);
  const corner = page.locator('#pdfView .textLayer span').filter({ hasText: 'CORNER' });
  await expect(corner).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('d');
  await expect.poll(async () => (await measure()).bg[1]).toBeLessThan(60);
  const night = await measure();
  expect(night.contrast).toBeGreaterThan(100);
  expect(night.color).toEqual([228,66,56]);
  await page.keyboard.press('x');
  await expect.poll(async () => (await measure()).size).toBeLessThan(before.size * .9);
  await page.reload();
  await expect(page.locator('#crop')).toHaveAttribute('aria-pressed','false');
  await page.keyboard.press('a');
  await page.getByRole('button',{name:'原色',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await measure()).bg).toEqual([255,255,255]);
  expect((await measure()).color).toEqual([228,66,56]);
});
