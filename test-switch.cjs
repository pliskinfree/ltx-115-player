const assert=require('node:assert/strict');
const vm=require('node:vm');
const src=require('node:fs').readFileSync(__dirname+'/ltx-player.user.js','utf8');
const config={mode:'ltx',scope:'only',path:[]};
const store=new Map([['ltx.storage.v31',config],['archive.new',true],['ltx.update.enabled',false]]);
const link='ed2k://|file|ABC-123.mp4|1024|'+'a'.repeat(32)+'|/';
let windows=0,requests=0;
function load(hostname='ltxlib.dpdns.org'){
  const elements=[],menus={},handlers={},docs={};
  const createElement=tag=>{
    const el={tag,style:{},append(){},attachShadow:()=>createElement('shadow'),replaceChildren(){},
      showModal(){this.open=true},close(){this.open=false;this.onclose()},remove(){this.isConnected=false}};
    elements.push(el);
    return el;
  };
  const clipboard={};
  const copy={closest:q=>q==='[data-code]'?{dataset:{code:'ABC-123'}}:null,
    click:()=>clipboard.writeText(link),matches:()=>false,after(b){this.play=b}};
  const document={body:createElement('body'),documentElement:{dataset:{}},createElement,
    querySelector:s=>s.includes('ltx-app')?{}:null,querySelectorAll:s=>s.includes('.copy-btn')?[copy]:[],
    addEventListener:(k,fn)=>docs[k]=fn};
  const ctx={document,URL,URLSearchParams,crypto:require('node:crypto'),location:{hostname,pathname:'/drive/all',hash:'',reload(){}},
    unsafeWindow:{navigator:{clipboard}},window:{addEventListener:(k,fn)=>handlers[k]=fn,
      open(){windows++;return {location:{replace(url){assert.ok(url.startsWith('https://mypikpak.com/drive/all#ltxpp-'));assert.ok(!url.includes('ABC'))}}}}},
    GM_getValue:(k,d)=>store.has(k)?store.get(k):d,GM_setValue:(k,v)=>store.set(k,v),GM_deleteValue:k=>store.delete(k),
    GM_listValues:()=>[...store.keys()],GM_registerMenuCommand:(k,fn)=>menus[k]=fn,GM_xmlhttpRequest(){requests++},
    setTimeout(){},MutationObserver:class{observe(){}}};
  vm.runInNewContext(src,ctx);
  async function change(from,to){
    menus['播放助手设置 · 默认网盘与缓存目录']();
    const select=elements.find(e=>e.tag==='select');
    assert.equal(select.value,from);
    select.value=to;select.onchange();
    await elements.find(e=>e.textContent==='保存并刷新').onclick({isTrusted:true});
    assert.equal(store.get('ltx.cloud.provider'),to);
  }
  function download(batch=false){
    let stopped=false;
    const button={matches:s=>batch?s.includes('batch-title'):s.includes('.card .add-btn'),
      closest:()=>({querySelectorAll:()=>[copy]})};
    handlers.click({isTrusted:true,shiftKey:false,target:{closest:()=>button},preventDefault(){},stopImmediatePropagation(){stopped=true}});
    return stopped;
  }
  return {copy,change,download,docs,menus};
}
const last=()=>[...store.values()].filter(x=>x?.link===link).at(-1);
(async()=>{
  const first=load();
  assert.ok(first.copy.play.title.includes('115'));
  assert.ok(first.docs['ltx115:add']);
  assert.equal(first.download(),false);
  assert.equal(load('mypikpak.com').copy.play,undefined);
  await first.change('115','pikpak');
  assert.equal(first.download(),true);
  assert.equal(windows,0);
  const pp=load();
  assert.ok(pp.copy.play.title.includes('PikPak'));
  assert.equal(pp.docs['ltx115:add'],undefined);
  assert.equal(Object.keys(load('mypikpak.com').menus).length,0);
  const play=shiftKey=>pp.copy.play.onclick({isTrusted:true,shiftKey,stopPropagation(){}});
  play(false);assert.ok(last().autoSubmit&&last().autoPlay);
  play(true);assert.ok(last().readOnly&&!last().autoSubmit);
  store.set('ltx.pp.option.submit',false);
  play(false);assert.ok(!last().autoSubmit);
  assert.equal(pp.download(),true);
  assert.ok(last().downloadOnly&&last().autoSubmit&&!last().autoPlay);
  assert.equal(pp.download(true),true);assert.equal(windows,4);
  await pp.change('pikpak','115');
  play(false);assert.equal(windows,4);
  assert.ok(load().docs['ltx115:add']);
  assert.equal(store.get('archive.new'),true);
  assert.deepEqual(JSON.parse(JSON.stringify(store.get('ltx.storage.v31'))),config);
  assert.equal(requests,0);
  console.log('PASS: default 115, settings round trip, PikPak play/download/Shift, batch blocking, stale tabs and zero cloud requests');
})().catch(e=>{console.error(e);process.exitCode=1});
