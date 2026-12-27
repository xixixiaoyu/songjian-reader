(() => {
'use strict';
const $=id=>document.getElementById(id), $$=(sel,p=document)=>Array.from(p.querySelectorAll(sel));
function el(tag, cls='', text=null){
 const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node;
}
function icon(name){
 const ns='http://www.w3.org/2000/svg',s=document.createElementNS(ns,'svg'),u=document.createElementNS(ns,'use');
 s.setAttribute('class','ic');s.setAttribute('aria-hidden','true');u.setAttribute('href','#i-'+name);s.append(u);return s;
}
for(const i of $$('i[data-icon]'))i.replaceWith(icon(i.dataset.icon));
function btn(label,act,cls='',glyph){
 const b=el('button',cls,label);if(glyph)b.prepend(icon(glyph));b.onclick=act;return b;
}
function clean(node,...children){node.replaceChildren(...children);return node}
const dom=document.documentElement,body=document.body,flow=$('flow'),paper=$('paper'),win=$('window'),side=$('side'),panel=$('sideBody'),modal=$('modal'),form=$('body2'),tools=$('tools');
const wide=()=>innerWidth>=960;
// The shelf namespace survives upgrades even when an old built-in book is retired.
const payload=JSON.parse($('payload').textContent);
const embedded=payload.chapters?.length?payload:null;
const modes={double:'双页',single:'单页',scroll:'滚动'};
const themes={paper:['米白','#fcf8ed','#333b32'],white:['纯白','#fff','#212935'],green:['松绿','#e3eedc','#243d2e'],night:['夜间','#1b2929','#dde7df']};
const fonts={'宋体':'var(--face)','黑体':'"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif','楷体':'"Kaiti SC","STKaiti","KaiTi",var(--face)','系统':'system-ui,sans-serif'};
const NS='songjian.2.',mem=new Map();
let starting=true,resumeTimer;
function readerReady(){
 if(!starting)return;
 starting=false;clearTimeout(resumeTimer);
 $('resume').hidden=true;
 dom.classList.remove('starting');
 scheduleHide();
 save();
}
function restoreError(error){
 clearTimeout(resumeTimer);
 $('resumeStatus').textContent=error.message||'暂时无法恢复上次阅读的书。';
 $('resume').hidden=false;$('resumeActions').hidden=false;
}
let warned=false,toastTimer,delaySave,resizeTimer,quietTimer,scrollFrame=0,aligned=false,resizing=false;
function toast(message,ms=2100){
 clearTimeout(toastTimer);$('toast').textContent=message;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,ms);
}
function warn(){if(!warned){warned=true;toast('浏览器暂时无法保存本地记录，请在「笔记」中导出备份。',4800)}}
function read(key,fallback){
 if(mem.has(key))return mem.get(key);
 try{const v=JSON.parse(localStorage.getItem(NS+key));return v??fallback}catch{return fallback}
}
function put(key,v){
 mem.set(key,v);try{localStorage.setItem(NS+key,JSON.stringify(v));return true}catch{warn();return false}
}
function forget(key){mem.delete(key);try{localStorage.removeItem(NS+key)}catch{}}
function limit(x,min,max){return Math.max(min,Math.min(max,x))}
const defaults={mode:'double',theme:'paper',face:'宋体',font:0,leading:1.8,padding:0,auto:true,motion:true};
const savedPrefs=read('prefs',{});
const prefs={...defaults,...savedPrefs};
// Older versions saved every default when any preference changed.
if(savedPrefs.motion===undefined&&prefs.leading===1.94)prefs.leading=defaults.leading;
let pdfMode='auto',pdfCrop=true,pendingShape=null;
const pdfModes={auto:'智能',...modes};
const pdfThemes={white:['原色','#fff','#222'],paper:['米黄','#faf4dd','#2a2a24'],green:themes.green,night:themes.night};
let pdf=null,pdfEpoch=0,pdfObserver,pdfSlots=[],pdfTexts=new Map(),pdfZoom=1,pdfRatio=0,pdfLeft=0;
let book,chapters,total,parts,part,first,last,marks=[],pos=0,page=0,colCount=1,pitch=0,scrolling=false;
let pageOffsets=[],nodes=[],heads=[],nodesByChapter=[],tab='',sidebar='',focusRange=null,chosen=null,flashTimer;
const caretSupported=!!(window.CSS?.highlights && window.Highlight);
const newID=()=>crypto.randomUUID?.()||('r'+Date.now()+Math.random().toString(36).slice(2));
function upper(a,val,get=x=>x){
 let l=0,r=a.length;while(l<r){const m=(l+r)>>>1;if(get(a[m])<=val)l=m+1;else r=m}return Math.max(0,l-1)
}
const STRIDE=10000000;
function ciAt(at=pos){if(pdf)return limit(Math.floor(at/STRIDE),0,pdf.count-1);return upper(chapters,at,c=>c.start)}
function partAt(at){return upper(parts,ciAt(at))}
function pct(at){if(pdf)return pdf.count===1?100:Math.round(1000*ciAt(at)/(pdf.count-1))/10;return total<=1?100:Math.floor(1000*at/(total-1))/10}
function excerpt(at,len=38){if(pdf)return (pdfTexts.get(ciAt(at))||'').slice(0,len);const c=chapters[ciAt(at)];return c.text.slice(at-c.start,at-c.start+len)}
function anchored(at){
 const ci=ciAt(at),c=chapters[ci];if(pdf)return {ci,title:c.title,offset:at-c.start,pos:at,ratio:pdfRatio,zoom:pdfZoom,left:pdfLeft,mode:pdfMode,crop:pdfCrop};return {ci,title:c.title,offset:at-c.start,sample:excerpt(at,35),pos:at};
}
function resolve(a){
 if(!a||!Number.isFinite(a.offset))return 0;
 if(pdf)return limit(a.ci,0,pdf.count-1)*STRIDE+a.offset;
 let ci=limit(a.ci||0,0,chapters.length-1);
 if(a.title!==chapters[ci].title){const ix=chapters.findIndex(c=>c.title===a.title);if(ix>=0)ci=ix}
 const c=chapters[ci],near=limit(a.offset,0,c.text.length-1);
 if(a.sample&&!c.text.startsWith(a.sample,near)){
   const i=nearest(c.text,a.sample,near);if(i>=0)return c.start+i;
 }
 return c.start+near;
}
function nearest(text,quote,near){
 const left=text.lastIndexOf(quote,near),right=text.indexOf(quote,near);
 return left<0?right:right<0||near-left<=right-near?left:right;
}
function positionKey(id=book.id){return 'position.'+id}
function markKey(id=book.id){return 'marks.'+id}
function save(){
 clearTimeout(delaySave);if(starting||!book)return;
 if(imported.get(book.id)?.session)return;
 put(positionKey(),{...anchored(pos),percent:atEnd()?100:pct(pos),updated:Date.now()});put('last',book.id)
}
function later(){clearTimeout(delaySave);delaySave=setTimeout(save,150)}
function rememberMarks(){put(markKey(),marks)}
function scheduleHide(){
 clearTimeout(quietTimer);
 if(starting||!book||!prefs.auto||body.classList.contains('quiet')||side.open||modal.open)return;
 quietTimer=setTimeout(()=>{
  if(tools.hidden&&!side.open&&!modal.open&&getSelection().isCollapsed&&
     !document.querySelector('.chrome:is(:active,:focus-visible),.chrome :is(:active,:focus-visible)')){
    body.classList.add('quiet');
  }
 },4000);
}
function wake(){body.classList.remove('quiet');scheduleHide()}
for(const dialog of [side,modal])dialog.addEventListener('close',scheduleHide);
document.addEventListener('focusin',e=>{if(e.target.closest('.chrome'))wake()});
document.addEventListener('focusout',scheduleHide);
document.addEventListener('pointerup',scheduleHide);

// The page position changes immediately. Animate only the visible viewport,
// never slide the entire multi-column book across the screen.
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
let pageMotion,lastTurn=-Infinity;
function stopMotion(){pageMotion?.cancel();pageMotion=null}
reducedMotion.addEventListener('change',stopMotion);
function showTurn(dir){
 if(scrolling||!prefs.motion||reducedMotion.matches||!win.animate)return;
 const now=performance.now(),rapid=now-lastTurn<145;
 lastTurn=now;
 if(rapid)return;
 pageMotion=win.animate([
  {opacity:pdf ? .96 : .7,transform:'translateX('+(dir*(pdf?0:5))+'px)'},
  {opacity:1,transform:'translateX(0)'}
 ],{duration:145,easing:'cubic-bezier(.18,.64,.28,1)'});
}
function updateTheme(){
 dom.dataset.theme=prefs.theme;
 clean($('night'),icon(prefs.theme==='night'?'sun':'moon'));
 $('night').setAttribute('aria-pressed',String(prefs.theme==='night'));
 $('night').title=prefs.theme==='night'?'恢复浅色（D）':'夜间模式（D）';
}
function changeTheme(t){
 if(prefs.theme===t)return;
 prefs.theme=t;updateTheme();put('prefs',prefs);
 if(pdf)layout(pos);
}
function mount(b){
 releasePdf();
 clearTimeout(delaySave);clearTimeout(flashTimer);
 chosen=focusRange=null;book=b;parts=[];total=0;
 let length=0,count=0;
 chapters=b.chapters.map((c,i)=>{
  const start=total, text=c.title+'\n'+c.blocks.join('\n')+'\n';
  if(!i||length+text.length>135000||count+c.blocks.length>5400){parts.push(i);length=count=0}
  length+=text.length;count+=c.blocks.length;total+=text.length;
  return {...c,start,text};
 });
 $('bookName').textContent=b.title;$('bookVol').textContent=b.volume||b.author||'';
 marks=read(markKey(),[]);if(!Array.isArray(marks))marks=[];
 marks=marks.map(restoreMark);
 $('prevCh').title='上一章（Shift + ←）';$('nextCh').title='下一章（Shift + →）';
 $('prevCh').setAttribute('aria-label','上一章');$('nextCh').setAttribute('aria-label','下一章');
 pos=resolve(read(positionKey(),null));part=-1;updateTheme();layout(pos);
 if(starting)readerReady();else save();
}
function restoreMark(m){
 const begin=resolve(m.anchor),len=m.end-m.start;
 const quote=m.quote;
 let start=begin,miss=false;
 if(!pdf&&m.kind!=='bookmark'&&quote&&sliceText(start,start+len)!==quote){
  const ch=chapters[ciAt(start)];
  const found=nearest(ch.text,quote,start-ch.start);
  if(found>=0)start=ch.start+found;else miss=true
 }
 return {...m,start,end:Math.min(total,start+len),miss};
}
function sliceText(from,to){
 const start=ciAt(from);let s='';
 for(let i=start;i<chapters.length&&chapters[i].start<to;i++){
  const c=chapters[i];s+=c.text.slice(Math.max(0,from-c.start),to-c.start);
 }return s;
}
function drawGroup(k){
 part=k;first=parts[k];last=(parts[k+1]??chapters.length)-1;
 nodes=[];heads=[];nodesByChapter=[];let fresh=document.createDocumentFragment();
 for(let ci=first;ci<=last;ci++){
  const c=chapters[ci],h=el('div','chapterHead');h.dataset.ci=ci;h._offset=c.start;
  const match=c.title.match(/^((?:第\s*[^\s章节话回]{1,14}\s*[章节话回]|Chapter\s+\S+))\s*[.、：:]?\s*(.+)$/i);
  const title=match?match[2]:c.title,number=match?match[1]:'第 '+(ci+1)+' 章';
  h.append(el('small','',number),el('h1','',title));
  if(ci===0&&title.length<=9){h.append($('illustration').content.cloneNode(true));h.classList.add('picture')}
  heads[ci]=h;nodes.push(h);fresh.append(h);nodesByChapter[ci]=[];
  let at=c.start+c.title.length+1;
  c.blocks.forEach((text,bi)=>{
    const n=text==='***'?el('hr'):el('p','',text);
    n.dataset.ci=ci;n.dataset.bi=bi;n._offset=at;at+=text.length+1;
    nodesByChapter[ci].push(n);nodes.push(n);fresh.append(n);
  })
 }
 flow.replaceChildren(fresh);
}
function pointRect(t,k){
 if(!t?.length)return null;
 const r=document.createRange();
 r.setStart(t,limit(k,0,t.length-1));r.setEnd(t,limit(k+1,1,t.length));
 return r.getClientRects()[0]||r.getBoundingClientRect();
}
function firstChar(t,past){
 let lo=0,hi=t.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(past(pointRect(t,mid)))lo=mid+1;else hi=mid}
 return lo
}
function elementAt(at){return nodes[upper(nodes,at,n=>n._offset)]}
function pageAt(at){return upper(pageOffsets,at)}
// Preserve text nodes and note offsets. Only tune Chinese paragraphs where
// the final three characters still break across lines after native wrapping.
function refineLineEnds(fs){
 const tail=new Range(),candidates=[];
 for(const p of nodes){
  if(p.tagName!=='P')continue;
  p.classList.remove('compact','loose');
  const t=p.firstChild.data;
  if(t.length<8||t.includes('\n'))continue;
  const match=t.slice(-15).match(/(?:\p{Script=Han}\p{P}{0,2}){3}$/u);
  if(match)candidates.push({p,start:t.length-match[0].length});
 }
 function split({p,start}){
  const n=p.firstChild;
  tail.setStart(n,start);tail.setEnd(n,n.length);
  const r=tail.getClientRects();
  return r.length>1&&Math.abs(r[0].top-r[r.length-1].top)>fs/2;
 }
 // Batch layout reads before writes. First try fitting the ending on the
 // preceding line. Otherwise let a few more characters wrap with it.
 const short=candidates.filter(split);
 for(const {p} of short)p.classList.add('compact');
 const remaining=short.filter(split);
 for(const {p} of remaining)p.classList.replace('compact','loose');
}
function layout(target=pos){
 if(!book)return;stopMotion();resizing=false;cancelAnimationFrame(scrollFrame);aligned=true;clearSelection();
 const requested=pdf?pdfMode:prefs.mode;
 const mode=requested==='auto'||requested==='double'?(wide()?'double':'single'):requested;
 scrolling=mode==='scroll';colCount=mode==='double'?2:1;
 body.classList.toggle('double',colCount===2);body.classList.toggle('scroll',scrolling);
 const w=paper.clientWidth,h=paper.clientHeight,leaf=w/colCount;
 const fs=(innerWidth<=540?18:innerWidth<960?19:20)+prefs.font;
 const short=innerHeight<=520;
 let inset=Math.round(limit(leaf*(.092+prefs.padding*.016),innerWidth<=540?15:24,108));
 if(leaf<440)inset=Math.min(inset,Math.round(leaf*(.061+prefs.padding*.012)));
 const col=leaf-2*inset;
 const up=short?32:Math.round(limit(h*.084,45,72));
 const low=short?24:Math.round(limit(h*.068,37,58));
 paper.style.setProperty('--inset',inset+'px');
 paper.style.setProperty('--upper',up+'px');paper.style.setProperty('--lower',low+'px');
 paper.style.setProperty('--col',col+'px');paper.style.setProperty('--gap',2*inset+'px');
 $('stage').style.setProperty('--half',w/2+'px');$('stage').style.setProperty('--edge',Math.round((innerWidth-w)/4-21)+'px');
 paper.style.setProperty('--bodyfont',fonts[prefs.face]);paper.style.setProperty('--fs',fs+'px');
 paper.style.setProperty('--lh',prefs.leading);
 pitch=leaf;
 flow.style.transform='none';if(!pdf)win.scrollTop=0;
 if(!pdf&&part!==partAt(target))drawGroup(partAt(target));
 for(const b of $$('[data-mode]')){b.disabled=b.dataset.mode==='double'&&!wide();b.setAttribute('aria-pressed',String(b.dataset.mode===mode))}
 pageOffsets=[];
 if(pdf){pdfLayout(target);return}
 refineLineEnds(fs);
 if(!scrolling){
   const x0=flow.getBoundingClientRect().left;
   const index=rect=>Math.max(0,Math.floor(((rect.left+rect.right)*.5-x0+inset)/pitch));
   for(const node of nodes){
    const rects=node.getClientRects();
    let prior=-1;
    for(const r of rects){
     if(!r.height||!r.width)continue;
     const col=index(r);
     if(pageOffsets[col]===undefined){
       let at=node._offset;
       if(prior>=0&&node.tagName==='P')at+=firstChar(node.firstChild,rc=>index(rc)<col);
       pageOffsets[col]=at;
     }
     prior=col
    }
   }
   for(let i=0;i<pageOffsets.length;i++)if(pageOffsets[i]===undefined)pageOffsets[i]=pageOffsets[i-1]??chapters[first].start;
 }
 go(target,false);
 drawHighlights();
}
// Only intentional jumps have a return point. Normal turns and reflow never add entries.
const trail=[];
function jumpTo(to){
 if(to!==pos){
  trail.push({pos,pdfRatio,pdfLeft,scrolling});
  if(trail.length>12)trail.shift();
  $('returnSpot').hidden=false;
 }
 go(to)
}
function returnSpot(){
 const prev=trail.pop();if(!prev)return;
 $('returnSpot').hidden=!trail.length;
 clearTimeout(flashTimer);focusRange=null;drawHighlights();
 if(pdf&&scrolling===prev.scrolling){
  clearSelection();zoomAnchor=null;pdfRatio=prev.pdfRatio;pdfLeft=prev.pdfLeft;
  if(scrolling&&pdfObserver){
   page=ciAt(prev.pos);pos=page*STRIDE;jumpPdfScroll();updatePDFView();later()
  }else pdfGoto(prev.pos,true)
 }else go(prev.pos);
 wake()
}
$('returnSpot').onclick=returnSpot;
function go(to,close=true,alignSpread=false){
 stopMotion();
 if(close&&side.open)side.close();clearSelection();
 to=limit(Math.floor(to)||0,0,total-1);
 if(pdf){pdfGoto(to,false,alignSpread);return}
 if(partAt(to)!==part){layout(to);return}
 pos=to;
 if(scrolling){
  aligned=true;
  const n=elementAt(to);
  const r=n.tagName==='P'?pointRect(n.firstChild,to-n._offset):n.getBoundingClientRect();
  win.scrollTop+=r.top-win.getBoundingClientRect().top-(n.tagName==='P'?prefs.leading*parseFloat(getComputedStyle(flow).fontSize)*.24:0);
 }else{
  page=Math.floor(pageAt(to)/colCount)*colCount;
  flow.style.transform='translateX('+(-pitch*page)+'px)';
 }
 updateView();later();requestAnimationFrame(()=>{aligned=false})
}
function scrollPos(){
 const y0=win.getBoundingClientRect().top;let lo=0,hi=nodes.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(nodes[mid].getBoundingClientRect().bottom>y0+3)hi=mid;else lo=mid+1}
 const n=nodes[lo]||nodes.at(-1);
 if(n.tagName!=='P')return n._offset;
 return n._offset+firstChar(n.firstChild,r=>r.bottom<y0+3);
}
function lowEdge(){return win.scrollTop+win.clientHeight>=win.scrollHeight-1}
function atEnd(){if(pdf)return scrolling?(pdfSlots.length>0&&lowEdge()):page+colCount>=pdf.count;return part===parts.length-1&&(scrolling?lowEdge():page+colCount>=pageOffsets.length)}
function atStart(){if(pdf)return scrolling?win.scrollTop<1:page===0;return !part&&(scrolling?win.scrollTop<1:page===0)}
function updateView(){
 if(pdf){updatePDFView();return}
 const ci=ciAt(),c=chapters[ci],all=pageOffsets.length,multi=parts.length>1;
 const volume=c.group||book.volume||book.author||'';
 if($('bookVol').textContent!==volume)$('bookVol').textContent=volume;
 const rightBlank=colCount===2&&page+1>=all;
 $('prev').disabled=atStart();$('next').disabled=atEnd();
 $('prevCh').disabled=!ci&&atStart();$('nextCh').disabled=ci===chapters.length-1;
 $('end').hidden=!rightBlank;$('endTitle').textContent=atEnd()?'已读至本书末尾':'继续阅读';$('endLink').textContent=atEnd()?'打开目录':'下一部分';
 for(let j=0;j<colCount;j++){
  const start=scrolling?pos:pageOffsets[page+j],hide=start==null;
  const ciLeaf=hide?ci:ciAt(start),ch=chapters[ciLeaf];
  const title=ch.title;
  $('r'+j).textContent=hide?'':colCount===2&&j===0&&(start===ch.start||ciLeaf===ciAt(pageOffsets[page+1]??start))?[book.title,ch.group||book.volume].filter(Boolean).join('　·　'):title;
  $('pn'+j).textContent=hide?'':scrolling?('第 '+(ci+1)+' / '+chapters.length+' 章'):String(page+j+1-(multi?pageAt(ch.start):0));
  const b=$('m'+j);b.hidden=hide;
  const active=bookmarkOn(j);b.classList.toggle('active',!!active);b.setAttribute('aria-pressed',String(!!active));
  b.title=(active?'移除':'添加')+'书签'+(!j?'（B）':'');b.setAttribute('aria-label',(j?'右页':'')+(active?'移除':'添加')+'书签');
 }
 const at=atEnd()?100:atStart()?0:pct(pos);
 if(!$('seek').matches(':active'))$('seek').value=Math.round(at*100);
 $('seek').style.setProperty('--range',at+'%');
 $('seek').setAttribute('aria-valuetext',c.title+'，全书 '+at+'%');
 $('pct').textContent=at.toFixed(1).replace(/\.0$/,'')+'%';
 $('pct').title='全书阅读进度';
 let stat;
 if(scrolling)stat='第 '+(ci+1)+' / '+chapters.length+' 章';
 else if(multi)stat='本章 '+(pageAt(pos)-pageAt(c.start)+1)+' / '+((ci<last?pageAt(chapters[ci+1].start):all)-pageAt(c.start))+' 页';
 else stat=(page+1)+(colCount===2&&!rightBlank?'–'+(page+2):'')+' / '+all+' 页';
 const cp=limit(Math.floor(100*(pos-c.start)/c.text.length),0,100);
 const chapterInfo=scrolling?'本章 '+(atEnd()?100:cp)+'%':'本章 '+(pageAt(pos)-pageAt(c.start)+1)+' / '+((ci<last?pageAt(chapters[ci+1].start):all)-pageAt(c.start));
 $('pages').textContent=stat;
 $('pages').title=chapterInfo;
 $('chapterInfo').textContent=multi&&!scrolling?'':chapterInfo;
 $('chapterInfo').hidden=false;
 $('live').textContent=c.title+'，'+stat+'，全书 '+at.toFixed(1)+'%';
 document.title=c.title+' · '+book.title+' · 松间';
}
function turn(dir){
 if(!book||side.open||modal.open)return;
 if(pdf&&scrolling&&!pdfObserver)return;
 if(pdf&&pendingShape){
  const doc=pdf;
  pendingShape.then(()=>{if(doc===pdf)turn(dir)});
  return;
 }
 if((dir<0&&atStart())||(dir>0&&atEnd())){toast(dir<0?'已经是第一页':'已读至本书末尾',1150);return}
 if(pdf&&!scrolling){
  // In automatic mode the previous spread may contain just one landscape page.
  const step=pdfMode==='auto'&&dir<0?-1:dir*colCount;
  go((page+step)*STRIDE,true,true);
 }
 else if(scrolling){
   if(dir===1&&lowEdge())go(chapters[last+1].start);
   else if(dir===-1&&win.scrollTop<1)go(chapters[first].start-1);
   else win.scrollBy({top:dir*(win.clientHeight-parseFloat(getComputedStyle(flow).fontSize)*prefs.leading*1.27)});
 }else{
  const next=page+colCount*dir;
  if(next<0)go(chapters[first].start-1);
  else if(next>=pageOffsets.length)go(chapters[last+1].start);
  else go(pageOffsets[next]);
 }
 if(!pdf)showTurn(dir);
 scheduleHide()
}
function changeChapter(d){
 if(pdf){go(limit(ciAt()+d,0,pdf.count-1)*STRIDE);return}
 const ci=ciAt();
 if(!ci&&d<0)go(0);else if(chapters[ci+d])go(chapters[ci+d].start);
 scheduleHide()
}
function resize(){
 if(!book)return;resizing=true;clearTimeout(resizeTimer);
 resizeTimer=setTimeout(()=>{layout(pos)},92)
}
win.addEventListener('scroll',()=>{
 if(pdf){if(!resizing&&!aligned)pdfScroll();return}
 if(!scrolling||resizing||aligned)return;
 cancelAnimationFrame(scrollFrame);scrollFrame=requestAnimationFrame(()=>{
  if(resizing||aligned||!scrolling)return;
  pos=scrollPos();updateView();later();scheduleHide()
 });
},{passive:true});
window.addEventListener('resize',resize);
window.addEventListener('pagehide',save);
document.addEventListener('visibilitychange',()=>{if(document.hidden)save()});

