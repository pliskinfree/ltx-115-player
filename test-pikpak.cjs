const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(__dirname+'/ltx-player.user.js','utf8');
const ctx={URL,GM_getValue:k=>k==='ltx.cloud.provider'?'pikpak':undefined,getComputedStyle:n=>({visibility:n.hidden?'hidden':'visible'})};
require('node:vm').runInNewContext(src.split('  for(const key of GM_listValues())')[0]+'Object.assign(globalThis,{supportedLink,decide,codeFor,enterFolder,receive,openRow,fillDownload,guardedSubmit,playCandidate,maySubmit,resolve,remember,lookupVideo,popupReason,successPopup,canPlayPopup,target});}createPikPak();})();',ctx);
const link='ed2k://|file|ABC-123.mp4|1073741824|'+'a'.repeat(32)+'|/';
const file={name:'ABC-123.mp4',size:'1.00 GB'};
const decide=rows=>ctx.decide(rows,'ABC-123',link);
assert.ok(ctx.supportedLink(link));
assert.ok(!ctx.supportedLink(link+'\n'+link));
assert.equal(decide([]),'missing');
assert.equal(decide([file]),'candidate');
assert.equal(decide([file,file]),'check');
assert.equal(decide([{...file,size:'2 GB'}]),'check');
assert.equal(decide([{...file,name:'ABC-1234.mp4'}]),'missing');
assert.equal(decide([{...file,name:'ABC-123-C.mp4'}]),'check');
assert.equal(ctx.decide([file],'ABC-123','magnet:?xt=urn:btih:'+'a'.repeat(40)),'check');
assert.equal(ctx.codeFor({closest:s=>s==='[data-code]'?{dataset:{code:'ABC-123'}}:null}),'ABC-123');
assert.equal(('#ltxpp-'+'a'.repeat(36)).slice(7),'a'.repeat(36));
console.log('PASS: link validation, code, versions, size, magnet and handoff');

