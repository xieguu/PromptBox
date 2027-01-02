// Offline end-to-end smoke. Uses synthetic content + an isolated ephemeral gateway.
// Build first. Optional overrides: PROMPTBOX_BROWSER_EXECUTABLE, PROMPTBOX_TEST_DIST, PYTHON.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
const root=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(path.join(tmpdir(),'pb-reader-'));
const token=randomBytes(20).toString('hex');
const py=`import os,pathlib
from gateway import create_server
from providers import Providers
srv=create_server(os.environ['READER_TEST_DIR'],Providers(),os.environ['READER_TEST_TOKEN'],0)
srv.static_root=pathlib.Path(os.environ['READER_TEST_DIST'])
print(srv.server_port,flush=True)
srv.serve_forever()`;
const child=spawn(process.env.PYTHON|| (process.platform==='win32'?'python':'python3'),['-u','-c',py],{
  cwd:path.join(root,'gateway'),stdio:['ignore','pipe','inherit'],
  env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',READER_TEST_TOKEN:token,READER_TEST_DIR:temp,READER_TEST_DIST:path.resolve(process.env.PROMPTBOX_TEST_DIST||path.join(root,'dist'))}
});
let browser;let error;
const ended=new Promise(res=>{child.once('exit',res);child.once('error',e=>{error=e;res(null);});});
try{
  const lines=createInterface({input:child.stdout});let timer;
  const line=await Promise.race([lines[Symbol.asyncIterator]().next().then(v=>v.value),
    ended.then(()=>{throw error||Error('gateway stopped');}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('gateway startup timeout')),8000);timer.unref();})]).finally(()=>clearTimeout(timer));
  assert.match(line,/^\d+$/);
  const base='http://127.0.0.1:'+line;
  const original='# 雨后灯塔验收样例\r\n\r\n  这是独立的 UTF-8 原文。  \n';
  const headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'};
  const post=await fetch(base+'/api/v1/chat/completions',{method:'POST',headers,body:JSON.stringify({model:'promptbox-ai',messages:[{role:'user',content:'-w\n'+original}]})});
  assert.equal(post.status,200);const receipt=JSON.parse((await post.json()).choices[0].message.content);
  let job;for(let i=0;i<100;i++){const r=await fetch(base+receipt.job_url,{headers});job=await r.json();if(job.done)break;await new Promise(r=>setTimeout(r,50));}
  assert.equal(job.done,true);assert.match(job.archive_no,/^\d{8}$/);assert.equal(job.code,'ARCHIVE_PARTIAL');
  browser=await chromium.launch(process.env.PROMPTBOX_BROWSER_EXECUTABLE?{executablePath:process.env.PROMPTBOX_BROWSER_EXECUTABLE}:{});
  const p=await browser.newPage({viewport:{width:1280,height:820}});const pageErrors=[];p.on('pageerror',e=>pageErrors.push(e.message));
  await p.goto(base);await p.getByRole('button',{name:/API 归档库/}).click();
  await p.getByLabel('网关 API 密钥').fill(token);await p.getByRole('button',{name:'连接归档库'}).click();
  await p.getByRole('button',{name:new RegExp(job.archive_no)}).click();await p.getByRole('button',{name:'查看原文'}).click();
  assert.equal(await p.locator('#detail pre').textContent(),original);
  if(process.env.PROMPTBOX_TEST_SCREENSHOT)await p.screenshot({path:process.env.PROMPTBOX_TEST_SCREENSHOT,fullPage:true});
  await p.getByRole('button',{name:'断开连接'}).click();assert.equal(await p.locator('#detail pre').count(),0);
  await p.getByRole('button',{name:'本地提示词库'}).click();
  await p.locator('#rowList').waitFor({state:'visible'});
  assert.deepEqual(pageErrors,[]);
  console.log('PASS · offline HTTP -w → numbered record → built app → authenticated archive reader → exact CRLF Unicode body → disconnect → local vault');
}finally{await browser?.close();child.kill();await ended;await rm(temp,{recursive:true,force:true});}