// PDF keeps its original geometry. Render only visible pages and their neighbours.
const pdfView=$('pdfView');
const scrollJobs=new Map();
let pageBuffer=null;
function resetPdfLayout(){
 pendingShape=null;
 pageBuffer?.dispose();pageBuffer=null;
 pdfObserver?.disconnect();pdfObserver=null;
 for(const job of scrollJobs.values())job.abort();
 scrollJobs.clear();
 pdfView.removeAttribute('aria-busy');
}
function releasePdf(){
 win.style.touchAction='';zoomAnchor=null;
 pdfEpoch++;resetPdfLayout();pdfSlots=[];pdfTexts.clear();
 if(pdf)Promise.resolve(pdf.destroy()).catch(()=>{});
 pdf=null;pdfView.hidden=true;flow.hidden=false;body.classList.remove('pdf');$('pdfCtrl').hidden=true;pdfView.replaceChildren();
}
function mountPdf(b,doc){
 releasePdf();clearTimeout(delaySave);clearTimeout(flashTimer);focusRange=chosen=null;
 book=b;pdf=doc;total=pdf.count*STRIDE;parts=[0];part=0;first=0;last=doc.count-1;
 chapters=Array.from({length:doc.count},(_,i)=>({title:'第 '+(i+1)+' 页',start:i*STRIDE}));
 const saved=read(positionKey(),null);
 pdfMode=Object.hasOwn(pdfModes,saved?.mode)?saved.mode:(prefs.mode==='double'?'auto':prefs.mode);
 pdfCrop=saved?.crop!==false;
 pdfZoom=limit(+saved?.zoom||1,.55,3.5);pdfRatio=+saved?.ratio||0;pdfLeft=+saved?.left||0;
 pos=ciAt(resolve(saved))*STRIDE;
 $('bookName').textContent=b.title;$('bookVol').textContent='PDF　·　'+doc.count+' 页';
 flow.hidden=true;flow.replaceChildren();pdfView.hidden=false;body.classList.add('pdf');$('pdfCtrl').hidden=false;
 marks=read(markKey(),[]).map(restoreMark);nodes=[];heads=[];nodesByChapter=[];
 updateTheme();layout(pos);save()
}
function pdfLayout(to){
 resetPdfLayout();
 pdfGoto(to,true);
}
// Keep page pairs stable (1–2, 3–4, …). If either page is wide, read that
// pair one at a time. Going backwards then visits the same pages in reverse.
async function smartColumns(doc,i){
 if(!wide()||doc.count<2)return 1;
 const first=i-i%2;
 if(first+1>=doc.count)return 1;
 const sizes=await Promise.all([first,first+1].map(n=>doc.size(n).catch(()=>null)));
 const half=(win.clientWidth-12)/2;
 return sizes.every(s=>s&&s.width<s.height&&half>=.8*win.clientHeight*s.width/s.height)?2:1;
}
function applyColumns(columns){
 if(colCount!==columns){
  colCount=columns;body.classList.toggle('double',columns===2);
  pageBuffer?.dispose();pageBuffer=null;
 }
 if(!pageBuffer)pageBuffer=makePageBuffer(pdf,columns,pdfZoom);
 for(const b of $$('#modes button')){
  b.setAttribute('aria-pressed',String(b.dataset.mode===(columns===2?'double':'single')));
 }
}
function pdfGoto(to,restore=false,alignSpread=false,fromBottom=false){
 const i=ciAt(to),previous=page;
 if(!restore){pdfRatio=fromBottom?1:0;pdfLeft=0;zoomAnchor=null}
 aligned=true;pos=i*STRIDE;
 if(!scrolling){
  page=i-i%colCount;
  const epoch=++pdfEpoch;
  const show=columns=>{
   if(epoch!==pdfEpoch)return;
   pendingShape=null;applyColumns(columns);
   page=i-i%columns;
   if(alignSpread)pos=page*STRIDE;
   renderSpread(restore?0:Math.sign(page-previous));
   updatePDFView();later();
  };
  if(pdfMode==='auto')pendingShape=smartColumns(pdf,i).then(show);
  else show(colCount);
  return;
 }
 page=i;
 if(restore||!pdfObserver)renderScroll();
 else{
   jumpPdfScroll();requestAnimationFrame(()=>{aligned=false});
 }
 updatePDFView();later()
}
// A spread may have two sheets of different heights. Measure the pan over
// the whole spread, but use the current sheet for a continuous document.
let zoomAnchor=null;
function capturePdfPan(){
 const slot=pdfSlots[page];
 pdfRatio=scrolling&&slot?limit((win.scrollTop-slot.offsetTop)/slot.offsetHeight,0,1):win.scrollTop/Math.max(1,win.scrollHeight);
 pdfLeft=win.scrollLeft/Math.max(1,win.scrollWidth);
}
function jumpPdfScroll(){
 const slot=scrolling?pdfSlots[ciAt()]:null;
 const anchor=zoomAnchor?.scrolling===scrolling?zoomAnchor:null;
 zoomAnchor=null;
 win.scrollTop=(slot?.offsetTop||0)+(anchor?.y??pdfRatio)*(slot?.offsetHeight||win.scrollHeight)-(anchor?.dy||0);
 win.scrollLeft=(anchor?.x??pdfLeft)*win.scrollWidth-(anchor?.dx||0);
 capturePdfPan();
}
// Place bookmarks beside the outer edges of the fitted sheets. If the
// page already fills the screen, keep the control within reach.
function positionPdfMarks(){
 for(let j=0;j<colCount;j++){
  const slot=pdfSlots[page+j],bar=$('m'+j).parentElement;
  bar.style.removeProperty('--mark-x');bar.style.removeProperty('--mark-y');
  if(!slot||scrolling)continue;
  const rect=slot.getBoundingClientRect(),leaf=bar.parentElement.getBoundingClientRect();
  const left=j===0&&colCount===2&&pdfSlots[page+1];
  const x=limit(left?rect.left-44:rect.right+8,6,innerWidth-42);
  bar.style.setProperty('--mark-x',Math.round(x-leaf.left)+'px');
  bar.style.setProperty('--mark-y',Math.max(6,Math.round(rect.top-leaf.top))+'px');
 }
}
function pageSlot(i){
 const slot=el('div','pdfpage');
 slot.dataset.index=i;slot.setAttribute('aria-label','第 '+(i+1)+' 页');
 return slot;
}
function setPageSize(slot,size,width){
 slot.box=size;slot.style.width=width+'px';
 slot.style.height=Math.round(width*size.height/size.width)+'px';
}
function pageError(slot,error){
 slot.classList.add('failed');
 const i=Number(slot.dataset.index);
 const message=el('div','msg','第 '+(i+1)+' 页未能显示。'+(error?.message||''));
 message.setAttribute('role','status');
 const retry=btn('重新加载',()=>{
  if(!pdf||aligned||pdfSlots[i]!==slot)return;
  retry.disabled=true;
  if(scrolling)showPDFpage(i,slot);
  else renderSpread(0);
 },'outlined');
 message.append(el('br'),retry);clean(slot,message);
}
function indexPdfPage(i){
 const text=pdfTextNodes(i).map(n=>n.data).join('');
 pdfTexts.set(i,text);
 for(const mark of marks){
  if(!mark.quote||mark.kind==='bookmark'||ciAt(mark.start)!==i)continue;
  if(!text.startsWith(mark.quote,mark.start%STRIDE)){
   const j=text.indexOf(mark.quote);mark.miss=j<0;
   if(j>=0){mark.start=i*STRIDE+j;mark.end=mark.start+mark.quote.length}
  }
 }
}

