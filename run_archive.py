"""Start the packaged PromptBox UI and local archive gateway on one origin."""
import argparse
import os
from pathlib import Path
import secrets
import sys
import webbrowser

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT/'gateway'))
from gateway import create_server
from providers import Providers

def main():
    parser=argparse.ArgumentParser(description='Start PromptBox + its archive API (loopback only)')
    parser.add_argument('--no-browser',action='store_true',help='do not open a browser tab')
    args=parser.parse_args()
    if not (ROOT/'dist'/'index.html').is_file():
        parser.exit(1,'Web build not found. From the project folder: npm ci && npm run build\n')
    auth=os.getenv('ARCHIVE_AUTH_ENABLED','1')
    if auth not in ('0','1'):
        parser.exit(1,'ARCHIVE_AUTH_ENABLED must be 1 or 0.\n')
    token=os.getenv('UPLOAD_TOKEN')
    automatic=(auth=='1' and not token)
    if automatic: token=secrets.token_urlsafe(24)
    archive_dir=Path(os.environ.get('ARCHIVE_DIR') or ROOT/'gateway'/'data').expanduser().resolve()
    try:
        port=int(os.environ.get('PORT','8765'))
        if not 0<=port<=65535: raise ValueError('invalid PORT; expected 0..65535')
        server=create_server(archive_dir,Providers.from_env(),token,port,auth=='1')
    except (OSError, ValueError) as exc:
        parser.exit(1,f'Startup failed: {exc}\n')
    with server:
        url=f'http://127.0.0.1:{server.server_port}/'
        print('PromptBox: '+url,flush=True)
        if automatic:
            print('Local session token (paste into API archive only, do not share): '+token,flush=True)
        elif auth=='0':
            print('Warning: API authentication is OFF for this loopback service.',flush=True)
        print('Archive: '+str(archive_dir)+'  |  Ctrl+C to stop.',flush=True)
        if not args.no_browser:
            try: webbrowser.open(url)
            except Exception: pass  # Copy the printed address when desktop/browser startup is unavailable.
        try: server.serve_forever()
        except KeyboardInterrupt: pass
if __name__=='__main__': main()
