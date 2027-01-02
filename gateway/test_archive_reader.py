"""End-to-end regression: send a command, reopen its stable ID, read the exact original."""
import json, pathlib, secrets, tempfile, threading, time, unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from gateway import create_server
from providers import Providers


class ArchiveReaderTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.token = secrets.token_hex(16)
        self.start()

    def start(self):
        self.s = create_server(self.temp.name, Providers(), self.token, 0)
        self.thread = threading.Thread(target=self.s.serve_forever, daemon=True)
        self.thread.start()
        self.base = 'http://127.0.0.1:' + str(self.s.server_port)
        self.addCleanup(self.stop, self.s, self.thread)

    @staticmethod
    def stop(server, thread):
        if thread.is_alive():
            server.shutdown()
            thread.join(timeout=3)
            server.server_close()

    def request(self, path, body=None, auth=True):
        headers = {'Authorization':'Bearer ' + self.token} if auth else {}
        payload = None
        if body is not None:
            headers['Content-Type'] = 'application/json'
            payload = json.dumps(body).encode()
        try:
            r = urlopen(Request(self.base + path, data=payload, headers=headers), timeout=4)
        except HTTPError as e:
            r = e
        with r:
            return r.status, r.headers, r.read()

    def test_number_and_id_reopen_exact_original_after_restart(self):
        original = "# 示例\r\n\r\n  结尾空格  \n"
        chat = {"model":"promptbox-ai", "messages":[{"role":"user","content":"-w\n"+original}]}
        for _ in range(2):
            status, _, raw = self.request('/api/v1/chat/completions', chat)
            self.assertEqual(status, 200)
            receipt = json.loads(json.loads(raw)['choices'][0]['message']['content'])
            for _ in range(150):
                row = json.loads(self.request('/api/v1/jobs/' + receipt['job_id'])[2])
                if row.get('done'):
                    break
                time.sleep(.01)
            self.assertTrue(row['done'])
        self.stop(self.s,self.thread)
        self.start()
        rows = json.loads(self.request('/api/v1/files')[2])['items']
        self.assertEqual({r['archive_no'] for r in rows}, {'99000001','99000002'})
        for row in rows:
            for key in ('file_id','archive_no'):
                path = '/api/v1/files/' + row[key] + '/content'
                status, headers, actual = self.request(path)
                self.assertEqual(status,200)
                self.assertEqual(headers.get_content_type(),'text/plain')
                self.assertEqual(actual,original.encode())
                self.assertEqual(self.request(path,auth=False)[0],401)


if __name__ == '__main__':
    unittest.main()
