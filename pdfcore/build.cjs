'use strict';
// Rebuild with npm ci --omit=optional --ignore-scripts, then npm run build.
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const here = name => path.join(__dirname, name);
const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
const raw = name => fs.readFileSync(path.join(pdfjs, name));
const source = name => raw(name).toString('utf8');
const local = name => fs.readFileSync(here(name), 'utf8');
const zip = input => gzipSync(input, {level: 9}).toString('base64');
const version = require('pdfjs-dist/package.json').version;

// Only immutable package files are included. No sandbox, QuickJS or viewer UI.
const assets = {};
const licenses = ['LICENSE'];
for (const section of ['cmaps','standard_fonts','iccs','wasm']) {
  for (const name of fs.readdirSync(path.join(pdfjs, section)).sort()) {
    const file = section + '/' + name;
    if (/quickjs/i.test(name)) continue;
    if (name.startsWith('LICENSE')) licenses.push(file);
    else if (/\.(bcmap|ttf|pfb|icc|wasm|js)$/.test(name)) assets[file] = raw(file).toString('base64');
  }
}
const change = 'Modified for offline use: pdf.worker.mjs reads embedded resources and decoder modules only. Source map link omitted.';
const notices = [
  'PDF.js ' + version + ' | Copyright 2024 Mozilla Foundation',
  change,
  ...licenses.map(file => 'pdfjs-dist/' + file + '\n' + source(file)),
  'core-js (included in the PDF.js legacy build)\n' + fs.readFileSync(path.join(path.dirname(require.resolve('core-js/package.json')), 'LICENSE'), 'utf8')
].join('\n\n').split(/\r?\n/).map(line=>('// ' + line).trimEnd()).join('\n');

// PDF.js needs both asynchronous resource loading and synchronous ICC reads
// inside its worker. Replace only those readers and the fallback decoder import.
// Fail closed after a package update that changes one of these call sites.
let worker = source('legacy/build/pdf.worker.mjs');
function patch(pattern, value) {
  if ((worker.match(pattern) || []).length !== 1) throw Error('PDF.js adapter needs review: ' + pattern);
  worker = worker.replace(pattern, () => value);
}
patch(/^async function fetchBinaryData\(url\) \{[\s\S]+?^\}/gm,
  'async function fetchBinaryData(url) {return readerAsset(url);}');
patch(/^function fetchSync\(url\) \{[\s\S]+?^\}/gm,
  'function fetchSync(url) {return readerAsset(url).buffer;}');
patch(/await import\(\s*\/\*webpackIgnore: true\*\/\s*\/\*@vite-ignore\*\/\s*`\$\{WasmImage\.#wasmUrl\}\$\{this\._noWasmFilename\}`\)/g,
  'await readerDecoder(this._noWasmFilename)');
patch(/^\/\/# sourceMappingURL=.*$/gm, '');
const adapter = `// ${change}
const readerAssets = ${JSON.stringify(assets)};
function readerAsset(key) {
  if (!Object.hasOwn(readerAssets, key)) throw Error("PDF.js resource unavailable");
  const data = readerAssets[key];
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  return Uint8Array.from(atob(data), c => c.charCodeAt(0));
}
async function readerDecoder(name) {
  const url = URL.createObjectURL(new Blob([readerAsset('wasm/' + name)], {type:'text/javascript'}));
  try { return await import(url); } finally { URL.revokeObjectURL(url); }
}
`;
const main = source('legacy/build/pdf.min.mjs');
const bundle = notices + '\n' + local('reader.js')
  .replace('@@MAIN@@', zip(main))
  .replace('@@WORKER@@', zip(adapter + worker));
if (/<\/?script|<!--|-->/i.test(bundle)) throw Error('Unsafe inline script token');
const css = source('web/pdf_viewer.css').split('*/', 1)[0] + '*/\n' + local('reader.css');
if (/<\/style/i.test(css)) throw Error('Unsafe inline CSS token');
fs.writeFileSync(here('layer.css'), css);
fs.writeFileSync(here('bundle.js'), bundle);
console.log('PDF.js', version, Object.keys(assets).length, 'offline assets,', Buffer.byteLength(bundle), 'bytes');
