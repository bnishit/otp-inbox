import {recentCodes, type Code} from './codes';

const EVERY = 20_000;
const $ = (id: string) => document.getElementById(id)!;
const known = new Map<string, Code | null>(), shown = new Set<string>();
let items: Code[] = [], mcp: any, busy = false, stopped = false;
const problems: Record<string, string> = {
  needs_reauth: 'Gmail needs you to sign in again. Reconnect it in Claude: Settings, then Connectors.',
  server_not_connected: 'Gmail is not connected. Add it in Claude: Settings, then Connectors.',
  selection_required: 'You have more than one Gmail connector. Choose one when Claude asks, then check again.',
  approval_required: 'This page needs your OK to read Gmail. Check again and choose Allow.',
  consent_required: 'This page needs your OK to read Gmail. Check again and choose Allow.',
  not_in_manifest: 'Gmail is not allowed for this page. Check again and choose Allow.',
  blocked_by_policy: 'Reading Gmail from a page is not available for this account.',
};
const make = (tag: string, text: string, name = '') => { const node = document.createElement(tag); node.textContent = text; node.className = name; return node; };
const button = (text: string, run: (node: HTMLElement) => void) => { const node = make('button', text); node.onclick = () => run(node); return node; };

function draw() {
  items = items.filter(item => item.expires > Date.now());
  $('empty').hidden = items.length > 0;
  $('codes').replaceChildren(...items.map(item => {
    const row = make('li', ''), about = make('div', '', 'about'), actions = make('div', '', 'actions');
    const minutes = Math.floor((Date.now() - item.received) / 60_000);
    about.append(make('b', item.service), make('span', `${item.account} · ${minutes < 1 ? 'just now' : minutes + ' min ago'}`));
    if (item.code) {
      const code = item.code, visible = shown.has(item.id);
      about.append(make('strong', visible ? code : '•'.repeat(code.length)));
      actions.append(button('Copy', async node => {
        try { await navigator.clipboard.writeText(code); node.textContent = 'Copied'; } catch { shown.add(item.id); draw(); }
      }), button(visible ? 'Hide' : 'Show', () => { visible ? shown.delete(item.id) : shown.add(item.id); draw(); }));
    } else about.append(make('span', 'More than one possible code. Check the email.'));
    if (item.url) { const link = make('a', 'Open email') as HTMLAnchorElement; link.href = item.url; link.target = '_blank'; link.rel = 'noreferrer'; actions.append(link); }
    row.append(about, actions);
    return row;
  }));
}

async function check() {
  if (busy) return;
  busy = true; $('status').textContent = 'Checking Gmail…';
  try {
    // Never cached: a code must not outlive this page.
    items = await recentCodes(async (tool, input) => (await mcp.callTool('Gmail', tool, input, {cache: false})).payload, known);
    stopped = false; $('status').textContent = 'Checked ' + new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'});
  } catch (error: any) {
    const problem = problems[error?.code];
    if (problem) { stopped = true; items = []; known.clear(); }
    $('status').textContent = problem || 'Gmail did not answer. Trying again shortly.';
  } finally { busy = false; draw(); }
}

(async () => {
  mcp = await (window as any).claude?.use('mcp').catch(() => null);
  if (!mcp) { $('status').textContent = 'Open this page in Claude, signed in, to read your Gmail.'; return; }
  ($('check') as HTMLButtonElement).disabled = false; $('check').onclick = check;
  setInterval(() => { if (!document.hidden && !stopped) check(); }, EVERY);
  setInterval(draw, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !stopped) check(); });
  await check();
})();
