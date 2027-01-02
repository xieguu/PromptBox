"""CloudPaste mounted filesystem. No redirects, public shares or automatic retries."""
import hashlib, json, re, uuid
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request


class MountStorage:
    def __init__(self, base, key, directory, opener, validate_url, allow_local=False):
        url = validate_url(base,allow_local)
        if url.query or url.path not in ('','/') or not key or any(ord(x)<32 for x in key):
            raise ValueError('invalid CloudPaste mount origin/key')
        self.directory = directory.rstrip('/')
        parts = self.directory.split('/')[1:]
        if not self.directory.startswith('/') or not parts or any(not part or part in ('.','..') for part in parts) or any(ord(x)<32 or x=='\\' for x in directory):
            raise ValueError('a dedicated absolute CloudPaste mount directory is required')
        self.origin = base.rstrip('/')
        self.opener = opener
        self.key = key

    def upload_original(self, name, data):
        if not re.fullmatch(r'[0-9]{8}(?:\.[a-z0-9]{1,16})?',name):
            raise ValueError('invalid archive filename')
        path = self.directory + '/' + name
        headers = {'Authorization':'ApiKey '+self.key}
        get = Request(self.origin+'/api/fs/content?'+urlencode({'path':path}),headers=headers)
        try:
            with self.opener.open(get,timeout=15):
                raise ValueError('mount_path_occupied')
        except HTTPError as e:
            with e:
                if e.code != 404:
                    raise ValueError('mount_http_'+str(e.code)) from None
        boundary='promptbox-'+uuid.uuid4().hex
        raw=(('--'+boundary+'\r\nContent-Disposition: form-data; name="path"\r\n\r\n'+path+
              '\r\n--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="'+name+
              '"\r\nContent-Type: application/octet-stream\r\n\r\n').encode()+data+
             ('\r\n--'+boundary+'--\r\n').encode())
        post=Request(self.origin+'/api/fs/upload',data=raw,headers={**headers,'Content-Type':'multipart/form-data; boundary='+boundary})
        try:
            with self.opener.open(post,timeout=120) as res:
                reply=res.read(65537)
            if len(reply)>65536 or json.loads(reply).get('success') is not True:
                raise ValueError('invalid_mount_receipt')
            with self.opener.open(get,timeout=120) as res:
                if res.status != 200:
                    raise ValueError('mount_verification_failed')
                received=res.read(len(data)+1)
        except HTTPError as e:
            with e:
                raise ValueError('mount_http_'+str(e.code)) from None
        if received != data:
            raise ValueError('mount_verification_failed')
        return {'mode':'mount','path':path,'size':len(data),'sha256':hashlib.sha256(data).hexdigest(),'verified':True}
