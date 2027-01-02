import tempfile,time
from github_links import parse
from gateway import DualStore
from providers import Providers

def run():
    assert parse(b'https://GitHub.com/Owner/Repo.git\nhttps://github.com/owner/repo/')==(['https://github.com/owner/repo']*2,True)
    assert parse('链接：https://github.com/owner/repo/tree/main，附注'.encode())==(['https://github.com/owner/repo'],False)
    assert parse(b'https://github.com.evil.example/owner/repo')==([],False)
    assert parse(b'https://github.com/topics/python')==([],False)
    assert parse(b'https://user:token@github.com/owner/repo')==([],False)
    assert parse(b'https://github.com/owner/repo?access_token=secret')==([],False)
    assert parse(b'https://github.com/owner/repo?ref=main#readme')==(['https://github.com/owner/repo'],True)
    assert parse(b'\x00https://github.com/owner/repo')==([],False)
    with tempfile.TemporaryDirectory() as root:
        s=DualStore(root,Providers())
        x=s.upload('text.md',b'https://github.com/owner/repo')
        for _ in range(100):
            r=s.get('id',x['file_id'])
            if r['done']:break
            time.sleep(.01)
        assert r['code']=='ARCHIVE_PARTIAL' and r['github_status']=='local_only' and r['archive_no'] is None
        assert not s.listing() and not list(s.blobs.iterdir())
        s=DualStore(root,Providers());s.resume()
        assert s.get('job',x['job_id'])['github_status']=='local_only'
        assert len(s.github_listing())==1
    print('PASS: parsing, URL safety, local-only GitHub receipt, restart')
if __name__=='__main__':run()
