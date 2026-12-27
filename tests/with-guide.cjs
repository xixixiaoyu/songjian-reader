// Exercise optional book packaging and upgrades from the bundled guide even
// though the stock HTML now opens to an empty shelf.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
module.exports = function withGuide(test) {
  test.beforeAll(async ({}, info)=>{
    const out=info.outputPath('with-guide.html');
    execFileSync('python3',['-B','publish.py','--source','guide','--out',out,'--title','使用指南','--id','songjian-guide-v1'],{cwd:path.resolve(__dirname,'..')});
    reader=pathToFileURL(out).href;
  });
  let reader;
  return ()=>reader;
};
