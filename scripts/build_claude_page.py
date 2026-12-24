#!/usr/bin/env python3
"""Build the Claude artifact that shows email codes. It contains no keys or addresses."""
import subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def build(dest):
    script=subprocess.run(['bun','build','adapters/claude/page.ts','--target=browser','--format=iife'],cwd=ROOT,check=True,capture_output=True,text=True).stdout
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text((ROOT/'adapters/claude/inbox.html').read_text().replace('/*PAGE*/',script.replace('</script','<\\/script')))

if __name__=='__main__':
    build(ROOT/'.local/claude/index.html')
    print('Built .local/claude/index.html. Publish it as a private artifact; see docs/claude-artifact.md.')
