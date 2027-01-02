"""Use a real local HTTP transport and a CloudPaste VFS protocol double, never live keys."""
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlparse
import json, tempfile, time, unittest
from urllib.request import urlopen, Request
from gateway import create_server
from providers import Providers


class Cloud(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def response(self,status,raw,typ='application/json'):
        self.send_response(status); self.send_header('Content-Type',typ)
        self.send_header('Content-Length',str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def do_GET(self):
        if self.headers.get('Authorization') != 'ApiKey mock-mount':
            return self.response(403,b'{}')
        parts = urlparse(self.path)
        if parts.path != '/api/fs/content': return self.response(404,b'{}')
        path = parse_qs(parts.query)['path'][0]
        if path not in self.server.files: return self.response(404,b'{}')
        data = self.server.files[path]
        return self.response(200,b'corrupt' if self.server.fault else data,'application/octet-stream')
    def do_POST(self):
        if self.path != '/api/fs/upload' or self.headers.get('Authorization') != 'ApiKey mock-mount':
            return self.response(403,b'{}')
        data = self.rfile.read(int(self.headers['Content-Length']))
        msg = BytesParser(policy=policy.default).parsebytes(('Content-Type: '+self.headers['Content-Type']+'\r\n\r\n').encode()+data)
        fields = {p.get_param('name',header='content-disposition'):p for p in msg.iter_parts()}
        path = fields['path'].get_payload(decode=True).decode()
        if fields['file'].get_filename() != path.split('/')[-1]:return self.response(400,b'{}')
        self.server.posts += 1; self.server.files[path] = fields['file'].get_payload(decode=True)
        return self.response(200,b'{"success":true,"data":{}}')


class MountTest(unittest.TestCase):
    def test_archive_reads_back_mount_bytes_and_never_claims_unverified_success(self):
        remote = ThreadingHTTPServer(('127.0.0.1',0),Cloud)
        remote.files,remote.posts,remote.fault = {},0,False
        workers = []
        def run(server):
            t=Thread(target=server.serve_forever,daemon=True);t.start();workers.append((server,t))
        def clean():
            for server,t in reversed(workers):server.shutdown();server.server_close();t.join()
        self.addCleanup(clean)
        run(remote)
        with tempfile.TemporaryDirectory() as folder:
            adapter=Providers(mount_base='http://127.0.0.1:'+str(remote.server_port),
                              mount_key='mock-mount',mount_dir='/PromptBox',allow_local=True)
            gateway=create_server(folder,adapter,'mock-local',0)
            run(gateway)
            base='http://127.0.0.1:'+str(gateway.server_port)+'/api/v1'
            src=(Path(__file__).resolve().parent/'samples'/'PromptBox-示例架构.md').read_bytes()
            def send():
                req={'model':'promptbox-ai','messages':[{'role':'user','content':'-w\n'+src.decode()}]}
                headers={'Authorization':'Bearer mock-local','Content-Type':'application/json'}
                with urlopen(Request(base+'/chat/completions',data=json.dumps(req).encode(),headers=headers)) as r:
                    receipt=json.loads(json.load(r)['choices'][0]['message']['content'])
                for _ in range(150):
                    with urlopen(Request(base+'/jobs/'+receipt['job_id'],headers=headers)) as r:row=json.load(r)
                    if row.get('done'):return row
                    time.sleep(.01)
                self.fail('job did not finish')
            a=send();self.assertEqual(a['external_status'],'ready');self.assertEqual(a['code'],'ARCHIVE_SUCCESS')
            self.assertEqual(a['external_receipt']['path'],'/PromptBox/03000001.md')
            self.assertTrue(a['external_receipt']['verified'])
            self.assertEqual(remote.files['/PromptBox/03000001.md'],src)
            self.assertNotIn('share_url',a['external_receipt'])
            remote.files['/PromptBox/03000002.md']=b'previous archive'
            b=send();self.assertEqual(b['code'],'ARCHIVE_PARTIAL')
            self.assertEqual(b['external_error'],'mount_path_occupied');self.assertEqual(remote.posts,1)
            self.assertEqual(remote.files['/PromptBox/03000002.md'],b'previous archive')
            remote.fault=True
            c=send();self.assertEqual(c['code'],'ARCHIVE_PARTIAL')
            self.assertEqual(c['external_error'],'mount_verification_failed')
            self.assertEqual(c['archive_status'],'archived');self.assertEqual(remote.posts,2)


if __name__=='__main__':unittest.main()
