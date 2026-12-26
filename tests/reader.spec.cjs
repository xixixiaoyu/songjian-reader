const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const reader = pathToFileURL(path.resolve(__dirname, '../songjian.html')).href;

async function importBook(page, file, summary) {
  await page.goto(reader);
  await page.locator('#library').click();
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入本地书籍' }).click();
  await (await picker).setFiles(file);
  await expect(page.locator('#modal')).toContainText(summary);
  await page.locator('#modal').getByRole('button', { name: '开始阅读' }).click();
  await expect(page.locator('#modal')).toBeHidden();
}

test('TXT 多章导入、双页翻屏、单页续读和滚动模式', async ({ page }) => {
  const chapter = heading => heading + '\n' + '沿着石阶向山顶走去。\n'.repeat(80);
  const text = ['《山行》', chapter('第一章 出发'), chapter('第二章 登顶')].join('\n');
  await importBook(page, { name: 'walk.txt', mimeType: 'text/plain', buffer: Buffer.from(text) }, '2 章');
  await expect(page.locator('#flow h1')).toHaveText(['出发', '登顶']);
  await expect(page.locator('#pn1')).toHaveText('2');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#pn0')).toHaveText('3');

  await page.keyboard.press('1');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page).toHaveTitle(/第二章 登顶/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('b');
  const position = await page.locator('#pages').innerText();
  await page.reload();
  await expect(page.locator('#bookName')).toHaveText('山行');
  await expect(page.locator('[data-mode="single"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#pages')).toHaveText(position);
  await expect(page.locator('#m0')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('3');
  await expect(page.locator('#pages')).toHaveText('第 2 / 2 章');
});

test('离线 PDF 双页显示、跨页搜索和缩放', async ({ page, context }) => {
  // Chromium 在内存中打印三页，避免依赖外部 PDF 或本机文件。
  const source = await context.newPage();
  await source.setContent('<style>p + p { break-before: page }</style><p>Oak</p><p>Pine</p><p>Maple</p>');
  const buffer = await source.pdf({ format: 'A4' });
  await source.close();
  await importBook(page, { name: 'trees.pdf', mimeType: 'application/pdf', buffer }, '3 页 PDF');
  await expect(page.locator('#pages')).toHaveText('1–2 / 3 页');
  await expect(page.locator('#pdfView canvas')).toHaveCount(2);
  await page.locator('#find').click();
  await page.locator('#side input').fill('Maple');
  await page.locator('#side .hit').filter({ hasText: 'Maple' }).click();
  await expect(page.locator('#pages')).toHaveText('3 / 3 页');
  const last = page.locator('.pdfpage[data-index="2"]');
  await expect(last.locator('.textLayer')).toContainText('Maple');
  const width = () => last.locator('canvas').evaluate(canvas => canvas.getBoundingClientRect().width);
  const initial = await width();
  expect(initial).toBeGreaterThan(0);
  await page.locator('#zoomIn').click();
  await expect(page.locator('#zoomInfo')).toHaveText('120%');
  await expect.poll(width).toBeGreaterThan(initial * 1.18);
});

test('中文段尾重排保留原文和选择位置，不让单字与句号独占末行', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1050 });
  const lines = Array.from({ length: 12 }, (_, i) => '春夏秋冬'.repeat(10).slice(0, 25 + i) + '。');
  const text = ['第一章 四季', ...lines].join('\n\n');
  await importBook(page, { name: 'seasons.txt', mimeType: 'text/plain', buffer: Buffer.from(text) }, '1 章');
  const paragraphs = page.locator('#flow p');
  for (const mode of ['2', '1', '3', '2']) {
    await page.keyboard.press(mode);
    await expect(paragraphs).toHaveText(lines);
    const split = await paragraphs.evaluateAll(nodes => nodes.filter(p => {
      const range = document.createRange();
      const node = p.firstChild;
      range.setStart(node, node.length - 3);
      range.setEnd(node, node.length);
      const rects = range.getClientRects();
      return Math.abs(rects[0].top - rects[rects.length - 1].top) > 10;
    }).map(p => p.textContent));
    expect(split).toEqual([]);
  }
});
