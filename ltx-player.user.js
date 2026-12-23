// ==UserScript==
// @name         LTX · 115 播放助手
// @namespace    ltx-115
// @version      3.0.0-beta.10
// @description  从资源卡片打开 115 播放器，按番号查找已有视频，预览并整理云下载目录。
// @author       pliskinfree
// @license      MIT
// @homepageURL  https://github.com/pliskinfree/ltx-115-player
// @supportURL   https://github.com/pliskinfree/ltx-115-player/issues
// @updateURL    https://raw.githubusercontent.com/pliskinfree/ltx-115-player/main/ltx-player.user.js
// @downloadURL  https://raw.githubusercontent.com/pliskinfree/ltx-115-player/main/ltx-player.user.js
// @match        https://ltxlib.dpdns.org/*
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      webapi.115.com
// @connect      clouddownload.115.com
// @run-at       document-end
// ==/UserScript==

(() => {
  'use strict';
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
  async function submitTask(link, folder) {
    if (!supportedLink(link)) throw Error('资源链接无效。');
    const fields = {ac:'add_task_urls','url[0]':link};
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
  async function diagnose(link,active,log) {
    if (!supportedLink(link) || !/^ed2k:/i.test(link)) throw Error('请粘贴完整的单条 ED2K 文件链接。');
    const size=link.split('|')[3];
    let name=link.split('|')[2];
    try {name=decodeURIComponent(name);} catch {}
    const match=norm(name).toUpperCase().match(/(?:^|[^A-Z0-9])([A-Z]{2,12})[-_ ]?(\d{2,7})(?![A-Z0-9])/);
    const code=match ? match[1]+'-'+match[2] : '';
    log((code||'未提取到番号')+' · '+size+' 字节');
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
    for (const word of new Set([code,code.replace('-',''),code.replace('-','_')])) {
      if (!active()) return;
      log('按番号搜索网盘…',true);
      const r=await query(filesAPI+'/search',{cid:0,search_value:word,limit:200,offset:0});
      if (!Array.isArray(r.data)) throw Error('文件搜索返回格式异常。');
      if (r.data.length>=200 || Number(r.count)>r.data.length) partial=true;
      for (const f of r.data) {
        const id=f.fid||f.file_id;
        if (!Number(id) || !codePattern(code).test(norm(f.n||f.file_name))) continue;
        results.set(String(id),f);
      }
    }
    const exact=[...results.values()].filter(f=>String(f.s??f.file_size)===size);
    log('番号匹配 '+results.size+' 个文件，其中 '+exact.length+' 个字节数相同。'+(partial?'搜索结果可能不全。':''));
    for (const f of exact.slice(0,5)) log('同大小候选 · '+(f.pc||f.pick_code?'有播放标识':'缺少播放标识'),false,f.cid);
    log('仅核对元数据。未找到不代表文件已删除。');
  }
  GM_registerMenuCommand('诊断 ED2K 任务（只读）',()=>{
    const host=document.createElement('div');
    const root=host.attachShadow({mode:'closed'});
    document.body.append(host);
    const add=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;root.append(el);return el;};
    add('style','dialog{background:white;color:#203245;width:min(590px,85vw);border:none;border-radius:16px;padding:25px;font:15px/1.6 system-ui}dialog::backdrop{background:#132135aa}textarea{width:100%;height:75px}button{cursor:pointer;background:#06766c;color:white;border:none;padding:9px 15px;margin:10px 10px 0 0;border-radius:8px}a{color:#06766c}p{margin:8px 0}');
    const d=add('dialog');
    function field(tag,text) {const e=add(tag,text);d.append(e);return e;}
    field('h2','115 任务诊断');
    field('p','只读检查前 20 页任务和网盘搜索结果。链接仅在本地解析，查询会将番号发送给 115。');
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
  async function resolveVideo(id, code, active, fileOnly=false, expected) {
    if (!/^[1-9]\d*$/.test(id)) throw Error('无效的文件 ID。');
    const j = await query(filesAPI+'/get_info', {file_id:id});
    const data = Array.isArray(j.data) ? j.data : [j.data];
    if (!data.length || !data[0]) return;
    if (data.length !== 1) throw Error('文件 ID 对应多个结果。');
    const f = data[0];
    const file = (f.fid && String(f.fid)!=='0') || Number(f.is_dir)===0 || Number(f.iv)===1;
    const actual = file ? (f.fid || f.file_id) : (f.cid || f.file_id);
    if (String(actual)!==String(id)) throw Error('115 返回的文件 ID 不一致，已停止播放。');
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
        return pickVideo(rows,code,expected);
      if (!list.data.length) break;
    }
    throw Error('目录未能完整读取');
  }
  async function searchCandidates(code, active) {
    const words = new Set([code,code.replace(/[-_. ]+/g,''),code.replace(/[-_. ]+/g,'_')]);
    const found = new Map();
    for (const word of words) {
      if (!active()) return;
      const r = await query(filesAPI+'/search',{cid:0,search_value:word,type:4,limit:200,offset:0});
      if (!Array.isArray(r.data) || r.data.length >= 200 || Number(r.count)>r.data.length)
        throw Error('115 搜索结果不完整，已停止自动播放和提交。');
      for (const f of matchingVideos(r.data,code)) {
        const fid = String(f.fid || f.file_id || '');
        if (!/^[1-9]\d*$/.test(fid)) throw Error('搜索结果缺少文件 ID。');
        found.set(fid,f);
      }
    }
    return found;
  }
  async function searchDrive(code, active, expected) {
    if (expected==='task') return;
    const found=await searchCandidates(code,active);
    if (!found || !active() || ![...found.values()].some(f=>sameSize(f,expected))) return;
    const candidate = pickVideo([...found.values()],code,expected);
    const verified = await resolveVideo(candidate.fid || candidate.file_id,code,active,true,expected);
    if (!verified || (verified.pc || verified.pick_code)!==(candidate.pc || candidate.pick_code))
      throw Error('搜索结果与文件详情不一致，已停止播放。');
    return verified;
  }
  async function locateCompleted(id, code, show, active, expected) {
    let reason;
    for (let attempt=0; attempt<3 && active(); attempt++) {
      if (attempt) {
        show('等待 115 更新文件列表… '+attempt+'/2');
        await new Promise(done=>setTimeout(done,attempt*3000));
        if (!active()) return;
      }
      try {
        const video = id && String(id)!=='0' && await resolveVideo(id,code,active,false,expected);
        if (video) return video;
        reason = '任务暂无文件详情';
      } catch (e) {
        if (e.message.includes('多个视频') || e.message.includes('登录')) throw e;
        reason = e.message;
      }
      if (!active()) return;
      show('正在全盘搜索 '+code+'…');
      const other = await searchDrive(code,active,expected);
      if (other) return other;
    }
    if (active()) throw Error(reason+'。全盘也未找到可核对的 '+code+'，未重复提交。');
  }
  const canAdd = () => GM_getValue('allowCloudAdd',false) === true;
  GM_registerMenuCommand(canAdd() ? '关闭自动云下载' : '开启自动云下载', () => {
    GM_setValue('allowCloudAdd',!canAdd());
    location.reload();
  });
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
  GM_registerMenuCommand(GM_getValue('ltx.markOnPlay',true)===false?'开启播放标记已添加':'关闭播放标记已添加',()=>{
    GM_setValue('ltx.markOnPlay',GM_getValue('ltx.markOnPlay',true)===false);
    location.reload();
  });

  async function prepare(url, show, active, code, readOnly=false, actor='', accepted=()=>{}, expected='') {
    codePattern(code);
    if (!supportedLink(url)) throw Error('仅支持有效的磁力或 ED2K 链接。');
    const key = 'ltx.verified.v3.' + code + ':' + (identity(url) || url);
    const saved = expected==='task'?'':GM_getValue(key, '');
    if (saved) {
      show('正在核对已保存的视频…');
      try {
        const video = await resolveVideo(saved, code,active,true,expected);
        if (video) return video;
      } catch { /* Retry via task list after file moves or deletions. */ }
    }
    let task = await findTask(url), hash;
    if (!task) {
      if (!active()) return;
      show('正在全盘搜索 '+code+'…');
      const existing = await searchDrive(code,active,expected);
      if (!active()) return;
      if (existing) {
        GM_setValue(key,String(existing.fid || existing.file_id));
        return existing;
      }
      if (readOnly || !canAdd()) throw Error('只读模式：最近任务和网盘搜索都未找到 '+code+'。');
      show('正在提交 115 云下载…');
      const target = {};
      if (actor && autoSort()) {
        show('正在确认首位演员目录 · '+actor);
        const root = await cloudRoot();
        const rows = await children(root);
        if (!active()) return;
        target.dir = await destination(root,actor,rows);
        if (!active()) return;
      }
      const result = await submitTask(url,target.dir);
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
        if (+task.status < 0) throw Object.assign(Error('云下载失败，请从资源列表选择其他版本。'),{failedTask:true});
        if (+task.status === 2 || +task.percentDone >= 100) {
          show('下载完成，正在定位视频…');
          const video = await locateCompleted(task.file_id, code, show, active,expected);
          if (video) {
            GM_setValue(key, String(video.fid || video.file_id || task.file_id));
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
  // Only the first listed performer is used. Never substitute the second one.
  const norm = s => String(s || '').normalize('NFKC').trim();
  const validName = s => !!s && s.length<=80 && !/[<>:"/\\|?*\x00-\x1f]/.test(s)
    && !/^(?:\.+|VR|云下载|未知|不明|unknown)$|未知女优/i.test(s);
  const actorKey = code => 'ltx.first.'+norm(code).toUpperCase().replace(/[-_. ]/g,'');
  function rememberActor(node,code) {
    const el = node.matches?.('.detail-page')
      ? node.querySelector('.fact-actors .actor-chip')?.lastElementChild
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
  async function cloudRoot() {
    const root = lookup(await children('0'),'云下载');
    if (!root) throw Error('根目录中没有找到「云下载」。');
    return root.id;
  }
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
    const first = detail.querySelector('.fact-actors .actor-chip');
    if (!first) return null;
    const name = norm(first.lastElementChild?.textContent);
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
    add(d,'h2','整理云下载');
    const info = add(d,'p','正在读取云下载第一层…');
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
          const labels=choices.map(c=>c.item.name+' → '+(lookup(rows,c.actor)?'':'[新建] ')+'云下载 / '+c.actor);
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
              if (await cloudRoot()!==root) throw Error('云下载目录已变化');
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
  const autoSort = ()=>GM_getValue('archive.new',false)===true;
  GM_registerMenuCommand('整理云下载 · 预览',preview);
  GM_registerMenuCommand(autoSort()?'关闭新任务自动归档':'开启新任务自动归档',()=>{
    GM_setValue('archive.new',!autoSort());
    location.reload();
  });

  const pickerSelector='dialog[aria-labelledby="resource-picker-title"]';
  const largeFirst=()=>GM_getValue('ltx.largeFirst',false)===true;
  const retryVersion=()=>GM_getValue('ltx.switchVersion',false)===true;
  function option(key,label,on) {
    GM_registerMenuCommand((on()?'关闭':'开启')+label,()=>{
      GM_setValue(key,!on());
      location.reload();
    });
  }
  option('ltx.largeFirst','优先大文件',largeFirst);
  option('ltx.switchVersion','失败后换一个资源',retryVersion);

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
  function pickerCode(dialog) {
    return norm(dialog?.querySelector?.('.code-badge')?.textContent).toUpperCase();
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
      const found=await searchCandidates(code,active);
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
  function decorate() {
    indexPage();
    decoratePicker();
    for (const copy of document.querySelectorAll('.card .copy-btn, .res-btn.copy-btn, .res-row .res-acts .copy-act')) {
      if (copy.disabled || copy.nextElementSibling?.classList.contains('ltx-play')) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ltx-play';
      b.textContent = '▶ 播放';
      b.title = !canAdd() ? '只读播放 · 查询已有任务和网盘文件' : '通过 115 播放，按住 Shift 点击只查询，否则未命中会提交云下载';
      b.style.cssText = 'border:none;border-radius:8px;background:#007c72;color:white;font:600 13px system-ui;padding:6px 9px;cursor:pointer;white-space:nowrap;flex-shrink:0';
      b.onclick = e => { e.stopPropagation(); if (e.isTrusted) play(copy,e.shiftKey); };
      if (copy.matches('.copy-act')) {
        copy.parentElement.style.flexWrap='wrap';
        b.title='只播放这一条资源，不自动换版本。Shift 点击只读查询';
      }
      copy.after(b);
    }
  }
  let frame;
  new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(()=>{ frame=0; decorate(); });
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
  decorate();

})();