// One document and one layout per buffer. Keep finished canvas + text layer
// together, detached from the visible spread until both pages are ready.
function makePageBuffer(doc,columns,zoom){
 const options={crop:pdfCrop,theme:prefs.theme};
 const cache=new Map(),budget=24*1024*1024; // pixels, about 96 MiB of RGBA
 const w=Math.max(1,(win.clientWidth-(columns-1)*12)/columns);
 const h=Math.max(1,win.clientHeight),dpr=limit(devicePixelRatio||1,2,3);
 let start=0,timer,revision=0,lastRequest=-Infinity;
 const visible=i=>i>=start&&i<start+columns;
 const used=()=>Array.from(cache.values()).reduce((sum,entry)=>sum+entry.pixels,0);
 function discard(i){
  const entry=cache.get(i);
  cache.delete(i);
  entry.controller.abort();
  if(entry.done&&!entry.slot.isConnected){
   const canvas=entry.slot.querySelector('canvas');
   if(canvas)canvas.width=0;
  }
 }
 async function paint(i,entry){
  const {slot,controller:{signal}}=entry;
  try{
   const size=await doc.size(i,{...options,signal});
   signal.throwIfAborted();
   const width=Math.max(4,Math.floor(Math.min(w,h*size.width/size.height)*zoom));
   setPageSize(slot,size,width);
   const estimate=Math.ceil(width*dpr)*Math.ceil(parseFloat(slot.style.height)*dpr);
   // Active pages always take priority, even when zoom exceeds the cache budget.
   if(!visible(i)&&used()+estimate>budget){cache.delete(i);return}
   entry.pixels=estimate;
   await doc.paint(i,slot,width,signal,size);
   signal.throwIfAborted();
   const canvas=slot.querySelector('canvas');
   entry.pixels=canvas.width*canvas.height;
   entry.done=true;
  }catch(error){
   if(signal.aborted)return;
   cache.delete(i); // A failed preload should be retried on a real visit.
   if(!slot.style.width)setPageSize(slot,{width:w,height:h},w);
   pageError(slot,error);
  }
  return slot;
 }
 function load(i){
  if(cache.has(i))return cache.get(i).ready;
  const entry={slot:pageSlot(i),controller:new AbortController(),pixels:0};
  cache.set(i,entry);
  entry.ready=paint(i,entry);
  return entry.ready;
 }
 async function spread(first,dir){
  const ticket=++revision;
  const now=performance.now(),rapid=now-lastRequest<70;
  lastRequest=now;
  start=first;
  clearTimeout(timer);
  for(const [i,entry] of cache){
   if(!visible(i)&&!entry.done)discard(i);
  }
  const indices=Array.from({length:Math.min(columns,doc.count-first)},(_,j)=>first+j);
  // Coalesce key repeat on uncached pages. A cache hit never has to wait.
  if(rapid&&indices.some(i=>!cache.has(i))){
   await new Promise(resolve=>setTimeout(resolve,45));
   if(ticket!==revision)return;
  }
  for(const i of cache.keys())if(i<start-columns||i>=start+2*columns)discard(i);
  const slots=await Promise.all(indices.map(load));
  if(ticket!==revision)return;
  for(const i of cache.keys())if(!visible(i)&&used()>budget)discard(i);
  // Let a burst of turns settle first. Only one speculative paint at a time.
  timer=setTimeout(async()=>{
   const forward=dir||1;
   for(const step of [forward,-forward]){
    for(let j=0;j<columns;j++){
     if(ticket!==revision||used()>=budget)return;
     const i=first+step*columns+j;
     if(i>=0&&i<doc.count&&!cache.has(i))await load(i);
    }
   }
  },90);
  return slots;
 }
 function dispose(){
  revision++;clearTimeout(timer);
  for(const i of cache.keys())discard(i);
 }
 return {spread,dispose};
}
async function renderSpread(dir){
 const epoch=++pdfEpoch,start=page;
 pdfView.setAttribute('aria-busy','true');
 const slots=await pageBuffer.spread(start,dir);
 if(epoch!==pdfEpoch||!slots)return;
 // Commit a complete spread in one task. Never move a cached page out of
 // the current DOM, even temporarily, while waiting for its partner.
 pdfView.classList.remove('stacked');
 pdfView.replaceChildren(...slots);
 pdfView.removeAttribute('aria-busy');
 pdfSlots=[];pdfTexts.clear();
 slots.forEach((slot,j)=>{
  pdfSlots[start+j]=slot;
  if(!slot.classList.contains('failed'))indexPdfPage(start+j);
 });
 win.style.touchAction=win.scrollWidth>win.clientWidth?'manipulation':'';
 jumpPdfScroll();positionPdfMarks();drawHighlights();
 if(focusRange)revealText(focusRange);
 if(dir)showTurn(dir);
 aligned=false;updatePDFView();readerReady();later();
}

