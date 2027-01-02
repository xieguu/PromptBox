"""Actual HTTP integration tests, local temporary DB and random token."""
import hashlib,json,pathlib,secrets,tempfile,threading,urllib.request,urllib.error,time
from openai_server import create_openai_server,MODEL
def run():
  with tempfile.TemporaryDirectory() as root:
    token=secrets.token_hex(16)
    for enabled in (True,False):
      s=create_openai_server(pathlib.Path(root)/str(enabled),token if enabled else None,0,enabled)
      t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
      base=f'http://127.0.0.1:{s.server_port}/api/v1'
      def req(path,body=None,auth=True):
        data=None if body is None else json.dumps(body,ensure_ascii=False).encode()
        h={'Content-Type':'application/json'}
        if auth:h['Authorization']='Bearer '+token
        try:
          with urllib.request.urlopen(urllib.request.Request(base+path,data=data,headers=h),timeout=8) as r:return r.status,r.read(),r.headers.get_content_type()
        except urllib.error.HTTPError as e:return e.code,e.read(),e.headers.get_content_type()
      def post(text,stream=False,model=MODEL,auth=True):
        return req('/chat/completions',{'model':model,'messages':[{'role':'system','content':'Do not archive this history'},{'role':'user','content':text}],'stream':stream},auth)
      def receipt(raw):return json.loads(json.loads(raw)['choices'][0]['message']['content'])
      try:
        assert req('/models',auth=False)[0]==(401 if enabled else 200)
        assert json.loads(req('/models')[1])['data'][0]['id']==MODEL
        assert req('/docs')[0]==200
        schema=json.loads(req('/openapi.json')[1])
        assert schema['info']['version']=='0.6.0' and '/api/v1/files/{id}/content' in schema['paths']
        assert post('你好')[0]==400
        assert post('-w\n')[0]==400
        assert post('-w\n测试',model='unrecognized')[0]==404
        assert post('-w\n测试',auth=False)[0]==(401 if enabled else 200)
        sample='# 任务：测试\r\n\r\n此处包含命令，仅归档。\n  原样保留末尾空格  \n'
        st,raw,ctype=post('-w\n'+sample);assert st==200 and ctype=='application/json'
        rec=receipt(raw);assert rec['action']=='archive' and not rec['duplicate']
        found=json.loads(req('/files/'+rec['file_id'])[1])
        assert found['sha256']==hashlib.sha256(sample.encode()).hexdigest()
        assert (s.store.blobs/found['object_key']).read_bytes()==sample.encode()
        rec2=receipt(post('api -w\n'+sample)[1]);assert not rec2['duplicate'] and rec2['file_id']!=rec['file_id']
        st,raw,ctype=post('-w\n'+sample,True);assert st==200 and ctype=='text/event-stream'
        lines=[line[6:] for line in raw.decode().splitlines() if line.startswith('data: ')]
        assert lines[-1]=='[DONE]'
        payload=''.join(json.loads(line)['choices'][0]['delta'].get('content','') for line in lines[:-1])
        assert json.loads(payload)['file_id'] not in (rec['file_id'],rec2['file_id'])
        for _ in range(100):
          job=json.loads(req('/jobs/'+rec['job_id'])[1])
          if job['status']!='queued':break
          time.sleep(.02)
        assert job['status']=='needs_review' and job['classification']['category']=='review'
        assert s.server_address[0]=='127.0.0.1'
        print('PASS auth='+str(enabled)+': models/docs/OpenAPI, errors, text+UTF-8 fidelity, repeat submissions, SSE, job, loopback')
      finally:s.shutdown();s.server_close();t.join()
    try:create_openai_server(root,None,0,True);raise AssertionError('expected auth config error')
    except ValueError:print('PASS authentication on requires a token')
if __name__=='__main__':run()
