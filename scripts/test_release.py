"""Offline acceptance at the actual launcher/HTTP boundary. Run after building."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
OPENER = build_opener(ProxyHandler({}))

class DistributionTest(unittest.TestCase):
    def test_archive_gateway_serves_ui_and_verbatim_body(self):
        body = '# 联调夹具\r\n\r\n保留空行、中文和末尾换行。\n'
        token = secrets.token_urlsafe(18)
        with tempfile.TemporaryDirectory() as temp:
            env = {k:v for k,v in os.environ.items() if not k.startswith(('TEXT_', 'IMAGE_', 'CLOUDPASTE_', 'ARCHIVE_', 'PROMPTBOX_', 'UPLOAD_'))}
            env.update(UPLOAD_TOKEN=token, ARCHIVE_DIR=temp, PORT='0', PYTHONUTF8='1', PYTHONUNBUFFERED='1', PYTHONDONTWRITEBYTECODE='1')
            with subprocess.Popen([sys.executable, str(ROOT/'run_archive.py'), '--no-browser'], cwd=temp, env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8') as child:
                try:
                    line=child.stdout.readline().strip()
                    self.assertTrue(line.startswith('PromptBox: http://127.0.0.1:'), line)
                    base=line.split(' ',1)[1].rstrip('/')
                    def http(path, data=None, auth=True):
                        h={'Authorization':'Bearer '+token} if auth else {}
                        if data is not None:
                            h['Content-Type']='application/json'
                            data=json.dumps(data,ensure_ascii=False).encode()
                        req=Request(base+path,data=data,headers=h)
                        with OPENER.open(req,timeout=8) as r:
                            return r.read()
                    self.assertIn('id="archiveMode"', http('/', auth=False).decode())
                    self.assertIn('id="root"', http('/classic.html', auth=False).decode())
                    self.assertIn('switchMode', http('/approved/archive.mjs', auth=False).decode())
                    with self.assertRaises(HTTPError) as denied:
                        http('/api/v1/files', auth=False)
                    self.assertEqual(denied.exception.code, 401)
                    self.assertIn('promptbox-ai',[i['id'] for i in json.loads(http('/api/v1/models'))['data']])
                    def archive():
                        answer=json.loads(http('/api/v1/chat/completions',{'model':'promptbox-ai','messages':[{'role':'user','content':'-w\n'+body}]}))
                        return json.loads(answer['choices'][0]['message']['content'])
                    first=archive(); end=time.monotonic()+8
                    while time.monotonic()<end:
                        status=json.loads(http(first['job_url']))
                        if status['code']!='ARCHIVE_ACCEPTED': break
                        time.sleep(.05)
                    self.assertIn(status['code'],('ARCHIVE_SUCCESS','ARCHIVE_PARTIAL'))
                    self.assertRegex(status['archive_no'],r'^\d{8}$')
                    self.assertEqual(http('/api/v1/files/'+first['file_id']+'/content'),body.encode())
                    self.assertEqual(http('/api/v1/files/'+status['archive_no']+'/content'),body.encode())
                    self.assertNotEqual(first['file_id'],archive()['file_id'])
                finally:
                    child.terminate()
                    try: child.wait(5)
                    except subprocess.TimeoutExpired:
                        child.kill();child.wait(5)
if __name__=='__main__':
    unittest.main()
