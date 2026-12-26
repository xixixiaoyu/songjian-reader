# 松间 Songjian

一个可以离线使用的中文阅读器。电脑上默认双页翻阅，窗口窄于 960 像素时自动切到单页。也可以切换为连续滚动。

**[打开单文件版 songjian.html](./songjian.html)**，在 GitHub 文件页点右上角的下载图标（Download raw file）。下载后用新版 Chrome 打开，把书拖进阅读窗口即可。无需安装软件或启动服务器。

![松间在电脑上的双页阅读界面](docs/reader.png)

## 可以读什么

| 格式 | 阅读方式 |
| --- | --- |
| TXT、Markdown | 支持 UTF-8、GB18030，按章节重排。多选文本文件可按文件名顺序合并成书。 |
| EPUB | 从未加密的 EPUB 提取正文。以文字阅读为主，原书插图和复杂排版不会保留。 |
| PDF | 保留原始页面，支持缩放、目录、跳页和打开密码。文字层可用于搜索、划线和批注。纯扫描页可加书签、写整页笔记，未内置 OCR。 |

## 阅读与备份

- 按左右方向键翻屏，按住 Shift 再按左右键切换章节或逐页定位 PDF。按 1、2、3 切换单页、双页和滚动。
- 按 A 调整排版，D 切换深浅色，F 进入全屏。按 C 打开目录，按 / 搜索，按 ? 查看快捷键。
- 选中文字即可划线和批注，点页角添加书签。按 N 打开「笔记」，可按书导出或恢复阅读记录。
- 连载书更新时，在「书架」中找到对应书籍，点「更新文件」即可沿用记录。正文或 PDF 页码大幅改动后，请核对笔记位置。

书籍副本、进度和笔记保存在当前浏览器本地，不上传文件。移动 HTML、切换浏览器、清理网站数据或使用无痕模式都可能影响续读。建议先导出记录，保留原书。备份包含进度、摘录和笔记，恢复时需打开同名书籍。

## 从源码构建

构建需要 Node.js 22.13 或以上版本、npm 和 Python 3。以下命令在仓库根目录运行。

```sh
npm ci --omit=optional --ignore-scripts
npm run build
```

构建会把界面、使用指南和 PDF 渲染资源写入一个独立的 `songjian.html`。模板 `shell.html` 不能直接作为阅读器使用。

### 打包自己的书稿

先完成一次构建。再将每章保存为一个 UTF-8 编码的 Markdown 文件，放入 `books/my-book`。按文件名中的数字排序，首行使用一级或二级标题，段落之间空一行。单独一行 `***` 表示分场。可参照 [guide](./guide/) 中的示例。

```sh
python3 publish.py --source books/my-book --out local/my-book.html --title 我的书 --id my-book
```

加上 `--watch` 可在前台跟踪章节变化。更新后刷新页面，按 Control + C 停止跟踪。续更时保留书籍标识和输出路径。生成的 HTML **包含完整书稿**，请将私人文件放在已忽略的 `books/` 和 `local/` 目录中。

### 测试

```sh
npx playwright install chromium
npm test
```

测试覆盖章节打包与追更、文本编码和排序、EPUB 导入、断点续读、PDF 搜索与缩放。浏览器测试使用离线的 Chromium 上下文，可通过环境变量 `CHROMIUM_PATH` 指向本机的 Chromium 可执行文件。

## PDF 组件

使用 [Mozilla PDF.js](https://github.com/mozilla/pdf.js)（Apache-2.0）。离线适配和打包逻辑在 [pdfcore](./pdfcore/) 中。构建产物保留了 PDF.js、字体、解码组件及 core-js 的许可声明。
