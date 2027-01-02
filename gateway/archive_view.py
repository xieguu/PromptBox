"""A restricted, same-origin presentation boundary for the archive and built UI."""
from pathlib import Path
from urllib.parse import unquote
import mimetypes


TEXT_EXT = {'.txt', '.md', '.markdown', '.csv', '.json', '.jsonl', '.yaml', '.yml',
            '.toml', '.ini', '.log', '.ts', '.js', '.css', '.py', '.c', '.cs', '.html',
            '.xml', '.svg', '.sh', '.bat', '.ps1', '.rst'}
STATIC_MIME = {'.mjs':'application/javascript', '.js':'application/javascript', '.css':'text/css',
               '.html':'text/html; charset=utf-8', '.svg':'image/svg+xml'}


def send_original(handler, key):
    """Only allow stored record lookup, never caller-specified filesystem paths."""
    store = handler.server.store
    row = store.get('archive_no' if len(key) == 8 else 'id', key)
    if not row or row.get('route') == 'github_only' or not row.get('object_key'):
        return handler.error(404, 'Original not found', 'not_found')
    try:
        raw = (store.blobs / row['object_key']).read_bytes()
    except FileNotFoundError:
        return handler.error(404, 'Original not found', 'not_found')
    name = row.get('name') or row.get('original_name') or ''
    is_text = Path(name).suffix.lower() in TEXT_EXT and b'\x00' not in raw
    if is_text:
        try:
            raw.decode('utf-8')
        except UnicodeError:
            is_text = False
    handler.send_response(200)
    handler.send_header('Content-Type','text/plain; charset=utf-8' if is_text else 'application/octet-stream')
    if not is_text:
        # Never inline active uploads, including HTML disguised as a binary object.
        handler.send_header('Content-Disposition','attachment')
    handler.send_header('X-Content-Type-Options','nosniff')
    handler.send_header('Content-Security-Policy',"default-src 'none'; sandbox")
    handler.send_header('Content-Length',str(len(raw)))
    handler.send_header('Cache-Control','no-store')
    handler.end_headers()
    handler.wfile.write(raw)


def send_static(handler, request_path):
    """Serve only built distribution files, not database records or the source tree."""
    path = unquote(request_path)
    if not path.startswith('/') or any(p.startswith('.') for p in path.split('/')) or '\\' in path or '\x00' in path:
        return handler.error(404,'Not found','not_found')
    rel = path.lstrip('/')
    if not rel or rel.endswith('/'):
        rel += 'index.html'
    root = handler.server.static_root.resolve()
    file = (root / rel).resolve()
    if root not in file.parents or not file.is_file():
        return handler.error(404, 'Web page not found; build dist first', 'not_found')
    handler.send_bytes(200,STATIC_MIME.get(file.suffix.lower()) or mimetypes.guess_type(str(file))[0] or 'application/octet-stream',file.read_bytes())
