// ChatGPT Sites entry. Sites verifies visitors and strips forged identity headers; never deploy this as a raw public Worker.
import {createBridge, reply} from '../../bridge';
import {validateLinkRules} from '../../login';
import {createMcp} from '../../mcp';
import {d1Store, type D1} from './d1-store';

type Env = {DB?: D1; OTP_OWNER_EMAIL?: string; OTP_STORAGE_KEY?: string; OTP_INGEST_TOKEN?: string; OTP_CLIENT_TOKENS?: string; OTP_EMAIL_SOURCES?: string; OTP_LOGIN_LINK_RULES?: string;
  OTP_BRIDGE_URL?: string; OTP_AGENT_TOKEN?: string};
type Handler = (request: Request) => Promise<Response>;

const page = `<!doctype html><meta name="viewport" content="width=device-width"><title>OTP Inbox</title><h1>OTP Inbox is running</h1><p>Codes are never shown on this page. Your phone, Chrome helper and agents reach them with their own keys.</p>`;
const owns = (request: Request, env: Env) => !!env.OTP_OWNER_EMAIL &&
  request.headers.get('oai-authenticated-user-email')?.toLowerCase() === env.OTP_OWNER_EMAIL.toLowerCase();

/** The whole inbox on this Site, or only the ChatGPT tools for an inbox hosted elsewhere. */
async function inbox(env: Env): Promise<{bridge: Handler; clients: Record<string, string>}> {
  if (env.OTP_BRIDGE_URL) return {clients: {dot: env.OTP_AGENT_TOKEN || ''}, bridge: async request => {
    try {
      return await fetch(env.OTP_BRIDGE_URL + new URL(request.url).pathname, {method: 'POST', headers: {'content-type': 'application/json', authorization: request.headers.get('authorization')!}, body: await request.text(), signal: AbortSignal.timeout(30_000)});
    } catch { return reply({error: 'bridge_unavailable'}, 502); }
  }};
  const clients: Record<string, string> = JSON.parse(env.OTP_CLIENT_TOKENS || '{}');
  if (!env.DB || (env.OTP_INGEST_TOKEN || '').length < 32 || !Object.keys(clients).length || Object.values(clients).some(key => typeof key !== 'string' || key.length < 32)) throw Error('Site settings are missing');
  return {clients, bridge: createBridge(env.OTP_INGEST_TOKEN!, clients, Date.now, JSON.parse(env.OTP_EMAIL_SOURCES || '{}'),
    validateLinkRules(JSON.parse(env.OTP_LOGIN_LINK_RULES || '[]')), undefined, undefined, '', undefined, await d1Store(env.DB, env.OTP_STORAGE_KEY || ''))};
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/' && request.method === 'GET') return owns(request, env)
      ? new Response(page, {headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}}) : new Response('Sign in as the owner.', {status: 401});
    let service;
    try { service = await inbox(env); } catch { return reply({error: 'site_not_configured'}, 503); }
    if (path !== '/mcp') return env.OTP_BRIDGE_URL ? reply({error: 'not_found'}, 404) : service.bridge(request);
    const mcp = createMcp(service.bridge, service.clients);
    if (request.headers.has('authorization')) return (await mcp(request))!;
    // ChatGPT sends the signed-in owner instead of a key. Tool names are public; calling one needs the owner.
    if (request.method !== 'POST') return reply({error: 'not_found'}, 404);
    const body = await request.text();
    let method; try { method = JSON.parse(body).method; } catch { return reply({error: 'invalid_jsonrpc'}, 400); }
    if (!owns(request, env) && !['server/discover', 'initialize', 'tools/list', 'ping', 'notifications/initialized'].includes(method)) return reply({error: 'owner_required'}, 401);
    if (!service.clients.dot) return reply({error: 'site_not_configured'}, 503);
    return (await mcp(new Request(request.url, {method: 'POST', headers: {authorization: 'Bearer ' + service.clients.dot}, body})))!;
  },
};
