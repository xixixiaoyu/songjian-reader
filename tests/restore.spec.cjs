const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const reader = pathToFileURL(path.resolve(__dirname, '../songjian.html')).href;

async function start(page, file) {
  await page.goto(reader);
  const first = page.locator('#flow p').first();
  await expect(first).toBeVisible();
  const embedded = { title: await page.locator('#bookName').innerText(), text: await first.innerText() };
  await page.setInputFiles('#files', file);
  await page.getByRole('button', { name: '开始阅读' }).click();
  return embedded;
}

async function slowRestore(page, embedded, refreshes) {
  const last = () => page.evaluate(() => localStorage.getItem('songjian.2.last'));
  const saved = await last();
  expect(saved).toBeTruthy();
  await page.addInitScript(({ title, text }) => {
    // Hold the real database open notification until the test allows it through.
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const req = open.apply(this, args);
      req.addEventListener('success', event => {
        event.stopImmediatePropagation();
        window.readyToResume = () => req.dispatchEvent(new Event('success'));
      }, { once: true });
      return req;
    };
    window.mountedGuide = false;
    new MutationObserver(() => {
      if (document.querySelector('#bookName')?.textContent === title ||
          document.querySelector('#flow p')?.textContent === text) window.mountedGuide = true;
    }).observe(document, { childList: true, subtree: true });
  }, embedded);
  for (let i = 0; i < refreshes; i++) {
    await page.reload();
    await page.waitForFunction(() => !!window.readyToResume);
    expect(await page.evaluate(() => window.mountedGuide)).toBe(false);
    expect(await last()).toBe(saved);
  }
  await page.evaluate(() => window.readyToResume());
}

test('慢速书架恢复期间再次刷新，直接回到 PDF 上次阅读的两页', async ({ page, context }) => {
  const source = await context.newPage();
  await source.setContent('<style>p+p{break-before:page}</style><p>One</p><p>Two</p><p>Three</p><p>Four</p>');
  const buffer = await source.pdf({ format: 'A4' });
  await source.close();
  const embedded = await start(page, { name: 'numbers.pdf', mimeType: 'application/pdf', buffer });
  const visible = page.locator('#pdfView .textLayer');
  await expect(visible).toHaveText(['One', 'Two']);
  await page.keyboard.press('ArrowRight');
  await expect(visible).toHaveText(['Three', 'Four']);
  await slowRestore(page, embedded, 2);
  await expect(visible).toHaveText(['Three', 'Four']);
  await expect(page.locator('#pages')).toHaveText('3–4 / 4 页');
  expect(await page.evaluate(() => window.mountedGuide)).toBe(false);
});

test('首次打开显示随附书，导入 TXT 后刷新不再短暂显示随附书', async ({ page }) => {
  const buffer = Buffer.from('《湖畔》\n第一章 晨风\n小船穿过晨雾。');
  const embedded = await start(page, { name: 'lake.txt', mimeType: 'text/plain', buffer });
  await expect(page.locator('#bookName')).toHaveText('湖畔');
  await slowRestore(page, embedded, 1);
  await expect(page.locator('#flow p').first()).toHaveText('小船穿过晨雾。');
  expect(await page.evaluate(() => window.mountedGuide)).toBe(false);
});

test('目标书籍暂时不可用时，保留续读记录，允许重试或返回书架', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('songjian.2.last', JSON.stringify('missing-book'));
    localStorage.setItem('songjian.2.prefs', JSON.stringify({ theme: 'night' }));
  });
  await page.goto(reader);
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await expect(page.locator('#flow p')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('songjian.2.last')))).toBe('missing-book');
  await page.getByRole('button', { name: '打开书架' }).click();
  await expect(page.getByRole('dialog', { name: '我的书架' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#flow p').first()).toBeVisible();
});