async function showPDFpage(i,holder=pdfSlots[i]){
 if(!holder||scrollJobs.has(holder)||holder.querySelector('canvas')||!pdf)return;
 const controller=new AbortController();
 scrollJobs.set(holder,controller);
 const view=el('div','sheet');
 try{
  await pdf.paint(i,view,parseFloat(holder.style.width),controller.signal,holder.box);
  if(controller.signal.aborted)return;
  holder.classList.remove('failed');clean(holder,view);
  if(holder.isConnected){
   indexPdfPage(i);drawHighlights();
   if(focusRange&&ciAt(focusRange.start)===i)revealText(focusRange);
  }
 }catch(error){
  if(!controller.signal.aborted)pageError(holder,error);
 }finally{
  if(scrollJobs.get(holder)===controller)scrollJobs.delete(holder);
 }
}
function pdfTextNodes(i){
 const layer=pdfSlots[i]?.querySelector('.textLayer');if(!layer)return [];
 const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
 const list=[];for(let n=walker.nextNode();n;n=walker.nextNode())if(n.length)list.push(n);return list;
}
async function renderScroll(){
 const doc=pdf,epoch=++pdfEpoch,target=ciAt();
 for(const job of scrollJobs.values())job.abort();
 scrollJobs.clear();
 const width=Math.max(4,Math.floor(win.clientWidth*pdfZoom));
 const options={crop:pdfCrop,theme:prefs.theme};
 const size=await doc.size(target,options).catch(()=>({width:600,height:800}));
 if(pdfEpoch!==epoch)return;
 const frag=document.createDocumentFragment();
 const slots=Array.from({length:doc.count},(_,i)=>{
  const slot=pageSlot(i);
  setPageSize(slot,size,width);
  slot.append(el('div','msg','第 '+(i+1)+' 页'));
  frag.append(slot);return slot;
 });
 // Keep the current view while switching layout or resizing a scrolled page.
 await showPDFpage(target,slots[target]);
 if(pdfEpoch!==epoch)return;
 pdfSlots=slots;pdfTexts.clear();
 pdfView.classList.add('stacked');
 pdfView.replaceChildren(frag);
 win.style.touchAction=win.scrollWidth>win.clientWidth?'manipulation':'';
 jumpPdfScroll();positionPdfMarks();
 if(!slots[target].classList.contains('failed'))indexPdfPage(target);
 drawHighlights();
 if(focusRange&&ciAt(focusRange.start)===target)revealText(focusRange);
 const watcher=pdfObserver=new IntersectionObserver(entries=>{
  if(epoch!==pdfEpoch)return;
  for(const {target:slot,isIntersecting} of entries){
   const i=+slot.dataset.index;
   if(!isIntersecting&&!slot.near&&i!==target)continue;
   slot.near=isIntersecting;
   if(!isIntersecting){
    scrollJobs.get(slot)?.abort();scrollJobs.delete(slot);
    clean(slot,el('div','msg','第 '+(i+1)+' 页'));pdfTexts.delete(i);
    continue;
   }
   doc.size(i,options).then(s=>{
    if(epoch!==pdfEpoch||!slot.near)return;
    // Off-screen pages start with an estimated height. Keep the same spot
    // when either an earlier page or the current one finishes measuring.
    const active=pdfSlots[ciAt()],before=active.offsetTop;
    const inside=win.scrollTop-before,height=active.offsetHeight;
    setPageSize(slot,s,width);
    if(active.offsetTop!==before||active.offsetHeight!==height){
     win.scrollTop=active.offsetTop+(inside>0?inside*active.offsetHeight/height:inside);
    }
    showPDFpage(i)
   },()=>{if(epoch===pdfEpoch&&slot.near)showPDFpage(i)});
  }
 },{root:win,rootMargin:'100% 0px'});
 for(const slot of pdfSlots)watcher.observe(slot);
 requestAnimationFrame(()=>{if(epoch===pdfEpoch){aligned=false;updatePDFView();readerReady();later()}})
}
function pdfScroll(){
 if(!pdfSlots.length)return;
 const y=win.scrollTop;
 if(scrolling){page=lowEdge()?pdf.count-1:upper(pdfSlots,y+Math.min(50,win.clientHeight*.15),s=>s.offsetTop);pos=page*STRIDE}
 capturePdfPan();
 updatePDFView();later();scheduleHide()
}
function updatePDFView(){
 $('smart').setAttribute('aria-pressed',String(pdfMode==='auto'));
 $('smart').title=pdfMode==='auto'?'智能翻页已开启':'智能选择单页或双页（0）';
 $('crop').setAttribute('aria-pressed',String(pdfCrop));
 $('crop').title=pdfCrop?'显示完整页边（X）':'自动裁白边（X）';
 $('pages').title='';
 $('end').hidden=true;$('chapterInfo').hidden=true;
 for(let j=0;j<colCount;j++){
  const b=$('m'+j);b.hidden=page+j>=pdf.count;
  const active=bookmarkOn(j);b.classList.toggle('active',!!active);b.setAttribute('aria-pressed',String(!!active));b.title=active?'移除书签':'添加书签';b.setAttribute('aria-label',(j?'右页':'')+b.title)
 }
 $('prev').disabled=atStart();$('next').disabled=atEnd();$('prevCh').disabled=ciAt()===0;$('nextCh').disabled=ciAt()===pdf.count-1;
 $('prevCh').setAttribute('aria-label','上一页');$('nextCh').setAttribute('aria-label','下一页');
 $('prevCh').title='上一页';$('nextCh').title='下一页';
 const at=atEnd()?100:pct(pos);
 $('seek').value=Math.round(at*100);$('seek').style.setProperty('--range',at+'%');
 $('seek').setAttribute('aria-valuetext',chapters[ciAt()].title+'，全书 '+at+'%');
 $('pages').textContent=(page+1)+(colCount>1&&page+1<pdf.count?'–'+(page+2):'')+' / '+pdf.count+' 页';
 $('pct').textContent=innerWidth<=760?(ciAt()+1)+'/'+pdf.count:at+'%';
 $('zoomInfo').textContent=pdfZoom===1?'适合':Math.round(pdfZoom*100)+'%';
 $('zoomOut').disabled=pdfZoom<=.55;$('zoomIn').disabled=pdfZoom>=3.5;
 $('live').textContent=$('pages').textContent;document.title=book.title+' · '+chapters[ciAt()].title+' · 松间';
}
function zoom(v){
 if(!pdf)return;
 const next=limit(Math.round(v*100)/100,.55,3.5);
 if(next===pdfZoom)return;
 // Anchor the point currently being read, even if several zooms coalesce.
 // On a phone keep the left margin in view when starting from the edge.
 if(!aligned&&!resizing&&pdfSlots[page]){
  const slot=scrolling?pdfSlots[page]:null;
  const dx=!wide()&&!win.scrollLeft?0:win.clientWidth/2;
  const dy=slot?limit(slot.offsetTop+slot.offsetHeight-win.scrollTop,0,win.clientHeight/2):win.clientHeight/2;
  zoomAnchor={scrolling,dx,dy,x:(win.scrollLeft+dx)/win.scrollWidth,
    y:(win.scrollTop+dy-(slot?.offsetTop||0))/(slot?.offsetHeight||win.scrollHeight)};
 }
 pdfZoom=next;layout();
}
function stepPdf(dir){
 if(!pdf||scrolling||aligned||win.scrollHeight<=win.clientHeight+2)return turn(dir);
 if(dir<0?win.scrollTop>1:!lowEdge()){
  win.scrollBy(0,dir*Math.round(win.clientHeight*.9));
 }else if(dir<0&&!atStart()){
  // Back up one screen to the bottom of the previous spread.
  clearSelection();stopMotion();pdfGoto((page-1)*STRIDE,false,true,true);
 }else turn(dir);
}
$('zoomOut').onclick=()=>zoom(pdfZoom-.2);$('zoomIn').onclick=()=>zoom(pdfZoom+.2);$('zoomInfo').onclick=()=>zoom(1);

