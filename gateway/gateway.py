"""Dual-mode, loopback-only archive gateway. OpenAI-style text and archive commands."""
import hmac,io,json,os,pathlib,re,sqlite3,threading,time,uuid,zipfile
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse
from server import Store, SECRET, RULES, classify as mock_classify,route,now
from openai_server import OpenAIHandler, BadRequest,parse_command,MODEL,MAX_REQUEST
from providers import Providers
from github_links import parse as parse_github
from archive_view import send_original, send_static

CHAT_MODEL='promptbox-ai'
RECIPE='preview-v2-comparison-or-showcase'
ALLOWED_MODELS=(MODEL,CHAT_MODEL)
TERMINAL={'ready','failed','skipped','needs_review'}

class DualStore(Store):
    def __init__(self,root,providers):
        super().__init__(root);self.providers=providers;self.slots=threading.Semaphore(2)
        self.previews=self.root/'previews';self.previews.mkdir(exist_ok=True)
        with self.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS deriv (fid TEXT PRIMARY KEY, payload TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS repo_jobs (id TEXT PRIMARY KEY, job TEXT UNIQUE, created TEXT, links TEXT NOT NULL)')
    def get_stage(self,fid):
        with self.connect() as db:
            x=db.execute('SELECT payload FROM deriv WHERE fid=?',(fid,)).fetchone()
        return json.loads(x['payload']) if x else {'classification_status':'queued','visual_status':'queued','external_status':'queued','done':False}
    def stage(self,fid,**kw):
        with self.lock:
            p=self.get_stage(fid);p.update(kw)
            with self.connect() as db:db.execute('INSERT INTO deriv VALUES (?,?) ON CONFLICT(fid) DO UPDATE SET payload=excluded.payload',(fid,json.dumps(p,ensure_ascii=False)))
        return p
    def upload(self,name,data):
        links,pure=parse_github(data) if not SECRET.search(data) else ([],False)
        # A pure repository submission gets a receipt and local link index, but no ordinary archive object or category number.
        if pure:
            fid,job=uuid.uuid4().hex,uuid.uuid4().hex
            with self.lock,self.connect() as db:
                db.execute('INSERT INTO repo_jobs VALUES (?,?,?,?)',(fid,job,now(),json.dumps(links)))
            self.stage(fid,classification_status='skipped',visual_status='skipped',external_status='skipped',github_status='queued',github_links=[{'url':u,'status':'queued'} for u in links],done=False)
            threading.Thread(target=self.process_repo,args=(fid,),daemon=True).start()
            return dict(file_id=fid,job_id=job,status='queued',archive_no=None,name=None,duplicate=False,route='github_only',code='ARCHIVE_ACCEPTED',success=None,archive_status='not_applicable',github_status='queued')
        r=super().upload(name,data)
        x=self.get('id',r['file_id'])
        return {**r,**{k:x.get(k) for k in ('code','success','archive_no','name','archive_status','classification_status','visual_status','external_status','route','github_status','github_links')}}
    def save_github_links(self,fid,links):
        records=[{'url':url,'status':'queued','topic':83} for url in links]
        if not records:
            self.stage(fid,github_status='skipped',github_links=[]);return
        self.stage(fid,github_status='processing',github_links=records)
        for record in records:
            if not self.providers.cloud_enabled:
                record['status']='local_only'
            else:
                record['status']='uploading'
                self.stage(fid,github_status='processing',github_links=records)
                try:
                    # Unique submission handle; no URL dedup across or within submissions.
                    filename='github-'+uuid.uuid4().hex+'.md'
                    record['receipt']=self.providers.upload_remote(filename,(record['url']+'\n').encode('utf-8'),'text/markdown',topic=83)
                    record['status']='ready'
                except Exception as e:
                    record['status']='failed';record['error']='unexpected_cloudpaste_topic' if str(e)=='unexpected_cloudpaste_topic' else 'upload_failed_or_unconfirmed'
            self.stage(fid,github_status='processing',github_links=records)
        status='ready' if all(r['status']=='ready' for r in records) else 'local_only' if all(r['status']=='local_only' for r in records) else 'failed'
        self.stage(fid,github_status=status,github_links=records)
    def process_repo(self,fid):
        with self.slots:
            with self.connect() as db:
                row=db.execute('SELECT * FROM repo_jobs WHERE id=?',(fid,)).fetchone()
            if not row:return
            links=json.loads(row['links'])
            try:self.save_github_links(fid,links)
            except Exception:self.stage(fid,github_status='failed')
            self.stage(fid,classification_status='skipped',visual_status='skipped',external_status='skipped',done=True)
    def get_raw(self,fid):
        with self.connect() as db:return db.execute('SELECT * FROM items WHERE id=?',(fid,)).fetchone()
    def process(self,fid):
        with self.slots:
            row=self.get_raw(fid)
            if not row:return
            self.stage(fid,classification_status='processing',visual_status='queued',external_status='queued',done=False,recipe=RECIPE,original_version=1)
            c=None
            try:
                data=(self.blobs/row['object_key']).read_bytes()
                if SECRET.search(data):
                    c=dict(category='private',title='可能含敏感内容',summary='需私密人工复核',tags=[],project=None,subcategory=None,sensitivity='restricted',needs_review=True,prompt_type='unknown',preview_kind='text_only')
                elif self.providers.text_url and self.providers.text_key:
                    try:txt=data.decode('utf-8')
                    except UnicodeError:txt=None
                    if txt is None or '\x00' in txt:
                        c=dict(category='review',title=row['name'],summary='本版尚不支持该二进制格式解析',tags=[],project=None,subcategory=None,sensitivity='unknown',needs_review=True,prompt_type='unknown',preview_kind='text_only')
                    else:c=self.providers.classify(row['name'],txt,RULES['categories'])
                else:
                    c=mock_classify(row['name'],data,row['digest'])
                    c.update(prompt_type='unknown',preview_kind='text_only')
                review=c.get('needs_review') or c.get('sensitivity')!='normal'
                self.finish_class(fid,c,'needs_review' if review else 'classified')
                self.stage(fid,classification_status='needs_review' if review else 'ready',summary_version=1,preview_kind=c.get('preview_kind','text_only'),preview_evidence='simulated' if c.get('preview_kind') in ('comparison','showcase') else None)
            except Exception:
                try:self.finish_class(fid,None,'failed')
                except Exception:pass
                self.stage(fid,classification_status='failed',visual_status='skipped',external_status='skipped',done=True,error_code='classification_failed');return
            row=self.get_raw(fid)
            archive_no=row['archive_no']; filename=pathlib.Path(row['archive_path']).name
            image=None
            allowed=c.get('sensitivity')=='normal' and not c.get('needs_review')
            links,_=parse_github(data) if not SECRET.search(data) else ([],False)
            if links and allowed:
                self.save_github_links(fid,links)
            elif links:self.stage(fid,github_status='needs_review',github_links=[{'url':u,'status':'needs_review','topic':83} for u in links])
            else:self.stage(fid,github_status='skipped',github_links=[])
            if allowed and c.get('preview_kind')!='text_only' and self.providers.image_url and self.providers.image_key:
                self.stage(fid,visual_status='generating')
                try:
                    p=c.get('image_prompt')
                    if not isinstance(p,str) or not p.strip():raise ValueError('missing preview prompt')
                    if SECRET.search(p.encode()):raise ValueError('sensitive preview')
                    if c['preview_kind']=='comparison':
                        p='Create a clearly labeled 模拟示例 showing before and after results for the same fictional input. Do not claim actual tested outcomes. '+p
                    else:p='Create a character or scene showcase, a labeled simulated example, not evidence of actual execution. '+p
                    raw,ext,mime=self.providers.image(p[:10000])
                    aid=uuid.uuid4().hex+'.'+ext
                    tmp=self.previews/(aid+'.tmp');tmp.write_bytes(raw);os.replace(tmp,self.previews/aid)
                    image=(aid,raw,mime)
                    self.stage(fid,visual_status='ready',visual_file_id=aid,visual_mime=mime,visual_source_version=1,visual_summary_version=1,image_model=self.providers.image_model)
                except Exception:self.stage(fid,visual_status='failed',visual_error='image_generation_failed')
            elif allowed and c.get('preview_kind')!='text_only':
                self.stage(fid,visual_status='failed',visual_error='image_provider_not_configured')
            else:self.stage(fid,visual_status='skipped')
            if allowed and getattr(self.providers,'mount',None):
                self.stage(fid,external_status='uploading')
                try:
                    receipt=self.providers.mount.upload_original(filename,data)
                    self.stage(fid,external_status='ready',external_receipt=receipt)
                except Exception as e:
                    reason=str(e)
                    if reason not in ('mount_path_occupied','mount_verification_failed','invalid_mount_receipt') and not re.fullmatch(r'mount_http_[0-9]{3}',reason):
                        reason='mount_upload_failed_or_unconfirmed'
                    self.stage(fid,external_status='failed',external_error=reason)
            elif allowed and self.providers.cloud_enabled:
                self.stage(fid,external_status='uploading')
                try:
                    bundle=io.BytesIO()
                    with zipfile.ZipFile(bundle,'w',zipfile.ZIP_DEFLATED) as z:
                        z.writestr('original/'+filename,data)
                        z.writestr('summary.md',c['summary'])
                        z.writestr('classification.json',json.dumps(c,ensure_ascii=False,indent=2))
                        if image:z.writestr('preview/'+image[0],image[1])
                        z.writestr('manifest.json',json.dumps({'archive_no':archive_no,'filename':filename,'original_name':row['name'],'sha256':row['digest'],'original_version':1,'summary_version':1,'preview_recipe':RECIPE,'preview_kind':c.get('preview_kind'),'preview_evidence':'simulated' if image else None},ensure_ascii=False))
                    receipt=self.providers.upload_remote(archive_no+'.zip',bundle.getvalue(),'application/zip')
                    self.stage(fid,external_status='ready',external_receipt=receipt)
                except Exception as e:
                    # No auto-retry: timeout may mean the upload occurred.
                    safe=str(e) if re.fullmatch(r'cloudpaste_http_[0-9]{3}',str(e)) else 'upload_failed_or_unconfirmed'
                    self.stage(fid,external_status='failed',external_error=safe)
            else:self.stage(fid,external_status='skipped')
            self.stage(fid,done=True)
    def decorate(self,x):
        if not x:return None
        p=self.get_stage(x['file_id'])
        x.update(p)
        x.setdefault('route','standard')
        x.setdefault('github_status','skipped' if p.get('done') else 'queued')
        x.setdefault('github_links',[])
        x['archive_status']='not_applicable' if x['route']=='github_only' else 'archived'
        if not p.get('done'):code='ARCHIVE_ACCEPTED';success=None
        elif any(p.get(k) in ('failed','needs_review','local_only') for k in ('classification_status','visual_status','external_status','github_status')):code='ARCHIVE_PARTIAL';success=False
        else:code='ARCHIVE_SUCCESS';success=True
        x.update(code=code,success=success)
        return x
    def get(self,field,val):
        item=super().get(field,val)
        if item:return self.decorate(item)
        if field not in ('id','job'):return None
        with self.connect() as db:
            row=db.execute('SELECT * FROM repo_jobs WHERE '+field+'=?',(val,)).fetchone()
        if not row:return None
        return self.decorate(dict(file_id=row['id'],job_id=row['job'],created=row['created'],archive_no=None,name=None,route='github_only'))
    def github_listing(self):
        with self.connect() as db:
            rows=db.execute('SELECT id FROM repo_jobs UNION ALL SELECT id FROM items').fetchall()
        result=[]
        for row in rows:
            x=self.get_stage(row['id'])
            for record in x.get('github_links',[]):result.append(dict(file_id=row['id'],**record))
        return result
    def listing(self,cat=None):return [self.decorate(x) for x in super().listing(cat)]
    def resume(self):
        with self.connect() as db:repos=db.execute('SELECT id FROM repo_jobs').fetchall()
        for row in repos:
            fid=row['id'];p=self.get_stage(fid)
            if p.get('done'):continue
            if p.get('github_status','queued')=='queued':
                threading.Thread(target=self.process_repo,args=(fid,),daemon=True).start()
            else:
                links=p.get('github_links',[])
                for r in links:
                    if r['status'] in ('queued','uploading'):r['status']='failed';r['error']='interrupted_review_required'
                self.stage(fid,github_status='failed',github_links=links,classification_status='skipped',visual_status='skipped',external_status='skipped',done=True)
        # Only restart originals that have not started any processing. Uncertain paid operations are not repeated automatically.
        with self.connect() as db:rows=db.execute('SELECT id,status FROM items').fetchall()
        for r in rows:
            stage=self.get_stage(r['id'])
            if stage.get('done'):continue
            if stage.get('classification_status')=='queued' and r['status']=='queued':
                threading.Thread(target=self.process,args=(r['id'],),daemon=True).start()
            else:
                patch={'done':True,'error_code':'interrupted_review_required'}
                for k in ('classification_status','visual_status','external_status','github_status'):
                    if stage.get(k) is not None and stage.get(k) not in TERMINAL|{'local_only'}:patch[k]='failed'
                if not self.get_raw(r['id'])['archive_no']:
                    try:self.finish_class(r['id'],None,'failed')
                    except Exception:pass
                self.stage(r['id'],**patch)

class GatewayHandler(OpenAIHandler):
    def do_GET(self):
        path=urlparse(self.path).path
        if not path.startswith('/api/'):
            return send_static(self,path)
        content = re.fullmatch(r'/api/v1/files/([0-9a-f]{32}|[0-9]{8})/content',path)
        if content:
            if self.authorized():
                send_original(self,content.group(1))
            return
        if path=='/api/v1/github':
            if not self.authorized():return
            return self.reply(200,{'items':self.server.store.github_listing()})
        if path=='/api/v1/models':
            if not self.authorized():return
            self.reply(200,{'object':'list','data':[{'id':m,'object':'model','created':0,'owned_by':'promptbox'} for m in ALLOWED_MODELS]});return
        m=re.fullmatch(r'/api/v1/files/([0-9a-f]{32}|[0-9]{8})/preview',path)
        if m:
            if not self.authorized():return
            x=self.server.store.get('archive_no' if len(m.group(1))==8 else 'id',m.group(1))
            if not x or x.get('visual_status')!='ready':return self.error(404,'Preview not ready','not_found')
            data=(self.server.store.previews/x['visual_file_id']).read_bytes()
            return self.send_bytes(200,x['visual_mime'],data)
        return super().do_GET()
    def complete(self,content,stream,model):
        rid='chatcmpl-'+uuid.uuid4().hex;created=int(time.time())
        if stream:
            events=[]
            for delta,finish in [({'role':'assistant'},None),({'content':content},None),({},'stop')]:
                events.append('data: '+json.dumps({'id':rid,'object':'chat.completion.chunk','created':created,'model':model,'choices':[{'index':0,'delta':delta,'finish_reason':finish}]},ensure_ascii=False)+'\n\n')
            self.send_bytes(200,'text/event-stream; charset=utf-8',(''.join(events)+'data: [DONE]\n\n').encode())
        else:self.reply(200,{'id':rid,'object':'chat.completion','created':created,'model':model,'choices':[{'index':0,'message':{'role':'assistant','content':content},'finish_reason':'stop'}]})
    def do_POST(self):
        if self.path!='/api/v1/chat/completions':
            try:return super().do_POST()
            except (BrokenPipeError,ConnectionResetError):return
            except Exception:return self.reply(500,{'error':{'message':'Archive storage failed','type':'server_error','code':'ARCHIVE_FAILED'},'code':'ARCHIVE_FAILED','success':False})
        if not self.authorized():return
        if self.headers.get_content_type()!='application/json':return self.error(415,'Use JSON','unsupported_media_type')
        try:n=int(self.headers.get('Content-Length','0'))
        except ValueError:n=0
        if not 0<n<=MAX_REQUEST:return self.error(413 if n>MAX_REQUEST else 400,'Invalid request length','invalid_length')
        try:
            b=json.loads(self.rfile.read(n).decode())
            if not isinstance(b,dict) or b.get('model') not in ALLOWED_MODELS:raise BadRequest('Model must be promptbox-ai or promptbox-archive','model_not_found','model')
            ms=b.get('messages')
            if not isinstance(ms,list) or not ms or not isinstance(ms[-1],dict) or ms[-1].get('role')!='user' or not isinstance(ms[-1].get('content'),str):raise BadRequest('Final user message must be text',param='messages')
            if not isinstance(b.get('stream',False),bool):raise BadRequest('stream must be boolean')
            final=ms[-1]['content'];archive=bool(re.match(r'^(?:api )?-w(?:\r\n|\n| |$)',final))
            if archive:
                filename,data=parse_command({**b,'model':MODEL})
            elif b['model']==MODEL:raise BadRequest('Archive-only model requires -w','unsupported_command')
            elif not all(isinstance(m,dict) and m.get('role') in ('system','user','assistant','developer') and isinstance(m.get('content'),str) for m in ms):raise BadRequest('Only plain text messages are supported',param='messages')
        except BadRequest as e:return self.error(404 if e.code=='model_not_found' else 413 if e.code=='file_too_large' else 400,str(e),e.code,e.param)
        except (ValueError,UnicodeError,RecursionError):return self.error(400,'Invalid JSON','invalid_json')
        if archive:
            try:r=self.server.store.upload(filename,data)
            except Exception:return self.reply(500,{'error':{'message':'Archive storage failed','type':'server_error','code':'ARCHIVE_FAILED'},'code':'ARCHIVE_FAILED','success':False})
            st=self.server.store.get('id',r['file_id'])
            rec={k:st.get(k) for k in ('code','success','file_id','job_id','archive_no','name','archive_status','classification_status','visual_status','external_status','external_receipt','route','github_status','github_links')}
            rec.update(action='archive',duplicate=r['duplicate'],job_url='/api/v1/jobs/'+st['job_id'])
            return self.complete(json.dumps(rec,ensure_ascii=False),b.get('stream',False),b['model'])
        try:
            result=self.server.store.providers.chat(ms,b)
            c=result['choices'][0]['message']['content']
            if not isinstance(c,str):raise ValueError('invalid upstream response')
            return self.complete(c,b.get('stream',False),CHAT_MODEL)
        except Exception:return self.reply(502,{'error':{'message':'Text provider unavailable or invalid response','type':'upstream_error','code':'upstream_error'}})
def create_server(root,providers,token=None,port=8765,auth_enabled=True):
    if auth_enabled and not token:raise ValueError('UPLOAD_TOKEN required')
    s=ThreadingHTTPServer(('127.0.0.1',port),GatewayHandler);s.auth_enabled=auth_enabled;s.token=token or ''
    s.static_root = pathlib.Path(__file__).resolve().parent.parent / 'dist'
    s.store=DualStore(root,providers);s.store.resume();return s
if __name__=='__main__':
    auth=os.getenv('ARCHIVE_AUTH_ENABLED','1')
    if auth not in ('0','1'):raise SystemExit('ARCHIVE_AUTH_ENABLED must be 0 or 1')
    s=create_server(os.getenv('ARCHIVE_DIR',str(pathlib.Path(__file__).resolve().parent/'data')),Providers.from_env(),os.getenv('UPLOAD_TOKEN'),int(os.getenv('PORT','8765')),auth=='1')
    print(f'PromptBox dual gateway http://127.0.0.1:{s.server_port}/api/v1',flush=True);s.serve_forever()
