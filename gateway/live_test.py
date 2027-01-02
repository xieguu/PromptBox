"""Optional manual live test; uses operator-provided environment only. Sends synthetic samples."""
import json,secrets,tempfile,threading,time,urllib.request,os,pathlib,shutil
from providers import Providers
from gateway import create_server
def run():
 p=Providers.from_env()
 with tempfile.TemporaryDirectory() as root:
    token=secrets.token_hex(20);s=create_server(root,p,token,0,True)
    t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
    base=f'http://127.0.0.1:{s.server_port}/api/v1'
    def req(path,b=None):
        raw=json.dumps(b,ensure_ascii=False).encode() if b is not None else None
        with urllib.request.urlopen(urllib.request.Request(base+path,data=raw,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'}),timeout=150) as r:return json.load(r)
    def chat(text):
        return req('/chat/completions',{'model':'promptbox-ai','messages':[{'role':'user','content':text}],'stream':False})['choices'][0]['message']['content']
    try:
        assert chat('请用一句中文回答：连接测试成功。').strip()
        print('LIVE ordinary chat: upstream returned text',flush=True)
        rec=json.loads(chat('-w\n# 结构化文档复核流程（独立合成测试）\n使用同一个虚构项目输入，先给出问题，再标明原始证据和下一项验收步骤，区分事实和待验证事项，不执行任何外部操作。'))
        print('LIVE archive:',rec['code'],flush=True)
        prior=None
        for _ in range(150):
            x=req('/jobs/'+rec['job_id'])
            status=(x['classification_status'],x['visual_status'],x['external_status'],x['code'])
            if status!=prior:print('LIVE stages:',status,flush=True);prior=status
            if x.get('done'):break
            time.sleep(2)
        else:raise RuntimeError('job timeout')
        receipt=x.get('external_receipt') or {}
        # Output useful nonsecret state, no credentials or full upstream body.
        result={k:x.get(k) for k in ('code','success','file_id','job_id','classification_status','visual_status','external_status','preview_kind','visual_file_id','preview_evidence','external_error','visual_error','error_code')}
        result['external_receipt']={k:receipt.get(k) for k in ('topic','id','share_url','requires_password','expires_at')}
        print('LIVE RESULT',json.dumps(result,ensure_ascii=False),flush=True)
        if os.getenv('LIVE_RESULTS_DIR'):
            out=pathlib.Path(os.environ['LIVE_RESULTS_DIR']);out.mkdir(parents=True,exist_ok=True)
            (out/'live-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
            if x.get('visual_file_id'):
                shutil.copyfile(s.store.previews/x['visual_file_id'],out/('live-preview.'+x['visual_file_id'].rsplit('.',1)[1]))
    finally:s.shutdown();s.server_close();t.join()
if __name__=='__main__':run()
