"""Local-only upload API mock. No external API calls."""
import hashlib, hmac, json, os, pathlib, re, shutil, sqlite3, threading, uuid
from datetime import datetime, timezone
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE=pathlib.Path(__file__).resolve().parent
RULES=json.loads((BASE/'rules.json').read_text(encoding='utf-8'))
FIXTURES=json.loads((BASE/'fixtures.json').read_text(encoding='utf-8'))
MAX_FILE=8*1024*1024
SECRET=re.compile(rb'(?i)(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:api[_ -]?key|password|secret|token)\s*[:=]\s*["\x27]?[^\s"\x27]{8,})')
def now(): return datetime.now(timezone.utc).isoformat()
def classify(name, data, digest):
    # Replace this function with a real model adapter after authorization.
    # Mock recognizes only AI-reviewed fixture content, never pretends to understand unknown files.
    if SECRET.search(data):
        return dict(category='private',subcategory=None,project=None,title='可能含敏感内容',summary='需本地人工检查',tags=[],sensitivity='restricted',confidence=None,needs_review=True,classifier='safety-gate')
    if digest in FIXTURES:
        return FIXTURES[digest]
    return dict(category='review',subcategory=None,project=None,title=name,summary='未接入在线分类模型，需人工或 AI 复核',tags=[],sensitivity='unknown',confidence=None,needs_review=True,classifier='mock-fallback')
def route(c):
    cat=c['category']
    # All paths chosen from fixed allowlisted values, no model-supplied arbitrary path.
    if cat not in RULES['categories']: cat='review'
    folder=RULES['categories'][cat]
    if cat=='software_project' and c.get('project')=='PromptBox' and c.get('subcategory')=='架构设计':
        folder+='/PromptBox/架构设计'
    elif cat=='skill' and c.get('subcategory')=='创作': folder+='/创作'
    elif cat=='creative' and c.get('subcategory')=='漫剧/剧本': folder+='/漫剧/剧本'
    return folder
