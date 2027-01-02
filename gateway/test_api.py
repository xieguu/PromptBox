import hashlib,json,pathlib,secrets,tempfile,threading,time,urllib.request,urllib.error
from server import create_server
ROOT=pathlib.Path(__file__).resolve().parent
def run():
 with tempfile.TemporaryDirectory() as root:
    token=secrets.token_hex(16); s=create_server(root,token,0)
    t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
    url='http://127.0.0.1:'+str(s.server_port)+'/api/v1'
    def req(path, data=None,headers=None,auth=True):
        h=dict(headers or {})
        if auth: h['Authorization']='Bearer '+token
        try:
            with urllib.request.urlopen(urllib.request.Request(url+path,data=data,headers=h),timeout=5) as r:return r.status,json.load(r)
        except urllib.error.HTTPError as e:return e.code,json.load(e)
    def upload(name,data,auth=True):
        b='archive-'+secrets.token_hex(10)
        payload=('--'+b+'\r\nContent-Disposition: form-data; name="file"; filename*=UTF-8\x27\x27'+urllib.parse.quote(name)+'\r\nContent-Type: application/octet-stream\r\n\r\n').encode()+data+('\r\n--'+b+'--\r\n').encode()
        return req('/files/upload',payload,{'Content-Type':'multipart/form-data; boundary='+b},auth)
    def poll(j):
        for _ in range(100):
            status,x=req('/jobs/'+j)
            assert status==200
            if x['status']!='queued':return x
            time.sleep(.02)
        raise AssertionError('timeout')
    samples=[]
    try:
        for p in sorted((ROOT/'samples').iterdir()):
            data=p.read_bytes(); code,j=upload(p.name,data); assert code==202 and not j['duplicate']
            a=poll(j['job_id']); assert a['sha256']==hashlib.sha256(data).hexdigest()
            assert (pathlib.Path(root)/'objects'/a['object_key']).read_bytes()==data
            assert req('/files/'+a['file_id'])[1]==a
            repeat=upload(p.name,data)[1];assert not repeat['duplicate'] and repeat['file_id']!=a['file_id'];poll(repeat['job_id'])
            samples.append(a)
        assert len(req('/files')[1]['items'])==8
        assert len(req('/files?category=software_project')[1]['items'])==2
        assert upload('test.txt',b'abc',False)[0]==401
        assert upload('../bad.txt',b'abc')[0]==400
        assert upload('large.bin',b'x'*(8*1024*1024+1))[0]==413
        a=poll(upload('unknown.txt',b'unknown arbitrary content')[1]['job_id']);assert a['classification']['category']=='review'
        a=poll(upload('sensitive.txt',b'api_key=DEMO_TEST_NOT_A_REAL_KEY')[1]['job_id']);assert a['classification']['category']=='private'
        assert req('/files/'+'0'*32)[0]==404
        assert len(s.store.listing())==10
        (ROOT/'demo-results.json').write_text(json.dumps({'mode':'local mock; AI-reviewed fixtures; no external call','results':samples,'checks':['4 fixture uploads','4 SHA256 byte checks','4 repeat submissions','4 detail reads','category filter','401 auth','400 unsafe name','413 size','unknown review','sensitive isolation','404 missing','10 separate objects']},ensure_ascii=False,indent=2),encoding='utf-8')
        print('PASS: 4 fixture uploads, bytes and repetition; filter/auth/path/size/unknown/sensitive/404; 10 separate objects')
    finally:s.shutdown();s.server_close()
if __name__=='__main__':run()
