// Lets the owner sign ChatGPT in to the spending inbox. ChatGPT accepts OAuth for a private server, not a plain key.
// There is one owner and one approved client, so nothing here registers clients or creates accounts.
import type {SQL} from 'bun';
import {equal, reply} from '../bridge';

// The only client addresses ChatGPT documents: https://developers.openai.com/plugins/build/auth
const CLIENT = /^https:\/\/chatgpt\.com\/oauth\/(?:[\w-]+\/)*[\w-]+\.json$/;
const RETURN = /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/;
const MINUTE = 60_000, DAY = 86_400_000, ACCESS = 60 * MINUTE, REFRESH = 90 * DAY, GRACE = 2 * MINUTE;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const digest = async (text: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const secret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const safe = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const page = (body: string, status = 200) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect ChatGPT</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:10vh auto;padding:0 1.25rem;color:#1d2320;background:#fafaf7}h1{font-size:1.4rem}label{display:block;margin:1.5rem 0 .35rem}input{box-sizing:border-box;width:100%;padding:.7rem;font:inherit;border:1px solid #8b948f;border-radius:.4rem;background:#fff;color:inherit}button{margin:1rem .5rem 0 0;padding:.65rem 1rem;font:inherit;border:1px solid #1f5c46;border-radius:.4rem;background:#1f5c46;color:#fff}button.plain{background:none;color:#1f5c46}.error{color:#a3281c}</style>${body}</html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
    // Browsers also apply form-action to the redirect that follows, so ChatGPT is listed.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://chatgpt.com; base-uri 'none'; frame-ancestors 'none'" } });

export async function createSignIn(sql: SQL, base: string, ownerKey: string, now: () => number) {
  await sql`CREATE TABLE IF NOT EXISTS spending_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, expires_at TEXT NOT NULL)`;
  const iso = (time: number) => new Date(time).toISOString(), resource = `${base}/mcp`;
  const codes = new Map<string, { challenge: string; redirect: string; client: string; expires: number }>();
  const NAMES = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource', 'scope'];

  async function issue() {
    const access = secret(), refresh = secret();
    await sql`DELETE FROM spending_tokens WHERE expires_at <= ${iso(now())}`;
    await sql`INSERT INTO spending_tokens (hash, kind, expires_at) VALUES (${await digest(access)}, 'access', ${iso(now() + ACCESS)}), (${await digest(refresh)}, 'refresh', ${iso(now() + REFRESH)})`;
    return reply({ access_token: access, token_type: 'Bearer', expires_in: ACCESS / 1000, refresh_token: refresh, scope: 'spending' });
  }
  const back = (redirect: string, values: Record<string, string | null>) => {
    const to = new URL(redirect);
    for (const [name, value] of Object.entries({ ...values, iss: base })) if (value !== null) to.searchParams.set(name, value);
    return new Response(null, { status: 303, headers: { location: to.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  };
  async function authorize(a: URLSearchParams, submitted: boolean) {
    const redirect = a.get('redirect_uri') || '', client = a.get('client_id') || '', state = a.get('state');
    // Never send anything to an address that is not ChatGPT's, not even an error.
    if (!CLIENT.test(client) || !RETURN.test(redirect)) return page('<h1>This sign-in did not come from ChatGPT</h1><p>Nothing was connected. Start again from ChatGPT.</p>', 400);
    if (a.get('response_type') !== 'code') return back(redirect, { error: 'unsupported_response_type', state });
    if (a.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(a.get('code_challenge') || '')) return back(redirect, { error: 'invalid_request', state });
    if (![resource, base].includes((a.get('resource') || '').replace(/\/$/, ''))) return back(redirect, { error: 'invalid_target', state });
    if (submitted && a.get('choice') === 'cancel') return back(redirect, { error: 'access_denied', state });
    const right = submitted && equal(a.get('key') || '', ownerKey);
    if (right) {
      for (const [old, { expires }] of codes) if (expires <= now()) codes.delete(old);
      const code = secret();
      codes.set(await digest(code), { challenge: a.get('code_challenge')!, redirect, client, expires: now() + 5 * MINUTE });
      return back(redirect, { code, state });
    }
    const hidden = NAMES.filter(name => a.has(name)).map(name => `<input type="hidden" name="${name}" value="${safe(a.get(name)!)}">`).join('');
    return page(`<h1>Connect ChatGPT to your spending inbox?</h1>
<p>ChatGPT will be able to look up your payments, see new ones as they arrive, and save your answers about them. OpenAI receives what it looks up.</p><p>It can't make payments, delete anything or read login codes.</p>
<form method="post" action="/oauth/authorize">${hidden}<label for="key">Dashboard key</label><input id="key" name="key" type="password" autocomplete="current-password" autofocus${submitted ? ' aria-describedby="wrong"' : ''}>
${submitted ? '<p class="error" id="wrong" role="alert">That key is not right. Copy the dashboard key again.</p>' : ''}<button name="choice" value="connect">Connect</button><button class="plain" name="choice" value="cancel">Cancel</button></form>`, submitted ? 401 : 200);
  }
  async function token(a: URLSearchParams) {
    const refuse = (error: string) => reply({ error }, 400);
    if (a.has('resource') && ![resource, base].includes(a.get('resource')!.replace(/\/$/, ''))) return refuse('invalid_target');
    if (a.get('grant_type') === 'authorization_code') {
      const id = await digest(a.get('code') || ''), code = codes.get(id);
      codes.delete(id);
      const matches = code && code.expires > now() && code.redirect === a.get('redirect_uri') && code.client === a.get('client_id') && equal(await digest(a.get('code_verifier') || ''), code.challenge);
      return matches ? issue() : refuse('invalid_grant');
    }
    if (a.get('grant_type') !== 'refresh_token') return refuse('unsupported_grant_type');
    const id = await digest(a.get('refresh_token') || '');
    const [found] = await sql`SELECT expires_at FROM spending_tokens WHERE hash = ${id} AND kind = 'refresh' AND expires_at > ${iso(now())}`;
    if (!found) return refuse('invalid_grant');
    // The old one works for two more minutes, in case ChatGPT never received the new one.
    const soon = iso(now() + GRACE);
    if (found.expires_at > soon) await sql`UPDATE spending_tokens SET expires_at = ${soon} WHERE hash = ${id}`;
    return issue();
  }

  return {
    challenge: `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="spending"`,
    async valid(key: string) {
      if (!key) return false;
      return (await sql`SELECT hash FROM spending_tokens WHERE hash = ${await digest(key)} AND kind = 'access' AND expires_at > ${iso(now())}`).length > 0;
    },
    async connected() { return (await sql`SELECT hash FROM spending_tokens WHERE kind = 'refresh' AND expires_at > ${iso(now())} LIMIT 1`).length > 0; },
    async revoke() { codes.clear(); await sql`DELETE FROM spending_tokens`; },
    async handle(req: Request): Promise<Response | null> {
      const { pathname: path, searchParams } = new URL(req.url);
      if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')
        return reply({ resource, authorization_servers: [base], scopes_supported: ['spending'], bearer_methods_supported: ['header'], resource_name: 'Spending inbox' });
      if (path === '/.well-known/oauth-authorization-server') return reply({ issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['spending'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true });
      if (path === '/oauth/authorize' && req.method === 'GET') return authorize(searchParams, false);
      if (path === '/oauth/authorize' && req.method === 'POST') return authorize(new URLSearchParams(await req.text()), true);
      if (path === '/oauth/token' && req.method === 'POST') return token(new URLSearchParams(await req.text()));
      return null;
    },
  };
}
