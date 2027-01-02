import json,base64,hashlib,io,pathlib,secrets,tempfile,threading,time,urllib.request,urllib.error,zipfile
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from gateway import create_server
from providers import Providers
from openai_server import parse_command

class Mock(BaseHTTPRequestHandler):
    image_count=0;uploads=0;chats=0;fail_image=False;repo_uploads=[];wrong_topic=False
    def log_message(self,*a):pass
    def do_POST(self):
        raw=self.rfile.read(int(self.headers['Content-Length']))
        if self.path.endswith('/chat/completions'):
            d=json.loads(raw);Mock.chats+=1
            assert d['model']=='gpt-6-luna'
            ms=d['messages']
            if ms[0]['role']=='system' and 'Classify the provided archival material' in ms[0]['content']:
                text=json.loads(ms[1]['content'])['archive_text'];typ='workflow' if '流程' in text else 'role'
                content=json.dumps(dict(category='01 提示词' if typ=='workflow' else 'prompt',subcategory='demo',project=None,title='测试',summary='合成示例',tags=['测试'],sensitivity='normal',needs_review=False,prompt_type=typ,preview_kind='comparison' if typ=='workflow' else 'showcase',image_prompt='A safe synthetic example'))
            else:content='普通聊天响应'
            out={'choices':[{'message':{'content':content}}]}
        elif self.path.endswith('/images/generations'):
            Mock.image_count+=1
            if Mock.fail_image:self.send_error(500);return
            # Tiny valid PNG fixture, not AI output.
            out={'data':[{'b64_json':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZ0AAAAASUVORK5CYII='}]}
        elif self.path=='/upload?topic=83':
            assert self.headers['Authorization']=='ApiKey mock-storage'
            from email import policy
            from email.parser import BytesParser
            msg=BytesParser(policy=policy.default).parsebytes(('Content-Type: '+self.headers['Content-Type']+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
            parts=list(msg.iter_parts());assert len(parts)==1
            item=parts[0].get_payload(decode=True).decode()
            assert item.startswith('https://github.com/') and item.endswith('\n')
            Mock.repo_uploads.append(item.strip())
            out={'success':True,'data':{'id':'repo-'+str(len(Mock.repo_uploads)),'filename':'repo.md','size':len(item),'topic':85 if Mock.wrong_topic else 83,'share_url':'https://example.invalid/file/demo','requires_password':False,'expires_at':None}}
        elif self.path.endswith('/upload'):
            Mock.uploads+=1
            import re
            assert re.search(rb'filename="[0-9]{8}\.zip"',raw)
            start=raw.index(b'PK\x03\x04')
            with zipfile.ZipFile(io.BytesIO(raw[start:])) as z:
                manifest=json.loads(z.read('manifest.json'))
                assert re.fullmatch(r'[0-9]{8}',manifest['archive_no'])
                assert 'original/'+manifest['filename'] in z.namelist()
            assert self.headers['Authorization']=='ApiKey mock-storage'
            out={'success':True,'data':{'id':'test-'+str(Mock.uploads),'filename':'test.zip','size':1,'topic':85,'share_url':'https://example.invalid/file/demo','requires_password':False,'expires_at':None}}
        else:self.send_error(404);return
        payload=json.dumps(out).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)

def run():
  provider=ThreadingHTTPServer(('127.0.0.1',0),Mock);pt=threading.Thread(target=provider.serve_forever,daemon=True);pt.start()
  remote='http://127.0.0.1:'+str(provider.server_port)
  p=Providers(text_url=remote+'/v1',text_key='mock',image_url=remote+'/v1',image_key='mock',storage_url=remote+'/upload',storage_key='mock-storage',allow_local=True,cloud_enabled=True)
  with tempfile.TemporaryDirectory() as root:
    token=secrets.token_hex(16);gateway=create_server(root,p,token,0,True)
    th=threading.Thread(target=gateway.serve_forever,daemon=True);th.start();url='http://127.0.0.1:'+str(gateway.server_port)+'/api/v1'
    def req(path,body=None):
        headers={'Authorization':'Bearer '+token}
        raw=None
        if body is not None:
            raw=json.dumps(body,ensure_ascii=False).encode();headers['Content-Type']='application/json'
        with urllib.request.urlopen(urllib.request.Request(url+path,data=raw,headers=headers),timeout=5) as r:
            return json.load(r)
    def chat(text,stream=False):
        d=req('/chat/completions',{'model':'promptbox-ai','messages':[{'role':'user','content':text}],'stream':stream})
        return d['choices'][0]['message']['content']
    def poll(r):
        for i in range(100):
            x=req('/jobs/'+r['job_id'])
            if x['done']:return x
            time.sleep(.02)
        raise AssertionError('job timeout')
    try:
        assert chat('普通聊天')=='普通聊天响应'
        assert len(gateway.store.listing())==0 and Mock.chats==1
        assert chat('请说明 -w 的用途')=='普通聊天响应' and len(gateway.store.listing())==0
        a=json.loads(chat('-w\n# 流程提示词\n 流程示例\n'))
        assert a['code'] in ('ARCHIVE_ACCEPTED','ARCHIVE_SUCCESS')
        x=poll(a);assert x['code']=='ARCHIVE_SUCCESS' and x['success'] is True and x['preview_kind']=='comparison' and x['visual_status']=='ready' and x['external_status']=='ready'
        assert x['archive_no']=='01000001' and x['name']=='01000001.md'
        assert (gateway.store.archive/x['archive_path']).read_bytes()=='# 流程提示词\n 流程示例\n'.encode()
        assert req('/files/01000001')['file_id']==x['file_id']
        p1=parse_command({'model':'promptbox-archive','messages':[{'role':'user','content':'-w\n# 相同标题\n第一份正文'}]})
        p2=parse_command({'model':'promptbox-archive','messages':[{'role':'user','content':'-w\n# 相同标题\n第二份正文'}]})
        assert p1[0]==p2[0]=='text.md' and p1[1]!=p2[1]
        assert (gateway.store.blobs/x['object_key']).read_bytes()=='# 流程提示词\n 流程示例\n'.encode()
        dupe=json.loads(chat('-w\n# 流程提示词\n 流程示例\n'));assert not dupe['duplicate'] and dupe['file_id']!=a['file_id']
        repeated=poll(dupe);assert repeated['archive_no']=='01000002' and Mock.image_count==2 and Mock.uploads==2
        assert repeated['name']=='01000002.md'
        assert req('/files/'+a['file_id'])['visual_file_id']==x['visual_file_id']
        Mock.fail_image=True
        y=poll(json.loads(chat('-w\n角色提示词：橘猫')))
        assert y['code']=='ARCHIVE_PARTIAL' and y['success'] is False and y['archive_status']=='archived' and y['visual_status']=='failed' and y['external_status']=='ready' and y['preview_kind']=='showcase'
        assert y['archive_no']=='01000003'
        before=Mock.chats,Mock.image_count,Mock.uploads
        z=poll(json.loads(chat('-w\napi_key=DEMO_NOT_REAL_12345')))
        assert z['code']=='ARCHIVE_PARTIAL' and z['classification']['category']=='private' and z['external_status']=='skipped'
        assert z['archive_no']=='90000001' and z['name']=='90000001.md'
        assert (Mock.chats,Mock.image_count,Mock.uploads)==before
        Mock.fail_image=False
        boundary='pb-http-test'
        payload=('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="new.md"\r\nContent-Type: text/plain\r\n\r\n').encode()+b'Unique ordinary upload fixture'+('\r\n--'+boundary+'--\r\n').encode()
        with urllib.request.urlopen(urllib.request.Request(url+'/files/upload',data=payload,headers={'Authorization':'Bearer '+token,'Content-Type':'multipart/form-data; boundary='+boundary}),timeout=5) as r:
            assert r.status==202;upload=json.load(r);assert upload['code'] in ('ARCHIVE_ACCEPTED','ARCHIVE_SUCCESS')
        u=poll(upload);assert u['code']=='ARCHIVE_SUCCESS' and u['archive_no']=='01000004' and u['name']=='01000004.md' and u['original_name']=='new.md'
        before=(len(gateway.store.listing()),Mock.chats,Mock.image_count,Mock.uploads)
        r=poll(json.loads(chat('-w\nhttps://github.com/Example/Repo.git')))
        assert r['code']=='ARCHIVE_SUCCESS' and r['route']=='github_only' and r['archive_no'] is None and r['archive_status']=='not_applicable'
        assert r['github_status']=='ready' and r['github_links'][0]['receipt']['topic']==83
        assert (len(gateway.store.listing()),Mock.chats,Mock.image_count,Mock.uploads)==before
        repeat=poll(json.loads(chat('-w\nhttps://github.com/example/repo')))
        assert repeat['file_id']!=r['file_id'] and Mock.repo_uploads==['https://github.com/example/repo']*2
        mixed=poll(json.loads(chat('-w\n流程资料： https://github.com/example/repo/tree/main\n另一个 https://github.com/example/second.git')))
        assert mixed['code']=='ARCHIVE_SUCCESS' and mixed['archive_no']=='01000005' and mixed['github_status']=='ready'
        assert Mock.repo_uploads[-2:]==['https://github.com/example/repo','https://github.com/example/second']
        assert len(req('/github')['items'])==4
        Mock.wrong_topic=True
        wrong=poll(json.loads(chat('-w\nhttps://github.com/example/wrong-topic')))
        assert wrong['code']=='ARCHIVE_PARTIAL' and wrong['github_status']=='failed' and wrong['github_links'][0]['error']=='unexpected_cloudpaste_topic'
        before=len(Mock.repo_uploads)
        sensitive=poll(json.loads(chat('-w\napi_key=DEMO_NOT_REAL_12345\nhttps://github.com/example/private')))
        assert sensitive['github_status']=='skipped' and len(Mock.repo_uploads)==before
        print('PASS: GitHub pure route, no ordinary number or AI, repeats, mixed links, topic-83 verification, secret isolation')
        print('PASS: real HTTP stub ordinary chat vs archive, exact prefix, fixed success/partial, comparison/showcase, exact original, repeated submission, image failure, sensitive local-only, multipart.')
    finally:gateway.shutdown();gateway.server_close();th.join();provider.shutdown();provider.server_close();pt.join()
if __name__=='__main__':run()