// Text selections and durable notes. All anchors use chapter-local offsets plus a nearby quote.
function endpoint(node,k){
 const parent=node.nodeType===3?node.parentElement:node;
 if(pdf){
  const lay=parent.closest('.textLayer');if(!lay)return;
  const range=new Range();range.setStart(lay,0);range.setEnd(node,k);
  return +lay.closest('.pdfpage').dataset.index*STRIDE+range.toString().length
 }
 const p=parent.closest('p[data-bi]');if(!p)return;
 const r=new Range();r.setStart(p,0);r.setEnd(node,k);return p._offset+r.toString().length
}
function pointAt(at){
 if(pdf){
   let index=at%STRIDE;for(const n of pdfTextNodes(ciAt(at))){if(index<=n.length)return [n,index];index-=n.length}
   return null;
 }
 const n=elementAt(at);if(!n||n.tagName!=='P')return null;
 return [n.firstChild,limit(at-n._offset,0,n.firstChild.length)]
}
function rangeFor(m){
 if(m.miss||m.end<=m.start||m.kind==='bookmark'||m.start<chapters[first].start||m.end>chapters[last].start+(pdf?STRIDE:chapters[last].text.length))return;
 const a=pointAt(m.start),b=pointAt(m.end);if(!a||!b)return;
 const r=new Range();r.setStart(...a);r.setEnd(...b);return r;
}
function drawHighlights(){
 if(!caretSupported)return;
 const rows=marks.map(rangeFor).filter(Boolean);
 CSS.highlights.set('highlights',new Highlight(...rows));
 const find=focusRange&&rangeFor(focusRange);
 if(find)CSS.highlights.set('locate',new Highlight(find));else CSS.highlights.delete('locate')
}
function revealText(m){
 if(!pdf)return;
 const r=rangeFor(m);if(!r||r.collapsed)return;
 const box=r.getBoundingClientRect(),bounds=win.getBoundingClientRect();
 if(box.bottom>bounds.bottom||box.top<bounds.top)win.scrollTop+=box.top-bounds.top-win.clientHeight*.3;
 if(box.right>bounds.right||box.left<bounds.left)win.scrollLeft+=box.left-bounds.left-win.clientWidth*.25;
}
function locate(m){
 jumpTo(m.start);focusRange=m;drawHighlights();revealText(m);clearTimeout(flashTimer);
 flashTimer=setTimeout(()=>{focusRange=null;drawHighlights()},3400);
}
function clearSelection(){chosen=null;tools.hidden=true;getSelection()?.removeAllRanges()}
function inspectSelection(){
 if(!book||side.open||modal.open)return;
 const s=getSelection();if(!s.rangeCount||s.isCollapsed){tools.hidden=true;return}
 const r=s.getRangeAt(0);
 if(!win.contains(r.commonAncestorContainer))return;
 let a=endpoint(r.startContainer,r.startOffset),z=endpoint(r.endContainer,r.endOffset);
 if(a==null||z==null||z<=a||ciAt(a)!==ciAt(z)){tools.hidden=true;return}
 const t=pdf?(pdfTexts.get(ciAt(a))||'').slice(a%STRIDE,z%STRIDE):sliceText(a,z);
 if(!t.trim())return;
 chosen={start:a,end:z,quote:t,kind:'highlight',anchor:anchored(a),id:newID(),time:Date.now(),note:''};
 const box=r.getBoundingClientRect();tools.hidden=false;
 tools.style.left=limit(box.x+box.width/2-tools.offsetWidth/2,5,innerWidth-tools.offsetWidth-5)+'px';
 tools.style.top=limit(box.top<65?box.bottom+10:box.top-tools.offsetHeight-9,5,innerHeight-tools.offsetHeight-4)+'px';
}
let selectWait;
document.addEventListener('selectionchange',()=>{
 if(getSelection().isCollapsed)scheduleHide();else wake();
 clearTimeout(selectWait);selectWait=setTimeout(inspectSelection,120)
});
tools.onpointerdown=e=>e.preventDefault();
$('highlight').onclick=()=>{if(chosen){saveMark(chosen);clearSelection()}};
$('comment').onclick=()=>{if(chosen)editNote(chosen)};
function saveMark(m){
 const ix=marks.findIndex(a=>a.id===m.id);
 if(ix<0)marks.push(m);else marks[ix]=m;
 rememberMarks();drawHighlights();updateView();
 if(!warned)toast(m.kind==='bookmark'?'已添加书签':m.note?'已保存批注':'已划线');
 if(side.open&&sidebar==='notes')notesPanel();
}
function removeMark(id){
 marks=marks.filter(m=>m.id!==id);rememberMarks();drawHighlights();updateView();
 if(side.open&&sidebar==='notes')notesPanel()
}
function markAtSide(j){
 if(pdf)return (page+j)*STRIDE;
 return scrolling?pos:pageOffsets[page+j]
}
function bookmarkOn(j){
 const at=markAtSide(j);
 if(at==null)return false;
 const stop=pdf?at+STRIDE:scrolling?at+1:(pageOffsets[page+j+1]??chapters[last].start+chapters[last].text.length);
 return marks.find(m=>m.kind==='bookmark'&&m.start>=at&&m.start<stop);
}
function toggleMark(j=0){
 const exist=bookmarkOn(j);if(exist){removeMark(exist.id);toast('已移除书签');return}
 const start=markAtSide(j);if(start==null)return;
 saveMark({id:newID(),kind:'bookmark',start,end:start,anchor:anchored(start),quote:excerpt(start,50).replaceAll('\n',' '),note:'',time:Date.now()})
}
for(const j of [0,1])$('m'+j).onclick=()=>toggleMark(j);
function editNote(m){
 clearSelection();openModal('批注');
 const field=el('textarea');field.placeholder='写下想法或修改意见…';field.setAttribute('aria-label','批注内容');field.value=m.note||'';
 const actions=el('div','actions');
 if(marks.some(x=>x.id===m.id))actions.append(btn('删除',()=>{removeMark(m.id);modal.close()},'link danger'));
 actions.append(btn('取消',()=>modal.close(),'outlined'),btn('保存批注',()=>{
  if(!field.value.trim()&&m.kind!=='highlight'){field.focus();return}
  saveMark({...m,note:field.value.trim()});modal.close()
 },'filled'));
 form.append(el('blockquote','',m.quote||chapters[ciAt(m.start)].title),field,actions);
 field.focus()
}
function openModal(label){wake();$('modalTitle').textContent=label;form.replaceChildren();if(!modal.open)modal.showModal()}
$('cancel').onclick=()=>modal.close();
function closeOnBackdrop(d){d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.x||e.clientX>r.right||e.clientY<r.y||e.clientY>r.bottom)d.close()})}
closeOnBackdrop(side);closeOnBackdrop(modal);
$('close').onclick=()=>side.close();
function showPanel(name,label){
 wake();clearSelection();sidebar=name;panel.replaceChildren();panel.scrollTop=0;$('sideTitle').textContent=label;
 side.dataset.panel=name;
 if(!side.open){side.showModal();$('close').focus({preventScroll:true})}
}
function group(label){
 const area=el('div','group');if(label)area.append(el('h3','',label));panel.append(area);return area
}
function notesPanel(){
 showPanel('notes','书签与笔记');
 const row=el('div','row group');panel.append(row);
 const views=[['all','全部'],['bookmark','书签'],['highlight','划线与批注']];
 for(const [id,label] of views)row.append(btn(label,()=>{tab=id;notesPanel()},tab===id?'selected':''));
 const list=marks.filter(m=>tab==='all'||m.kind===tab).sort((a,b)=>a.start-b.start);
 const backup=el('div','spread');
 backup.append(btn('导出记录',exportNotes,'link','export'),btn('恢复记录',()=>$('backupFile').click(),'link'));
 panel.append(backup);
 if(pdf)panel.append(btn('给当前页写批注',()=>editNote({id:newID(),kind:'highlight',quote:'',note:'',start:ciAt()*STRIDE,end:ciAt()*STRIDE,anchor:anchored(ciAt()*STRIDE),time:Date.now()}),'outlined','plus'));
 if(!list.length)panel.append(el('p','empty',pdf?'点击页角添加书签。文字页还可以选字批注。':'点击页眉的书签，或选中正文添加划线、批注。'));
 for(const m of list){
  const line=el('div','markrow'),b=btn('',()=>locate(m),'hit');
  b.append(el('small','',chapters[ciAt(m.start)].title+' · '+(m.kind==='bookmark'?'书签':m.note?'批注':'划线')+(m.miss?' · 原文有变动':'')));
  if(m.quote)b.append(el('q','excerpt',m.quote.slice(0,200)+(m.quote.length>200?'…':'')));
  if(m.note)b.append(el('span','noteBody',m.note));
  const ops=el('div','actions');
  if(m.kind!=='bookmark')ops.append(btn('编辑',()=>editNote(m),'link'));
  ops.append(btn('移除',()=>{removeMark(m.id);toast('已移除')},'link danger'));
  line.append(b,ops);panel.append(line)
 }
}
function exportNotes(){
 downloadNotes(book,anchored(pos),marks)
}
function downloadNotes(b,position,records){
 const data=JSON.stringify({format:'songjian-1',title:b.title,id:b.id,position,marks:records},null,2);
 const a=el('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.download=b.title+'-阅读记录.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
$('backupFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 try{
  const data=JSON.parse(await file.text());
  if(data.format!=='songjian-1'||!Array.isArray(data.marks)||data.title!==book.title||!data.marks.every(m=>typeof m.id==='string'&&typeof m.note==='string'&&typeof m.quote==='string'&&Number.isFinite(m.start)&&m.end>=m.start&&m.anchor&&Number.isInteger(m.anchor.ci)&&Number.isInteger(m.anchor.offset)))throw Error();
  const original=new Set(marks.map(m=>m.id));
  const add=data.marks.filter(m=>!original.has(m.id)).map(restoreMark);
  marks.push(...add);rememberMarks();drawHighlights();if(data.position)go(resolve(data.position));else notesPanel();
  toast('已恢复 '+add.length+' 条记录')
 }catch{message('恢复失败','请选择从这本书导出的阅读记录。')}
};

function message(title,text){
 openModal(title);form.append(el('p','text',text));const row=el('div','actions');row.append(btn('知道了',()=>modal.close(),'filled'));form.append(row)
}
function tocPanel(){
 showPanel('toc',pdf?'页面与目录':'章节目录');
 const outline=pdf?.outline?.length>0;
 const all=outline?pdf.outline.map(v=>({title:v.title,i:v.page})):chapters.map((c,i)=>({title:c.title,group:c.group,i}));
 const here=ciAt(),current=outline?all.reduce((best,v)=>v.i<=here&&(!best||v.i>=best.i)?v:best,null):all[here];
 const {input,top,results}=browserList(pdf?(outline?'输入页码或标题':'输入页码跳转'):'输入章号或标题');
 const count=el('div','muted',book.title+'　·　共 '+chapters.length+(pdf?' 页':' 章'));
 const jump=btn(pdf?'当前页':'当前章',()=>{input.value='';filter();input.focus()},'link');
 jump.title='定位当前阅读位置';top.append(jump);
 const range=el('select');range.setAttribute('aria-label','目录范围');
 top.before(count);top.after(range);
 const size=500,compact=s=>s.normalize('NFKC').toLowerCase().replace(/\s/g,'');
 let matches,sections;
 function filter(){
  const q=compact(input.value);
  const num=q.match(pdf?/^(?:第)?(\d+)页?$/:/^(?:第)?(\d+)[章节回话篇幕]?$/);
  if(num){
   // Standalone volumes can start at e.g. chapter 56. Prefer printed ordinals.
   const n=Number(num[1]),item=chapters[n-1];
   matches=pdf?[]:all.filter(v=>Number(/^第(\d+)[章节回话篇幕]/.exec(compact(v.title))?.[1])===n);
   if(!matches.length&&item)matches=[pdf?{i:n-1,title:item.title,direct:true}:all[n-1]];
  }else matches=q?all.filter(v=>compact(v.title).includes(q)||v.group&&compact(v.group).includes(q)):all;
  sections=[];
  for(const v of matches){
   const last=sections.at(-1);
   if(!last||last.length===size||(!q&&last[0].group!==v.group))sections.push([v]);
   else last.push(v)
  }
  range.replaceChildren();range.hidden=sections.length<=1;
  if(!range.hidden)sections.forEach((rows,index)=>{
   const unit=q||outline?'项':pdf?'页':'章';
   const start=q||outline?size*index:rows[0].i;
   const label=(!q&&rows[0].group?rows[0].group+'　·　':'')+'第 '+(start+1)+'–'+(start+rows.length)+' '+unit;
   range.append(new Option(label,index));
  });
  range.selectedIndex=q?0:Math.max(0,sections.findIndex(rows=>rows.includes(current)));
  render(!q)
 }
 function render(center=false){
  results.replaceChildren();
  if(!matches.length)results.append(el('div','empty','没有匹配的条目'));
  for(const item of sections[range.selectedIndex]||matches){
   const c=chapters[item.i];if(!c)continue;
   const b=btn('',()=>jumpTo(c.start),'tocRow');
   const title=el('span','',item.title);
   if(input.value.trim()&&item.group)title.prepend(el('small','browseGroup',item.group));
   b.append(title);b.setAttribute('aria-current',String(item.direct?item.i===here:item===current));
   const line=pdf?(outline&&item.title!==c.title?'第 '+(item.i+1)+' 页':''):!scrolling&&parts.length===1?'第 '+(pageAt(c.start)+1)+' 页':(c.text.length-c.title.length-c.blocks.length-1)+' 字';
   if(line)b.append(el('small','',line));results.append(b)
  }
  results.scrollTop=0;
  if(center)results.querySelector('[aria-current=true]')?.scrollIntoView({block:'center'})
 }
 range.onchange=()=>render();
 input.oninput=filter;input.onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing&&input.value.trim()){e.preventDefault();results.querySelector('button')?.click()}
 };
 filter();if(matchMedia('(pointer:fine)').matches)input.focus()
}
// The controls must stay reachable even when the current row is far down the list.
function browserList(placeholder){
 const wrap=el('div','browse'),top=el('div','browseTop'),results=el('div','browseResults');
 const input=el('input');input.type='search';input.placeholder=placeholder;input.setAttribute('aria-label',placeholder);input.autocomplete='off';
 top.append(input);wrap.append(top,results);panel.append(wrap);
 wrap.addEventListener('keydown',e=>{
  if(e.isComposing||!['ArrowUp','ArrowDown'].includes(e.key))return;
  const down=e.key==='ArrowDown';
  let target;
  if(e.target===input)target=down?(!input.value&&results.querySelector('[aria-current=true]')||results.firstElementChild):results.lastElementChild;
  else if(results.contains(e.target))target=down?e.target.nextElementSibling:e.target.previousElementSibling||input;
  if(target?.matches('button,input')){e.preventDefault();target.focus()}
 });
 return {input,top,results}
}
let findTerm='',findVersion=0;
function searchPanel(){
 showPanel('find','全文搜索');
 const {input,top,results}=browserList('搜索书中的文字');
 input.value=findTerm;
 const status=el('div','muted');status.setAttribute('role','status');
 const bar=el('div','spread browseStatus'),prev=btn('上一组',()=>{starts.pop();query()},'link'),next=btn('下一组',()=>{starts.push(more);query()},'link');
 bar.append(status,prev,next);top.after(bar);input.focus();input.select();
 // Keep only the cursor of each group, including its offset within a long chapter.
 const size=250,starts=[[0,0]];
 let more,defer,openFirst=false;
 function clear(){
  findVersion++;results.replaceChildren();results.scrollTop=0;
  more=null;next.hidden=true;prev.hidden=starts.length===1;
 }
 function firstHit(){results.querySelector('button')?.click()}
 async function query(){
  if(!input.isConnected||!side.open)return;
  clearTimeout(defer);defer=null;clear();
  const id=findVersion,doc=pdf,q=findTerm,[from,offset]=starts.at(-1);
  const done=()=>id!==findVersion||!side.open||sidebar!=='find'||!input.isConnected;
  if(!q){status.textContent=pdf?'搜索 PDF 中的文字层，纯图片页不参与搜索。':'输入人物、短语或句子，点击结果回到原文。';return}
  const re=new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
  const base=(starts.length-1)*size;
  let hits=0,withText=false,fail=0;
  status.textContent='正在搜索…';
  for(let i=from;i<chapters.length&&!done();i++){
   const c=chapters[i];let t;
   try{t=doc?await doc.text(i):c.text}catch{fail++;continue}
   if(done())return;
   if(t?.trim())withText=true;
   re.lastIndex=i===from?offset:0;
   for(const m of t.matchAll(re)){
    if(hits===size){more=[i,m.index];break}
    const start=c.start+m.index,end=start+m[0].length;
    const b=btn('',()=>locate({start,end}),'hit'),z=el('q');
    const bodyStart=doc||m.index<c.title.length+1?0:c.title.length+1;
    z.append(t.slice(Math.max(bodyStart,m.index-32),m.index),el('em','',m[0]),t.slice(m.index+m[0].length,m.index+m[0].length+36));
    b.append(el('small','',c.group?c.group+' · '+c.title:c.title),z);results.append(b);hits++;
    if(openFirst){openFirst=false;firstHit();return}
   }
   if(more)break;
   if(i%16===15){status.textContent='查到 '+(base+hits)+' 处，正在搜索 '+(i+1)+' / '+chapters.length;await new Promise(resolve=>setTimeout(resolve,0))}
  }
  if(done())return;
  next.hidden=!more;openFirst=false;
  status.textContent=(more||base?'第 '+(base+1)+'–'+(base+hits)+' 处匹配':hits?'找到 '+hits+' 处匹配':doc&&!withText?'没有可检索的文字层。扫描件可按页阅读或记笔记。':'未找到匹配的文字')+(fail?' · '+fail+' 页未能读取':'');
 }
 input.oninput=()=>{
  starts.length=1;openFirst=false;findTerm=input.value.trim();clear();clearTimeout(defer);
  if(!findTerm){query();return}
  status.textContent='正在搜索…';defer=setTimeout(query,180)
 };
 input.onkeydown=e=>{
  if(e.key!=='Enter'||e.isComposing||!findTerm)return;
  e.preventDefault();
  if(results.firstElementChild)firstHit();
  else{openFirst=true;if(defer)query()}
 };
 query()
}
function toggleCrop(){
 if(!pdf)return;
 pdfCrop=!pdfCrop;layout(pos);save();wake();
}
$('crop').onclick=toggleCrop;
$('smart').onclick=()=>setPref('mode',pdfMode==='auto'?(colCount===2?'double':'single'):'auto');
function setPref(name,val){
 if(name==='mode'&&val==='double'&&!wide()){toast('窗口较窄，已使用单页');return}
 if(pdf&&name==='mode'){
  pdfMode=val;layout(pos);save();wake();return;
 }
 prefs[name]=val;put('prefs',prefs);layout(pos);wake();
}
function settings(){
 showPanel('style','阅读设置');
 const addRow=(caption,items,active,fn)=>{
  const container=group(caption),r=el('div','row');container.append(r);
  for(const [id,label] of Object.entries(items)){
    const b=btn(label,()=>{fn(id);settings()},id===active?'selected':'');
    b.disabled=id==='double'&&!wide();b.setAttribute('aria-pressed',String(id===active));r.append(b)
  }
  return container
 };
 const stepper=(title,get,dec,inc,disableMinus,disablePlus)=>{
  const box=group(),wrap=el('div','spread'),ctrl=el('div','stepper'),out=el('output','',get());
  function sync(){out.textContent=get();a.disabled=disableMinus();b.disabled=disablePlus()}
  const a=btn('',()=>{dec();sync()},'','minus'),b=btn('',()=>{inc();sync()},'','plus');
  a.setAttribute('aria-label','减小'+title);b.setAttribute('aria-label','增大'+title);
  ctrl.append(a,out,b);wrap.append(el('span','',title),ctrl);box.append(wrap);sync()
 };
 const row=addRow('翻阅方式',pdf?pdfModes:modes,pdf?pdfMode:scrolling?'scroll':colCount===2?'double':'single',m=>setPref('mode',m));
 if(pdf&&pdfMode==='auto'&&wide())row.append(el('p','hint','竖版优先双页。遇到横版或窗口偏窄时，自动改用单页。'));
 if(!wide())row.append(el('div','hint','窗口宽度达到 960 像素后可用双页。'));
 const sw=group(pdf?'页面配色':'纸张颜色'),pal=el('div','row swatches');
 for(const [k,[label,bg,fg]] of Object.entries(pdf?pdfThemes:themes)){
  const b=btn(label,()=>{changeTheme(k);settings()},prefs.theme===k?'selected':'');
  b.setAttribute('aria-label',label);b.style.setProperty('--bg',bg);b.style.setProperty('--fg',fg);b.setAttribute('aria-pressed',String(prefs.theme===k));pal.append(b)
 }
 sw.append(pal);
 if(pdf){
   const trim=group(),label=el('label','check'),check=el('input');
   check.type='checkbox';check.checked=pdfCrop;check.onchange=toggleCrop;
   label.append(check,'自动裁白边');
   trim.append(label,el('p','hint','只缩减显示时的空白边距。按 X 可以对照完整页面。'));
   stepper('缩放',()=>Math.round(pdfZoom*100)+'%',()=>zoom(pdfZoom-.2),()=>zoom(pdfZoom+.2),()=>pdfZoom<=.55,()=>pdfZoom>=3.5);
   const box=group();box.append(btn(scrolling?'适合页宽':'适合整页',()=>{zoom(1);settings()},'outlined'),el('p','hint','夜间配色将浅色纸面转为深底浅字。查看图片、彩色图表时可切回原色。'))
 }else{
   addRow('字体',Object.fromEntries(Object.keys(fonts).map(k=>[k,k])),prefs.face,f=>setPref('face',f));
   stepper('字号',()=>getComputedStyle(flow).fontSize,()=>setPref('font',prefs.font-1),()=>setPref('font',prefs.font+1),()=>prefs.font<=-4,()=>prefs.font>=10);
   stepper('行距',()=>prefs.leading.toFixed(2),()=>setPref('leading',Math.max(1.45,Math.round((prefs.leading-.1)*100)/100)),()=>setPref('leading',Math.min(2.3,Math.round((prefs.leading+.1)*100)/100)),()=>prefs.leading<=1.45,()=>prefs.leading>=2.3);
   stepper('页边距',()=>Math.round(parseFloat(getComputedStyle(paper).getPropertyValue('--inset')))+'px',()=>setPref('padding',prefs.padding-1),()=>setPref('padding',prefs.padding+1),()=>prefs.padding<=-2,()=>prefs.padding>=3)
 }
 const more=group();
 for(const [key,label] of [['auto','阅读时自动隐藏工具栏'],['motion','翻页动画']]){
  const l=el('label','check'),cb=el('input');cb.type='checkbox';cb.checked=prefs[key];
  cb.onchange=()=>{prefs[key]=cb.checked;put('prefs',prefs);wake()};
  l.append(cb,label);more.append(l);
 }
 more.append(el('p','hint','移动鼠标或轻点页面中央即可唤出工具栏。'+(reducedMotion.matches?'系统已启用减少动态效果，翻页动画暂停。':'')));
 const foot=el('div','spread');
 foot.append(btn('恢复默认',()=>{Object.assign(prefs,defaults);pdfZoom=1;pdfMode='auto';pdfCrop=true;put('prefs',prefs);updateTheme();layout(pos);settings()},'link'),btn('快捷键与帮助',help,'link','help'));panel.append(foot)
}
function help(){
 showPanel('help','使用帮助');
 panel.append(el('p','text','从书架选择本地书籍，或直接拖入文件。连载更新时可选原书的「更新文件」。带分卷目录的 EPUB 可在目录里选卷。'));
 panel.append(el('p','text','点击左右书页翻屏，点击中间留白切换工具栏。触控板可滚动翻屏，触摸屏也可横滑。按住拖选文字后，可以划线或写批注。'));
 const rows=[['←  →','上一屏、下一屏'],['空格 / Shift + 空格','下翻、上翻'],['Shift + ←  →','上章、下章（PDF 为单页）'],['1 / 2 / 3','单页、双页、连续滚动'],['C','目录'],['/','全文搜索'],['+  −','调整字号或缩放 PDF'],['B / N','加书签、查看笔记'],['A / D','设置、切换深浅色'],['F / Esc','全屏、退出'],['Home / End','书首、书末']];
 rows.splice(4,0,['L','打开书架'],['R','返回跳转前的位置'],['↑  ↓ / PgUp  PgDn','翻屏，放大 PDF 时先移至页边']);
 if(pdf)rows.splice(4,0,['0','智能翻页'],['X','切换自动裁白边']);
 rows.forEach(([key,s])=>{const row=el('div','spread shortcut');row.append(el('kbd','',key),el('span','',s));panel.append(row)});
 panel.append(el('p','hint','导入的书籍、偏好和笔记保存在当前浏览器本地。文件路径变化、无痕窗口或清除网站数据可能导致记录不可用。换设备前可在笔记中导出阅读记录，另行保留书籍原件。'));
 panel.append(el('p','hint','支持 TXT、Markdown、无加密 EPUB 正文，以及 PDF 原版页面。扫描件没有文字时，使用页书签和整页批注。PDF 阅读使用 Mozilla PDF.js（Apache 2.0），文件不上传。'));
 panel.append(btn(book?'返回阅读':'返回首页',()=>side.close(),'link'));
}

