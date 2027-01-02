"""Build a deterministic distribution from an explicit source allowlist (never user data)."""
from pathlib import Path, PurePosixPath
import argparse
import re
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
FIXED = """README.md QUICKSTART.zh-CN.md package.json package-lock.json tsconfig.json vite.config.ts playwright.config.ts index.html .gitignore Start-PromptBox.cmd Start-Archive.cmd run_archive.py docs/VERIFICATION.md docs/RELEASE-QA.md docs/screenshots/approved-archive.jpg""".split()
# Lists are intentional: no private config, SQL DB, release archive, cache or credentials by accident.
TREE = {
 'src': {'.ts','.tsx','.css'}, 'public': {'.svg','.mjs','.js','.html','.css','.md'},
 'tests': {'.ts','.mjs'}, 'e2e': {'.ts','.md','.webm'}, 'scripts': {'.py','.mjs'},
 'THIRD_PARTY': {'.txt'}, 'dist': {'.html','.css','.mjs','.js','.svg','.md'}
}
GATEWAY = """API.md README.md archive_view.py classifier-prompt.txt fixtures.json gateway.py github_links.py live_test.py mount_storage.py openai_server.py openapi.json providers.py rules.json server.py test_api.py test_archive_reader.py test_gateway.py test_github_links.py test_mount_archive.py test_numbering.py test_openai.py""".split()
SAMPLES = ['PromptBox-示例架构.md','月夜钟楼-分镜剧本.txt','未命名记录.txt','角色一致性-Skill.md']
SCREENSHOTS = """archive-workbench ai-plugin-mobile ai-plugin ai-processing desktop editor interface-tools-mobile interface-tools media-desktop media-detail media-editor media-mobile mobile plugins-desktop""".split()
DENIED_PARTS={'.git','.aws','.codex','.agents','__pycache__','node_modules','data','test-results','playwright-report','site-packages'}
# src/data is the source module, not an archive data directory.
def allowed(rel):
    parts=rel.parts
    return not any(s in (DENIED_PARTS-{'data'}) or s.startswith(('.env','test-results')) for s in parts) and 'gateway/data' not in rel.as_posix()
def package(output):
    files={ROOT/s for s in FIXED}
    files.update(ROOT/'gateway'/s for s in GATEWAY)
    files.update(ROOT/'gateway/samples'/s for s in SAMPLES)
    files.update(ROOT/'docs/screenshots'/(s+'.png') for s in SCREENSHOTS)
    for name,suffixes in TREE.items():
        for path in (ROOT/name).rglob('*'):
            if path.is_file() and path.suffix in suffixes and not any(p.startswith('.') for p in path.relative_to(ROOT).parts):
                files.add(path)
    if not (ROOT/'dist/index.html').is_file() or not list((ROOT/'dist/assets').glob('*.js')):
        raise ValueError('Build the UI before packaging')
    secrets=re.compile(rb'(?:cp_tg_[A-Za-z0-9_-]{15,}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)')
    with ZipFile(output,'w',compression=ZIP_DEFLATED,compresslevel=7) as out:
        for file in sorted(files):
            rel=file.relative_to(ROOT)
            if file.is_symlink() or file.resolve()!=file or not file.is_file() or not allowed(rel):
                raise ValueError('Refusing source: '+str(rel))
            raw=file.read_bytes()
            if secrets.search(raw): raise ValueError('Potential credential; check source: '+str(rel))
            info=ZipInfo('PromptBox/'+rel.as_posix(),(2027,1,2,0,0,0))
            info.compress_type=ZIP_DEFLATED;info.external_attr=0o100644<<16
            out.writestr(info,raw)
    with ZipFile(output) as z:
        if z.testzip() or len(z.namelist())!=len(files) or any(PurePosixPath(s).is_absolute() or '..' in PurePosixPath(s).parts for s in z.namelist()):
            raise RuntimeError('Distribution entry/CRC check failed')
    print(f'{output}: {len(files)} files')
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('output',type=Path);a=parser.parse_args();package(a.output)
