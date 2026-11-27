#!/usr/bin/python3
"""Bounded fixed-command controller for the operator benefit publication chain."""
import argparse
import fcntl
import datetime
import hashlib
import hmac
import secrets
import json
import os
import re
import selectors
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PYTHON = os.path.realpath('/usr/bin/python3')
NODE = os.path.realpath('/usr/bin/node')
GIT = '/usr/bin/git'
CATALOG = 'da37b14a73b1493ff2a0849bfa4d1913a0111fed627435e19a0a278e460d0bff'
BASE = ('retained-root','retained-manifest','retained-batch-id','public-leads','company-index','source-registry','retained-manifest-sha256','public-leads-sha256','company-index-sha256','source-registry-sha256')
REVIEW = ('decisions','decisions-sha256','producer-id','reviewer-id','reviewed-at')
IMPORT = ('request-key','batch-id','reviewed-item-namespace','publication-namespace')
STAGES = ('candidate','review','import')
SCRIPTS = ('compile-operator-benefit-candidates.py','review-operator-benefit-candidates.py','build-operator-benefit-import.py')
MAX_FILE = 2 * 1024 * 1024

class Rejected(Exception):
    def __init__(self, category='rejected'):
        self.category=category
        super().__init__(category)

def require(ok):
    if not ok: raise Rejected()

def ident(s): return (s.st_dev,s.st_ino,s.st_mode,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)

def read(path, private=True):
    path=Path(path); fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=MAX_FILE)
        if private: require(before.st_uid==os.getuid() and stat.S_IMODE(before.st_mode)==0o600)
        chunks=[]; size=0
        while True:
            b=os.read(fd,min(65536,MAX_FILE+1-size))
            if not b: break
            chunks.append(b); size+=len(b); require(size<=MAX_FILE)
        require(ident(before)==ident(os.fstat(fd))==ident(os.lstat(path)))
        return b''.join(chunks)
    finally: os.close(fd)