const store=new Map();
let next;
Object.assign(ctx,{
  location:{pathname:'/drive/all',replace:path=>next=path},
  crypto:{randomUUID:()=> '01234567-1234-4321-aaaa-0123456789ab'},
  history:{replaceState:()=>{ctx.location.hash='';}},
  GM_listValues:()=>[...store.keys()],GM_setValue:(k,v)=>store.set(k,v),GM_getValue:k=>k==="ltx.cloud.provider"?"pikpak":store.get(k),GM_deleteValue:k=>store.delete(k),
  MouseEvent:class {constructor(type,args){assert.equal(type,'dblclick');assert.ok(!('view' in args));this.detail=args.detail;}}
});
const job={code:'ABC-123',link,until:Date.now()+90000};
const folder={isConnected:true,id:'Test_123-A',classList:{contains:t=>t==='folder'},querySelector:()=>({title:'LTXLIB'})};
assert.throws(()=>ctx.enterFolder({...folder,id:'../'},job));
assert.throws(()=>ctx.enterFolder({...folder,querySelector:()=>({title:'other'})},job));
ctx.enterFolder(folder,job);
assert.ok(next.startsWith('/drive/all/Test_123-A#ltxpp-'));
assert.ok(!next.includes('ABC-123'));
ctx.location.hash=next.slice(next.indexOf('#'));
assert.equal(ctx.receive(),undefined);
ctx.location.pathname=next.split('#')[0];
const received=ctx.receive();
assert.equal(received.link,link);
assert.equal(received.folderId,folder.id);
assert.equal(store.size,0);
assert.equal(ctx.receive(),undefined);
assert.throws(()=>ctx.enterFolder(folder,received));
assert.equal(ctx.openRow({querySelector:()=>({dispatchEvent:e=>e.detail})}),2);
console.log('PASS: direct route, wrong folder, single use, no redirect loop, sandbox-safe double click');
async function testDialog(){
  let tick=0,writes=0,readyAt=4,folder='LTXLIB';
  const visible={getClientRects:()=>[{}]};
  const create={...visible,innerText:'立即创建',classList:{contains:()=>false},getAttribute:()=>null,
    get disabled(){return tick<7||area.value!==link},click(){assert.fail('No automatic submit')}};
  const dialog={querySelectorAll:q=>q==='button'?[create]:tick<readyAt?[]:[{...visible,innerText:folder}]};
  const area={...visible,value:'',closest:()=>dialog,dispatchEvent:e=>{
    assert.equal(e.type,'input');assert.ok(tick>readyAt);writes++;
  }};
  Object.assign(ctx,{Event,document:{querySelectorAll:()=>[area]},setTimeout:fn=>{tick++;fn();}});
  const run=()=>ctx.fillDownload(job,()=>true);
  assert.equal(await run(),area);
  assert.ok(tick>=7);
  assert.equal(writes,1);
  assert.equal(await run(),area);
  area.value='personal';
  await assert.rejects(run(),/已有其他内容/);
  assert.equal(area.value,'personal');
  area.value='';folder='My Pack';
  await assert.rejects(run(),/不是 LTXLIB/);
  assert.equal(area.value,'');
  await assert.rejects(ctx.fillDownload(job,()=>false),/已离开/);
  folder='LTXLIB';readyAt=Infinity;
  await assert.rejects(run(),/未显示唯一/);
  assert.equal(writes,1);
  console.log('PASS: delayed folder and button, same link, occupied field, wrong or absent folder, cancellation, no submit');
}
testDialog().then(testAuto).catch(e=>{console.error(e);process.exitCode=1});
async function testAuto(){
  const j={...job,readOnly:false,autoSubmit:true,autoPlay:true,folderId:folder.id};
  let clicks=0,opens=0,download=0,listed=[],tick,folderName='LTXLIB',locked=false;
  const visible={getClientRects:()=>[{}]};
  const create={...visible,innerText:'立即创建',classList:{contains:()=>false},getAttribute:()=>null,
    click(){clicks++;area.shown=false;}};
  const dialog={...visible,querySelectorAll:q=>q==='button'?[create]:[{...visible,innerText:folderName}]};
  const area={shown:false,value:'',getClientRects:()=>area.shown?[{}]:[],closest:()=>dialog,dispatchEvent(){}};
  const element=()=>({...visible,style:{},isConnected:true,attachShadow:element,append(){},replaceChildren(){}});
  const row={...element(),classList:{contains:()=>false},querySelector:q=>q==='.size'?{textContent:file.size}:
    {title:file.name,dispatchEvent(){opens++}}};
  const doc={body:{innerText:'暂无文件内容',append(){}},createElement:element,addEventListener(){},removeEventListener(){},
    querySelectorAll(q){
      if(q==='.list.row, .grid.row') return listed;
      if(q==='.pp-link-button') return [{...visible,textContent:'LTXLIB'}];
      if(q==='button') return [{...visible,textContent:'云下载',click(){download++;area.shown=true;}}];
      if(q==='.el-overlay-dialog') return area.shown?[dialog]:[];
      if(q.includes('textarea')) return [area];
      throw Error(q);
    }};
  Object.assign(ctx,{document:doc,navigator:{locks:{request:(name,opts,fn)=>fn(!locked)}},
    setInterval(fn){tick=fn;return 1;},clearInterval(){tick=null;}});
  await ctx.target({...j,readOnly:true});
  assert.equal(download,0);
  await ctx.target({...j,autoSubmit:false});
  assert.equal(download,1);assert.equal(clicks,0);
  const send=()=>ctx.guardedSubmit(j,area,()=>true);
  folderName='My Pack';assert.equal(await send(),false);
  folderName='LTXLIB';area.value='changed';assert.equal(await send(),false);
  area.value=link;locked=true;assert.equal(await send(),false);locked=false;
  create.disabled=true;assert.equal(await send(),false);create.disabled=false;
  assert.equal(ctx.maySubmit({...j,link:link.replace('ABC-123','ABC-124')}),false);
  assert.equal(ctx.maySubmit({...j,readOnly:true}),false);
  area.shown=false;area.value='';
  await ctx.target(j);
  assert.equal(clicks,1);
  assert.equal(download,2);
  let played=0;
  const success='文件已保存至您的 PikPak 云盘！ 云下载任务耗时：4.9s 立即播放 不再展示此弹窗';
  const panel={innerText:success,querySelector:()=>null};
  const play={...visible,textContent:'立即播放',parentElement:panel,closest(){return this},getAttribute:()=>null,contains:()=>false,click(){played++}};
  const baseQuery=doc.querySelectorAll;
  let choices=[play];
  doc.querySelectorAll=q=>q.startsWith('button,a,')?choices:q==='.el-overlay-dialog'?[panel]:baseQuery(q);
  doc.body.innerText=success;
  const popup=ctx.successPopup();
  assert.equal(ctx.canPlayPopup(j,popup,false),false);
  assert.equal(ctx.canPlayPopup({...j,autoPlay:false},popup,true),false);
  assert.equal(ctx.canPlayPopup(j,{...popup,text:success+' XYZ-999'},true),false);
  choices=[play,{...play}];
  assert.equal(ctx.successPopup().control,null);
  tick();assert.equal(played,0);assert.ok(tick);
  const otherKey='ltx.pp.1.sent.other';
  store.set(otherKey,{until:Date.now()+120000});
  assert.equal(ctx.canPlayPopup(j,popup,true),false);
  listed=[row];
  assert.equal(ctx.canPlayPopup(j,popup,true),true);
  listed=[];
  store.get(otherKey).done=true;
  assert.equal(ctx.canPlayPopup(j,popup,true),true);
  choices=[play];
  tick();assert.equal(played,1);assert.equal(tick,null);
  assert.equal(clicks,1);
  doc.querySelectorAll=baseQuery;
  doc.body.innerText='暂无文件内容';
  console.log('PASS: completed modal, single play click, wrong code, ambiguous controls, manual mode, no resubmission');
  await ctx.target(j);
  assert.equal(download,2);assert.equal(clicks,1);
  listed=[row,row];tick();assert.equal(opens,0);
  listed=[row];tick();assert.equal(opens,1);assert.equal(tick,null);
  await ctx.target({...j,autoPlay:false});assert.equal(opens,1);
  await ctx.target({...j,readOnly:true});assert.equal(opens,2);
  assert.equal(clicks,1);
  const grid={...row,id:'gridVideo',querySelector:q=>q==='.size'?null:q==='.extra-info'?{innerText:'1.00 GB\n2026-12-26'}:row.querySelector(q)};
  const other={...file,size:'2.00 GB',row:grid};
  assert.equal(ctx.resolve([other,file],j.code,link).item,file);
  assert.equal(ctx.resolve([file],j.code,link.replace('ABC-123.mp4','abc-123_restored-LTX.mp4')).state,'candidate');
  assert.equal(ctx.lookupVideo([other],j).state,'check');
  assert.equal(ctx.remember(j,other),true);
  assert.equal(ctx.lookupVideo([other],j).remembered,true);
  assert.equal(ctx.lookupVideo([other],{...j,folderId:'different'}).state,'check');
  assert.equal(ctx.lookupVideo([other],{...j,link:link.replace('a'.repeat(32),'b'.repeat(32))}).state,'check');
  assert.equal(ctx.lookupVideo([{...other,row:{...grid,id:'changed'}}],j).state,'check');
  assert.equal(ctx.lookupVideo([{...other,size:'3 GB'}],j).state,'check');
  console.log('PASS: simplified names, multiple sizes, binding isolation, delayed popup and competing tasks');
  listed=[{...grid,hidden:true},grid];
  await ctx.target(j);
  assert.equal(opens,3);
  const dir={...row,id:'child123',classList:{contains:t=>t==='folder'},querySelector:()=>({title:'ABC-123-LTX'})};
  listed=[dir];
  await ctx.target(j);
  assert.ok(next.startsWith('/drive/all/child123#ltxpp-'));
  ctx.location.pathname='/drive/all/child123';
  ctx.location.hash=next.slice(next.indexOf('#'));
  const child=ctx.receive();
  assert.equal(child.readOnly,true);
  assert.equal(child.autoSubmit,false);
  const original=doc.querySelectorAll;
  doc.querySelectorAll=q=>q==='.pp-link-button'?[...original(q),{...visible,textContent:'ABC-123-LTX'}]:original(q);
  listed=[];
  await ctx.target(child);
  assert.equal(download,2);
  listed=[grid];
  await ctx.target(child);
  assert.equal(opens,4);
  assert.equal(clicks,1);
  console.log('PASS: grid metadata, hidden card, nested folder, read-only child, no duplicate');
  console.log('PASS: Shift, switches, changed form, lock, one submit, cooldown, list update, ambiguity, player');
}
