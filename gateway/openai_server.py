"""OpenAI-compatible archive command gateway, local-only test service.
No LLM or shell instructions are executed; -w stores the payload verbatim.
"""
import hashlib, hmac, html, json, os, pathlib, re, time, uuid
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse
from server import Handler, Store, MAX_FILE

ROOT=pathlib.Path(__file__).resolve().parent
MODEL='promptbox-archive'
MAX_REQUEST=MAX_FILE*6+65536 # JSON escaped UTF-8 can expand up to 6x

class BadRequest(ValueError):
    def __init__(self,message,code='invalid_request',param=None):
        super().__init__(message);self.code=code;self.param=param

def parse_command(req):
    if not isinstance(req,dict): raise BadRequest('Request must be an object')
    if req.get('model')!=MODEL: raise BadRequest('Use model '+MODEL,'model_not_found','model')
    if 'stream' in req and not isinstance(req['stream'],bool): raise BadRequest('stream must be boolean',param='stream')
    messages=req.get('messages')
    if not isinstance(messages,list) or not messages or not isinstance(messages[-1],dict) or messages[-1].get('role')!='user':
        raise BadRequest('The final message must have role user',param='messages')
    content=messages[-1].get('content')
    if not isinstance(content,str): raise BadRequest('Only text content is supported',param='messages')
    # Deliberately remove only the command and one separator. Keep all payload bytes, including trailing spaces and newline.
    m=re.match(r'^(?:api )?-w(?:\r\n|\n| )',content)
    if not m: raise BadRequest('Begin the final user message with -w on its own line','unsupported_command','messages')
    payload=content[m.end():]
    if not payload.strip(): raise BadRequest('The archive payload is empty','empty_payload','messages')
    try: raw=payload.encode('utf-8')
    except UnicodeError: raise BadRequest('Invalid Unicode payload',param='messages')
    if len(raw)>MAX_FILE: raise BadRequest('File exceeds 8 MiB','file_too_large','messages')
    # Temporary source label only; final filename assigned transactionally after classification.
    return 'text.md',raw

class OpenAIHandler(Handler):
    def error(self,status,message,code,param=None):
        self.reply(status,{'error':{'message':message,'type':'authentication_error' if status==401 else 'invalid_request_error','param':param,'code':code}})
    def authorized(self):
        if not self.server.auth_enabled: return True
        # Preserve v0.1 Bearer behavior; never log or return the token.
        val=self.headers.get('Authorization','').encode('utf-8')
        expected=('Bearer '+self.server.token).encode('utf-8')
        if not hmac.compare_digest(val,expected):
            self.error(401,'Invalid or missing API key','invalid_api_key');return False
        return True
    def do_GET(self):
        endpoint=urlparse(self.path).path
        if endpoint not in ('/api/v1/models','/api/v1/openapi.json','/api/v1/docs'):
            return super().do_GET()
        if not self.authorized(): return
        if endpoint.endswith('/models'):
            self.reply(200,{'object':'list','data':[{'id':MODEL,'object':'model','created':0,'owned_by':'promptbox'}]})
        elif endpoint.endswith('/openapi.json'):
            self.reply(200,json.loads((ROOT/'openapi.json').read_text(encoding='utf-8')))
        else:
            doc=(ROOT/'API.md').read_text(encoding='utf-8')
            self.send_bytes(200,'text/html; charset=utf-8',('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>PromptBox API</title><style>body{max-width:900px;margin:40px auto;padding:0 20px;font:16px/1.65 system-ui;color:#24324a}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f3fa;padding:24px;border-radius:12px}</style><h1>PromptBox API 文档</h1><pre>'+html.escape(doc)+'</pre></html>').encode())
    def send_bytes(self,status,content_type,raw):
        self.send_response(status);self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(raw)
    def do_POST(self):
        if self.path!='/api/v1/chat/completions': return super().do_POST()
        if not self.authorized(): return
        if self.headers.get_content_type()!='application/json':
            return self.error(415,'Use application/json','unsupported_media_type')
        try:n=int(self.headers.get('Content-Length','0'))
        except ValueError:n=0
        if not 0<n<=MAX_REQUEST:return self.error(413 if n>MAX_REQUEST else 400,'Invalid request length','invalid_length')
        try:
            body=json.loads(self.rfile.read(n).decode('utf-8'))
            filename,raw=parse_command(body)
        except BadRequest as e:return self.error(413 if e.code=='file_too_large' else 404 if e.code=='model_not_found' else 400,str(e),e.code,e.param)
        except (ValueError,UnicodeError,RecursionError):return self.error(400,'Invalid JSON','invalid_json')
        try:result=self.server.store.upload(filename,raw)
        except Exception:return self.error(500,'Archive storage failed','storage_failed')
        receipt={'action':'archive','file_id':result['file_id'],'job_id':result['job_id'],'archive_status':'accepted','status':result['status'],'duplicate':result['duplicate'],'storage':'local_mock','job_url':'/api/v1/jobs/'+result['job_id'],'message':'原文已保存；分类状态请查询 job_url。'}
        content=json.dumps(receipt,ensure_ascii=False)
        rid='chatcmpl-'+uuid.uuid4().hex;created=int(time.time())
        if body.get('stream') is True:
            parts=[({'role':'assistant'},None),({'content':content},None),({},'stop')]
            events=[]
            for delta,finish in parts:
                obj={'id':rid,'object':'chat.completion.chunk','created':created,'model':MODEL,'choices':[{'index':0,'delta':delta,'finish_reason':finish}]}
                events.append('data: '+json.dumps(obj,ensure_ascii=False)+'\n\n')
            events.append('data: [DONE]\n\n')
            self.send_bytes(200,'text/event-stream; charset=utf-8',''.join(events).encode())
        else:
            self.reply(200,{'id':rid,'object':'chat.completion','created':created,'model':MODEL,'choices':[{'index':0,'message':{'role':'assistant','content':content},'finish_reason':'stop'}]})

def create_openai_server(root,token=None,port=8765,auth_enabled=True):
    if auth_enabled and not token: raise ValueError('UPLOAD_TOKEN required when authentication is enabled')
    s=ThreadingHTTPServer(('127.0.0.1',port),OpenAIHandler)
    s.auth_enabled=auth_enabled;s.token=token or '';s.store=Store(root);s.store.resume()
    return s

if __name__=='__main__':
    auth=os.environ.get('ARCHIVE_AUTH_ENABLED','1')
    if auth not in ('0','1'):raise SystemExit('ARCHIVE_AUTH_ENABLED must be 0 or 1')
    s=create_openai_server(os.environ.get('ARCHIVE_DIR',str(ROOT/'data')),os.environ.get('UPLOAD_TOKEN'),int(os.environ.get('PORT','8765')),auth=='1')
    print('PromptBox API: http://127.0.0.1:'+str(s.server_port)+'/api/v1 ; auth='+('on' if s.auth_enabled else 'off (local only)'),flush=True)
    s.serve_forever()
