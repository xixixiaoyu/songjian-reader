const {test,expect}=require('@playwright/test');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const reader=pathToFileURL(path.resolve(__dirname,'../songjian.html')).href;
const fixture=(title,extra='')=>({
  name:'book.txt',mimeType:'text/plain',
  buffer:Buffer.from('《'+title+'》\n作者：秋山\n第一章 早春\n'+'门外的燕子归来。\n'.repeat(50)+
    '第二章 山月\n'+'松下泉水流过。\n'.repeat(60)+extra)
});
async function add(page,file){
  await page.setInputFiles('#files',file);
  await page.locator('#modal').getByRole('button',{name:'开始阅读'}).click();
  await expect(page.locator('#modal')).toBeHidden();
}
const shelf=page=>page.locator('#side .lib');
const dialog=page=>page.locator('#modal');
const action=(page,name)=>dialog(page).getByRole('button',{name,exact:true});
const errors=[];
test.beforeEach(async ({page})=>{
  errors.length=0;
  page.on('pageerror', e=>errors.push(e.message));
  await page.goto(reader);
  await expect(page.locator('#home')).toBeVisible();
});
test.afterEach(()=>expect(errors).toEqual([]));

test('纯净首页支持键盘、空书架和异常文件恢复，删除最后一本后仍可阅读新书',async({page})=>{
  for (const key of ['b','ArrowLeft','ArrowDown','End','c','n','/','+']) await page.keyboard.press(key);
  await page.mouse.wheel(0,100);
  await expect(page.locator('#flow')).toBeHidden();
  await expect(page.locator('#bookName')).toHaveText('');
  await page.keyboard.press('l');
  await expect(shelf(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  const pick=page.waitForEvent('filechooser');
  await page.locator('#homeImport').click();
  await (await pick).setFiles({name:'bad.epub',mimeType:'application/epub+zip',buffer:Buffer.from('broken')});
  await expect(dialog(page)).toContainText('无法导入');
  await action(page,'知道了').click();
  await add(page,fixture('一'));
  await page.keyboard.press('b');
  await page.keyboard.press('l');
  await shelf(page).getByText('移出书架').click();
  await expect(dialog(page)).toContainText('1 条');
  await action(page,'取消').click();
  await expect(shelf(page)).toHaveCount(1);
  await shelf(page).getByText('移出书架').click();
  await action(page,'移出').click();
  await expect(page.locator('#homeIntro')).toBeVisible();
  await page.reload();
  await expect(page.locator('#homeIntro')).toBeVisible();
  await expect(page.locator('#resume')).toBeHidden();
  await add(page,fixture('二'));
  await expect(page.locator('#bookName')).toHaveText('二');
});
test('旧预装书退场不删除记录，搜索、同名更新、书签及移出当前书后的切换',async({page})=>{
  await add(page,fixture('原野'));
  await add(page,fixture('秋山小记'));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('b');
  // Seed the old last-opened ID *after* the outgoing page's final save.
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('seeded'))return;
    sessionStorage.setItem('seeded','yes');
    localStorage.setItem('songjian.2.marks.songjian-guide-v1','[{"note":"旧笔记"}]');
    localStorage.setItem('songjian.2.last','"songjian-guide-v1"');
  });
  await page.reload();
  await expect(page.locator('#homeBooks .lib')).toHaveCount(2);
  expect(await page.evaluate(()=>localStorage.getItem('songjian.2.marks.songjian-guide-v1'))).toContain('旧笔记');
  await page.locator('#homeBooks .lib').filter({hasText:'秋山小记'}).locator('.hit').click();
  await expect(page).toHaveTitle(/第二章 山月/);
  await page.keyboard.press('l');
  await expect(shelf(page).first()).toContainText('秋山小记');
  const query=page.locator('#side input[type=search]');
  await query.fill('不存在');
  await expect(shelf(page)).toHaveCount(0);
  await query.fill('原野');
  await expect(shelf(page)).toHaveCount(1);
  await query.fill('秋山');
  await expect(shelf(page)).toHaveCount(2);
  await page.setInputFiles('#files',fixture('秋山小记','第三章 林间\n泉声。'));
  await expect(dialog(page)).toContainText('书架已有同名书');
  await expect(dialog(page)).toContainText('2 章 → 3 章');
  await action(page,'更新并阅读').click();
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await expect(page).toHaveTitle(/第二章 山月/);
  await expect(page.locator('#m0')).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('l');
  await expect(shelf(page)).toHaveCount(2);
  await expect(shelf(page).first()).toContainText('3 章');
  await shelf(page).first().getByText('移出书架').click();
  await action(page,'移出').click();
  await expect(page.locator('#homeBooks .lib')).toHaveCount(1);
  await page.locator('#homeBooks .lib .hit').click();
  await expect(page.locator('#bookName')).toHaveText('原野');
});
test('目录、搜索及进度条跳转支持回到原处，换书后不能串书',async({page})=>{
  await add(page,fixture('一'));
  await page.keyboard.press('ArrowRight');
  const current=await page.locator('#pages').innerText();
  await page.keyboard.press('c');
  await page.locator('.tocRow').last().click();
  await expect(page).toHaveTitle(/第二章/);
  await page.keyboard.press('/');
  await page.locator('#side input').fill('燕子');
  await page.locator('#side .hit').first().click();
  await expect(page).toHaveTitle(/第一章/);
  await page.keyboard.press('r');
  await expect(page).toHaveTitle(/第二章/);
  await page.locator('#returnSpot').click();
  await expect(page.locator('#pages')).toHaveText(current);
  await expect(page.locator('#returnSpot')).toBeHidden();
  await page.locator('#seek').press('End');
  await expect(page.locator('#returnSpot')).toBeVisible();
  await page.keyboard.press('r');
  await expect(page.locator('#pages')).toHaveText(current);
  await page.keyboard.press('End');
  await add(page,fixture('二'));
  await expect(page.locator('#returnSpot')).toBeHidden();
});
test('存储失败时临时阅读不覆盖原续读，错误的更新文件保留原书',async({page})=>{
  await add(page,fixture('湖水'));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('l');
  const choose=page.waitForEvent('filechooser');
  await shelf(page).getByText('更新文件').click();
  await (await choose).setFiles({name:'empty.txt',mimeType:'text/plain',buffer:Buffer.from('')});
  await expect(dialog(page)).toContainText('无法导入');
  await action(page,'知道了').click();
  await page.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw new DOMException('Full','QuotaExceededError')}});
  await page.setInputFiles('#files',fixture('湖水','第三章 夜\n有雨。'));
  await action(page,'更新并阅读').click();
  await expect(dialog(page)).toContainText('未更新');
  await action(page,'知道了').click();
  await add(page,fixture('临时书'));
  await expect(page.locator('#toast')).toContainText('临时');
  await page.reload();
  await expect(page).toHaveTitle(/第二章 山月 · 湖水/);
  await page.keyboard.press('l');
  await expect(shelf(page)).toHaveCount(1);
  await expect(shelf(page)).toContainText('2 章');
});
test('更新时第二个对象存储写入失败，也要完整保留原来的正文',async({page})=>{
  await add(page,fixture('小窗'));
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='meta')throw new DOMException('cannot clone','DataCloneError');
      return put.apply(this,args);
    };
  });
  await page.setInputFiles('#files',fixture('小窗','第三章 雪\n霜花。'));
  await action(page,'更新并阅读').click();
  await expect(dialog(page)).toContainText('未更新');
  await page.reload();
  await expect(page.locator('#bookName')).toHaveText('小窗');
  await page.keyboard.press('c');
  await expect(page.locator('.tocRow')).toHaveCount(2);
});

test('旧版阅读记录可以在移出前导出，重新加入后可恢复书签',async({page})=>{
  await add(page,fixture('路上'));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('b');
  await page.keyboard.press('l');
  await shelf(page).getByText('移出书架').click();
  const download=page.waitForEvent('download');
  await action(page,'先导出阅读记录').click();
  const backup=await (await download).path();
  await action(page,'移出').click();
  await expect(page.locator('#homeIntro')).toBeVisible();
  await add(page,fixture('路上'));
  await expect(page.locator('#m0')).toHaveAttribute('aria-pressed','false');
  await page.keyboard.press('n');
  await page.setInputFiles('#backupFile',backup);
  await expect(page).toHaveTitle(/第二章 山月/);
  await expect(page.locator('#m0')).toHaveAttribute('aria-pressed','true');
});
