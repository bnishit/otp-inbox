import {test, expect} from 'bun:test';
import {Database} from 'bun:sqlite';
import worker from './adapters/sites/worker';

const phone = 'p'.repeat(40), codex = 'c'.repeat(40), dot = 'd'.repeat(40), mail = 'm'.repeat(40);
const ownerHeaders = {'oai-authenticated-user-email': 'owner@example.test'};
// D1 is SQLite behind an async API.
function d1() {
  const sqlite = new Database(':memory:');
  const prepare = (sql: string, values: any[] = []): any => ({
    bind: (...next: any[]) => prepare(sql, next),
    run: async () => ({meta: {changes: sqlite.query(sql).run(...values).changes}}),
    all: async () => ({results: sqlite.query(sql).all(...values)}),
    first: async () => sqlite.query(sql).get(...values),
  });
  return {sqlite, prepare, batch: async (statements: any[]) => { for (const statement of statements) await statement.run(); }};
}
const site = () => ({DB: d1(), OTP_OWNER_EMAIL: 'owner@example.test', OTP_STORAGE_KEY: 's'.repeat(43), OTP_INGEST_TOKEN: phone, OTP_CLIENT_TOKENS: JSON.stringify({codex, dot}),
  OTP_EMAIL_SOURCES: JSON.stringify({personal: {email: 'owner@example.test', label: 'personal', token: mail}})});
const post = (env: any, path: string, data: unknown, headers: Record<string, string>) => worker.fetch(new Request('https://site.example.test' + path, {method: 'POST', headers, body: JSON.stringify(data)}), env);
const key = (value: string) => ({authorization: 'Bearer ' + value});
const rpc = (method: string, params: unknown = {}) => ({jsonrpc: '2.0', id: 1, method, params});
const sms = (message = 'Contoso OTP: 246810') => ({message, received_at: new Date().toISOString()});

test('the Site runs capture, lookup and one exclusive claim across separate requests', async () => {
  const env = site();
  expect((await post(env, '/v1/sms', sms(), key(codex))).status).toBe(401);
  const {id} = await (await post(env, '/v1/sms', sms(), key(phone))).json();
  const recent = await (await post(env, '/v1/recent', {service: 'contoso'}, key(codex))).json();
  expect(recent.status).toBe('ready'); expect(JSON.stringify(recent)).not.toContain('246810');
  const claims = await Promise.all([codex, dot].map(token => post(env, '/v1/claim', {id}, key(token))));
  expect(claims.map(claim => claim.status).sort()).toEqual([200, 409]);
  const winner = claims[0].status === 200 ? codex : dot;
  expect((await (await post(env, '/v1/claim', {id}, key(winner))).json()).code).toBe('246810');
});

test('one text delivered twice at once is stored once', async () => {
  const env = site(), message = sms();
  const results = await Promise.all([1, 2, 3].map(async () => (await post(env, '/v1/sms', message, key(phone))).json()));
  expect(results.filter(result => result.accepted)).toHaveLength(1);
});

test('the database never holds a readable code, message or sender, and expired rows are removed', async () => {
  const env = site(), {sqlite} = env.DB;
  await post(env, '/v1/sms', {...sms(), sender: 'VK-CONTOSO'}, key(phone));
  const dump = () => JSON.stringify(['otp_entries', 'otp_seen', 'otp_health', 'otp_counts'].map(table => sqlite.query('SELECT * FROM ' + table).all()));
  expect(sqlite.query('SELECT * FROM otp_entries').all()).toHaveLength(1);
  for (const secret of ['246810', 'Contoso', 'CONTOSO']) expect(dump()).not.toContain(secret);
  expect((await (await post({...env, OTP_STORAGE_KEY: 'z'.repeat(43)}, '/v1/recent', {}, key(codex))).json()).items).toHaveLength(0);
  sqlite.run('UPDATE otp_entries SET expires = 1'); sqlite.run('UPDATE otp_seen SET expires = 1');
  expect((await (await post(env, '/v1/recent', {}, key(codex))).json()).items).toHaveLength(0);
  expect(sqlite.query('SELECT * FROM otp_entries').all()).toHaveLength(0); expect(sqlite.query('SELECT * FROM otp_seen').all()).toHaveLength(0);
});

test('a waiting reader gets a code that arrives in another request', async () => {
  const env = site();
  const waiting = post(env, '/v1/recent', {service: 'contoso', wait_seconds: 5}, key(codex));
  await Bun.sleep(100); await post(env, '/v1/sms', sms(), key(phone));
  expect((await (await waiting).json()).status).toBe('ready');
});

test('mailbox health survives between requests', async () => {
  const env = site();
  await post(env, '/v1/source-heartbeat', {status: 'ok', checked_at: new Date().toISOString()}, key(mail));
  expect((await (await post(env, '/v1/recent', {}, key(codex))).json()).sources[0].status).toBe('ok');
});

test('ChatGPT calls tools as the signed-in owner; everyone else is refused', async () => {
  const env = site(), list = rpc('tools/call', {name: 'otp_list_recent', arguments: {}});
  expect((await (await post(env, '/mcp', rpc('tools/list'), {})).json()).result.tools).toHaveLength(4);
  expect((await post(env, '/mcp', list, {})).status).toBe(401);
  expect((await post(env, '/mcp', list, {'oai-authenticated-user-email': 'other@example.test'})).status).toBe(401);
  expect((await post(env, '/mcp', list, {...ownerHeaders, ...key('x'.repeat(40))})).status).toBe(401);
  await post(env, '/v1/sms', sms(), key(phone));
  const found = JSON.parse((await (await post(env, '/mcp', list, ownerHeaders)).json()).result.content[0].text);
  const claim = await (await post(env, '/mcp', rpc('tools/call', {name: 'otp_claim', arguments: {id: found.items[0].id}}), ownerHeaders)).json();
  expect(JSON.parse(claim.result.content[0].text).code).toBe('246810');
  expect((await post(env, '/v1/claim', {id: found.items[0].id}, key(codex))).status).toBe(409);
});

test('missing settings fail closed', async () => {
  for (const missing of ['DB', 'OTP_STORAGE_KEY', 'OTP_INGEST_TOKEN', 'OTP_CLIENT_TOKENS']) expect((await post({...site(), [missing]: undefined}, '/v1/recent', {}, key(codex))).status).toBe(503);
  expect((await worker.fetch(new Request('https://site.example.test/'), site())).status).toBe(401);
});

test('tools-only mode forwards to an inbox hosted elsewhere and exposes nothing else', async () => {
  const calls: any[] = [];
  const server = Bun.serve({port: 0, fetch: async request => { calls.push([new URL(request.url).pathname, request.headers.get('authorization'), await request.json()]); return Response.json({status: 'waiting', items: []}); }});
  try {
    const env = {OTP_OWNER_EMAIL: 'owner@example.test', OTP_BRIDGE_URL: 'http://127.0.0.1:' + server.port, OTP_AGENT_TOKEN: dot};
    expect((await post(env, '/v1/recent', {}, key(dot))).status).toBe(404);
    expect((await post(env, '/mcp', rpc('tools/call', {name: 'otp_list_recent', arguments: {service: 'contoso'}}), ownerHeaders)).status).toBe(200);
    expect(calls).toEqual([['/v1/recent', 'Bearer ' + dot, {service: 'contoso'}]]);
  } finally { server.stop(true); }
});
