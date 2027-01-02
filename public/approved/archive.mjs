import {typeEntries,safeRow,className,stateLabel,stageLabel,categoryName,isText,selectRows} from '../archive/model.mjs';
const $=id=>document.getElementById(id);
const fresh = (tag,text='',style='')=>{const n=document.createElement(tag);n.textContent=text;if(style)n.className=style;return n;};
const action=(name,fn)=>{const b=fresh('button',name);b.type='button';b.addEventListener('click',fn);return b;};
const api='/api/v1/files';
const pageSize=20;
let token='',rows=[],selected='',loaded=false,page=1,listReq,bodyReq,urls=[],category='';
const localOnly=location.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname);
for(const [key,label] of typeEntries){const o=fresh('option',label);o.value=key;$('type').append(o);}
function say(msg,error=false){$('status').textContent=msg;$('status').dataset.issue=String(error);}
async function get(path,signal){
  const r=await fetch(path,{headers:token?{Authorization:'Bearer '+token}:{},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
  if(!r.ok)throw Object.assign(new Error('HTTP '+r.status),{status:r.status});return r;
}
function explain(e){
  if(e.status===401)return '网关需要有效密钥，请重新连接。';
  if(e.status===403)return '当前密钥没有读取权限（HTTP 403）。';
  if(e.status===404)return '未找到归档接口或文件（HTTP 404）。';
  if(e.status)return '网关响应异常（HTTP '+e.status+'），可稍后重试。';
  return '读取失败。请确认已启动 PromptBox 网关，或通过本地开发代理访问。';
}
function cancelBody(){
  bodyReq?.abort();bodyReq=null;
  for(const u of urls)URL.revokeObjectURL(u);
  urls=[];
}
function emptyDetail(){cancelBody();$('detail').replaceChildren($('empty').content.cloneNode(true));}
function errUI(e){
  if(e.status===401||e.status===403){token='';$('archiveUpload').hidden=true;$('key').value='';$('lock').hidden=true;$('login').hidden=localOnly;return;}
}
const categoryCodes={prompt:'01',skill:'02',software_project:'03',game_project:'04',creative:'05',asset:'06',knowledge:'07',business:'08',work_record:'09',private:'90',review:'99'};
function drawCategories(){const nav=$('archiveCatNav');nav.replaceChildren(fresh('div','归档分类','nav-title'));for(const key of ['',...Object.keys(categoryCodes)]){const b=action('',()=>{category=key;page=1;redrawList();});b.className='nav-item '+(category===key?'active':'');b.append(fresh('span',key?categoryCodes[key]+' · '+categoryName(key):'全部分类'),fresh('span',String(key?rows.filter(r=>r.category===key).length:rows.length),'count'));nav.append(b);}}
function redrawList(){
  drawCategories();const host=$('rows');host.replaceChildren();
  if(!loaded){$('count').textContent='—';$('archiveCount').textContent='—';return;}
  const items=selectRows(rows.filter(r=>!category||r.category===category),$('type').value,$('query').value);
  $('count').textContent=(items.length===rows.length?String(rows.length):(items.length+' / '+rows.length))+' 条';
  const pages=Math.max(1,Math.ceil(items.length/pageSize));page=Math.min(Math.max(1,page),pages);
  if(selected&&!items.some(r=>r.file_id===selected)){selected='';emptyDetail();}
  if(!items.length){host.append(fresh('p',rows.length?'没有匹配的记录。':'尚无归档记录。','row-empty'));
    if(rows.length)host.append(action('清除筛选',()=>{$('type').value='';$('query').value='';category='';page=1;redrawList();}));return;}
  for(const r of items.slice((page-1)*pageSize,page*pageSize)){
    const b=action('',()=>{selected=r.file_id;redrawList();drawDetail(r);});b.className='record';
    b.setAttribute('aria-current',String(r.file_id===selected));
    b.append(fresh('small',r.archive_no||'编号待分配'),fresh('strong',r.title),fresh('span',[className(r.type),stateLabel(r.code)].join(' · ')));host.append(b);
  }
  if(pages>1){const nav=fresh('div','','paging');const prev=action('上一页',()=>{page--;redrawList();}),next=action('下一页',()=>{page++;redrawList();});prev.disabled=page<=1;next.disabled=page>=pages;nav.append(prev,fresh('span',page+' / '+pages),next);host.append(nav);}
}
function drawDetail(r){
  cancelBody();const controller=new AbortController();bodyReq=controller;
  const box=$('detail');box.replaceChildren();const active=()=>!controller.signal.aborted&&selected===r.file_id;
  box.append(fresh('span',r.archive_no?'档案 / '+r.archive_no:'档案 / 编号待分配','eyebrow'),fresh('h2',r.title),
    fresh('p',categoryName(r.category)+' · '+className(r.type)+' · '+stateLabel(r.code),'metadata'));
  if(r.summary)box.append(fresh('p',r.summary,'summary'));
  const badges=fresh('div','','stages');
  for(const [k,v] of [['分类',r.classStage],['效果图',r.visual],['外部存储',r.external],['仓库链接',r.github]])badges.append(fresh('span',k+'：'+stageLabel(v)));box.append(badges);
  const line=fresh('section','','line');line.append(fresh('h3','原始文件'),fresh('p',r.original_name+(r.size===null?'':' · '+r.size.toLocaleString()+' 字节'),'metadata'));
  const msg=fresh('p','','metadata');msg.setAttribute('role','status');
  const original=fresh('div');line.append(msg);
  async function requestFile(kind,button){
    button.disabled=true;const result=kind==='preview'?imageResult:original;
    try{
      const resp=await get(api+'/'+r.file_id+'/'+(kind==='preview'?'preview':'content'),controller.signal);
      const type=(resp.headers.get('content-type')||'').split(';')[0].toLowerCase();
      if(kind==='text'){
        if(type!=='text/plain'){throw new Error('不是可安全展示的 UTF-8 纯文本，可下载原文件。');}
        const text=await resp.text();if(!active())return;
        const limit=240000;result.replaceChildren(fresh('pre',text.slice(0,limit)));
        if(text.length>limit)result.prepend(fresh('p','正文较长，仅显示前 '+limit.toLocaleString()+' 个字符；下载可查看完整原文。','warn'));
      }else{
        if(kind==='preview'&&!['image/png','image/jpeg','image/webp'].includes(type))throw new Error('效果图不是支持的静态图像格式。');
        const blob=await resp.blob();if(!active())return;
        const url=URL.createObjectURL(blob);urls.push(url);
        if(kind==='preview'){const img=new Image();img.alt='AI 效果示意，非实测结果';img.src=url;result.replaceChildren(img);}
        else{const a=fresh('a');a.href=url;a.download=(r.name||r.original_name||'archive').replace(/[\\/]/g,'_');a.click();}
      }
      if(active())msg.textContent='';
    }catch(e){if(!active())return;
      if(e.status===401||e.status===403){token='';rows=[];loaded=false;selected='';redrawList();emptyDetail();errUI(e);say(explain(e),true);}
      else if(e.name!=='AbortError')msg.textContent=e.status||e instanceof TypeError?explain(e):e.message;
    }finally{if(active())button.disabled=false;}
  }
  if(isText(r)&&r.size!==null&&r.size>12*1024*1024){line.append(fresh('p','原件较大，可下载后阅读。'));}
  else if(isText(r)){const show=action('查看原文',()=>requestFile('text',show));line.append(show);queueMicrotask(()=>{if(active())requestFile('text',show);});}
  else{line.append(fresh('p','非文本文件不在网页中执行；可下载原件。'));}
  const dl=action('下载原件',()=>requestFile('download',dl));line.append(dl,original);box.append(line);
  const imageResult=fresh('div');
  if(r.visual==='ready'){
    const vis=fresh('section','','line');vis.append(fresh('h3',r.kind==='comparison'?'使用前后对比':'效果示意'),fresh('p','AI 生成的示意，不是运行实测。','metadata'));
    const preview=action('查看效果图',()=>requestFile('preview',preview));vis.append(preview,imageResult);box.append(vis);
  }
}
async function load(){
  listReq?.abort();const c=new AbortController();listReq=c;
  loaded=false;selected='';rows=[];$('archiveUpload').hidden=true;redrawList();emptyDetail();$('refresh').disabled=true;$('login').hidden=true;
  say('正在读取当前网关…');
  try{
    const resp=await get(api,c.signal);if(!(resp.headers.get('content-type')||'').toLowerCase().includes('application/json'))throw new TypeError('Missing API');
    const data=await resp.json();if(!Array.isArray(data.items))throw new TypeError('Unknown API');
    const parsed=data.items.map(safeRow);if(parsed.some(x=>x===null))throw new TypeError('Invalid record');
    if(c.signal.aborted)return;rows=parsed.sort((a,b)=>b.created.localeCompare(a.created)||b.archive_no.localeCompare(a.archive_no));
    loaded=true;$('lock').hidden=!token;$('archiveUpload').hidden=false;$('archiveCount').textContent=String(rows.length);redrawList();say('列表已更新 · '+rows.length+' 条归档记录');
  }catch(e){if(c.signal.aborted)return;errUI(e);say(localOnly && [401,403].includes(e.status)?'要提交密钥，请使用 HTTPS 网关，或本机 127.0.0.1。':explain(e),true);}
  finally{if(!c.signal.aborted)$('refresh').disabled=false;}
}
$('refresh').addEventListener('click',load);
$('type').addEventListener('change',()=>{page=1;redrawList();});$('query').addEventListener('input',()=>{page=1;redrawList();});
$('login').addEventListener('submit',e=>{e.preventDefault();if(localOnly)return;token=$('key').value.trim();$('key').value='';if(!token){say('请输入网关密钥。',true);return;}load();});
$('lock').addEventListener('click',()=>{token='';listReq?.abort();cancelBody();selected='';rows=[];loaded=false;redrawList();emptyDetail();$('lock').hidden=true;$('archiveUpload').hidden=true;$('refresh').disabled=false;$('login').hidden=localOnly;say('已断开，临时密钥已清除。');});
window.addEventListener('pagehide',()=>{token='';listReq?.abort();cancelBody();selected='';rows=[];loaded=false;redrawList();emptyDetail();$('key').value='';$('lock').hidden=true;});
window.addEventListener('pageshow',e=>{if(e.persisted&&archiveMode)load();});

let archiveMode=false;
const app=document.querySelector('.app');
function switchMode(next){
  archiveMode=next;app.classList.toggle('api-mode',next);
  $('localMode').classList.toggle('active',!next);$('archiveMode').classList.toggle('active',next);
  $('archiveListPane').hidden=!next;$('archiveDetailPane').hidden=!next;$('archiveCatNav').hidden=!next;
  $('sidebar').classList.remove('open');$('sidebarMask').classList.remove('open');
  if(next){category='';load();}else{listReq?.abort();cancelBody();token='';rows=[];loaded=false;selected='';$('key').value='';$('archiveText').value='';$('archiveFile').value='';$('archiveUpload').hidden=true;redrawList();emptyDetail();}
}
$('archiveMode').addEventListener('click',()=>switchMode(true));$('localMode').addEventListener('click',()=>switchMode(false));
async function submitArchive(e){
 e.preventDefault();if(!loaded || localOnly)return;
 const file=$('archiveFile').files[0],text=$('archiveText').value;
 if(file&&text.trim()){say('请选择文本或文件其中一种。',true);return;}
 if (!file&&!text.trim()){say('请输入待归档内容或选择文件。',true);return;}
 if ((file?.size||new Blob([text]).size)>8*1024*1024){say('本版单文件上限 8 MiB。',true);return;}
 const btn=$('archiveSubmit');btn.disabled=true;say('正在提交，正文只作为数据归档…');
 try{
  const headers=token?{Authorization:'Bearer '+token}:{};
  let path,body;
  if(file){path='/api/v1/files/upload';body=new FormData();body.append('file',file);}
  else{path='/api/v1/chat/completions';headers['Content-Type']='application/json';body=JSON.stringify({model:'promptbox-ai',messages:[{role:'user',content:'-w\n'+text}]});}
  const response=await fetch(path,{method:'POST',headers,body,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'});
  if(!response.ok)throw Object.assign(new Error('HTTP '+response.status),{status:response.status});
  let rec=await response.json();if(!file)rec=JSON.parse(rec.choices[0].message.content);
  if(!/^[a-f0-9]{32}$/.test(rec.job_id||''))throw new Error('invalid receipt');
  $('archiveText').value='';$('archiveFile').value='';
  say('已接收，处理中（'+rec.job_id+'）。');
  for(let i=0;i<25&&archiveMode&&loaded;i++){
   const rr=await get('/api/v1/jobs/'+rec.job_id);const state=await rr.json();
   if(state.code!=='ARCHIVE_ACCEPTED'){await load();say((state.archive_no||'仓库链接')+' · '+stateLabel(state.code)+' · '+state.code);return;}
   await new Promise(r=>setTimeout(r,600));
  }
  if(archiveMode){await load();say('请求已接收，稍后刷新列表查看最终状态。');}
 }catch(e){if(archiveMode)say('提交状态未确认：'+explain(e)+'。请先查看列表，不要盲目重复提交。',true);}
 finally{btn.disabled=false;}
}
$('archiveUpload').addEventListener('submit',submitArchive);
