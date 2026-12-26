const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const reader = pathToFileURL(path.resolve(__dirname, '../songjian.html')).href;
test.use({ viewport: { width: 1920, height: 1050 } });

test('宽屏默认双页和 1.8 倍行距，升级后保留自定义行距', async ({ page }) => {
  await page.goto(reader);
  await expect(page.locator('[data-mode="double"]')).toHaveAttribute('aria-pressed', 'true');
  const leading = () => page.locator('#flow p').first().evaluate(p => {
    const css = getComputedStyle(p);
    return parseFloat(css.lineHeight) / parseFloat(css.fontSize);
  });
  expect(await leading()).toBeCloseTo(1.8);
  await page.evaluate(() => localStorage.setItem('songjian.2.prefs', JSON.stringify({ leading: 1.94, theme: 'green' })));
  await page.reload();
  expect(await leading()).toBeCloseTo(1.8);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'green');
  await page.evaluate(() => localStorage.setItem('songjian.2.prefs', JSON.stringify({ leading: 2.04 })));
  await page.reload();
  expect(await leading()).toBeCloseTo(2.04);
});

test('工具栏静置收起，操作面板和划选时保持可见', async ({ page }) => {
  await page.clock.install();
  await page.goto(reader);
  const top = page.locator('#top');
  const bottom = page.locator('#bottom');
  const idle = () => page.clock.fastForward(4600);
  await expect(top).toHaveCSS('opacity', '1');
  await idle();
  await expect(top).toHaveCSS('opacity', '0');
  await expect(bottom).toHaveCSS('opacity', '0');
  await page.keyboard.press('ArrowRight');
  await expect(top).toHaveCSS('opacity', '0');
  await page.keyboard.press('ArrowLeft');
  await page.mouse.move(760, 500);
  await expect(top).toHaveCSS('opacity', '1');

  await page.keyboard.press('a');
  await expect(page.locator('#side')).toBeVisible();
  await idle();
  await expect(top).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(page.locator('#side')).toBeHidden();
  await idle();
  await expect(top).toHaveCSS('opacity', '0');

  await page.mouse.move(680, 410);
  await page.locator('#flow p').first().evaluate(p => getSelection().selectAllChildren(p));
  await expect(page.locator('#tools')).toBeVisible();
  await idle();
  await expect(bottom).toHaveCSS('opacity', '1');
});

test('翻页过渡只作用于当前视口，关闭动画和自动隐藏后重载仍然生效', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(reader);
  // Inspect the just-started animation in the same event loop turn.
  const next = () => page.evaluate(() => {
    document.querySelector('#next').click();
    return document.querySelector('#window').getAnimations().map(a => a.effect.getTiming().duration);
  });
  const durations = await next();
  expect(durations).toHaveLength(1);
  expect(durations[0]).toBeGreaterThan(0);
  expect(durations[0]).toBeLessThan(250);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('a');
  await page.getByRole('checkbox', { name: '翻页动画' }).uncheck();
  await page.getByRole('checkbox', { name: '阅读时自动隐藏工具栏' }).uncheck();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.clock.fastForward(5000);
  await expect(page.locator('#top')).toHaveCSS('opacity', '1');
  expect(await next()).toEqual([]);
  await expect(page.locator('#pages')).toHaveText(/^3–4 \//);
});

test('连续按键前后翻屏不跳页，减少动态效果时关闭翻页动画', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(reader);
  const pages = page.locator('#pages');
  await expect(pages).toHaveText(/^1–2 \//);
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(key);
  await expect(pages).toHaveText(/^3–4 \//);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('ArrowLeft');
  await expect(pages).toHaveText(/^1–2 \//);
  const running = await page.locator('#window').evaluate(win =>
    win.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')
  );
  expect(running).toBe(false);
});
