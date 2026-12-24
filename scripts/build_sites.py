#!/usr/bin/env python3
"""Build the ChatGPT Site: the whole inbox, or with --tools-only just ChatGPT's tools for an inbox hosted elsewhere."""
import argparse,json,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def build(dest,project_id=None,tools_only=False):
    subprocess.run(['bun','build','adapters/sites/worker.ts','--target=browser','--format=esm','--outfile='+str(dest/'server/index.js')],cwd=ROOT,check=True,stdout=subprocess.DEVNULL)
    hosting={'capabilities':['mcp'],'d1':None if tools_only else 'DB','r2':None}
    if project_id:hosting['project_id']=project_id
    (dest/'.openai').mkdir(exist_ok=True);(dest/'.openai/hosting.json').write_text(json.dumps(hosting,indent=2)+'\n')

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--project-id');p.add_argument('--tools-only',action='store_true');a=p.parse_args()
    build(ROOT/'.local/sites',a.project_id,a.tools_only)
    print('Built .local/sites. It holds no keys. Publish it owner-only; see docs/chatgpt-sites.md.')