// Only books the reader explicitly imports are stored in IndexedDB.
const imported=new Map();let database;
function dbReady(){
 if(database)return database;
 return database=new Promise((resolve,reject)=>{
   const req=indexedDB.open('songjian-library-'+payload.id,1);
   req.onupgradeneeded=()=>{req.result.createObjectStore('book',{keyPath:'id'});req.result.createObjectStore('meta',{keyPath:'id'})};
   req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result);req.onblocked=()=>reject(Error('书架正在被另一个窗口使用'))
 })
}
async function dbRequest(store,key){
 const db=await dbReady();return new Promise((resolve,reject)=>{
 const s=db.transaction(store).objectStore(store),r=key===undefined?s.getAll():s.get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 })
}
async function writeBook(b,remove=false){
 const meta={id:b.id,title:b.title,author:b.author,volume:b.volume,kind:b.kind,format:b.format,n:b.n||b.chapters?.length};
 try{
  const db=await dbReady();await new Promise((resolve,reject)=>{
   const tx=db.transaction(['book','meta'],'readwrite');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
   try{
    for(const [key,value] of [['book',b],['meta',meta]]){const s=tx.objectStore(key);if(remove)s.delete(b.id);else s.put(value)}
   }catch(error){
    // A synchronous cloning error on the second store must not commit the first.
    tx.abort();reject(error)
   }
  });if(remove)imported.delete(b.id);else imported.set(b.id,meta);return true;
 }catch{
  if(remove)return false;
  if(!imported.has(b.id))imported.set(b.id,{...meta,session:b});return false
 }
}
function setHome(active){
 trail.length=0;$('returnSpot').hidden=true;
 body.classList.toggle('atHome',active);
 $('home').hidden=!active;$('homeHelp').hidden=!active;
 $('homeArt').replaceChildren(...(active?[$('illustration').content.cloneNode(true)]:[]));
 if(!active)$('homeBooks').replaceChildren();
}
function showHome(){
 clearTimeout(delaySave);clearTimeout(flashTimer);clearTimeout(resizeTimer);
 cancelAnimationFrame(scrollFrame);stopMotion();clearSelection();releasePdf();
 book=null;chapters=[];marks=[];nodes=[];heads=[];nodesByChapter=[];focusRange=null;
 scrolling=false;aligned=false;resizing=false;pos=page=0;flow.replaceChildren();
 body.classList.remove('scroll','double','quiet');
 for(const id of ['bookName','bookVol','r0','r1','live'])$(id).textContent='';
 if(caretSupported){CSS.highlights.delete('highlights');CSS.highlights.delete('locate')}
 document.title='我的书架 · 松间';
 setHome(true);renderHome();readerReady();wake()
}
function renderHome(){
 const target=clean($('homeBooks')),has=imported.size>0;
 $('homeIntro').hidden=has;$('homeSheet').classList.toggle('populated',has);
 if(has){
  target.append(el('h1','','我的书架'));
  shelfList(target);
 }
}
function describe(b){
 const count=b.n||b.chapters?.length;
 return [b.author,b.volume,b.kind==='pdf'?'PDF':b.format,count+(b.kind==='pdf'?' 页':' 章')].filter(Boolean).join(' · ')
}
function bookRow(b,progress){
 const current=b.id===book?.id;
 const row=el('div','lib'),detail=el('div','bookDetail');
 const cover=el('div','cover',Array.from(b.title.split(/[·•｜|（(]/)[0].replace(/[\s《》]/g,'')||b.title).slice(0,4).join(''));
 cover.setAttribute('aria-hidden','true');
 cover.dataset.ink=b.kind==='pdf'?'clay':['pine','blue','slate'][b.title.codePointAt(0)%3];
 const start=btn('',()=>{if(current)side.close();else selectBook(b.id)},'hit');
 if(current)start.setAttribute('aria-current','true');
 const top=el('span','libTitle');
 top.append(el('strong','',b.title));
 if(current)top.append(el('span','nowReading','阅读中'));
 start.append(top,el('small','bookMeta',describe(b)+(b.session?' · 仅本次打开':'')));
 const place=el('span','bookPlace');
 const percent=limit(+progress.percent||0,0,100);
 place.append(el('span','',progress.title||'尚未阅读'),el('span','',percent+'%'));
 const track=el('span','readingTrack');track.style.setProperty('--read',percent+'%');
 start.append(place,track);start.prepend(cover);detail.append(start);
 if(b!==embedded){
  const opts=el('div','bookActions');
  opts.append(btn('更新文件',()=>pick(b),'link'),btn('移出书架',()=>confirmDelete(b),'link danger'));
  detail.append(opts);
 }else detail.append(el('span','muted','随附书籍'));
 row.append(detail);return row
}
function shelfList(target){
 const books=[...imported.values()];
 if(embedded)books.push(embedded);
 const rows=books.map(b=>({b,progress:read(positionKey(b.id),{})}));
 rows.sort((a,b)=>Number(b.b.id===book?.id)-Number(a.b.id===book?.id)||(b.progress.updated||0)-(a.progress.updated||0)||a.b.title.localeCompare(b.b.title,'zh-CN',{numeric:true}));
 const list=el('div','bookList');
 if(!rows.length){
  list.append(el('p','empty','书架还是空的。导入一本书，就能在这里继续阅读。'))
 }else{
  const search=el('div','shelfSearch'),input=el('input'),count=el('span');
  input.type='search';input.placeholder='搜索书名或作者';input.setAttribute('aria-label',input.placeholder);
  count.setAttribute('role','status');search.append(icon('search'),input,count);target.append(search);
  const filter=()=>{
   const key=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
   const q=key(input.value),matches=rows.filter(({b})=>key([b.title,b.author,b.volume].join(' ')).includes(q));
   count.textContent=matches.length+' 本';
   list.replaceChildren(...matches.map(({b,progress})=>bookRow(b,progress)));
   if(!matches.length)list.append(el('p','empty','没有找到这本书，试试作者或部分书名。'));
  };
  input.oninput=filter;input.onkeydown=e=>{
   if(e.key==='Enter'&&!e.isComposing&&input.value.trim()){e.preventDefault();list.querySelector('.hit')?.click()}
  };
  filter()
 }
 target.append(list);
}
function library(){
 save();showPanel('library','我的书架');
 const row=el('div','shelfIntro'),imp=btn('导入本地书籍',()=>pick(null),'filled','plus');
 row.append(imp,el('p','hint','TXT、Markdown、EPUB、PDF。多选文本按文件名合并。'));
 panel.append(row);shelfList(panel);
 panel.append(btn('使用帮助',help,'link','help'));
}
let replacing=null;
function pick(b){if(busy)return;replacing=b;$('files').click()}
function confirmDelete(b){
 openModal('移出书架');
 const progress=read(positionKey(b.id),null),records=read(markKey(b.id),[]);
 form.append(el('p','text','移出《'+b.title+'》会清除本地副本、阅读进度'+(records.length?'和 '+records.length+' 条书签或笔记':'')+'。原文件不受影响。'));
 if(progress||records.length)form.append(btn('先导出阅读记录',()=>downloadNotes(b,progress,records),'link','export'));
 const act=el('div','actions'),cancel=btn('取消',()=>modal.close(),'outlined');
 const remove=btn('移出',async()=>{
  if(busy)return;
  remove.disabled=true;busy=true;
  const ok=b.session||await writeBook(b,true);busy=false;
  if(!ok){message('未移除','当前无法更新本地书架。');return}
  imported.delete(b.id);forget(markKey(b.id));forget(positionKey(b.id));
  if(read('last',null)===b.id)forget('last');
  modal.close();
  if(book?.id===b.id){
   if(side.open)side.close();
   if(embedded){setHome(false);mount(embedded)}else showHome();
  }else{
   if(!book)renderHome();
   if(side.open)library()
  }
 },'outlined danger');
 act.append(cancel,remove);form.append(act);cancel.focus()
}
function passwordPrompt(wrong){
 return new Promise(resolve=>{
   openModal('打开 PDF');const field=el('input');field.type='password';field.autocomplete='off';field.placeholder='输入 PDF 打开密码';field.setAttribute('aria-label',field.placeholder);
   const r=el('div','actions');let result=null;
   function submit(){result=field.value;field.value='';modal.close()}
   modal.addEventListener('close',()=>resolve(result),{once:true});r.append(btn('取消',()=>modal.close(),'outlined'),btn('打开',submit,'filled'));
   form.append(field,el('p','hint',wrong?'密码不正确，请重试。':'密码仅用于本次打开，不会保存。'),r);
   field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit()}};field.focus()
 })
}
let busy=false;
function switchBook(b,doc){
 save();findTerm='';clearSelection();if(side.open)side.close();if(modal.open)modal.close();
 setHome(false);
 if(doc)mountPdf(b,doc);else mount(b);
 wake()
}
async function selectBook(id,initial=false){
 if(busy)return;
 busy=true;
 try{
   const b=embedded&&id===embedded.id?embedded:(imported.get(id)?.session||await dbRequest('book',id));
   if(!b)throw Error('这本书暂时无法读取，请重新导入。');
   const doc=b.kind==='pdf'?await openPdf(b.file,passwordPrompt):null;
   switchBook(b,doc)
 }catch(e){
  if(initial)restoreError(e);
  else message('打开失败',e.message||'请重新选择文件。')
 }finally{busy=false}
}
async function handleFiles(list,prior=null){
 if(starting||!list.length||busy)return;
 busy=true;toast('正在读取本地文件…',70000);
 let doc;
 try{
   const one=list.length===1?list[0]:null;
   let b;
   if(one&&/\.pdf$/i.test(one.name)){
    doc=await openPdf(one,passwordPrompt);
    b={title:doc.title||one.name.replace(/\.pdf$/i,''),author:doc.author||'',kind:'pdf',n:doc.count,file:one}
   }else b={...await readFiles(list),kind:'text',format:one&&/\.epub$/i.test(one.name)?'EPUB':one&&/\.(md|markdown)$/i.test(one.name)?'Markdown':one?'TXT':'文本'};
   if(prior&&(prior.kind!==b.kind))throw Error('更新文件类型与原书不一致，请作为新书导入。');
   $('toast').hidden=true;
   const duplicates=prior?[]:[...imported.values()].filter(entry=>entry.kind===b.kind&&entry.title.trim()===b.title.trim());
   openModal(prior?'更新书籍':duplicates.length?'书架已有同名书':'加入书架');
   const field=el('input');field.value=prior?.title||b.title;field.maxLength=180;field.setAttribute('aria-label','书名');
   const unit=b.kind==='pdf'?' 页':' 章',nextCount=b.n||b.chapters.length;
   const info=el('div','hint',[b.author,nextCount+unit+(b.kind==='pdf'?' PDF':''),'仅保存在此浏览器。'].filter(Boolean).join('　'));
   const actions=el('div','actions');let keep=false;
   const duplicate=duplicates.length===1?duplicates[0]:null;
   const previous=prior||duplicate;
   form.append(field,info);
   if(previous){
    const warn=previous.n>nextCount||b.title!==previous.title;
    const text=el('div','updateInfo'+(warn?' danger':''));
    text.append(el('p','','《'+previous.title+'》  '+previous.n+unit+' → '+nextCount+unit));
    if(b.title!==previous.title)text.append(el('p','','所选文件为《'+b.title+'》，请核对书名。'));
    if(previous.n>nextCount)text.append(el('p','',b.kind==='pdf'?'新版页数较少，原位置可能超出范围。':'新版章数较少，原位置可能超出范围。'));
    text.append(el('p','','更新会替换本地副本并保留阅读记录。正文改动可能影响定位。'));
    const records=read(markKey(previous.id),[]);
    if(records.length)text.append(btn('先导出阅读记录',()=>downloadNotes(previous,read(positionKey(previous.id),null),records),'link','export'));
    form.append(text)
   }else if(duplicates.length)form.append(el('p','hint','如需替换，请从对应书籍的「更新文件」进入。'));
   async function accept(target){
    if(keep||busy)return;
    if(!field.value.trim()){field.focus();return}
    b.id=target?.id||newID();b.title=field.value.trim();keep=true;busy=true;
    for(const button of $$('button',actions))button.disabled=true;
    const ok=await writeBook(b);busy=false;
    if(!ok&&target){doc?.destroy();message('未更新','无法保存新版，原书和记录保留。请检查本地存储空间或浏览器权限。');return}
    switchBook(b,doc);if(!ok)toast('无法保存，本次仅临时打开。关闭前请导出笔记。',5000);
   }
   modal.addEventListener('close',()=>{if(!keep)doc?.destroy()},{once:true});
   const cancel=btn('取消',()=>modal.close(),'outlined');actions.append(cancel);
   if(!prior)actions.append(btn(duplicates.length?'另存一本':'开始阅读',()=>accept(null),duplicate?'outlined':'filled'));
   if(previous)actions.append(btn('更新并阅读',()=>accept(previous),'filled'));
   const focus=(duplicates.length||prior&&(prior.n>nextCount||prior.title!==b.title))?cancel:actions.lastChild;
   field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(focus===cancel)actions.children[1].focus();else focus.click()}};
   form.append(actions);focus.focus()
 }catch(e){doc?.destroy();$('toast').hidden=true;message('无法导入',e.message||'检查文件类型和内容后重试。')}
 finally{busy=false}
}
$('files').onchange=e=>{const list=Array.from(e.target.files);e.target.value='';handleFiles(list,replacing);replacing=null};
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
document.addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();if(!modal.open)handleFiles(Array.from(e.dataTransfer.files))}});