class Store:
    def __init__(self,root):
        self.root=pathlib.Path(root); self.root.mkdir(parents=True,exist_ok=True)
        self.blobs=self.root/'objects'; self.blobs.mkdir(exist_ok=True)
        self.db=self.root/'index.sqlite'; self.lock=threading.RLock()
        self.archive=self.root/'archive'; self.archive.mkdir(exist_ok=True)
        with self.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, job TEXT UNIQUE, digest TEXT, name TEXT, size INTEGER, status TEXT, created TEXT, classification TEXT, folder TEXT)')
            db.execute('BEGIN IMMEDIATE')
            cols={r['name'] for r in db.execute('PRAGMA table_info(items)')}
            if 'archive_no' not in cols:db.execute('ALTER TABLE items ADD COLUMN archive_no TEXT')
            if 'archive_path' not in cols:db.execute('ALTER TABLE items ADD COLUMN archive_path TEXT')
            # v0.5: remove the legacy digest uniqueness constraint, retain every existing row.
            if 'object_key' not in cols:
                db.execute('ALTER TABLE items ADD COLUMN object_key TEXT')
                db.execute('UPDATE items SET object_key=digest')
            unique_digest=False
            for ix in db.execute("PRAGMA index_list(items)").fetchall():
                if ix['unique'] and [r['name'] for r in db.execute('SELECT name FROM pragma_index_info(?)',(ix['name'],))]==['digest']:
                    unique_digest=True
            if unique_digest:
                db.execute('CREATE TABLE items_v05 (id TEXT PRIMARY KEY, job TEXT UNIQUE, digest TEXT, name TEXT, size INTEGER, status TEXT, created TEXT, classification TEXT, folder TEXT, archive_no TEXT, archive_path TEXT, object_key TEXT)')
                db.execute('INSERT INTO items_v05 SELECT id,job,digest,name,size,status,created,classification,folder,archive_no,archive_path,object_key FROM items')
                db.execute('DROP TABLE items')
                db.execute('ALTER TABLE items_v05 RENAME TO items')
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS unique_archive_no ON items(archive_no)')
            db.execute('CREATE TABLE IF NOT EXISTS category_counters (category TEXT PRIMARY KEY, last_seq INTEGER NOT NULL)')
            # Backfill completed legacy rows in original creation order. Preserve IDs, original names, blobs and old remote receipts.
            for row in db.execute("SELECT * FROM items WHERE archive_no IS NULL AND status!='queued' ORDER BY created,id").fetchall():
                c=json.loads(row['classification']) if row['classification'] else None
                self.assign_number(db,row,c)
    def assign_number(self,db,row,c):
        if row['archive_no']:return row['archive_no'],row['archive_path']
        label=RULES['categories'].get((c or {}).get('category'),RULES['categories']['review'])
        prefix=label[:2]
        dirpath=self.archive/prefix;dirpath.mkdir(exist_ok=True)
        ext=pathlib.Path(row['name']).suffix.lower()
        if not re.fullmatch(r'\.[a-z0-9]{1,16}',ext):ext=''
        record=db.execute('SELECT last_seq FROM category_counters WHERE category=?',(prefix,)).fetchone()
        n=record['last_seq'] if record else 0
        # Serialized by BEGIN IMMEDIATE. Never overwrite a numbered file, even after a crash.
        while True:
            n+=1
            if n>999999:raise OverflowError('category_sequence_exhausted')
            code=prefix+f'{n:06d}'
            if db.execute('SELECT 1 FROM items WHERE archive_no=?',(code,)).fetchone() or any(dirpath.glob(code+'*')):continue
            dst=dirpath/(code+ext)
            src=self.blobs/row['object_key']
            try:os.link(src,dst)
            except FileExistsError:continue
            except OSError:
                # Filesystems without hard links still get an exclusive, byte-exact file.
                try:
                    with dst.open('xb') as out,src.open('rb') as inp:shutil.copyfileobj(inp,out)
                except FileExistsError:continue
            break
        rel=prefix+'/'+dst.name
        db.execute('INSERT INTO category_counters VALUES (?,?) ON CONFLICT(category) DO UPDATE SET last_seq=excluded.last_seq',(prefix,n))
        db.execute('UPDATE items SET archive_no=?,archive_path=? WHERE id=?',(code,rel,row['id']))
        return code,rel
    def finish_class(self,fid,c,status):
        with self.lock,self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT * FROM items WHERE id=?',(fid,)).fetchone()
            if row is None:raise ValueError('missing original')
            self.assign_number(db,row,c)
            db.execute('UPDATE items SET status=?,classification=?,folder=? WHERE id=?',(status,json.dumps(c,ensure_ascii=False) if c else None,route(c) if c else RULES['categories']['review'],fid))
    def connect(self):
        db=sqlite3.connect(self.db); db.row_factory=sqlite3.Row; return db
    def upload(self,name,data):
        digest=hashlib.sha256(data).hexdigest()
        with self.lock, self.connect() as db:
            fid,job=uuid.uuid4().hex,uuid.uuid4().hex
            # Every submission owns a distinct immutable object, even byte-identical submissions.
            target=self.blobs/fid
            with target.open('xb') as out:out.write(data)
            db.execute('INSERT INTO items (id,job,digest,name,size,status,created,classification,folder,object_key) VALUES (?,?,?,?,?,?,?,?,?,?)',(fid,job,digest,name,len(data),'queued',now(),None,None,fid))
        threading.Thread(target=self.process,args=(fid,),daemon=True).start()
        return dict(file_id=fid,job_id=job,status='queued',archive_no=None,name=None,duplicate=False)
    def process(self,fid):
        with self.connect() as db:
            row=db.execute('SELECT * FROM items WHERE id=?',(fid,)).fetchone()
        if not row:return
        try:
            data=(self.blobs/row['object_key']).read_bytes()
            c=classify(row['name'],data,row['digest'])
            self.finish_class(fid,c,'needs_review' if c['needs_review'] else 'classified')
        except Exception:
            try:self.finish_class(fid,None,'failed')
            except Exception:
                with self.connect() as db:db.execute('UPDATE items SET status=? WHERE id=?',('failed',fid))
    def get(self,field,val):
        assert field in ('id','job','archive_no')
        with self.connect() as db:
            r=db.execute('SELECT * FROM items WHERE '+field+'=?',(val,)).fetchone()
            return self.present(r) if r else None
    @staticmethod
    def present(r):
        d=dict(r); d['file_id']=d.pop('id'); d['job_id']=d.pop('job'); d['sha256']=d.pop('digest')
        d['classification']=json.loads(d['classification']) if d['classification'] else None
        d['original_name']=d['name'];d['name']=pathlib.Path(d['archive_path']).name if d['archive_path'] else None
        return d
    def listing(self,cat=None):
        with self.connect() as db:
            items=[self.present(r) for r in db.execute('SELECT * FROM items ORDER BY created')]
        return [x for x in items if not cat or (x['classification'] or {}).get('category')==cat]
    def resume(self):
        with self.connect() as db:
            rows=db.execute("SELECT id FROM items WHERE status='queued'").fetchall()
        for row in rows: self.process(row['id'])
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def reply(self,status,body):
        raw=json.dumps(body,ensure_ascii=False).encode()
        self.send_response(status); self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def authorized(self):
        if not hmac.compare_digest(self.headers.get('Authorization',''),'Bearer '+self.server.token):
            self.reply(401,{'error':'unauthorized'}); return False
        return True
    def do_GET(self):
        if not self.authorized(): return
        u=urlparse(self.path); prefix='/api/v1/'
        if u.path==prefix+'files':
            self.reply(200,{'items':self.server.store.listing(parse_qs(u.query).get('category',[None])[0])}); return
        number=re.fullmatch(prefix+r'files/([0-9]{8})',u.path)
        if number:
            result=self.server.store.get('archive_no',number.group(1))
            self.reply(200,result) if result else self.reply(404,{'error':'not_found'})
            return
        for endpoint,field in [('files','id'),('jobs','job')]:
            m=re.fullmatch(prefix+endpoint+r'/([0-9a-f]{32})',u.path)
            if m:
                result=self.server.store.get(field,m.group(1))
                self.reply(200,result) if result else self.reply(404,{'error':'not_found'})
                return
        self.reply(404,{'error':'not_found'})
    def do_POST(self):
        if not self.authorized(): return
        if self.path!='/api/v1/files/upload': self.reply(404,{'error':'not_found'}); return
        try:
            n=int(self.headers.get('Content-Length','0'))
            if n<=0: raise ValueError()
        except ValueError: self.reply(400,{'error':'invalid_length'});return
        if n>MAX_FILE+65536: self.reply(413,{'error':'file_too_large'});return
        ct=self.headers.get('Content-Type','')
        if not ct.startswith('multipart/form-data;') or '\r' in ct or '\n' in ct:
            self.reply(415,{'error':'multipart_required'});return
        try:
            raw=self.rfile.read(n)
            msg=BytesParser(policy=policy.default).parsebytes(('Content-Type: '+ct+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
            parts=[p for p in msg.iter_parts() if p.get_param('name',header='content-disposition')=='file']
            if len(parts)!=1: raise ValueError()
            part=parts[0]; name=part.get_filename(); data=part.get_payload(decode=True)
            if not name or len(name)>255 or name in ('.','..') or re.search(r'[\\/\x00-\x1f]',name) or data is None: raise ValueError()
        except Exception: self.reply(400,{'error':'invalid_file'});return
        if len(data)>MAX_FILE: self.reply(413,{'error':'file_too_large'});return
        self.reply(202,self.server.store.upload(name,data))
def create_server(root,token,port=8765):
    if not token: raise ValueError('UPLOAD_TOKEN required')
    s=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    s.token=token;s.store=Store(root);s.store.resume();return s
if __name__=='__main__':
    print('Local mock: http://127.0.0.1:8765 — not a public endpoint',flush=True)
    create_server(os.environ.get('ARCHIVE_DIR',str(BASE/'data')),os.environ.get('UPLOAD_TOKEN','')).serve_forever()
