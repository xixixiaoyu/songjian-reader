const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function read(page, text) {
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await expect(page.locator('html')).not.toHaveClass(/starting/);
  await page.setInputFiles('#files', {name:'远行.txt', mimeType:'text/plain', buffer: Buffer.from(text)});
  await page.locator('#modal').getByRole('button',{ name:'开始阅读' }).click();
  await expect(page.locator('#modal')).toBeHidden();
}

test('长目录可浏览全部章节，支持全角输入、键盘选章和定位当前章', async ({page}) => {
  const text=Array.from({length:520}, (_,i)=>'第 '+(i+1)+' 章　山路\n一缕暖阳，一片青山。').join('\n\n');
  await read(page,text);
  await page.keyboard.press('c');
  const input=page.locator('#side input'),rows=page.locator('.tocRow');
  const groups=page.getByRole('combobox',{name:'目录范围'});
  await groups.selectOption({index:1});
  await expect(rows.last()).toContainText('520 章');
  await input.fill('第５１９章');
  await expect(rows).toHaveCount(1);
  await input.press('Enter');
  await expect(page).toHaveTitle(/^第 519 章/);
  await page.keyboard.press('c');
  await groups.selectOption({index:0});
  await page.getByRole('button',{name:'当前章'}).click();
  await expect(page.locator('.tocRow[aria-current=true]')).toContainText('519 章');
  await expect(page.locator('.tocRow[aria-current=true]')).toBeInViewport();
  await expect(input).toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveTitle(/^第 520 章/);
});

test('分卷从印刷章号跳转，窄屏筛选标题和空结果可恢复', async ({page}) => {
  await page.setViewportSize({width:320,height:540});
  await read(page,'第 56 章　春　风\n风吹。\n第 57 章 夏雨\n雨过。');
  await page.keyboard.press('c');
  const input=page.locator('#side input'),rows=page.locator('.tocRow');
  await input.fill('春风');
  await expect(rows).toHaveCount(1);
  await input.fill('99');
  await expect(page.locator('#side')).toContainText('没有匹配');
  await input.fill('57');
  await input.press('Enter');
  await expect(page).toHaveTitle(/^第 57 章/);
  await page.keyboard.press('c');
  await expect(page.locator('.tocRow[aria-current=true]')).toBeInViewport();
  expect(await page.locator('#sideBody').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
});

test('单章超过 250 处匹配时可继续搜索，切组、重新输入和定位不串位', async ({page}) => {
  await read(page,'第 1 章　春\n'+'青山'.repeat(250)+'青山尽处。\n第 2 章　夏\n青山不改。');
  await page.keyboard.press('/');
  const input=page.locator('#side input'),results=page.locator('#side .hit');
  await input.fill('青山');
  await page.getByRole('button',{name:'下一组'}).click();
  await expect(results).toHaveCount(2);
  await expect(results.first()).toContainText('尽处');
  await expect(results.last()).toContainText('不改');
  await page.getByRole('button',{name:'上一组'}).click();
  await expect(results).toHaveCount(250);
  await input.fill('找不到的词');
  await expect(results).toHaveCount(0);
  await input.fill('不改');
  await input.press('Enter');
  await expect(page).toHaveTitle(/^第 2 章/);
});

test('长 PDF 的第 501 页可从目录打开，全角页码直接跳转', async ({page, context}) => {
  const source=await context.newPage();
  await source.setContent('<style>p+p{break-before:page}</style>'+Array.from({length:501},(_,i)=>'<p>page'+(i+1)+'</p>').join(''));
  const buffer=await source.pdf({format:'A5'});
  await source.close();
  await page.goto(pathToFileURL(path.resolve(__dirname, '../songjian.html')).href);
  await expect(page.locator('html')).not.toHaveClass(/starting/);
  await page.setInputFiles('#files',{name:'pages.pdf',mimeType:'application/pdf',buffer});
  await page.locator('#modal').getByRole('button',{name:'开始阅读'}).click();
  await expect(page.locator('#pdfView .textLayer')).toHaveText(['page1','page2']);
  await page.keyboard.press('c');
  await page.getByRole('combobox',{name:'目录范围'}).selectOption({index:1});
  await page.locator('.tocRow').getByText('第 501 页').click();
  await expect(page.locator('#pdfView .textLayer')).toHaveText(['page501']);
  await page.keyboard.press('c');
  const input=page.locator('#side input');
  await input.fill('第 １２３ 页');
  await input.press('Enter');
  await expect(page.locator('#pdfView .textLayer')).toHaveText(['page123','page124']);
});
