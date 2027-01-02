"""Extract plain GitHub repository links without browsing, cloning or executing them."""
import re
from urllib.parse import urlsplit

URL=re.compile(r'(?<![\w@])https?://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+(?:[/?#][A-Za-z0-9._~:/?#@!$&*+=%\-]*)?',re.I)
OWNER=re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\Z')
REPO=re.compile(r'[A-Za-z0-9_.-]{1,100}\Z')
RESERVED={'about','account','apps','collections','contact','customer-stories','enterprise','events','explore','features','github','issues','login','marketplace','new','notifications','orgs','pricing','pulls','search','security','settings','site','sponsors','topics','trending','users','codespaces','organizations','readme'}
# "github" is also a real owner (github/docs); permit that owner.
RESERVED.remove('github')
REPO_PAGES={'tree','blob','issues','pull','pulls','releases','commit','commits','actions','wiki','discussions','security','network','stargazers','forks','tags','branches','compare','graphs','archive','raw','milestones','projects','packages','settings','contributors','activity','edit','blame'}
def extract(text):
    hits=[]
    for m in URL.finditer(text):
        raw=m.group().rstrip('.,;:!?)]，。；：！？）»')
        try:u=urlsplit(raw)
        except ValueError:continue
        if u.hostname!='github.com' or u.username or u.password or u.port:continue
        parts=u.path.strip('/').split('/')
        if len(parts)<2:continue
        owner,repo=parts[:2]
        if repo.lower().endswith('.git'):repo=repo[:-4]
        if owner.lower() in RESERVED or not OWNER.fullmatch(owner) or not REPO.fullmatch(repo) or repo in ('.','..'):continue
        if len(parts)>2 and parts[2].lower() not in REPO_PAGES:continue
        # Never forward query parameters or fragments, or credential-bearing URLs.
        if u.query and re.search(r'(?i)(token|key|secret|password|auth|signature|credential)=',u.query):continue
        hits.append((m.start(),m.start()+len(raw),'https://github.com/'+owner.lower()+'/'+repo.lower()))
    return hits

def parse(data):
    try:text=data.decode('utf-8')
    except UnicodeError:return [],False
    if '\x00' in text:return [],False
    hits=extract(text)
    if not hits:return [],False
    # Pure URLs, optionally angle brackets/Markdown bullets and punctuation.
    residual=[];start=0
    for a,b,_ in hits:residual.append(text[start:a]);start=b
    residual.append(text[start:])
    pure=not re.sub(r'[\s<>\[\]()\x60*;,，；.。-]','', ''.join(residual))
    return [x[2] for x in hits],pure
