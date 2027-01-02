"""Test concurrency, restart, migration and exhaustion without external calls."""
import concurrent.futures,hashlib,json,pathlib,sqlite3,tempfile,time
import server
from server import Store

def classifier(name,data,digest):
    return dict(category='skill' if data.startswith(b'skill') else 'prompt',needs_review=False,title='same title')

def wait(store,receipt):
    for _ in range(300):
        row=store.get('id',receipt['file_id'])
        if row['status']!='queued':return row
        time.sleep(.01)
    raise AssertionError('job timed out')

def run():
    server.classify=classifier
    with tempfile.TemporaryDirectory() as root:
        store=Store(root)
        texts=[f'prompt # same title {i}'.encode() for i in range(14)]+[f'skill {i}'.encode() for i in range(6)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            receipts=list(pool.map(lambda data:store.upload('text.md',data),texts))
        rows=[wait(store,r) for r in receipts]
        assert sorted(r['archive_no'] for r in rows if r['archive_no'].startswith('01'))==[f'01{i:06d}' for i in range(1,15)]
        assert sorted(r['archive_no'] for r in rows if r['archive_no'].startswith('02'))==[f'02{i:06d}' for i in range(1,7)]
        for r,data in zip(rows,texts):
            assert (store.archive/r['archive_path']).read_bytes()==data
            assert r['name']==r['archive_no']+'.md'
        dupe=store.upload('ignored.md',texts[0]);assert not dupe['duplicate'];repeat=wait(store,dupe);assert repeat['archive_no']=='01000015' and repeat['object_key']!=rows[0]['object_key']
        store=Store(root);assert len(store.listing())==21
        assert wait(store,store.upload('text.md',b'prompt restart'))['archive_no']=='01000016'
        assert wait(store,store.upload('example.pdf',b'skill fake binary fixture'))['name']=='02000007.pdf'
        # A crash residue never gets overwritten or reissued; gaps allowed.
        residue=store.archive/'01'/'01000017.md';residue.write_bytes(b'orphan')
        assert wait(store,store.upload('text.md',b'prompt skip orphan'))['archive_no']=='01000018'
        assert residue.read_bytes()==b'orphan'
        # Overflow does not wrap around or overwrite, and original bytes survive.
        with store.connect() as db:
            db.execute("UPDATE category_counters SET last_seq=999999 WHERE category='01'")
            db.execute("INSERT INTO category_counters VALUES ('99',999999)")
        failed=wait(store,store.upload('text.md',b'prompt overflow'))
        assert failed['status']=='failed' and failed['archive_no'] is None
        assert (store.blobs/failed['object_key']).read_bytes()==b'prompt overflow'
    with tempfile.TemporaryDirectory() as root:
        root=pathlib.Path(root);(root/'objects').mkdir()
        with sqlite3.connect(root/'index.sqlite') as db:
            db.execute('CREATE TABLE items (id TEXT PRIMARY KEY, job TEXT UNIQUE, digest TEXT UNIQUE, name TEXT, size INTEGER, status TEXT, created TEXT, classification TEXT, folder TEXT)')
            for i,data in enumerate([b'legacy one',b'legacy two'],1):
                digest=hashlib.sha256(data).hexdigest();(root/'objects'/digest).write_bytes(data)
                db.execute('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?)',(str(i),str(i),digest,'old.md',len(data),'classified',str(i),json.dumps({'category':'prompt'}),'01'))
        store=Store(root)
        assert store.get('id','1')['archive_no']=='01000001'
        assert store.get('id','2')['archive_no']=='01000002'
        assert (store.archive/'01'/'01000001.md').read_bytes()==b'legacy one'
        assert Store(root).get('id','2')['archive_no']=='01000002'
        assert wait(store,store.upload('text.md',b'prompt new'))['archive_no']=='01000003'
        assert wait(store,store.upload('text.md',b'legacy one'))['archive_no']=='01000004'
    print('PASS: 20 concurrent mixed-category files, repeat submissions, bytes, restart, extension, orphan, overflow, legacy migration')
if __name__=='__main__':run()