$('library').onclick=library;$('toc').onclick=tocPanel;$('find').onclick=searchPanel;
$('homeImport').onclick=()=>pick(null);$('homeHelp').onclick=help;
$('notes').onclick=()=>{tab='all';notesPanel()};$('style').onclick=settings;$('help').onclick=help;
function night(){if(prefs.theme!=='night')put('day',prefs.theme);changeTheme(prefs.theme==='night'?read('day','paper'):'night');wake()}
$('night').onclick=night;
async function full(){
 try{if(document.fullscreenElement)await document.exitFullscreen();else await dom.requestFullscreen()}
 catch{toast('当前窗口无法全屏，可在浏览器中单独打开阅读器。',3300)}
}
$('full').onclick=full;
document.addEventListener('fullscreenchange',()=>{
 const f=!!document.fullscreenElement;clean($('full'),icon(f?'exit':'full'));$('full').title=f?'退出全屏（F）':'全屏阅读（F）';$('full').setAttribute('aria-label',f?'退出全屏':'全屏阅读');
 resize()
});
$('endLink').onclick=()=>atEnd()?tocPanel():turn(1);
$('prev').onclick=()=>turn(-1);$('next').onclick=()=>turn(1);
$('prevCh').onclick=()=>changeChapter(-1);$('nextCh').onclick=()=>changeChapter(1);
for(const button of $$('#modes button'))button.onclick=()=>setPref('mode',button.dataset.mode);
const seek=$('seek'),tip=$('tip');
function seekTo(){
 const val=Number(seek.value)/10000;
 return pdf?Math.round(val*(pdf.count-1))*STRIDE:Math.round(val*(total-1));
}
seek.oninput=()=>{
 tip.textContent=chapters[ciAt(seekTo())].title.slice(0,30)+'　'+Math.round(Number(seek.value)/100)+'%';
 tip.hidden=false;tip.style.left=limit(seek.clientWidth*seek.value/10000-tip.offsetWidth/2,-70,seek.clientWidth-tip.offsetWidth+70)+'px';
 seek.style.setProperty('--range',seek.value/100+'%');
};
seek.onchange=()=>{tip.hidden=true;jumpTo(seekTo());seek.blur()};seek.onblur=()=>{tip.hidden=true};
function toggleChrome(){if(body.classList.contains('quiet'))wake();else{body.classList.add('quiet');clearTimeout(quietTimer)}}
let down=null,touchAt=0,skipClick=0,wheelTime=0,acc=0;
paper.addEventListener('pointerdown',e=>{
 stopMotion();
 if(e.target.closest('button'))return;
 down=[e.clientX,e.clientY,Date.now(),e.pointerType,!getSelection().isCollapsed];if(e.pointerType==='touch')touchAt=Date.now()
});
paper.addEventListener('pointerup',e=>{
 if(!down||getSelection().isCollapsed===false)return;
 const dx=e.clientX-down[0],dy=e.clientY-down[1];
 if(down[3]==='touch'&&!scrolling&&Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.3&&(!pdf||win.scrollWidth===win.clientWidth)){
  turn(dx<0?1:-1);skipClick=Date.now()+500
 }
});
paper.addEventListener('click',e=>{
 if(Date.now()<skipClick||e.target.closest('button')||!getSelection().isCollapsed||e.detail>1||!down||down[4])return;
 if(Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;
 const where=document.caretPositionFromPoint?.(e.clientX,e.clientY),r=where?null:document.caretRangeFromPoint?.(e.clientX,e.clientY);
 const node=where?.offsetNode||r?.startContainer;
 if(node&&win.contains(node)){
  const offset=endpoint(node,where?.offset??r?.startOffset);
  const record=marks.find(m=>m.kind==='highlight'&&!m.miss&&offset>=m.start&&offset<m.end);
  if(record){editNote(record);return}
 }
 const box=paper.getBoundingClientRect(),x=(e.clientX-box.left)/box.width;
 if(scrolling||x>.405&&x<.595)toggleChrome();else turn(x<.5?-1:1)
});
document.addEventListener('pointermove',e=>{
 if(e.pointerType!=='touch'&&Date.now()-touchAt>600)wake()
});
document.addEventListener('wheel',e=>{
 if(!book||starting||side.open||modal.open||e.ctrlKey||e.metaKey||e.target.closest('header,footer')||!getSelection().isCollapsed)return;
 if(scrolling&&(!pdf||Math.abs(e.deltaY)>=Math.abs(e.deltaX))){
  if(!pdf&&((lowEdge()&&e.deltaY>0&&!atEnd())||(win.scrollTop<1&&e.deltaY<0&&!atStart()))){e.preventDefault();turn(Math.sign(e.deltaY))}
  else if(!win.contains(e.target)){e.preventDefault();win.scrollBy(0,e.deltaY)}
  return
 }
 if(pdf&&(win.scrollHeight>win.clientHeight+3||win.scrollWidth>win.clientWidth+3))return;
 const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;if(!delta)return;
 e.preventDefault();const t=performance.now(),elapsed=t-wheelTime;wheelTime=t;
 if(elapsed>190||acc*delta<0)acc=0;
 if(!Number.isFinite(acc))return;
 acc+=delta*(e.deltaMode?32:1);
 if(Math.abs(acc)>28){turn(Math.sign(acc));acc=Math.sign(acc)*Infinity}
},{passive:false});
document.addEventListener('keydown',e=>{
 if(starting||side.open||modal.open||e.metaKey||e.altKey||e.ctrlKey||e.target.matches('input,textarea,select'))return;
 if(!getSelection().isCollapsed&&e.key!=='Escape')return;
 const k=e.key;
 if(!book&&!['1','2','3','d','f','l','?'].includes(k.toLowerCase()))return;
 if(k===' '&&e.target.closest('button:focus-visible')&&e.target.closest('button').matches(':focus-visible'))return;
 const actions={
  ArrowLeft:()=>e.shiftKey?changeChapter(-1):turn(-1),ArrowRight:()=>e.shiftKey?changeChapter(1):turn(1),
  ArrowDown:()=>stepPdf(1),ArrowUp:()=>stepPdf(-1),PageDown:()=>stepPdf(1),PageUp:()=>stepPdf(-1),
  ' ':()=>turn(e.shiftKey?-1:1),Home:()=>jumpTo(0),End:()=>jumpTo(total-1),r:returnSpot,
  '0':()=>{if(pdf)setPref('mode','auto')},x:toggleCrop,
  '1':()=>setPref('mode','single'),'2':()=>setPref('mode','double'),'3':()=>setPref('mode','scroll'),
  l:library,a:settings,c:tocPanel,b:()=>toggleMark(),d:night,n:()=>$('notes').click(),f:full,'/':searchPanel,'?':help,
  Escape:()=>{clearSelection();wake()},'+':()=>pdf?zoom(pdfZoom+.2):setPref('font',Math.min(10,prefs.font+1)),
  '-':()=>pdf?zoom(pdfZoom-.2):setPref('font',Math.max(-4,prefs.font-1))
 };
 const act=actions[k]||actions[k.toLowerCase()];if(act){e.preventDefault();act()}
});
// Never mount a placeholder book. The previous embedded ID may now point to a bare shelf.
const restoreId=read('last',null);
$('resumeRetry').onclick=()=>location.reload();
$('resumeShelf').onclick=()=>{if(embedded)mount(embedded);else showHome();library()};
updateTheme();
const loaded=dbRequest('meta').then(all=>{
 for(const b of all)imported.set(b.id,b);
}).catch(()=>{ $('homeSheet').querySelector('.localOnly').textContent='无法读取本地书架。可临时打开文件，或检查浏览器存储权限。' });
resumeTimer=setTimeout(()=>{$('resume').hidden=false},250);
if(restoreId&&restoreId!==payload.id)selectBook(restoreId,true);
else if(embedded)mount(embedded);
else loaded.then(showHome);
document.fonts.ready.then(()=>{if(book&&!pdf)layout(pos)});
})();
