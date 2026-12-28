#!/usr/bin/env python3
"""Create private keys for the spending inbox without printing them."""
import argparse,json,re,secrets
from setup import ROOT,private_write

def create(folder,agents):
    path=folder/'spending.env'
    if path.exists():raise SystemExit('.local/spending.env already exists. Keep it, or move it away to make new keys.')
    if not agents or len(set(agents))!=len(agents) or any(not re.fullmatch(r'[a-z0-9-]{1,40}',name) for name in agents):raise SystemExit('Give each agent a different short name, such as chatgpt')
    keys={'SPENDING_INGEST_TOKEN':secrets.token_urlsafe(32),'SPENDING_OWNER_TOKEN':secrets.token_urlsafe(32),
        'SPENDING_AGENT_TOKENS':json.dumps({name:secrets.token_urlsafe(32) for name in agents},separators=(',',':')),
        'SPENDING_DATABASE_URL':'sqlite://'+str(folder/'spending.sqlite'),'SPENDING_RETENTION_DAYS':'90'}
    private_write(path,''.join(k+'='+v+'\n' for k,v in keys.items()))

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--agent',action='append',default=[],help='Name of an agent that may read spending. Repeat for more.');a=p.parse_args()
    create(ROOT/'.local',a.agent or ['chatgpt']);print('Wrote .local/spending.env. It holds private keys: do not share or commit it.')