def sha(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode()
def syncdir(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try: os.fsync(fd)
    finally: os.close(fd)
def write(path,value):
    data=canonical(value); require(len(data)<=MAX_FILE)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:
        view=memoryview(data)
        while view: view=view[os.write(fd,view):]
        os.fsync(fd)
    finally: os.close(fd)
    syncdir(Path(path).parent)
def load(path,keys):
    data=read(path); obj=json.loads(data); require(type(obj)==dict and set(obj)==set(keys) and canonical(obj)==data); return obj

def directory(path):
    path=Path(path); require(path.is_absolute() and str(path)==os.path.realpath(path))
    s=os.lstat(path); require(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)
    require(os.path.commonpath((str(path),str(REPO))) not in (str(path),str(REPO)))
    return path

def external(path):
    require(os.path.isabs(path) and os.path.normpath(path)==path and path==os.path.realpath(path))
    require(os.path.commonpath((path,str(REPO))) not in (path,str(REPO)))
    require(len(path)<=4096 and not any(ord(c)<32 for c in path))

def artifact(path):
    directory(path); entries=[]; total=0
    for root,dirs,files in os.walk(path,followlinks=False):
        dirs.sort(); files.sort(); require(len(entries)+len(dirs)+len(files)<=1000 and len(Path(root).relative_to(path).parts)<=8)
        for name in dirs:
            p=Path(root)/name; s=os.lstat(p); require(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700); entries.append(['d',str(p.relative_to(path))])
        for name in files:
            p=Path(root)/name; data=read(p); total+=len(data); require(total<=16*MAX_FILE); entries.append(['f',str(p.relative_to(path)),sha(data)])
    return sha(canonical(entries))

def tool_identity(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        before=os.fstat(fd); require(stat.S_ISREG(before.st_mode) and before.st_size<=256*1024*1024 and before.st_mode&0o111 and not before.st_mode&0o022)
        h=hashlib.sha256()
        while True:
            block=os.read(fd,1024*1024)
            if not block: break
            h.update(block)
        require(ident(before)==ident(os.fstat(fd))==ident(os.lstat(path)))
        return {'path':path,'identity':list(ident(before)),'sha256':h.hexdigest()}
    finally: os.close(fd)

def git(*args):
    p=subprocess.run([GIT,'-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',*args],cwd=REPO,env={'HOME':'/nonexistent','LC_ALL':'C','PATH':'/usr/bin:/bin','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_OPTIONAL_LOCKS':'0'},stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30)
    require(p.returncode==0 and len(p.stdout)<MAX_FILE); return p.stdout

def clean(head):
    require(bool(re.fullmatch('[0-9a-f]{40}',head)) and git('rev-parse','HEAD').decode().strip()==head and git('status','--porcelain=v1','--untracked-files=all')==b'')
    git('diff','--no-ext-diff','--quiet'); git('diff','--cached','--no-ext-diff','--quiet')
    require(all(item.startswith(b'H ') for item in git('ls-files','-v','-z').split(b'\0') if item))

def child(argv,root,head,timeout_seconds=300,term_grace_seconds=2):
    clean(head)
    require(all(tool_identity(t['path'])==t for t in TOOL_IDENTITIES))
    env={'HOME':str(root),'TMPDIR':str(root/'tmp'),'PATH':str(Path(NODE).parent)+':/usr/bin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
    p=subprocess.Popen(argv,cwd=REPO,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True)
    sel=selectors.DefaultSelector(); buffers={p.stdout:bytearray(),p.stderr:bytearray()}; deadline=time.monotonic()+timeout_seconds; failure=None
    for stream in buffers: os.set_blocking(stream.fileno(),False); sel.register(stream,selectors.EVENT_READ)
    try:
        while sel.get_map():
            if time.monotonic()>=deadline:
                failure=Rejected('child-timeout'); break
            for key,_ in sel.select(.2):
                b=os.read(key.fd,65536)
                if not b: sel.unregister(key.fileobj)
                else:
                    buffers[key.fileobj].extend(b)
                    if sum(map(len,buffers.values()))>MAX_FILE:
                        failure=Rejected('child-overflow'); break
            if failure: break
        if failure is None:
            try: code=p.wait(timeout=term_grace_seconds)
            except subprocess.TimeoutExpired: failure=Rejected('child-timeout')
            else:
                if code!=0: failure=Rejected('child-nonzero')
                else:
                    try: os.killpg(p.pid,0)
                    except ProcessLookupError: pass
                    else: failure=Rejected('child-lingering-group')
    finally:
        try: os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError: pass
        try: p.wait(timeout=term_grace_seconds)
        except subprocess.TimeoutExpired:
            try: os.killpg(p.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            p.wait()
        try: os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError: pass
        sel.close(); p.stdout.close(); p.stderr.close()
    try:
        clean(head)
        require(all(tool_identity(t['path'])==t for t in TOOL_IDENTITIES))
    except BaseException:
        raise Rejected('revision-tool-drift') from None
    if failure is not None: raise failure
    return bytes(buffers[p.stdout]),bytes(buffers[p.stderr])

class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, 'workflow:arguments\n')

def parser():
    p=Parser(allow_abbrev=False); sub=p.add_subparsers(dest='command',required=True)
    for command in ('candidate-dry-run','candidate-build','review-dry-run','review-build','import-dry-run','import-build','local-import-dry-run','seal-local-dry-run','approve-local-apply','local-apply','reconcile'):
        s=sub.add_parser(command,allow_abbrev=False)
        for name in ('workspace','reviewed-head','actor-id','requested-at',*BASE,*REVIEW,*IMPORT): s.add_argument('--'+name,required=True)
        if command in ('approve-local-apply','local-apply'): s.add_argument('--approval-parent',required=True)
    return p

def stage_argv(i,a,root,dry):
    argv=[PYTHON,'-I','-B','-s',str(REPO/'scripts'/SCRIPTS[i])]
    if i: argv+=['--candidate-dir',str(root/'candidate')]
    for name in BASE+(REVIEW if i else ()): argv+=['--'+name,getattr(a,name.replace('-','_'))]
    if i==2: argv+=['--receipt-dir',str(root/'review')]
    return argv+(['--dry-run'] if dry else ['--output-parent',str(root),'--output-leaf',STAGES[i]])

def importer_argv(a,root,mode):
    argv=[NODE,str(REPO/'scripts/apply-operator-benefit-import.mjs'),'--'+mode,'--candidate-dir',str(root/'candidate'),'--review-dir',str(root/'review'),'--import-dir',str(root/'import')]
    for name in (*BASE,*REVIEW,*IMPORT): argv+=['--'+name,getattr(a,name.replace('-','_'))]
    return argv

def protocol(data,a,mode):
    require(len(data)<=4096 and data.endswith(b'\n'))
    def pairs(items):
        obj={}
        for key,value in items:
            require(key not in obj); obj[key]=value
        return obj
    value=json.loads(data,object_pairs_hook=pairs)
    keys=('protocol','mode','status','request_key','batch_id','request_sha256','reviewed_item_count','publication_count','source_count','catalog_sha256','full_readback','rollback_verified')
    require(type(value)==dict and set(value)==set(keys) and value['protocol']=='operator-import-result/v1' and value['mode']==mode and value['status'] in ('applied','replayed') and value['request_key']==a.request_key and value['batch_id']==a.batch_id and value['catalog_sha256']==CATALOG and value['full_readback'] is True and value['rollback_verified'] is (mode=='dry-run') and isinstance(value['request_sha256'],str) and re.fullmatch('[0-9a-f]{64}',value['request_sha256']))
    require(all(type(value[k])==int and 0<=value[k]<=100000 for k in ('reviewed_item_count','publication_count','source_count')))
    return value

def main():
    global TOOL_IDENTITIES
    a=parser().parse_args(); root=directory(a.workspace); clean(a.reviewed_head)
    TOOL_IDENTITIES=[tool_identity(p) for p in (PYTHON,GIT)]
    for name in ('retained-root','retained-manifest','public-leads','company-index','source-registry','decisions'): external(getattr(a,name.replace('-','_')))
    for name in ('retained-manifest','public-leads','company-index','source-registry','decisions'):
        require(sha(read(getattr(a,name.replace('-','_'))))==getattr(a,(name+'-sha256').replace('-','_')))
    require(bool(re.fullmatch('[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?',a.actor_id)))
    for value in (a.requested_at,a.reviewed_at):
        require(bool(re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z',value)))
        datetime.datetime.strptime(value,'%Y-%m-%dT%H:%M:%SZ')
    for name in (*BASE,*REVIEW,*IMPORT):
        value=getattr(a,name.replace('-','_')); require(0<len(value)<=4096 and not any(ord(c)<32 for c in value))
    metadata={name:getattr(a,name.replace('-','_')) for name in ('reviewed-head','actor-id','requested-at',*BASE,*REVIEW,*IMPORT)}
    metadata.update(repo=str(REPO),tools=TOOL_IDENTITIES,catalog_sha256=CATALOG)
    lock=os.open(root/'lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        s=os.fstat(lock); require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600)
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if not os.path.lexists(root/'tmp'):
            os.mkdir(root/'tmp',0o700); syncdir(root)
        directory(root/'tmp')
        mp=root/'metadata.json'
        if not mp.exists():
            write(root/'provenance-key.json',{'key':secrets.token_hex(32)})
            write(mp,metadata)
        else: require(load(mp,metadata.keys())==metadata)
        key=load(root/'provenance-key.json',('key',))['key']; require(isinstance(key,str) and re.fullmatch('[0-9a-f]{64}',key))
        first=None
        for i,stage in enumerate(STAGES):
            lp=root/(stage+'.json'); dest=root/stage
            if not os.path.lexists(lp):
                require(not os.path.lexists(dest))
                require(all(not os.path.lexists(root/later) and not os.path.lexists(root/(later+'.json')) for later in STAGES[i+1:]))
                first=i; break
            entry=load(lp,('stage','intent','artifact','verifier'))
            out,err=child(stage_argv(i,a,root,True),root,a.reviewed_head)
            require(entry=={'stage':stage,'intent':sha(canonical(stage_argv(i,a,root,False))),'artifact':artifact(dest),'verifier':sha(out+b'\0'+err)})
        prefix=a.command.split('-')[0]
        if prefix in STAGES:
            stage,mode=a.command.split('-',1); i=STAGES.index(stage); require(first==i)
            child(stage_argv(i,a,root,mode=='dry-run'),root,a.reviewed_head)
            if mode=='build':
                out,err=child(stage_argv(i,a,root,True),root,a.reviewed_head)
                write(root/(stage+'.json'),{'stage':stage,'intent':sha(canonical(stage_argv(i,a,root,False))),'artifact':artifact(root/stage),'verifier':sha(out+b'\0'+err)})
            print(stage+':'+mode+':verified'); return
        require(first is None)
        node_identity=tool_identity(NODE)
        TOOL_IDENTITIES.append(node_identity)
        intent={'metadata':metadata,'local_tool':node_identity,'artifacts':[{'digest':artifact(root/s),'identity':list(ident(os.lstat(root/s)))} for s in STAGES],'apply_argv':importer_argv(a,root,'apply'),'dry_argv':importer_argv(a,root,'dry-run')}
        intent_hash=sha(canonical(intent))
        if a.command=='local-import-dry-run':
            require(not os.path.lexists(root/'dry-evidence.json') and not os.path.lexists(root/'dry-ledger.json'))
            out,err=child(intent['dry_argv'],root,a.reviewed_head)
            require(not err); protocol(out,a,'dry-run')
            write(root/'dry-evidence.json',{'stdout':out.decode(),'stderr':err.decode()})
            record={'intent':intent_hash,'argv':sha(canonical(intent['dry_argv'])),'evidence':sha(read(root/'dry-evidence.json')),'time_ns':time.time_ns()}
            record['mac']=hmac.new(bytes.fromhex(key),canonical(record),hashlib.sha256).hexdigest()
            write(root/'dry-ledger.json',record)
            print('dry-run:verified'); return
        ledger=load(root/'dry-ledger.json',('intent','argv','evidence','time_ns','mac'))
        mac=ledger.pop('mac'); require(isinstance(mac,str) and hmac.compare_digest(mac,hmac.new(bytes.fromhex(key),canonical(ledger),hashlib.sha256).hexdigest()))
        evidence=load(root/'dry-evidence.json',('stdout','stderr'))
        require(ledger['intent']==intent_hash and ledger['argv']==sha(canonical(intent['dry_argv'])) and ledger['evidence']==sha(read(root/'dry-evidence.json')) and evidence['stderr']=='' and type(ledger['time_ns'])==int)
        protocol(evidence['stdout'].encode(),a,'dry-run')
        if a.command=='seal-local-dry-run':
            write(root/'seal.json',{'intent':intent_hash,'ledger':sha(read(root/'dry-ledger.json')),'evidence':ledger['evidence'],'time_ns':time.time_ns()}); print('dry-run:sealed'); return
        seal=load(root/'seal.json',('intent','ledger','evidence','time_ns')); require(seal['intent']==intent_hash and seal['ledger']==sha(read(root/'dry-ledger.json')) and seal['evidence']==ledger['evidence'])
        if a.command=='reconcile':
            out,err=child(intent['dry_argv'],root,a.reviewed_head); require(not err)
            result=protocol(out,a,'dry-run'); require(result['status']=='replayed')
            write(root/'reconcile-evidence.json',{'intent':intent_hash,'stdout':out.decode()})
            print('reconcile:verified-existing-state'); return
        approval=directory(a.approval_parent); path=approval/'approval.json'; consumed=approval/'consumed.json'
        require(os.path.commonpath((str(approval),str(root))) not in (str(approval),str(root)))
        if a.command=='approve-local-apply':
            now=time.time_ns(); require(now>ledger['time_ns'] and now>seal['time_ns'] and not os.path.lexists(consumed) and not os.path.lexists(root/'approval-consumed.json'))
            write(path,{'intent':intent_hash,'evidence':seal['evidence'],'time_ns':now}); print('approval:created'); return
        value=load(path,('intent','evidence','time_ns')); now=time.time_ns(); require(value['intent']==intent_hash and value['evidence']==seal['evidence'] and type(value['time_ns'])==int and seal['time_ns']<value['time_ns']<=now and now-value['time_ns']<900_000_000_000)
        os.link(path,root/'approval-consumed.json',follow_symlinks=False); syncdir(root); os.unlink(path); syncdir(approval)
        out,err=child(intent['apply_argv'],root,a.reviewed_head)
        require(not err); protocol(out,a,'apply')
        write(root/'apply-evidence.json',{'intent':intent_hash,'stdout':out.decode(),'stderr':err.decode()}); print('apply:verified')
    finally: os.close(lock)

if __name__=='__main__':
    try: main()
    except Rejected as error: print('workflow:'+error.category,file=sys.stderr); raise SystemExit(1)
    except BaseException: print('workflow:rejected',file=sys.stderr); raise SystemExit(1)
