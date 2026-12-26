// ==UserScript==
// @name         LTX · 115 播放助手
// @namespace    ltx-115
// @version      3.2.0-beta.1
// @description  LTX 云播放助手预览版。默认使用 115，可在设置中切换至 PikPak。
// @author       pliskinfree
// @license      MIT
// @homepageURL  https://github.com/pliskinfree/ltx-115-player
// @supportURL   https://github.com/pliskinfree/ltx-115-player/issues
// @updateURL    https://raw.githubusercontent.com/pliskinfree/ltx-115-player/main/ltx-player.user.js
// @downloadURL  https://raw.githubusercontent.com/pliskinfree/ltx-115-player/main/ltx-player.user.js
// @match        https://ltxlib.dpdns.org/*
// @match        https://mypikpak.com/drive/all*
// @grant        GM_listValues
// @grant        GM_deleteValue
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      webapi.115.com
// @connect      clouddownload.115.com
// @connect      raw.githubusercontent.com
// @run-at       document-end
// ==/UserScript==

(() => {
  'use strict';
  const providerKey='ltx.cloud.provider';
  const provider=()=>GM_getValue(providerKey)==='pikpak'?'pikpak':'115';
  const usePik=provider()==='pikpak';
  function notifyCloud(text){
    const hint=document.createElement('div');
    hint.style.cssText='position:fixed;bottom:24px;right:24px;background:#15283b;color:white;z-index:2147483647;padding:14px;border-radius:10px;font:15px system-ui';
    hint.textContent=text;
    document.body.append(hint);
    setTimeout(()=>hint.remove(),5000);
  }
  function sameProvider(){
    if(usePik===(provider()==='pikpak')) return true;
    notifyCloud('网盘设置已变化，请刷新页面后重试。');
    return false;
  }
  const norm=s=>String(s||'').normalize('NFKC').trim();
  const pickerSelector='dialog[aria-labelledby="resource-picker-title"]';
  function supportedLink(value) {
    if (typeof value!=='string' || value.length>16384 || /[\x00-\x1f\x7f]/.test(value)) return false;
    if (/^magnet:\?/i.test(value)) {
      return new URL(value).searchParams.getAll('xt').some(xt=>
        /^urn:(?:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})|btmh:1220[a-f0-9]{64})$/i.test(xt));
    }
    const [scheme,type,name,size,digest,...options] = value.split('|');
    return scheme.toLowerCase()==='ed2k://' && type==='file' && !!name &&
      /^\d+$/.test(size) && /^[a-f\d]{32}$/i.test(digest) &&
      options.every(part=>!part || part==='/' || /^[hs]=\S+$/i.test(part));
  }
  function codeFor(copy) {
    const raw = pickerCode(copy.closest(pickerSelector)) || copy.closest('[data-code]')?.dataset.code ||
      copy.closest('.hero-info')?.querySelector('.code-pill:not(.done) span')?.textContent;
    return String(raw || '').normalize('NFKC').trim().toUpperCase();
  }
  function codePattern(code) {
    if (!/^[A-Z0-9]+(?:[-_. ]+[A-Z0-9]+)*$/.test(code || '') || !/[0-9]/.test(code))
      throw Error('无法确认当前番号，请从带番号的卡片重试。');
    const parts = code.split(/[-_. ]+/);
    if (parts.length === 1 && /^[A-Z]+\d+$/.test(code))
      parts.splice(0,1,...code.match(/[A-Z]+|\d+/g));
    return new RegExp('(?:^|[^A-Z0-9])'+parts.join('[-_. ]*')+'(?=$|[^A-Z0-9])','i');
  }
  function selectedLink(button) {
    const c = unsafeWindow.navigator.clipboard;
    if (!c) throw Error('浏览器不支持此复制入口。');
    const before = Object.getOwnPropertyDescriptor(c,'writeText');
    let link;
    Object.defineProperty(c,'writeText',{configurable:true,value:text => {
      if (supportedLink(text)) link = text;
    }});
    try { button.click(); }
    finally {
      if (before) Object.defineProperty(c,'writeText',before);
      else delete c.writeText;
    }
    if (!link) throw Error('未取得链接，请确认资源可用或刷新页面。');
    return link;
  }
  function pickerCode(dialog) {
    return norm(dialog?.querySelector?.('.code-badge')?.textContent).toUpperCase();
  }
  function createPikPak(){
    const prefix='ltx.pp.1.';
    const root='/drive/all';
    function button(text,fn) {
      const b=document.createElement('button');
      b.type='button';
      b.textContent=text;
      b.style.cssText='background:#3166eb;color:white;border:none;border-radius:7px;padding:6px 9px;cursor:pointer;margin:3px;font:600 13px system-ui';
      b.onclick=e=>{e.stopPropagation();if(e.isTrusted) fn(e);};
      return b;
    }
    function launch(copy,b,readOnly,downloadOnly=false) {
      try {
        const code=codeFor(copy);
        codePattern(code);
        const link=selectedLink(copy);
        const id=crypto.randomUUID(),key=prefix+id;
        GM_setValue(key,{link,code,readOnly,autoSubmit:!readOnly&&(downloadOnly||enabled('submit')),downloadOnly,autoPlay:!downloadOnly&&enabled('play'),until:Date.now()+90000});
        setTimeout(()=>GM_deleteValue(key),91000);
        const w=window.open('about:blank','_blank');
        if(!w){GM_deleteValue(key);throw Error('请允许弹窗');}
        w.opener=null;
        w.location.replace('https://mypikpak.com'+root+'#ltxpp-'+id);
      } catch(e) {
        notifyCloud(e.message);
      }
    }
    function matching(files,code) {
      const re=codePattern(code);
      return files.filter(f=>re.test(norm(f.name))&&/\.(mp4|mkv|avi|mov|m4v|ts|wmv|webm)$/i.test(f.name));
    }
    function sameSize(display,bytes){
      const size=/^(\d+(?:\.\d+)?)\s*([KMGT])B$/i.exec(norm(display));
      if(!size||!Number.isSafeInteger(+bytes)||+bytes<=0||+size[1]<=0) return false;
      const power='KMGT'.indexOf(size[2].toUpperCase())+1;
      // PikPak omits trailing zeros, e.g. 14.40 MB is displayed as 14.4 MB.
      const digits=Math.max(2,(size[1].split('.')[1]||'').length);
      return [1024,1000].some(base=>Number((+bytes/base**power).toFixed(Math.min(digits,6)))===Number(size[1]));
    }
    function resolve(files,code,link){
      const hits=matching(files,code);
      if(!hits.length) return {state:'missing'};
      const check=reason=>({state:'check',reason,hits});
      if(!/^ed2k:/i.test(link)) return check('磁力链接没有可核对的字节数');
      const [, ,encoded,bytes]=link.split('|');
      let name;
      try {name=norm(decodeURIComponent(encoded));}catch{return check('链接文件名无法解析');}
      const pattern=codePattern(code);
      if(!pattern.test(name)) return check('链接文件名与番号不符');
      const candidates=hits.filter(f=>sameSize(f.size,bytes));
      if(!candidates.length) return check('同番号文件大小不符或尚未显示');
      if(candidates.length>1) return check('多个版本的显示大小相同');
      const item=candidates[0];
      const clean=n=>norm(n).toUpperCase().replace(/[-_. ]+/g,'');
      const plain=n=>clean(n.replace(/\.[^.]+$/,''))===clean(code);
      if(clean(name)!==clean(item.name)&&!plain(item.name))
        return check('同番号文件带有不同的版本标记');
      return {state:'candidate',item};
    }
    const decide=(files,code,link)=>resolve(files,code,link).state;
    function bindingKey(job){
      const source=/^ed2k:/i.test(job.link)?job.link.split('|')[4]:
        new URL(job.link).searchParams.getAll('xt').find(x=>/^urn:(btih|btmh):/i.test(x));
      if(!source||!job.folderId) return;
      return 'ltx.pp.bind.v1.'+[job.folderId,job.childId||'-',job.code,source.toLowerCase()].join('.');
    }
    function remember(job,item){
      const key=bindingKey(job);
      if(!key||!item.row.id||!item.size||!item.row.isConnected||rowName(item.row)!==item.name) return false;
      GM_setValue(key,{id:item.row.id,name:item.name,size:item.size});
      return true;
    }
    function lookupVideo(files,job){
      const key=bindingKey(job),saved=key&&GM_getValue(key);
      if(saved){
        const hits=matching(files,job.code).filter(f=>f.row.id===saved.id&&f.name===saved.name&&f.size===saved.size);
        if(hits.length===1) return {state:'candidate',item:hits[0],remembered:true};
      }
      return resolve(files,job.code,job.link);
    }
    const visible=n=>n?.getClientRects().length>0;
    const all=(selector,el=document)=>[...el.querySelectorAll(selector)].filter(visible);
    const rowName=row=>row.querySelector('.name')?.title;
    function rows(){
      return all('.list.row, .grid.row').filter(row=>getComputedStyle(row).visibility==='visible').map(row=>{
        const extra=row.querySelector('.extra-info');
        const size=norm(row.querySelector('.size')?.textContent)||
          (extra?.innerText||extra?.textContent||'').match(/[\d.]+\s*[KMGT]B/i)?.[0]||'';
        return {row,name:rowName(row),size};
      });
    }
    const openRow=row=>row.querySelector('.name .ellipsis').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,detail:2}));
    function visitChild(item,job){
      const {row,name}=item;
      if(job.childId||location.pathname!==root+'/'+job.folderId||!row.isConnected||
         !row.classList.contains('folder')||!/^[-\w]+$/.test(row.id)||row.id===job.folderId||
         rowName(row)!==name||!codePattern(job.code).test(norm(name))) throw Error('子目录已变化，请重新核对。');
      const id=crypto.randomUUID();
      GM_setValue(prefix+id,{...job,childId:row.id,childName:name,readOnly:true,autoSubmit:false,until:Date.now()+90000});
      location.replace(root+'/'+row.id+'#ltxpp-'+id);
    }
    async function waitFor(read){
      for(let i=0;i<60;i++){
        const result=read();
        if(result) return result;
        await new Promise(done=>setTimeout(done,250));
      }
      throw Error('页面尚未就绪，请确认已登录、目录名称为 LTXLIB 且文件已加载。');
    }
    // Navigate by the verified folder ID. Only the single-use nonce enters the URL.
    function enterFolder(folder,job) {
      if(location.pathname!==root || job.folderId || !/^[-\w]+$/.test(folder.id) ||
         !folder.isConnected || !folder.classList.contains('folder') ||
         rowName(folder)!=='LTXLIB') throw Error('目录标识无法确认，已停止。');
      const id=crypto.randomUUID();
      GM_setValue(prefix+id,{...job,folderId:folder.id});
      location.replace(root+'/'+folder.id+'#ltxpp-'+id);
    }
    function receive(){
      if(!/^#ltxpp-[a-f0-9-]{36}$/.test(location.hash)) return;
      const key=prefix+location.hash.slice(7),job=GM_getValue(key);
      if(!job || !(job.until>Date.now()) || !supportedLink(job.link)) return;
      if(job.folderId!==undefined && !/^[-\w]+$/.test(job.folderId)) return;
      if(job.childId!==undefined&&(!job.folderId||!/^[-\w]+$/.test(job.childId)||job.readOnly!==true||job.autoSubmit!==false)) return;
      const expected=job.folderId?root+'/'+(job.childId||job.folderId):root;
      if(location.pathname!==expected) return;
      GM_deleteValue(key);
      history.replaceState(history.state,'',expected);
      return job;
    }
    // The input can mount before the folder label. Re-query both after each render.
    async function fillDownload(job,active) {
      const pause=()=>new Promise(done=>setTimeout(done,150));
      let reason='未找到云下载输入框',previous,filled;
      for(let i=0;i<60;i++){
        if(!active()) throw Error('已离开原 LTXLIB 目录或已取消。');
        if(job.until<=Date.now()) throw Error('本次请求已过期，请从原站重试。');
        const areas=all('.el-overlay-dialog .cloud-download-textarea textarea');
        if(areas.length>1) throw Error('检测到多个云下载输入框，未填写。');
        const area=areas[0],dialog=area?.closest('.el-overlay-dialog');
        if(!dialog){
          if(previous||filled) throw Error('云下载窗口已关闭。');
          reason='未找到云下载输入框';
        }else{
          const labels=all('.folder-name',dialog);
          const folder=labels.length===1?norm(labels[0].innerText||labels[0].textContent):'';
          const value=area.value.trim();
          if(value && value!==job.link) throw Error('输入框已有其他内容，已保留原文。');
          if(folder!=='LTXLIB') reason=folder?'弹窗保存位置不是 LTXLIB，请检查。':'弹窗未显示唯一的保存目录。';
          else if(area.disabled||area.readOnly) reason='云下载输入框不可编辑。';
          else if(area!==previous){
            previous=area;
            reason='等待云下载窗口稳定。';
            await pause();
            continue;
          }else if(value===job.link){
            const create=all('button',dialog).find(b=>norm(b.innerText||b.textContent).replace(/^[+＋]\s*/,'')==='立即创建');
            if(create&&!create.disabled&&!create.classList.contains('is-disabled')&&create.getAttribute('aria-disabled')!=='true') return area;
            reason='链接已填入，但 PikPak 尚未启用「立即创建」，请检查链接。';
            await pause();
            continue;
          }else if(!filled){
            filled=true;
            area.value=job.link;
            area.dispatchEvent(new Event('input',{bubbles:true}));
            reason='正在核对预填结果。';
            await pause();
            continue;
          }else throw Error('链接被清空，已停止，未重复填写。');
        }
        previous=null;
        await pause();
      }
      throw Error(reason);
    }
    const enabled=key=>GM_getValue('ltx.pp.option.'+key,true)!==false;
    function maySubmit(job){
      if(job.childId||job.readOnly!==false||job.autoSubmit!==true||(!job.downloadOnly&&!enabled('submit'))||!supportedLink(job.link)) return false;
      if(/^magnet:/i.test(job.link)) return true;
      try {
        const [, ,name,bytes]=job.link.split('|');
        return Number(bytes)>0&&codePattern(job.code).test(norm(decodeURIComponent(name)));
      } catch {return false;}
    }
    function cooldown(job){
      return prefix+'sent.'+job.folderId+'.'+job.code.replace(/[^A-Z0-9]/g,'');
    }
    const recent=job=>GM_getValue(cooldown(job))?.until>Date.now();
    const savedMessage=text=>norm(text).replace(/\s/g,'').includes('文件已保存至您的PikPak云盘');
    function successPopup(){
      if(!savedMessage(document.body.innerText)) return null;
      // The web client may render a styled div instead of a native button.
      const candidates=new Map();
      for(const label of all('button,a,[role="button"],span,div,p,strong,b,em,li')){
        if(norm(label.innerText||label.textContent).replace(/\s/g,'')!=='立即播放'||getComputedStyle(label).visibility!=='visible') continue;
        const control=label.closest('button,a,[role="button"]')||label;
        if(control.disabled||control.getAttribute('aria-disabled')==='true'||norm(control.innerText||control.textContent).replace(/\s/g,'')!=='立即播放') continue;
        let parent=control.parentElement;
        for(let depth=0;parent&&parent!==document.body&&depth<8;depth++,parent=parent.parentElement){
          const text=parent.innerText||'';
          if(!savedMessage(text)) continue;
          if(parent.querySelector('.grid.row, .list.row')) break;
          candidates.set(control,text);
          break;
        }
      }
      // Nested labels and their clickable containers describe one action.
      const unique=[...candidates.keys()].filter(el=>![...candidates.keys()].some(other=>other!==el&&other.contains(el)));
      if(unique.length!==1) return {control:null};
      const control=unique[0];
      return {control,text:candidates.get(control)};
    }
    function popupReason(job,popup,sent){
      if(!job.autoPlay||!enabled('play')) return '自动打开播放器已关闭';
      if(!sent||job.readOnly||job.childId) return '当前页面没有可确认的自动提交';
      if(!popup.control) return '未识别到唯一可用的播放按钮';
      const codes=norm(popup.text).match(/[A-Z]{2,12}[-_]\d{2,7}(?!\d)/ig)||[];
      const pattern=codePattern(job.code);
      if(codes.some(code=>!pattern.test(code))) return '弹窗番号与本次任务不同';
      const hits=rows().filter(f=>pattern.test(norm(f.name)));
      const files=hits.filter(f=>!f.row.classList.contains('folder'));
      const match=lookupVideo(files,job);
      if(match.state==='check') return match.reason;
      if(hits.length>1&&match.state!=='candidate') return '当前目录有多个候选';
      if(!codes.length&&match.state!=='candidate'&&GM_listValues().some(k=>k.startsWith(prefix+'sent.')&&k!==cooldown(job)&&GM_getValue(k)?.until>Date.now()&&!GM_getValue(k)?.done))
        return '有其他任务尚未确认，弹窗没有番号';
      return '';
    }
    const canPlayPopup=(job,popup,sent)=>!popupReason(job,popup,sent);
    function submitOnce(job,area,active){
      if(provider()!=='pikpak'||!maySubmit(job)||!active()||job.until<=Date.now()||recent(job)) return false;
      const dialog=area.closest('.el-overlay-dialog');
      if(!dialog||!visible(area)||area.disabled||area.readOnly||area.value!==job.link) return false;
      const labels=all('.folder-name',dialog);
      if(labels.length!==1||norm(labels[0].innerText||labels[0].textContent)!=='LTXLIB') return false;
      const buttons=all('button',dialog).filter(b=>norm(b.innerText||b.textContent).replace(/^[+＋]\s*/,'')==='立即创建');
      const b=buttons[0];
      if(buttons.length!==1||b.disabled||b.classList.contains('is-disabled')||b.getAttribute('aria-disabled')==='true') return false;
      if(savedMessage(document.body.innerText)||rows().some(f=>codePattern(job.code).test(norm(f.name)))) return false;
      GM_setValue(cooldown(job),{until:Date.now()+180000});
      b.click();
      return true;
    }
    async function guardedSubmit(job,area,active){
      if(!navigator.locks?.request) return false;
      return navigator.locks.request('ltx.pp.submit',{ifAvailable:true},lock=>!!lock&&submitOnce(job,area,active));
    }
    function playCandidate(job,item,here){
      if(!here()||!item.row.isConnected||item.row.querySelector('.name')?.title!==item.name) return false;
      const files=rows().filter(f=>!f.row.classList.contains('folder'));
      if(lookupVideo(files,job).item?.row!==item.row) return false;
      openRow(item.row);
      return true;
    }
    async function target(job){
      const {link,code,folderId}=job;
      const host=document.createElement('div'),box=document.createElement('div');
      host.attachShadow({mode:'closed'}).append(box);
      box.style.cssText='position:fixed;bottom:16px;right:16px;background:#16233b;color:white;padding:15px;border-radius:12px;z-index:2147483646;width:min(335px,80vw);font:14px/1.6 system-ui';
      document.body.append(host);
      const status=text=>box.replaceChildren(code+' · '+text,button('关闭',()=>host.remove()));
      status(folderId?'核对 LTXLIB 内容…':'查找 LTXLIB…');
      try{
        if(!folderId){
          const folder=await waitFor(()=>{
            const hits=rows().filter(f=>f.name==='LTXLIB'&&f.row.classList.contains('folder'));
            if(hits.length>1) throw Error('存在多个 LTXLIB，请手动选择。');
            return hits[0]?.row;
          });
          if(host.isConnected) enterFolder(folder,job);
          return;
        }
        const path=root+'/'+(job.childId||folderId);
        const here=()=>{
          if(!host.isConnected||location.pathname!==path) return false;
          const crumbs=all('.pp-link-button').map(n=>norm(n.textContent));
          return crumbs.includes('LTXLIB')&&(!job.childId||crumbs.includes(norm(job.childName)));
        };
        if(job.childId) status('只读检查番号子目录…');
        await waitFor(()=>here()&&!rows().some(f=>f.row.id===folderId)&&(rows().length||document.body.innerText.includes('暂无文件内容')));
        if(job.until<=Date.now()) throw Error('本次请求已过期，请从原站重试。');
        let timer,opened=false,leaving=false,stopWatch=()=>clearInterval(timer);
        async function inspect(prefill) {
          if(!here()||leaving) return;
          const entries=rows();
          const files=entries.filter(f=>!f.row.classList.contains('folder'));
          const dirs=entries.filter(f=>f.row.classList.contains('folder')&&codePattern(code).test(norm(f.name)));
          if(!job.childId&&dirs.length){
            stopWatch();
            if(dirs.length!==1||matching(files,code).length) return status('同番号有多个候选，请手动选择。');
            leaving=true;
            status('已找到番号子目录，正在进入…');
            visitChild(dirs[0],job);
            return;
          }
          const {state:result,item,reason,hits,remembered}=lookupVideo(files,job);
          if(result==='candidate'){
            stopWatch();
            const auto=!opened&&job.autoPlay===true&&enabled('play');
            opened=true;
            status((remembered?'已找到记住的文件。':'')+(auto?'正在尝试打开播放器，若未播放请点下方按钮。':'请核对后打开。'));
            if(remembered) box.append(button('忘记关联',()=>{GM_deleteValue(bindingKey(job));status('已解除本条资源关联。');}));
            box.append(button('打开 '+item.name+' · '+item.size,()=>{
              if(!playCandidate(job,item,here)) status('文件列表已变化，请重新核对。');
            }));
            if(auto) playCandidate(job,item,here);
            return;
          }
          if(result==='check'||rows().some(f=>codePattern(code).test(norm(f.name)))){
            if(!prefill&&timer){status('发现同番号项目，等待文件信息更新，未自动选取。');return;}
            status((reason||'同番号项目不是可识别的视频')+'，未自动播放。');
            for(const hit of hits||[]){
              const current=()=>here()&&rows().some(f=>f.row===hit.row&&f.name===hit.name&&f.size===hit.size);
              box.append(button('打开 '+hit.name+' · '+hit.size,()=>{
                if(current()) openRow(hit.row);
              }));
              if(hit.row.id&&hit.size&&bindingKey(job)) box.append(button('记住并打开 '+hit.size,()=>{
                if(!current()||!remember(job,hit)) return status('文件已变化，未记住。');
                openRow(hit.row);
              }));
            }
            return;
          }
          if(job.childId){
            status('子目录内未找到可核对的同番号视频。请检查文件名或下载进度，未重复提交。');
            box.append(button('重新匹配',()=>inspect(false)));
            return;
          }
          if(!prefill) return;
          if(job.readOnly){status('只读查询未匹配到视频，未创建下载。');return;}
          const active=()=>host.isConnected&&location.pathname===path;
          function watch(area,sent=false){
            const end=Date.now()+180000;
            let popupSince=0;
            const intervene=e=>{
              if(e.isTrusted&&e.target.closest?.('button,a,[role="button"],.el-overlay-dialog,.row')) sent=false;
            };
            stopWatch=()=>{
              clearInterval(timer);
              document.removeEventListener('click',intervene,true);
            };
            if(sent) document.addEventListener('click',intervene,true);
            timer=setInterval(()=>{
              if(!active()) return stopWatch();
              if(Date.now()>=end){
                stopWatch();
                status('等待结束，请检查 PikPak 任务和文件列表。没有重试提交。');
                box.append(button('重新匹配',()=>inspect(false)));
                return;
              }
              const popup=successPopup();
              if(popup){
                if(!popupSince) popupSince=Date.now();
                const why=popupReason(job,popup,sent);
                if(why&&sent&&Date.now()-popupSince<8000){
                  status('已保存，正在核对播放入口 · '+why);
                  return;
                }
                stopWatch();
                if(!opened&&!why){
                  const key=cooldown(job);
                  GM_setValue(key,{...GM_getValue(key),done:true});
                  opened=true;
                  status('已保存，正在尝试播放。如未启动，请手动点「立即播放」。');
                  popup.control.click();
                }else status(job.downloadOnly?'PikPak 已显示保存成功。':(why||'已尝试打开播放器')+'，请手动点「立即播放」。');
                return;
              }
              if(area&&visible(area)){
                if(Date.now()>end-165000) status('下载窗口仍打开，请检查 PikPak 提示，未自动重试。');
                return;
              }
              if(!all('.el-overlay-dialog').length) inspect(false).catch(e=>{stopWatch();status(e.message);});
            },2000);
          }
          if(recent(job)){status('三分钟内已尝试提交该番号，仅等待列表更新。');watch();return;}
          status('当前列表未匹配，准备云下载。');
          const btn=all('button').find(n=>norm(n.textContent)==='云下载');
          if(!btn||all('.el-overlay-dialog').length) throw Error('请检查云下载窗口。');
          btn.click();
          status('等待 PikPak 确认保存目录…');
          // The modal may hide the breadcrumb. The route ID and dialog destination must both match.
          let touched=false;
          const onClick=e=>{if(e.isTrusted&&e.target.closest?.('.el-overlay-dialog')) touched=true;};
          const onInput=e=>{if(e.isTrusted&&e.target.closest?.('.cloud-download-textarea')) touched=true;};
          document.addEventListener('click',onClick,true);
          document.addEventListener('input',onInput,true);
          try{
            const area=await fillDownload(job,active);
            const sent=maySubmit(job)&&await guardedSubmit(job,area,()=>active()&&!touched);
            status(sent?'已点击「立即创建」，等待文件出现。':'未自动提交，请核对链接、目录及已有任务后手动确认。');
            watch(area,sent);
          }finally{
            document.removeEventListener('click',onClick,true);
            document.removeEventListener('input',onInput,true);
          }
        }
        await inspect(true);
        if(!job.childId&&!leaving&&here()) box.append(button('重新匹配',()=>inspect(false)));
      }catch(e){status(e.message);}
    }
    for(const key of GM_listValues()) if(key.startsWith(prefix)&&!(GM_getValue(key)?.until>Date.now())) GM_deleteValue(key);
    function resume(){
      const job=receive();
      if(job&&provider()==='pikpak') target(job);
    }
    return {launch,resume};
  }
  const pikpak=usePik?createPikPak():null;
  if(location.hostname==='mypikpak.com'){
    pikpak?.resume();
    return;
  }
  if (!document.querySelector('meta[name=ltx-app]')) return;

  const taskEndpoint = 'https://clouddownload.115.com/web/';
  const filesAPI = 'https://webapi.115.com/files';
  const destinations = new Set([taskEndpoint,filesAPI,filesAPI+'/search',
    filesAPI+'/get_info',filesAPI+'/add',filesAPI+'/move']);

  function request115(endpoint, fields, write=false) {
    if (!destinations.has(endpoint)) throw Error('请求地址不在允许列表内。');
    const body = new URLSearchParams(fields).toString();
    const url = write ? endpoint : endpoint+'?'+body;
    return new Promise((resolve,reject)=>{
      const fail = () => reject(Error('115 请求中断，请检查登录和脚本联网权限。'));
      GM_xmlhttpRequest({
        url, method:write?'POST':'GET', timeout:20000, nocache:true, redirect:'error',
        ...(write?{data:body,headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'}}:{}),
        onabort:fail, onerror:fail, ontimeout:fail,
        onload(response) {
          try {
            const final = new URL(response.finalUrl || url);
            if (final.origin+final.pathname!==endpoint) throw Error('115 接口发生跳转，请检查登录状态。');
            if (response.status!==200) throw Error('115 请求失败（HTTP '+response.status+'）');
            const value = parse115(response.responseText);
            if (!value || typeof value!=='object' || Array.isArray(value)) throw Error('115 响应格式异常。');
            resolve(value);
          } catch(error) { reject(error); }
        }
      });
    });
  }
  function serviceError(value) {
    const number = Number(value.errcode || value.errno || value.code);
    if (number===911) return Error('请先登录 115 并在网盘完成验证。');
    return Error(String(value.error_msg || value.msg || value.error || '115 未确认操作成功。').slice(0,160));
  }
  async function query(endpoint,fields) {
    const reply = await request115(endpoint,fields);
    if ([false,0,'0'].includes(reply.state)) throw serviceError(reply);
    return reply;
  }
  async function submitTask(link, folder) {
    if(provider()!=='115') throw Error('网盘设置已变化，未提交。');
    if (!supportedLink(link)) throw Error('资源链接无效。');
    const fields = {ac:'add_task_urls','url[0]':link};
    if (!folder) throw Error('未指定保存目录。');
    if (folder) {
      if (!/^[1-9]\d*$/.test(folder)) throw Error('保存目录无效。');
      fields.wp_path_id=folder;
    }
    const reply = await request115(taskEndpoint,fields,true);
    const ok = item=>[true,1,'1'].includes(item.state);
    const result = ok(reply) && Array.isArray(reply.result) && reply.result.length ? reply.result[0] : reply;
    if (!ok(result)) {
      const error = serviceError(result);
      if (Number(result.errcode || result.errno || result.code)===10008 ||
          /已存在|重复添加|重复下载|already exists/i.test(error.message)) return {existed:true};
      throw error;
    }
    return {taskHash:result.info_hash || reply.info_hash};
  }
  function identity(url) {
    const u = String(url || '');
    const hash = /^ed2k:/i.test(u) ? u.split('|')[4] :
      /[?&]xt=urn:btih:([a-z0-9]+)(?:&|$)/i.exec(u)?.[1];
    return hash?.toLowerCase();
  }
  function parse115(text) {
    try {
      // Preserve long numeric file IDs that would lose precision in JS.
      return JSON.parse(text.replace(/("(?:file_id|fid|cid|pid|folder_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g, '$1"$2"'));
    } catch { throw Error('115 返回异常，请检查登录状态。'); }
  }
  function taskMatches(t,url,hash) {
    let source=String(t.url || t.task_url || '');
    if (/^(ed2k|magnet)%3a/i.test(source)) {
      try {source=decodeURIComponent(source);} catch {}
    }
    const id=identity(url), other=identity(source);
    if (id && other) return id===other;
    return source===url || (!!t.info_hash && [id,hash].includes(String(t.info_hash).toLowerCase()));
  }
  async function scanTasks(url,hash,active,progress,limit=20) {
    let seen=0, last='';
    for (let page=1; page<=limit && active(); page++) {
      progress(page);
      const j=await query(taskEndpoint,{ac:'task_lists',page,page_size:50});
      const rows=j.tasks ?? j.data?.tasks;
      if (!Array.isArray(rows)) {
        if (Number(j.count)===0) return {seen,complete:true};
        throw Error('任务列表格式异常，请检查 115 登录状态。');
      }
      const signature=JSON.stringify(rows.map(t=>[t.info_hash,t.url,t.file_id,t.time]));
      if (page>1 && signature===last) break;
      last=signature;
      seen+=rows.length;
      const task=rows.find(t=>taskMatches(t,url,hash));
      if (task) return {task,seen,page};
      const pages=Number(j.page_count ?? j.data?.page_count);
      const count=Number(j.count ?? j.data?.count);
      if (!rows.length || (pages>0 ? page>=pages : count>0 ? seen>=count : rows.length<50))
        return {seen,complete:true};
      if (page<limit) await new Promise(done=>setTimeout(done,400));
    }
    return {seen,complete:false};
  }
  async function findTask(url,hash) {
    return (await scanTasks(url,hash,()=>true,()=>{},1)).task;
  }
  // Verify the actual parent chain, including files found through old tasks.
  async function inside(root,parent) {
    if (root==='0') return true;
    let id=String(parent);
    const visited=new Set();
    while (/^[1-9]\d*$/.test(id) && visited.size<30 && !visited.has(id)) {
      if (id===root) return true;
      visited.add(id);
      const r=await query(filesAPI+'/get_info',{file_id:id});
      const dir=Array.isArray(r.data)?r.data[0]:r.data;
      if (!dir || Number(dir.fid)>0 || String(dir.cid)!==id) return false;
      id=String(dir.pid ?? dir.parent_id);
    }
    return false;
  }
  async function allowedParent(libs,id) {
    for (const root of libs.ids) if (await inside(root,id)) return true;
    return false;
  }
  async function diagnose(link,active,log) {
    if (!supportedLink(link) || !/^ed2k:/i.test(link)) throw Error('请粘贴完整的单条 ED2K 文件链接。');
    const size=link.split('|')[3];
    let name=link.split('|')[2];
    try {name=decodeURIComponent(name);} catch {}
    const match=norm(name).toUpperCase().match(/(?:^|[^A-Z0-9])([A-Z]{2,12})[-_ ]?(\d{2,7})(?![A-Z0-9])/);
    const code=match ? match[1]+'-'+match[2] : '';
    log((code||'未提取到番号')+' · '+size+' 字节');
    const libs=await libraries();
    const hit=await scanTasks(link,null,active,p=>log('查询任务第 '+p+' 页…',true));
    if (!active()) return;
    const t=hit.task;
    if (!t) log('已检查 '+hit.seen+' 条任务，未匹配链接。'+(hit.complete?'':'未遍历全部记录。'));
    else {
      const state=+t.status<0?'失败':+t.status===2||+t.percentDone>=100?'已完成':'未确认完成';
      log('第 '+hit.page+' 页匹配任务 · '+state+'（状态 '+String(t.status??'未知')+'）');
      if (t.file_id && String(t.file_id)!=='0') {
        try {
          const j=await query(filesAPI+'/get_info',{file_id:t.file_id});
          const f=Array.isArray(j.data)?j.data[0]:j.data;
          const file=f && (Number(f.fid)>0 || Number(f.iv)===1 || Number(f.is_dir)===0);
          const id=file?(f.fid||f.file_id):f?.cid||f?.file_id;
          if (String(id)!==String(t.file_id)) log('任务返回的文件 ID 无法核实。');
          else if (!await allowedParent(libs,file?f.cid:id)) log('任务文件不在允许目录内或无法确认路径。');
          else if (file) {
            const same=String(f.s??f.file_size)===size;
            log('任务指向文件 · '+(same?'大小一致':'大小不符或未知')+' · '+(code&&codePattern(code).test(norm(f.n||f.file_name))?'番号相符':'文件名可能变化'),false,f.cid);
          } else log('任务指向文件夹，不能直接判定文件存在。',false,id);
        } catch {log('任务指向的项目暂时无法查询。可能已移动、删除或接口异常。');}
      } else log('任务没有提供有效文件 ID。');
    }
    if (!code || !active()) return;
    const results=new Map();
    let partial=false;
    for (const root of libs.ids) for (const word of new Set([code,code.replace('-',''),code.replace('-','_')])) {
      if (!active()) return;
      log('按番号搜索允许的目录…',true);
      const r=await query(filesAPI+'/search',{cid:root,search_value:word,limit:200,offset:0});
      if (!Array.isArray(r.data)) throw Error('文件搜索返回格式异常。');
      if (r.data.length>=200 || Number(r.count)>r.data.length) partial=true;
      for (const f of r.data) {
        const id=f.fid||f.file_id;
        if (!Number(id) || !codePattern(code).test(norm(f.n||f.file_name))) continue;
        if (await inside(root,f.cid)) results.set(String(id),f);
      }
    }
    const exact=[...results.values()].filter(f=>String(f.s??f.file_size)===size);
    log('番号匹配 '+results.size+' 个文件，其中 '+exact.length+' 个字节数相同。'+(partial?'搜索结果可能不全。':''));
    for (const f of exact.slice(0,5)) log('同大小候选 · '+(f.pc||f.pick_code?'有播放标识':'缺少播放标识'),false,f.cid);
    log('仅核对元数据。未找到不代表文件已删除。');
  }
  if(!usePik) GM_registerMenuCommand('诊断 ED2K 任务（只读）',()=>{
    const host=document.createElement('div');
    const root=host.attachShadow({mode:'closed'});
    document.body.append(host);
    const add=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;root.append(el);return el;};
    add('style','dialog{background:white;color:#203245;width:min(590px,85vw);border:none;border-radius:16px;padding:25px;font:15px/1.6 system-ui}dialog::backdrop{background:#132135aa}textarea{width:100%;height:75px}button{cursor:pointer;background:#06766c;color:white;border:none;padding:9px 15px;margin:10px 10px 0 0;border-radius:8px}a{color:#06766c}p{margin:8px 0}');
    const d=add('dialog');
    function field(tag,text) {const e=add(tag,text);d.append(e);return e;}
    field('h2','115 任务诊断');
    field('p','只读检查前 20 页任务和允许目录的搜索结果。链接仅在本地解析，查询会将番号发送给 115。');
    const input=field('textarea');input.placeholder='粘贴单条 ED2K 链接';
    const run=field('button','开始检查'),close=field('button','关闭'),status=field('p'),out=field('div');
    close.onclick=()=>d.close();d.onclose=()=>host.remove();
    run.onclick=async e=>{
      if (!e.isTrusted || run.disabled) return;
      run.disabled=true;out.replaceChildren();
      const url=input.value.trim(); input.value='';
      try {
        await diagnose(url,()=>d.open,(line,temp,cid)=>{
          if (temp) {status.textContent=line;return;}
          const p=document.createElement('p');p.textContent=line;out.append(p);
          if (/^\d+$/.test(String(cid))) {
            const a=document.createElement('a');a.textContent=' 打开目录';a.target='_blank';a.rel='noopener noreferrer';
            a.href='https://115.com/storage/allfiles?cid='+cid+'&mode=wangpan';p.append(a);
          }
        });
        status.textContent='检查结束';
      } catch(err) {status.textContent=err.message;}
      finally {run.disabled=false;}
    };
    d.showModal();
  });
  function matchingVideos(rows, code) {
    const pattern = codePattern(code);
    const matches = rows.filter(f => {
      const name = String(f.n || f.file_name || f.name || '').normalize('NFKC');
      return (f.pc || f.pick_code) && pattern.test(name) &&
        (Number(f.iv) === 1 || /\.(mp4|mkv|avi|mov|wmv|m4v|ts|m2ts|flv|webm|mpg|rmvb)$/i.test(name));
    });
    return matches;
  }
  function pickVideo(rows, code, expected) {
    const matches = matchingVideos(rows,code).filter(f=>sameSize(f,expected));
    if (!matches.length) throw Error('无法核对文件名与番号 '+code+'，已停止播放。请检查 115 文件名。');
    if (matches.length !== 1) throw Error('多个视频符合 '+code+'，请在 115 中选择分集。');
    return matches[0];
  }
  async function resolveVideo(id, code, active, fileOnly=false, expected, root) {
    if (!/^[1-9]\d*$/.test(id)) throw Error('无效的文件 ID。');
    const j = await query(filesAPI+'/get_info', {file_id:id});
    const data = Array.isArray(j.data) ? j.data : [j.data];
    if (!data.length || !data[0]) return;
    if (data.length !== 1) throw Error('文件 ID 对应多个结果。');
    const f = data[0];
    const file = (f.fid && String(f.fid)!=='0') || Number(f.is_dir)===0 || Number(f.iv)===1;
    const actual = file ? (f.fid || f.file_id) : (f.cid || f.file_id);
    if (String(actual)!==String(id)) throw Error('115 返回的文件 ID 不一致，已停止播放。');
    if (!await inside(root,file ? f.cid : (String(actual)===root ? root : f.pid ?? f.parent_id))) throw Error('文件不在检索范围内或无法确认目录');
    if (file) return pickVideo([f],code,expected);
    if (fileOnly) throw Error('期待视频文件，实际为目录。');
    return locateInDirectory(id,code,active,expected);
  }
  async function locateInDirectory(id, code, active, expected) {
    const rows = [];
    for (let page = 0; page < 5 && active(); page++) {
      const offset = rows.length;
      const list = await query(filesAPI, {cid:id, type:4, limit:100, offset, show_dir:0, o:'user_ptime',asc:0});
      if (String(list.cid ?? id) !== String(id)) throw Error('目录 ID 不一致');
      if (!Array.isArray(list.data) || Number(list.offset ?? offset)!==offset)
        throw Error('目录分页响应异常');
      rows.push(...list.data);
      if (list.count == null ? list.data.length < 100 : rows.length >= Number(list.count))
        return pickVideo(rows.filter(f=>String(f.cid)===String(id)),code,expected);
      if (!list.data.length) break;
    }
    throw Error('目录未能完整读取');
  }
  async function searchCandidates(code, active,root) {
    root=root || await cloudRoot();
    const parents=new Map();
    const words = new Set([code,code.replace(/[-_. ]+/g,''),code.replace(/[-_. ]+/g,'_')]);
    const found = new Map();
    for (const word of words) {
      if (!active()) return;
      const r = await query(filesAPI+'/search',{cid:root,search_value:word,type:4,limit:200,offset:0});
      if (!Array.isArray(r.data) || r.data.length >= 200 || Number(r.count)>r.data.length)
        throw Error('115 搜索结果不完整，已停止自动播放和提交。');
      for (const f of matchingVideos(r.data,code)) {
        const fid = String(f.fid || f.file_id || '');
        if (!/^[1-9]\d*$/.test(fid)) throw Error('搜索结果缺少文件 ID。');
        const parent=String(f.cid);
        if (!parents.has(parent)) parents.set(parent,await inside(root,parent));
        if (parents.get(parent)) found.set(fid,f);
      }
    }
    return found;
  }
  async function searchDrive(code, active, expected,root) {
    if (expected==='task') return;
    const found=await searchCandidates(code,active,root);
    if (!found || !active() || ![...found.values()].some(f=>sameSize(f,expected))) return;
    const candidate = pickVideo([...found.values()],code,expected);
    const verified = await resolveVideo(candidate.fid || candidate.file_id,code,active,true,expected,root);
    if (!verified || (verified.pc || verified.pick_code)!==(candidate.pc || candidate.pick_code))
      throw Error('搜索结果与文件详情不一致，已停止播放。');
    return verified;
  }
  async function findSaved(libs,code,active,expected,show,id) {
    for (const dir of libs.ids) {
      if (!active()) return;
      show('正在搜索 '+(dir==='0'?'全盘':dir===libs.root?libs.path:'/云下载')+' · '+code);
      if (dir===libs.old && id && String(id)!=='0') {
        try {
          const linked=await resolveVideo(id,code,active,false,expected,dir);
          if (linked) return linked;
        } catch (err) {
          if (/多个视频|登录/.test(err.message)) throw err;
        }
      }
      const video=await searchDrive(code,active,expected,dir);
      if (video) return video;
    }
  }
  async function locateCompleted(id, code, show, active, expected,libs) {
    const root=libs.ids.includes('0')?'0':libs.root;
    let reason;
    for (let attempt=0; attempt<3 && active(); attempt++) {
      if (attempt) {
        show('等待 115 更新文件列表… '+attempt+'/2');
        await new Promise(done=>setTimeout(done,attempt*3000));
        if (!active()) return;
      }
      try {
        const video = root && id && String(id)!=='0' && await resolveVideo(id,code,active,false,expected,root);
        if (video) return video;
        reason = '任务暂无文件详情';
      } catch (e) {
        if (e.message.includes('多个视频') || e.message.includes('登录')) throw e;
        reason = e.message;
      }
      if (!active()) return;
      const other = await findSaved(libs,code,active,expected,show,id);
      if (other) return other;
    }
    if (active()) throw Error(reason+'。'+libs.label+' 内未找到可核对的 '+code+'，未重复提交。');
  }
  const canAdd = () => GM_getValue('allowCloudAdd',false) === true;
  // Match the site's ltx.added115 storage listener and its "added" change queue.
  // The site owns transport, retries, authentication and cursor updates.
  function markAdded(code) {
    codePattern(code);
    const key = 'ltx.added115', queueKey = 'ltx.sync.queue';
    const raw = localStorage.getItem(key);
    const added = JSON.parse(raw ?? '[]');
    if (!Array.isArray(added) || !added.every(x=>typeof x==='string')) throw Error('原站已添加列表格式异常');
    if (added.includes(code)) return;
    function save(k,oldValue,data) {
      const newValue = JSON.stringify(data);
      if (localStorage.getItem(k)!==oldValue) throw Error('原站记录正在变化');
      localStorage.setItem(k,newValue);
      // Other tabs get native storage events. Notify this tab as well.
      window.dispatchEvent(new StorageEvent('storage',{key:k,oldValue,newValue,url:location.href}));
    }
    save(key,raw,[...added,code]);
    if (!document.querySelector('.profile-btn.authed')) return;
    const before = localStorage.getItem(queueKey);
    const queue = JSON.parse(before ?? '{"ops":{},"pendingMigrateMode":null}');
    if (!queue?.ops || typeof queue.ops!=='object' || Array.isArray(queue.ops)) throw Error('原站同步队列格式异常');
    const id = 'added\0'+code;
    const prior = queue.ops[id];
    queue.ops[id] = {kind:'added',key:code,deleted:false,updatedAt:Math.max(Date.now(),(Number(prior?.updatedAt)||0)+1)};
    save(queueKey,before,queue);
  }
  function makeMarker(code,readOnly) {
    let marked = false;
    return () => {
      if (marked || readOnly || GM_getValue('ltx.markOnPlay',true)===false) return;
      marked=true;
      try { markAdded(code); }
      catch { console.warn('[LTX] 未能完整更新原站已添加记录，请手动核对。'); }
    };
  }
  async function prepare(url, show, active, code, readOnly=false, actor='', accepted=()=>{}, expected='') {
    codePattern(code);
    if (!supportedLink(url)) throw Error('仅支持有效的磁力或 ED2K 链接。');
    const libs=await libraries();
    let root=libs.root;
    const cacheKey = () => 'ltx.library.' + (root||'missing') + '.' + code + ':' + (identity(url) || url);
    const saved = expected==='task'?'':GM_getValue(cacheKey(), '');
    if (root && saved) {
      show('正在核对已保存的视频…');
      try {
        const video = await resolveVideo(saved, code,active,true,expected,root);
        if (video) return video;
      } catch { /* Retry via task list after file moves or deletions. */ }
    }
    let task = await findTask(url), hash;
    if (!task) {
      if (!active()) return;
      const existing = await findSaved(libs,code,active,expected,show);
      if (!active()) return;
      if (existing) {
        if (root && (!libs.old || String(existing.cid)===root)) GM_setValue(cacheKey(),String(existing.fid || existing.file_id));
        return existing;
      }
      if (readOnly || !canAdd()) throw Error('只读模式：'+libs.label+' 内未找到 '+code+'。');
      show('正在提交 115 云下载…');
      if (!root) {
        root=await ensureLibrary();
        libs.root=root;
        if (!libs.ids.includes('0')) { libs.ids.unshift(root); libs.label=libs.path+(libs.old?'、/云下载':''); }
      }
      const result=await saveToLibrary(url,root,actor,active,show);
      if (!result) return;
      if (!result.existed && !readOnly) accepted();
      hash = result.taskHash?.toLowerCase();
      if (result.existed) {
        const history = await scanTasks(url,hash,active,p=>show('任务已存在，检查第 '+p+' 页…'));
        task=history.task;
        if (!task) throw Error('115 提示任务已存在，已检查 '+history.seen+' 条仍未定位。请在脚本菜单选择「诊断 ED2K 任务（只读）」。');
      }
    }
    for (let i=0; active() && i<90; i++) {
      if (!task) task = await findTask(url,hash);
      if (task) {
        if (+task.status < 0) {
          const migrated=await findSaved(libs,code,active,expected,show);
          if (migrated) return migrated;
          throw Object.assign(Error('云下载失败，请从资源列表选择其他版本。'),{failedTask:true});
        }
        if (+task.status === 2 || +task.percentDone >= 100) {
          show('下载完成，正在定位视频…');
          const video = await locateCompleted(task.file_id, code, show, active,expected,libs);
          if (video) {
            if (root && (!libs.old || String(video.cid)===root)) GM_setValue(cacheKey(), String(video.fid || video.file_id || task.file_id));
            return video;
          }
        } else {
          const pct = Number(task.percentDone);
          show('正在云下载'+(Number.isFinite(pct) ? ' · '+pct+'%' : '…'));
        }
      } else {
        show('正在匹配云下载任务…');
        if (i>=7) throw Error('没有匹配到对应任务。请在 115 检查云下载记录。');
      }
      task = null;
      await new Promise(done => setTimeout(done, i<6 ? 2500 : 7000));
    }
    if (active()) throw Error('等待超时。任务可能仍在进行，请稍后重试。');
  }

  // The site's copy button synchronously sends the selected link to writeText.
  // Capture just this invocation, never read the clipboard or retain the hook.
  // Only the first listed performer is used. Never substitute the second one.
  const validName = s => !!s && s.length<=80 && !/[<>:"/\\|?*\x00-\x1f]/.test(s)
    && !/^(?:\.+|VR|云下载|未知|不明|unknown)$|未知女优/i.test(s);
  const actorKey = code => 'ltx.first.v2.'+norm(code).toUpperCase().replace(/[-_. ]/g,'');
  function firstActorLabel(node) {
    const chip=node.querySelector('.fact-actors .actor-chip');
    if (!chip) return null;
    const main=chip.querySelector?.('.actor-chip-main');
    if (main) return main.querySelector(':scope > span:last-child') || main.lastElementChild;
    if (chip.querySelector?.('.actor-chip-act')) return null;
    return chip.lastElementChild;
  }
  function rememberActor(node,code) {
    const el = node.matches?.('.detail-page')
      ? firstActorLabel(node)
      : node.querySelector('.who .tag-name');
    const actor = norm(el?.title || el?.textContent);
    if (!code || !validName(actor)) return '';
    const k = actorKey(code), old = GM_getValue(k,'');
    if (!old) GM_setValue(k,actor);
    else if (old!==actor) GM_setValue(k,'?');
    return old && old!==actor ? '' : actor;
  }
  const indexed = new WeakMap();
  function indexPage() {
    for (const node of document.querySelectorAll('.card[data-code], .detail-page')) {
      const code = node.dataset.code || node.querySelector('.code-pill:not(.done) span')?.textContent;
      if (code && indexed.get(node)!==code && rememberActor(node,code)) indexed.set(node,code);
    }
  }
  function entry(f) {
    const folder = (!f.fid || String(f.fid)==='0') && !Number(f.iv) && String(f.is_dir)!=='0';
    const id = String(folder ? f.cid : f.fid);
    if (!/^[1-9]\d*$/.test(id) || !f.n) throw Error('无法校验目录条目，已停止。');
    return {folder,id,name:f.n};
  }
  async function children(cid) {
    const rows = [], ids = new Set();
    for (let i=0;i<30;i++) {
      const j = await query(filesAPI,{aid:1,cid,offset:rows.length,limit:200,show_dir:1,fc_mix:1});
      if (String(j.cid ?? cid)!==cid || !Array.isArray(j.data) || Number(j.offset ?? rows.length)!==rows.length)
        throw Error('目录校验失败，请刷新重试。');
      for (const f of j.data) {
        const item = entry(f);
        if (ids.has(item.id) || String((item.folder ? f.pid : f.cid) ?? cid)!==cid) throw Error('目录发生变化，请重新扫描。');
        ids.add(item.id);
        rows.push(item);
      }
      if (j.count == null ? j.data.length<200 : rows.length===Number(j.count)) return rows;
      if (!j.data.length) break;
    }
    throw Error('目录读取不完整，请稍后重试。');
  }
  function lookup(rows,name) {
    const hits = rows.filter(x=>norm(x.name)===norm(name));
    if (hits.length>1 || hits.some(x=>!x.folder)) throw Error('同名冲突，请手动检查。');
    return hits[0];
  }
  const configKey='ltx.storage.v31';
  function settings() {
    const saved=GM_getValue(configKey);
    if (saved) return saved;
    return {mode:'cloud',scope:GM_getValue('ltx.legacyCloud')===false?'only':'both',path:[]};
  }
  const nameOf=c=>c.mode==='cloud'?'云下载':c.mode==='ltx'?'LTXLIB':'';
  const displayPath=(c=settings())=>'/'+(nameOf(c)||c.path.map(x=>x.name).join('/'));
  async function selectedRoot(c,rows) {
    if (nameOf(c)) return lookup(rows.filter(x=>x.name===nameOf(c)),nameOf(c))?.id;
    if (c.mode!=='custom'||!Array.isArray(c.path)||!c.path.length) throw Error('请先选择缓存目录。');
    let id;
    for (const step of c.path) {
      if (id) rows=await children(id);
      if (!rows.some(r=>r.folder && r.id===step.id && r.name===step.name))
        throw Error('自定义目录已变化或账号已切换，请重新选择缓存目录。');
      id=step.id;
    }
    return id;
  }
  async function libraries() {
    const c=settings(),rows=await children('0'),root=await selectedRoot(c,rows);
    const path=displayPath(c);
    if (c.scope==='all') return {root,ids:['0'],label:'全盘',path};
    const cloud=c.scope==='both'?lookup(rows.filter(x=>x.name==='云下载'),'云下载')?.id:undefined;
    const old=cloud!==root?cloud:undefined;
    return {root,old,ids:[root,old].filter(Boolean),label:[root&&path,old&&'/云下载'].filter(Boolean).join('、')||path,path};
  }
  async function ensureLibrary() {
    const c=settings(),rows=await children('0'),root=await selectedRoot(c,rows);
    if (root) return root;
    const name=nameOf(c);
    if (!name || GM_getValue('ltx.createRoot')===false) throw Error('请先在网盘根目录新建 '+name+'，或修改缓存设置。');
    if (lookup(rows,name)) throw Error('缓存目录名称冲突，请核对大小写。');
    await write115('add',{pid:'0',cname:name});
    return cloudRoot();
  }
  async function cloudRoot() {
    const c=settings(),root=await selectedRoot(c,await children('0'));
    if (!root) throw Error('未找到缓存目录 '+displayPath(c)+'，请先创建。');
    return root;
  }
  const project='https://github.com/pliskinfree/ltx-115-player';
  const raw='https://raw.githubusercontent.com/pliskinfree/ltx-115-player/';
  const manifest=raw+'main/update.json';
  const currentVersion='3.2.0-beta.1';
  const day=86400000;
  function versionParts(v) {
    const m=typeof v==='string' && /^(\d{1,8})\.(\d{1,8})\.(\d{1,8})(?:-beta\.(\d{1,8}))?$/.exec(v);
    if (!m) throw Error('版本号格式异常');
    return [+m[1],+m[2],+m[3],m[4]===undefined?Infinity:+m[4]];
  }
  function newer(a,b) {
    const x=versionParts(a),y=versionParts(b);
    const i=x.findIndex((n,j)=>n!==y[j]);
    return i>=0 && x[i]>y[i];
  }
  let pendingUpdate, notice;
  function fetchUpdate() {
    if (pendingUpdate) return pendingUpdate;
    pendingUpdate=new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('无法检查更新，请稍后重试或查看 GitHub。'));
      GM_xmlhttpRequest({
        method:'GET',url:manifest,anonymous:true,timeout:10000,nocache:true,redirect:'error',
        onabort:fail,onerror:fail,ontimeout:fail,
        onload(r) {
          try {
            if (r.status!==200 || (r.finalUrl && r.finalUrl!==manifest) || r.responseText.length>8192) return fail();
            const {version,notes}=JSON.parse(r.responseText);
            if (!Array.isArray(notes) || !notes.every(n=>typeof n==='string')) return fail();
            const fresh=newer(version,currentVersion);
            GM_setValue('ltx.update.checked',Date.now());
            resolve(fresh?{version,notes:notes.slice(0,5).map(n=>n.slice(0,120))}:null);
          } catch { fail(); }
        }
      });
    }).finally(()=>{pendingUpdate=null;});
    return pendingUpdate;
  }
  function updateLink(add,parent,label,url) {
    const a=add(parent,'a',label);
    a.href=url;
    a.target='_blank';
    a.rel='noopener noreferrer';
    return a;
  }
  function updateCard(add,box,{version,notes},close) {
    box.replaceChildren();
    add(box,'strong','发现新版本 · '+currentVersion+' → '+version);
    const list=add(box,'ul');
    for (const note of notes) add(list,'li',note);
    updateLink(add,box,'立即更新',raw+'v'+version+'/ltx-player.user.js');
    updateLink(add,box,'更新日志',project+'/releases/tag/v'+version);
    const actions=add(box,'div');
    add(actions,'button','稍后提醒').onclick=()=>{
      GM_setValue('ltx.update.later',{version,until:Date.now()+day});
      close();
    };
    add(actions,'button','跳过此版本').onclick=()=>{
      GM_setValue('ltx.update.skip',version);
      close();
    };
  }
  function updateSettings(add,d) {
    const area=add(d,'div');
    add(area,'small','当前版本 '+currentVersion+' ');
    const btn=add(area,'button','检查更新');
    updateLink(add,area,'GitHub 项目',project);
    const result=add(area,'div');
    btn.onclick=async()=>{
      btn.disabled=true;
      result.textContent='正在检查…';
      try {
        const fresh=await fetchUpdate();
        if (!d.open) return;
        notice?.remove();
        if (fresh) updateCard(add,result,fresh,()=>result.replaceChildren());
        else result.textContent='当前已是最新版本。';
      } catch(e) { result.textContent=e.message; }
      finally { btn.disabled=false; }
    };
  }
  async function autoUpdate() {
    if (document.hidden || GM_getValue('ltx.update.enabled')===false || notice?.isConnected) return;
    const now=Date.now(),last=Number(GM_getValue('ltx.update.checked',0)||0);
    if (now>=last && now-last<day) return;
    GM_setValue('ltx.update.checked',now);
    try {
      const fresh=await fetchUpdate(), later=GM_getValue('ltx.update.later');
      if (!fresh || GM_getValue('ltx.update.enabled')===false || GM_getValue('ltx.update.skip')===fresh.version) return;
      if (later?.version===fresh.version && later.until>Date.now()) return;
      const host=notice=document.createElement('div');
      const shadow=host.attachShadow({mode:'closed'});
      function add(parent,tag,text='') {
        const node=document.createElement(tag);
        node.textContent=text;
        parent.append(node);
        return node;
      }
      add(shadow,'style',`
        aside{position:fixed;right:16px;bottom:16px;z-index:2147483646;width:min(360px,calc(100vw - 72px));max-height:70vh;overflow:auto;padding:18px;background:#162332;color:#f4f8fb;font:14px/1.6 system-ui;border:1px solid #405466;border-radius:14px;box-shadow:0 8px 38px #0005;overflow-wrap:anywhere}
        ul{padding-left:20px;color:#cedce6}a{color:#83dcd2;margin-right:14px}a:first-of-type{background:#00776e;color:white;padding:6px 12px;border-radius:7px;text-decoration:none}
        button{background:none;border:0;padding:0;color:#c0ccda;margin:16px 16px 0 0;cursor:pointer}button:hover{text-decoration:underline}
      `);
      const box=add(shadow,'aside');
      box.setAttribute('role','status');
      updateCard(add,box,fresh,()=>host.remove());
      document.body.append(host);
    } catch { /* Network failures must not interrupt playback. */ }
  }

  const controls=[
    ['ltx.createRoot','首次下载时自动创建缺失的预设目录',true],
    ['ltx.bridge','接管原站 115 下载按钮',true],
    ['allowCloudAdd','播放未命中时自动提交云下载',false],
    ['archive.new','新任务按首位演员自动建子目录归档',false],
    ['ltx.markOnPlay','播放时同步原站「已添加」',true],
    ['ltx.largeFirst','多资源优先大文件',false],
    ['ltx.switchVersion','默认资源失败后尝试其他版本',false],
    ['ltx.update.enabled','每天检查 GitHub 并在站内提醒更新',true]
  ];
  function openSettings() {
    if (panel?.isConnected) return;
    const host=panel=document.createElement('div'), shadow=host.attachShadow({mode:'closed'});
    document.body.append(host);
    function add(parent,tag,text='') {
      const el=document.createElement(tag);
      el.textContent=text;
      parent.append(el);
      return el;
    }
    add(shadow,'style',`
      dialog{color-scheme:light dark;background:Canvas;color:CanvasText;font:15px/1.55 system-ui;width:min(460px,84vw);padding:22px;border:0;border-radius:16px;max-height:82vh;overflow:auto;overflow-wrap:anywhere}
      dialog::backdrop{background:#101821a8} h2,p{margin:0 0 10px} p,small{opacity:.8;font-size:13px}
      label{display:flex;align-items:center;gap:9px;padding:5px 0} input{accent-color:#078679;width:17px;height:17px}
      select,button{color:inherit;background:Canvas;border:1px solid #87969a88;border-radius:8px;padding:8px;font:inherit;cursor:pointer}
      select{flex:1;min-width:0}button{margin:4px 6px 4px 0}button:hover{border-color:#078679}
      section{max-height:180px;overflow:auto}section button{display:block;text-align:left;width:100%;margin:3px 0}
      footer{margin-top:12px} footer button:first-child{background:#00776e;color:white;padding:9px 18px}button:disabled{opacity:.5}
      a{color:light-dark(#006b62,#83dcd2);margin-right:12px} ul{padding-left:20px}
      output{display:block;color:light-dark(#ad3919,#ffac91)}
    `);
    const d=add(shadow,'dialog'), draft={...settings()};
    d.onclose=()=>host.remove();
    add(d,'h2','LTX 云播放助手');
    const cloud=add(add(d,'label','默认网盘'),'select');
    add(cloud,'option','115 网盘').value='115';
    add(cloud,'option','PikPak').value='pikpak';
    cloud.value=provider();
    const ppPane=add(d,'div'),drivePane=add(d,'div');
    add(ppPane,'p','播放和单条下载使用 PikPak 根目录下的 LTXLIB。请先登录并创建该目录。暂不支持批量下载和演员归档。');
    add(ppPane,'p','手动下载会直接尝试创建任务，不自动播放。不会更改 115 的已添加记录。');
    const syncPanes=()=>{
      const pp=cloud.value==='pikpak';
      ppPane.hidden=!pp;
      drivePane.hidden=pp;
    };
    syncPanes();
    add(drivePane,'p','新下载和整理使用所选目录。切换目录不会移动旧文件。');
    function select(label,key,items) {
      const el=add(add(drivePane,'label',label),'select');
      for (const [value,text] of items) add(el,'option',text).value=value;
      el.value=draft[key];
      el.onchange=()=>{draft[key]=el.value; render();};
    }
    select('缓存目录','mode',[['cloud','云下载'],['ltx','LTXLIB'],['custom','自定义已有目录']]);
    const picker=add(drivePane,'div'), path=add(picker,'strong'), nav=add(picker,'div'), folders=add(picker,'section');
    const browse=add(nav,'button','从根目录选择'),up=add(nav,'button','上一级'),choose=add(nav,'button','选用当前目录');
    let trail=[],ticket=0;
    function render() {
      ticket++;
      save.disabled=false;
      picker.hidden=draft.mode!=='custom';
      path.textContent=draft.path.length?'已选 /'+draft.path.map(x=>x.name).join('/'):'尚未选择目录';
      folders.replaceChildren();
      up.hidden=choose.hidden=true;
      error.textContent='';
    }
    async function visit(next) {
      const token=++ticket;
      save.disabled=true;
      up.hidden=choose.hidden=true;
      folders.textContent='读取中…';
      try {
        const rows=await children(next.at(-1)?.id||'0');
        if (ticket!==token || !d.open) return;
        trail=next;
        folders.replaceChildren();
        add(folders,'small','浏览 /'+trail.map(x=>x.name).join('/'));
        choose.hidden=up.hidden=!trail.length;
        const dirs=rows.filter(x=>x.folder);
        for (const {name,id} of dirs) add(folders,'button','📁 '+name).onclick=()=>visit([...trail,{name,id}]);
        if (!dirs.length) add(folders,'p','没有下级目录');
        folders.scrollTop=0;
      } catch(e) { if (ticket===token) folders.textContent=e.message; save.disabled=false; }
    }
    browse.onclick=()=>visit([]);
    up.onclick=()=>visit(trail.slice(0,-1));
    choose.onclick=()=>{draft.path=trail;render();};
    select('检索范围','scope',[['only','仅缓存目录'],['both','缓存目录优先，再查云下载'],['all','全盘检索']]);
    add(drivePane,'p','包含子目录。全盘检索仅影响查找，不改变下载和整理位置。');
    cloud.onchange=()=>{syncPanes();render();};
    const inputs=[...controls,
      ['ltx.pp.option.submit','播放未命中时自动提交 PikPak 云下载',true],
      ['ltx.pp.option.play','自动打开 PikPak 播放器',true]
    ].map(([key,label,def])=>{
      const parent=key.startsWith('ltx.pp.')?ppPane:key==='ltx.update.enabled'?d:drivePane;
      const row=add(parent,'label'), box=add(row,'input');
      box.type='checkbox';
      box.checked=GM_getValue(key,def)??def;
      add(row,'span',label);
      return [key,box];
    });
    add(d,'p','请停用独立下载和 PikPak 脚本。Shift 点击播放只查询。保存后请刷新其他原站标签页。');
    updateSettings(add,d);
    const error=add(d,'output'),footer=add(d,'footer'),save=add(footer,'button','保存并刷新');
    add(footer,'button','取消').onclick=()=>d.close();
    save.onclick=async e=>{
      if (!e.isTrusted || save.disabled) return;
      save.disabled=true;
      const previous=ticket;
      const selected=cloud.value,config={...draft};
      try {
        if (selected==='115'&&config.mode==='custom') {
          if (!config.path.length) throw Error('请先选用一个已有目录。');
          await selectedRoot(config,await children('0'));
        }
        if (!d.open || ticket!==previous) return;
        for (const [key,box] of inputs) GM_setValue(key,box.checked);
        if(selected==='115') GM_setValue(configKey,config);
        GM_setValue(providerKey,selected);
        d.close();
        location.reload();
      } catch(err) { error.textContent=err.message; }
      finally { if (ticket===previous) save.disabled=false; }
    };
    render();
    d.showModal();
  }
  GM_registerMenuCommand('播放助手设置 · 默认网盘与缓存目录',openSettings);
  async function write115(action,fields) {
    if (!['move','add'].includes(action)) throw Error('未知整理操作。');
    const result = await request115(filesAPI+'/'+action,fields,true);
    if (![true,1,'1'].includes(result.state)) throw serviceError(result);
  }
  async function destination(root,actor,rows) {
    if (!validName(actor)) throw Error('演员名称无效。');
    let dir = lookup(rows,actor);
    if (!dir) {
      await write115('add',{pid:root,cname:actor});
      dir = lookup(await children(root),actor);
    }
    if (!dir || dir.id===root) throw Error('无法确认目标目录。');
    return dir.id;
  }
  function candidate(item) {
    const name = norm(item.name).toUpperCase().replace(/[‐‑‒–—−]/g,'-');
    if (item.folder && !/^[A-Z]{2,10}[-_ ]?\d{2,6}(?:[-_]LTX)?$/.test(name)) return;
    if (!item.folder && !/\.(MP4|MKV|AVI|MOV|WMV|M4V|TS|M2TS|FLV|WEBM|MPG|RMVB)$/.test(name)) return;
    const matches = [...name.matchAll(/(?:^|[^A-Z0-9])([A-Z]{2,10})[-_ ]?(\d{2,6})(?![A-Z0-9])/g)];
    if (matches.length!==1) return {code:'',actor:''};
    const code = matches[0][1]+'-'+matches[0][2];
    const actor = GM_getValue(actorKey(code),'');
    return {code,actor:validName(actor)?actor:''};
  }
  async function moveOne(root,item,actor) {
    const rows = await children(root);
    if (!rows.some(x=>x.id===item.id && x.name===item.name && x.folder===item.folder))
      throw Error('源项目已变更');
    const pid = await destination(root,actor,rows);
    if (pid===item.id || (await children(pid)).some(x=>norm(x.name)===norm(item.name))) throw Error('目标重名，已跳过');
    await write115('move',{fid:item.id,pid,conflict_policy:JSON.stringify({[item.id]:{action:'keep_both'}})});
    if (!(await children(pid)).some(x=>x.id===item.id)) throw Error('移动结果待核对，请重新扫描');
  }
  function detailActor(page,code) {
    const detail = page.querySelector('.detail-page');
    const actual = norm(detail?.querySelector('.code-pill:not(.done) span')?.textContent).toUpperCase();
    if (!actual || actorKey(actual)!==actorKey(code)) return null;
    const first = firstActorLabel(detail);
    if (!first) return null;
    const name = norm(first.textContent);
    return validName(name) ? name : '';
  }
  function missingGroups(cards) {
    const groups = new Map();
    for (const c of cards) {
      if (c.edited || c.input.value.trim() || !c.code) continue;
      if (!groups.has(c.code)) groups.set(c.code,[]);
      groups.get(c.code).push(c);
    }
    return groups;
  }
  function fillActor(group,code,name) {
    if (!validName(name)) return 0;
    const old = GM_getValue(actorKey(code),'');
    if (old && old!==name) return 0;
    GM_setValue(actorKey(code),name);
    let count=0;
    for (const c of group) {
      if (c.edited || c.input.value.trim() || c.code!==code) continue;
      c.input.value=name;
      c.note.textContent='原站首位演员';
      count++;
    }
    return count;
  }
  // Use one visible, same-origin detail window, matching the displayed code on each visit.
  async function lookupActor(w,code,active) {
    const url = new URL('/movie/'+encodeURIComponent(code),location.origin);
    w.location.replace(url.href);
    for (let tick=0;tick<50;tick++) {
      await new Promise(done=>setTimeout(done,250));
      if (!active() || w.closed) throw Error('已停止补查');
      if (w.location.pathname!==url.pathname) continue;
      if (w.document.querySelector('iframe[src*="challenges.cloudflare.com"], #challenge-running'))
        throw Error('原站需要验证，已暂停补查');
      const actor = detailActor(w.document,code);
      if (actor!==null) return actor;
    }
    return '';
  }

  let panel;
  async function preview() {
    if (panel?.isConnected) return;
    const host = panel = document.createElement('div');
    const shadow = host.attachShadow({mode:'closed'});
    document.body.append(host);
    function add(parent,tag,text='') {
      const node = document.createElement(tag);
      node.textContent=text; parent.append(node); return node;
    }
    add(shadow,'style',`
      dialog{background:#fff;color:#203245;font:15px/1.6 system-ui;width:min(760px,88vw);border:0;border-radius:18px;padding:24px;max-height:80vh}
      dialog::backdrop{background:#10233599} h2{margin:0} p{color:#44576b}
      section{overflow:auto;max-height:46vh} section>div{display:grid;grid-template-columns:22px 1fr 35%;align-items:center;padding:10px 4px;gap:10px;border-bottom:1px solid #e4ebee;overflow-wrap:anywhere}
      input[type=text]{width:90%;padding:7px;border:1px solid #ccd6db;border-radius:6px;color:#182530;background:white}
      button{padding:9px 16px;background:#00776e;color:white;border:0;border-radius:8px;margin:12px 10px 0 0;cursor:pointer}button:disabled{opacity:.5}
    `);
    const d = add(shadow,'dialog');
    add(d,'h2','整理 '+displayPath());
    const info = add(d,'p','正在读取 '+displayPath()+' 第一层…');
    const list = add(d,'section');
    const status = add(d,'p');
    const lookupBtn = add(d,'button','从原站补查');
    lookupBtn.disabled=true;
    const next = add(d,'button','核对所选');
    const close = add(d,'button','关闭');
    next.disabled=true;
    close.onclick=()=>d.close();
    d.onclose=()=>host.remove();
    d.showModal();
    try {
      const root = await cloudRoot(), rows = await children(root), cards=[];
      if (!d.open) return;
      for (const item of rows) {
        const plan = candidate(item);
        if (!plan) continue;
        const row = add(list,'div'), box=add(row,'input');
        box.type='checkbox';
        const label = add(row,'span',(item.folder?'整目录 · ':'')+item.name);
        const note = add(label,'small',plan.actor?'本地记录':plan.code?'可补查':'番号不明确');
        note.style.cssText='display:block;color:#65768a';
        const input=add(row,'input');
        input.type='text'; input.value=plan.actor; input.placeholder='待确认 · 填写演员名';
        const card={row,box,input,item,code:plan.code,note};
        input.oninput=()=>{card.edited=true;note.textContent='手动编辑';};
        cards.push(card);
      }
      info.textContent='共 '+cards.length+' 项可检查。仅整理勾选项，按首位演员建议目录。空白项可手填，已有演员和特殊目录不动。';
      const missing=missingGroups(cards).size;
      lookupBtn.disabled=!missing;
      lookupBtn.textContent='从原站补查（'+missing+'）';
      if (missing) status.textContent='点击后将用一个临时窗口逐个访问原站详情，仅查询空白项的番号。可能产生浏览记录。';
      let stop=false, busy=false, child;
      d.onclose=()=>{ stop=true; child?.close(); host.remove(); };
      lookupBtn.onclick=async e=>{
        if (!e.isTrusted) return;
        if (busy) {stop=true;return;}
        const groups=missingGroups(cards);
        if (!groups.size) {status.textContent='没有可补查的空白项。';return;}
        child=window.open('about:blank','_blank','popup,width=800,height=720');
        if (!child) {status.textContent='请允许本站弹出窗口后重试。';return;}
        child.opener=null;
        busy=true; stop=false; next.disabled=true;
        lookupBtn.textContent='停止补查';
        let count=0, i=0, failures=0;
        try {
          for (const [code,group] of groups) {
            if (stop || !d.open || child.closed) throw Error('已停止补查');
            status.textContent='正在查 '+code+' · '+(++i)+' / '+groups.size+'，已补齐 '+count+' 项';
            const name=await lookupActor(child,code,()=>d.open&&!stop);
            const added=fillActor(group,code,name);
            count+=added;
            for (const c of group) if (!c.edited && !c.input.value)
              c.note.textContent=name?'演员记录冲突，请核对':'未读取到首位演员';
            failures=name?0:failures+1;
            if (failures>=3) throw Error('连续三次未读取到演员，请检查原站页面');
            if (i<groups.size) await new Promise(done=>setTimeout(done,1000));
          }
          status.textContent='已补齐 '+count+' 项，请核对后勾选。未移动任何文件。';
        } catch(err) { status.textContent=err.message+'。已补齐 '+count+' 项。'; }
        finally {
          child.close(); busy=false; next.disabled=false;
          lookupBtn.textContent='继续补查（'+missingGroups(cards).size+'）';
          lookupBtn.disabled=!missingGroups(cards).size;
        }
      };
      next.disabled=!cards.length;
      next.onclick=e=>{
        if (!e.isTrusted) return;
        try {
          const choices=cards.filter(c=>c.box.checked).map(c=>({...c,actor:norm(c.input.value)}));
          if (!choices.length || choices.some(c=>!validName(c.actor))) throw Error('请勾选项目并补齐演员名。');
          const labels=choices.map(c=>c.item.name+' → '+(lookup(rows,c.actor)?'':'[新建] ')+displayPath()+' / '+c.actor);
          lookupBtn.remove();
          list.replaceChildren();
          choices.forEach((c,i)=>{c.result=add(list,'p',labels[i]);});
          status.textContent='请核对以上 '+choices.length+' 项。文件夹将连同全部内容一起移动。';
          next.textContent='确认移动';
          next.onclick=async ev=>{
            if (!ev.isTrusted || next.disabled) return;
            next.disabled=true;
            let ok=0;
            try {
              if (await cloudRoot()!==root) throw Error('缓存目录已变化');
              for (const c of choices) {
                if (!d.open) break;
                status.textContent='处理中，关闭后停止后续项目。';
                try { await moveOne(root,c.item,c.actor); ok++; c.result.textContent+=' · 已验证'; }
                catch (err) { c.result.textContent+=' · '+err.message; }
              }
              status.textContent='已验证 '+ok+' / '+choices.length+' 项。其余请检查上方提示。';
            } catch(err) { status.textContent=err.message; }
          };
        } catch(err) { status.textContent=err.message; }
      };
    } catch(err) { info.textContent=err.message; }
  }
  const autoSort = ()=>(GM_getValue('archive.new')??false)===true;
  if(!usePik) GM_registerMenuCommand('整理缓存目录 · 预览',preview);
  const largeFirst=()=>GM_getValue('ltx.largeFirst',false)===true;
  const retryVersion=()=>GM_getValue('ltx.switchVersion',false)===true;
  function versionSize(url) {
    if (!/^ed2k:/i.test(url)) return 'task';
    const bytes=url.split('|')[3];
    if (!/^[1-9]\d*$/.test(bytes)) throw Error('该资源没有有效文件大小。');
    return bytes;
  }
  function sameSize(f,expected) {
    return !expected || expected==='task' || String(f.s??f.file_size??f.size)===expected;
  }
  function displaySize(bytes) {
    const gb=Number(bytes)/1024**3;
    return gb>=1024?(gb/1024).toFixed(2)+' TB':gb>=1?gb.toFixed(2)+' GB':Math.max(1,Math.round(gb*1024))+' MB';
  }
  function sizeRank(label) {
    const m=/^([\d.]+)\s*(MB|GB|TB)$/i.exec(label.trim());
    return m ? Number(m[1])*1024**(['MB','GB','TB'].indexOf(m[2].toUpperCase())+2) : 0;
  }
  function resources(dialog) {
    return [...dialog.querySelectorAll('.res-list .res-row')].map(row=>({
      row,copy:row.querySelector('.res-acts .copy-act'),
      label:norm(row.querySelector('.res-meta .size')?.textContent),
      preferred:row.classList.contains('is-default')
    })).filter(x=>x.copy && !x.copy.disabled);
  }
  async function openVersions(trigger,code,active) {
    if (!trigger.isConnected || codeFor(trigger)!==code) throw Error('作品卡片已变化，请重新选择。');
    trigger.click();
    for (let i=0;i<35 && active();i++) {
      await new Promise(done=>setTimeout(done,100));
      const d=document.querySelector(pickerSelector+'[open]');
      if (d && pickerCode(d)===code && resources(d).length) return d;
    }
    throw Error('无法读取资源列表，请点击卡片上的资源数量手动选择。');
  }
  function chooseRow(d,code,large,skip) {
    if (!d.open || pickerCode(d)!==code) throw Error('资源列表已关闭或番号变化。');
    const choices=resources(d).filter(item=>item.copy!==skip);
    if (large) choices.sort((a,b)=>sizeRank(b.label)-sizeRank(a.label));
    else choices.sort((a,b)=>Number(b.preferred)-Number(a.preferred));
    if (!choices.length) throw Error('没有可用的其他资源。');
    return choices[0];
  }
  async function checkVersions(d,button) {
    const code=pickerCode(d);
    const active=()=>d.open && pickerCode(d)===code && button.isConnected;
    button.disabled=true;
    button.textContent='查询中…';
    try {
      codePattern(code);
      const libs=await libraries();
      const found=new Map();
      for (const dir of libs.ids) {
        if (!active()) return;
        const matches=await searchCandidates(code,active,dir);
        if (matches) for (const [id,f] of matches) found.set(id,f);
      }
      if (!active()) return;
      for (const item of resources(d)) {
        const same=[...found.values()].some(f=>sizeRank(item.label)>0 && displaySize(f.s??f.file_size??f.size)===item.label);
        const meta=item.row.querySelector('.res-meta');
        if (!meta) continue;
        meta.querySelector('.ltx-match')?.remove();
        if (!same) continue;
        const badge=document.createElement('span');
        badge.className='ltx-match';
        badge.style.color='#27b697';
        badge.textContent='115 疑似已有';
        badge.title='番号和显示大小相同，播放时再核对精确字节数';
        meta.append(badge);
      }
      button.textContent=found.size?'重查 115':'未搜到 · 重查';
    } catch(err) { button.textContent='查询失败 · 重试'; button.title=err.message; }
    finally {button.disabled=false;}
  }
  function decoratePicker() {
    const d=document.querySelector(pickerSelector+'[open]');
    if (!d) return;
    const header=d.querySelector('.head-title');
    if (header && !header.querySelector('.ltx-check')) {
      const button=document.createElement('button');
      button.type='button';button.className='ltx-check';button.textContent='查 115';
      button.style.cssText='color:inherit;border:1px solid #8888;border-radius:6px;padding:4px 8px;cursor:pointer;background:transparent;font-size:13px';
      button.onclick=e=>{e.stopPropagation();if(e.isTrusted) checkVersions(d,button);};
      header.append(button);
    }
  }

  const pending = new Map();
  async function play(copy,readOnly) {
    const w = window.open('about:blank','_blank','popup,width=1060,height=680');
    if (!w) {
      const hint = document.createElement('span');
      hint.textContent = '请允许本站弹出窗口后重试';
      copy.after(hint);
      setTimeout(()=>hint.remove(),6000);
      return;
    }
    w.opener = null;
    const doc = w.document;
    doc.title = '115 · 在线播放';
    doc.body.style.cssText = 'margin:0;display:grid;place-content:center;text-align:center;background:#101622;color:white;font:16px system-ui';
    const heading = doc.createElement('h2'), status = doc.createElement('p'), help = doc.createElement('a');
    const code = codeFor(copy);
    heading.textContent = code || '115 在线播放';
    help.href = 'https://115.com/storage/allfiles';
    help.rel = 'noreferrer noopener';
    help.target = '_blank';
    help.style.color = '#80cbff';
    help.textContent = '查看 115 网盘';
    doc.body.append(heading,status,help);
    const active = () => { try { return !w.closed && w.document === doc; } catch { return false; } };
    const show = msg => { if (active()) status.textContent = msg; };
    try {
      show('正在检查 115 云下载…');
      codePattern(code);
      const manual=copy.closest(pickerSelector);
      const trigger=manual?null:copy.parentElement.querySelector('.copy-multi');
      const scope=copy.closest('.card[data-code], .detail-page');
      const actor=scope?rememberActor(scope,code):GM_getValue(actorKey(code),'');
      const mark=makeMarker(code,readOnly);
      const large=largeFirst();
      let d=manual, rowCopy=copy;
      if (trigger && large) {
        d=await openVersions(trigger,code,active);
        rowCopy=chooseRow(d,code,true).copy;
      }
      const tried=new Set();
      let video;
      for (let attempt=0;attempt<2 && active();attempt++) {
        if (d && (!d.open || pickerCode(d)!==code || !d.contains(rowCopy))) throw Error('资源已变更，请重新选择。');
        const url=selectedLink(rowCopy);
        const expected=manual||trigger?versionSize(url):'';
        const key=code+':'+(identity(url)||url);
        if (tried.has(key)) throw Error('备用链接与原链接相同，已停止。');
        tried.add(key);
        heading.textContent=code+(expected && expected!=='task'?' · '+displaySize(expected):'');
        const previous=pending.get(key);
        if (previous && !previous.closed) {
          w.close();previous.focus();return;
        }
        pending.set(key,w);
        try {
          video=await prepare(url,show,active,code,readOnly,validName(actor)?actor:'',mark,expected);
          break;
        } catch(err) {
          if (!err.failedTask || attempt || manual || !trigger || readOnly || !retryVersion() || !active()) throw err;
          show('任务失败，正在切换备用资源…');
          if (!d) d=await openVersions(trigger,code,active);
          const skip=rowCopy===copy?resources(d).find(x=>x.preferred)?.copy:rowCopy;
          rowCopy=chooseRow(d,code,large,skip).copy;
        } finally {
          if (pending.get(key)===w) pending.delete(key);
        }
      }
      if (d && !manual && d.open && pickerCode(d)===code) d.close();
      if (!active()) return;
      pickVideo([video], code);
      const pc = video?.pc || video?.pick_code;
      if (!/^[a-z0-9_-]{5,64}$/i.test(pc || '')) throw Error('没有可用的播放标识。');
      mark();
      const a = doc.createElement('a');
      a.href = 'https://115.com/players/video/'+pc;
      a.rel = 'noreferrer';
      a.referrerPolicy = 'no-referrer';
      a.textContent = '进入播放器';
      a.style.color = '#80cbff';
      status.replaceChildren(a);
      a.click();
    } catch (e) { show(e.message); }
  }
  // Playback and explicit site downloads share the same directory policy.
  const submitting=new Map();
  async function saveToLibrary(url,root,actor,active,show) {
    const key=identity(url)||url;
    if (submitting.has(key)) throw Error('此链接正在提交，请稍后查看。');
    const token={};
    submitting.set(key,token);
    try {
      let dir=root;
      if (validName(actor) && autoSort()) {
        show('正在确认首位演员目录 · '+actor);
        const rows=await children(root);
        if (!active()) return;
        dir=await destination(root,actor,rows);
      }
      if (!active()) return;
      if (await cloudRoot()!==root || !await inside(root,dir)) throw Error('缓存目录已变化，未提交。');
      if (active()) return await submitTask(url,dir);
    } finally {
      submitting.delete(key);
    }
  }

  // The site sends one link per request, including in its sequential batch loop.
  function installDownloadBridge() {
    const data=document.documentElement.dataset;
    if (Number(data.ltx115)>0) return;
    let single, batch;
    document.addEventListener('click',e=>{
      if (!e.isTrusted) return;
      const button=e.target.closest?.('button');
      if (!button) return;
      if (button.matches('dialog[aria-labelledby="batch-title"] .option.primary')) {
        const count=Number(button.textContent.match(/\d+/)?.[0]);
        batch={left:Math.min(count||1,500),until:Date.now()+1500};
        single=null;
        return;
      }
      if (!button.matches('.card .add-btn, .res-btn.add-btn, .res-row .add-act')) return;
      const code=codeFor(button);
      const node=button.closest('.card[data-code], .detail-page');
      const actor=code && node ? rememberActor(node,code) : '';
      single={code,actor,until:Date.now()+1500};
    },true);

    async function handle(req,test) {
      if(provider()!=='115') throw Error('网盘设置已变化，请刷新页面。');
      if (String(req.target?.type??'115')!=='115') throw Error('助手只接管 115，请在下载设置选择 115。');
      if (test) {
        await cloudRoot();
        return {ok:true,msg:'已找到 '+displayPath()};
      }
      if (!Array.isArray(req.urls) || req.urls.length!==1 || !supportedLink(req.urls[0]))
        throw Error('需要一条有效的 ED2K 或磁力链接。');
      const link=req.urls[0];
      const click=single && single.until>=Date.now()?single:null;
      single=null;
      const group=!click && batch?.left>0 && batch.until>=Date.now()?batch:null;
      if (!click && !group) throw Error('请通过页面下载按钮提交。');
      if (group) { group.left--; group.until=0; }
      const name=/^ed2k:/i.test(link)?link.split('|')[2]:new URL(link).searchParams.get('dn');
      let decoded=name||'';
      try { decoded=decodeURIComponent(decoded); } catch {}
      const fromName=candidate({name:decoded,folder:false});
      const code=click?.code || fromName?.code;
      const actor=click?.actor || (code && GM_getValue(actorKey(code),''));
      const deadline=Date.now()+26000;
      const result=await saveToLibrary(link,await ensureLibrary(),actor,()=>Date.now()<deadline,()=>{});
      if (!result) throw Error('目录查询超时，未提交。');
      if (group && group===batch) group.until=Date.now()+3000;
      return {ok:true,existed:!!result.existed,msg:result.existed?'115 已有任务':'已提交至 '+displayPath()};
    }
    for (const kind of ['add','test']) {
      document.addEventListener('ltx115:'+kind,async e=>{
        if (data.ltx115!=='1' || typeof e.detail!=='string') return;
        let req;
        try {req=JSON.parse(e.detail);} catch {return;}
        if (!/^r\d+$/.test(req?.id)) return;
        let result;
        try {result=await handle(req,kind==='test');}
        catch(err){result={ok:false,stop:true,msg:err.message || '115 提交失败'};}
        document.dispatchEvent(new CustomEvent('ltx115:result',{detail:JSON.stringify({id:req.id,...result})}));
      });
    }
    data.ltx115='1';
  }

  function routeDownload(e){
    if(!e.isTrusted) return;
    const b=e.target.closest?.('button');
    if(!b) return;
    const batch=b.matches('dialog[aria-labelledby="batch-title"] .option.primary');
    if(!batch&&!b.matches('.card .add-btn, .res-btn.add-btn, .res-row .add-act')) return;
    if(!usePik&&provider()==='115') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if(!sameProvider()) return;
    if(batch) return notifyCloud('PikPak 暂不支持批量下载，请逐条添加。');
    const scope=b.closest('.res-row, .card, .detail-page, .hero-info');
    const copies=scope?.querySelectorAll(b.matches('.res-row .add-act')?'.res-acts .copy-act':'.copy-btn');
    if(copies?.length!==1||copies[0].disabled) return notifyCloud('未能确认唯一资源，请打开资源列表后再试。');
    pikpak.launch(copies[0],b,e.shiftKey,true);
  }
  window.addEventListener('click',routeDownload,true);
  if (!usePik&&GM_getValue('ltx.bridge')!==false) installDownloadBridge();
  function decorate() {
    if(!usePik){indexPage();decoratePicker();}
    for (const copy of document.querySelectorAll('.card .copy-btn, .res-btn.copy-btn, .res-row .res-acts .copy-act')) {
      if (copy.disabled || copy.nextElementSibling?.classList.contains('ltx-play')) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ltx-play';
      b.textContent = '▶ 播放';
      b.title = !canAdd() ? '只读播放 · 仅查询允许的目录' : '通过 115 播放，按住 Shift 点击只查询，否则未命中会提交云下载';
      b.style.cssText = 'border:none;border-radius:8px;background:#007c72;color:white;font:600 13px system-ui;padding:6px 9px;cursor:pointer;white-space:nowrap;flex-shrink:0';
      b.onclick=e=>{
        e.stopPropagation();
        if(!e.isTrusted||!sameProvider()) return;
        if(usePik) pikpak.launch(copy,b,e.shiftKey);
        else play(copy,e.shiftKey);
      };
      if (copy.matches('.copy-act')) {
        copy.parentElement.style.flexWrap='wrap';
        b.title='只播放这一条资源，不自动换版本。Shift 点击只读查询';
      }
      if(usePik){
        b.style.background='#3166eb';
        b.title='通过 PikPak 播放 · Shift 点击仅查询';
      }else b.title='115 · '+b.title;
      copy.after(b);
    }
  }
  let frame;
  new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(()=>{ frame=0; decorate(); });
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
  decorate();
  autoUpdate();
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) autoUpdate(); });

})();
