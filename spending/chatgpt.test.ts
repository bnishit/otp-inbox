import {expect, test} from 'bun:test';
import {SQL} from 'bun';
import {connectChatGPT} from './chatgpt';
import {createSpending} from './app';
import {createSpendingStore} from './store';

const ingest = 'i'.repeat(40), owner = 'o'.repeat(40), key = 'c'.repeat(40), NOON = Date.parse('2026-12-22T06:30:00Z'), HOUR = 3_600_000, DAY = 24 * HOUR;
const BASE = 'https://spend.test', RETURN = 'https://chatgpt.com/connector_platform_oauth_redirect', HOOK = 'https://events.openai.com/hooks/1';
const SECRET = 'whsec_' + btoa('s'.repeat(32)), VERIFIER = 'v'.repeat(64);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)), sha = async (text: string) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const postgres = Bun.env.OTP_TEST_DATABASE_URL;

for (const [name, url] of [['sqlite', 'sqlite://:memory:'], ...(postgres ? [['postgres', postgres]] : [])]) {
  const fixture = async (wait = 0) => {
    if (url === postgres) { const sql = new SQL(url); await sql`DROP TABLE IF EXISTS spending_questions, spending_receipts, spending_shops, spending_emails, spending_tokens, spending_subscriptions, spending_signals`; await sql.close(); }
    let clock = NOON, status = 200, echo = true;
    const sent: { url: string; headers: any; body: any; raw: string; redirect: any }[] = [];
    const send = (async (to: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.type === 'verification') return Response.json({ challenge: echo ? body.challenge : 'wrong' });
      sent.push({ url: to, headers: init.headers, body, raw: init.body, redirect: init.redirect });
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    const chatgpt = await connectChatGPT(url, BASE, owner, { now: () => clock, wait, send }), store = await createSpendingStore(url);
    const app = createSpending(store, { ingest, owner, agents: { other: key } }, '<script>1</script>', 90, () => clock, chatgpt);
    const post = async (path: string, data: unknown, token = owner) => { const r = await app(new Request(BASE + path, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify(data) })); return { status: r.status, headers: r.headers, body: await r.json() as any }; };
    const form = (path: string, data: Record<string, string>) => app(new Request(BASE + path, { method: 'POST', body: new URLSearchParams(data) }));
    const ask = async (extra: Record<string, string> = {}) => ({ response_type: 'code', client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: RETURN, code_challenge: await sha(VERIFIER), code_challenge_method: 'S256', state: 'st"ate', resource: BASE + '/mcp', ...extra });
    const code = async () => new URL((await form('/oauth/authorize', { ...await ask(), key: owner, choice: 'connect' })).headers.get('location')!).searchParams.get('code')!;
    const trade = async (data: Record<string, string>) => { const r = await form('/oauth/token', data); return { status: r.status, body: await r.json() as any }; };
    const signIn = async () => (await trade({ grant_type: 'authorization_code', code: await code(), redirect_uri: RETURN, client_id: 'https://chatgpt.com/oauth/client.json', code_verifier: VERIFIER })).body;
    const rpc = async (token: string, method: string, params: unknown = {}) => (await post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, token)).body;
    return { app, post, form, ask, code, trade, signIn, rpc, sent, chatgpt, store, at: (time: number) => { clock = time; }, respond: (value: number) => { status = value; }, badEcho: () => { echo = false; },
      watch: (token: string, args = {}, delivery = {}) => rpc(token, 'events/subscribe', { name: 'payment.added', arguments: args, delivery: { mode: 'webhook', url: HOOK, secret: SECRET, ...delivery }, cursor: null }),
      pay: (message: string, when = clock) => post('/v1/message', { message, received_at: new Date(when).toISOString() }, ingest),
      close: async () => { await chatgpt.close(); await store.close(); } };
  };
  const check = (title: string, work: () => Promise<void>) => test(`${name}: ${title}`, work);

  check('ChatGPT can find the sign-in, and only the owner can approve it', async () => {
    const f = await fixture();
    const refused = await f.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'x'.repeat(40));
    expect(refused.status).toBe(401); expect(refused.headers.get('www-authenticate')).toContain(BASE + '/.well-known/oauth-protected-resource');
    const get = async (path: string) => (await f.app(new Request(BASE + path))).json() as any;
    expect(await get('/.well-known/oauth-protected-resource')).toMatchObject({ resource: BASE + '/mcp', authorization_servers: [BASE] });
    expect(await get('/.well-known/oauth-authorization-server')).toMatchObject({ issuer: BASE, code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true });
    const shown = await f.app(new Request(BASE + '/oauth/authorize?' + new URLSearchParams(await f.ask()))), html = await shown.text();
    expect(shown.status).toBe(200); expect(html).toContain('st&#34;ate'); expect(shown.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const wrong = await f.form('/oauth/authorize', { ...await f.ask(), key: ingest, choice: 'connect' });
    expect(wrong.status).toBe(401); expect(wrong.headers.get('location')).toBeNull();
    const cancelled = new URL((await f.form('/oauth/authorize', { ...await f.ask(), key: owner, choice: 'cancel' })).headers.get('location')!);
    expect(cancelled.searchParams.get('error')).toBe('access_denied'); expect(cancelled.searchParams.get('iss')).toBe(BASE);
    for (const change of [{ redirect_uri: 'https://chatgpt.com.evil.test/connector/oauth/a' }, { redirect_uri: 'https://chatgpt.com/share/1' }, { client_id: 'https://evil.test/client.json' }]) {
      const r = await f.form('/oauth/authorize', { ...await f.ask(change), key: owner, choice: 'connect' });
      expect(r.status).toBe(400); expect(r.headers.get('location')).toBeNull();
    }
    for (const change of [{ code_challenge_method: 'plain' }, { resource: 'https://other.test/mcp' }])
      expect(new URL((await f.form('/oauth/authorize', { ...await f.ask(change), key: owner, choice: 'connect' })).headers.get('location')!).searchParams.has('code')).toBe(false);
    await f.close();
  });
  check('a sign-in code works once, access expires, and a refresh replaces it', async () => {
    const f = await fixture(), code = await f.code(), good = { grant_type: 'authorization_code', code, redirect_uri: RETURN, client_id: 'https://chatgpt.com/oauth/client.json', code_verifier: VERIFIER };
    expect((await f.trade({ ...good, code: await f.code(), code_verifier: 'w'.repeat(64) })).body.error).toBe('invalid_grant');
    const first = (await f.trade(good)).body;
    expect((await f.trade(good)).body.error).toBe('invalid_grant');
    expect((await f.rpc(first.access_token, 'tools/list')).result.tools[0].securitySchemes[0].type).toBe('oauth2');
    // Signing in opens the agent tools only.
    for (const path of ['/v1/dashboard', '/v1/export', '/v1/message', '/v1/connection']) expect((await f.post(path, {}, first.access_token)).status).toBe(401);
    expect((await f.post('/mcp', {}, first.refresh_token)).status).toBe(401);
    f.at(NOON + 2 * HOUR); expect((await f.post('/mcp', {}, first.access_token)).status).toBe(401);
    const second = (await f.trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).body;
    expect((await f.rpc(second.access_token, 'ping')).result).toBeDefined();
    f.at(NOON + 2 * HOUR + 3 * 60_000);
    expect((await f.trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).status).toBe(400);
    expect((await f.trade({ grant_type: 'refresh_token', refresh_token: second.refresh_token })).status).toBe(200);
    await f.close();
  });
  check('a new payment sends one signed signal, with the question to ask', async () => {
    const f = await fixture(), { access_token: t } = await f.signIn();
    expect((await f.rpc(t, 'server/discover')).result).toMatchObject({ resultType: 'complete', capabilities: { events: {} } });
    expect((await f.rpc(t, 'events/list')).result.events[0].name).toBe('payment.added');
    const one = await f.watch(t), again = await f.watch(t);
    expect(again.result.id).toBe(one.result.id); expect(one.result.cursor).toBeNull(); expect(Date.parse(one.result.refreshBefore)).toBe(NOON + DAY);
    await f.pay('Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.'); await f.pay('Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.'); await f.chatgpt.run();
    expect(f.sent).toHaveLength(1);
    const [{ headers, body, raw, redirect }] = f.sent;
    expect(body).toMatchObject({ name: 'payment.added', cursor: null, data: { payment: { merchant: 'RAMESH KUMAR', amount: '650.00' }, question: { needs: ['category'] } } });
    expect(raw).not.toContain('Sent Rs'); expect(redirect).toBe('manual'); expect(headers['webhook-id']).toBe(body.eventId); expect(headers['X-MCP-Subscription-Id']).toBe(one.result.id);
    const hmac = await crypto.subtle.importKey('raw', new TextEncoder().encode('s'.repeat(32)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    expect(headers['webhook-signature']).toBe('v1,' + b64(new Uint8Array(await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(`${body.eventId}.${headers['webhook-timestamp']}.${raw}`)))));
    const saved = await f.rpc(t, 'tools/call', { name: 'spending_answer', arguments: { question_id: body.data.question.question_id, category: 'Home' } });
    expect(JSON.parse(saved.result.content[0].text).saved).toBe(true);
    // The next payment to the same person needs no question, and an imported old one is not news.
    f.at(NOON + HOUR / 2); await f.pay('Sent Rs.700 from a/c XX1234 to RAMESH KUMAR.'); await f.chatgpt.run();
    expect(f.sent[1].body.data.question).toBeNull();
    await f.post('/v1/import', { message: 'Rs.10 spent on Card XX1111 at SWIGGY.', received_at: new Date(NOON - 20 * DAY).toISOString() }); await f.chatgpt.run();
    expect(f.sent).toHaveLength(2);
    expect((await f.rpc(t, 'events/unsubscribe', { name: 'payment.added', arguments: {}, delivery: { mode: 'webhook', url: HOOK } })).result).toBeDefined();
    await f.pay('Rs.20 spent on Card XX1111 at SWIGGY.'); await f.chatgpt.run(); expect(f.sent).toHaveLength(2);
    await f.close();
  });
  check('an unclear payment waits a minute, so its other message can answer the question first', async () => {
    const f = await fixture(60_000), { access_token: t } = await f.signIn(); await f.watch(t);
    await f.post('/v1/message', { source: 'email', sender: 'a@idfcfirstbank.com', message: 'Debit Alert\nYour A/C XX4321 has been debited by INR 386.00 on 22/12/26 11:00. New balance is INR 5.00.', received_at: new Date(NOON).toISOString() }, ingest);
    await f.pay('Sent Rs.70.00 from a/c XX1234 to RAMESH KUMAR.'); await f.chatgpt.run(); expect(f.sent).toHaveLength(0);
    f.at(NOON + 20_000); await f.pay('Sent Rs.386.00 from IDFC Bank A/C XX4321 to swiggy@okbank on 22-12-26.');
    f.at(NOON + 61_000); await f.chatgpt.run();
    expect(f.sent.map(s => [s.body.data.payment.merchant, !!s.body.data.question]).sort()).toEqual([['RAMESH KUMAR', true], ['swiggy@okbank', false]]);
    expect(f.sent.find(s => s.body.data.question)!.body.data.question).toMatchObject({ evidence: { payments: [], emails: [] } });
    await f.close();
  });
  check('it can stay quiet about payments that are already clear', async () => {
    const f = await fixture(), { access_token: t } = await f.signIn(); await f.watch(t, { only_questions: true });
    await f.pay('Rs.20 spent on Card XX1111 at SWIGGY.'); await f.pay('Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.'); await f.chatgpt.run();
    expect(f.sent.map(s => s.body.data.payment.merchant)).toEqual(['RAMESH KUMAR']);
    await f.close();
  });
  check('a failed signal is retried with the same id, then given up; a deleted payment is never sent', async () => {
    const f = await fixture(), { access_token: t } = await f.signIn(); await f.watch(t); f.respond(503);
    await f.pay('Rs.20 spent on Card XX1111 at SWIGGY.'); await f.chatgpt.run(); await f.chatgpt.run(); expect(f.sent).toHaveLength(1);
    f.at(NOON + 11_000); f.respond(200); await f.chatgpt.run();
    expect(f.sent).toHaveLength(2); expect(f.sent[1].body.eventId).toBe(f.sent[0].body.eventId);
    f.respond(503); const { body } = await f.pay('Rs.30 spent on Card XX1111 at SWIGGY.'); await f.chatgpt.run();
    await f.post('/v1/delete', { id: body.id }); f.at(NOON + 60_000); f.respond(200); await f.chatgpt.run(); expect(f.sent).toHaveLength(3);
    f.respond(413); await f.pay('Rs.40 spent on Card XX1111 at SWIGGY.'); await f.chatgpt.run(); f.at(NOON + 20 * 60_000); await f.chatgpt.run(); expect(f.sent).toHaveLength(4);
    expect((await f.post('/v1/connection', {})).body.recent.map((r: any) => r.status).sort()).toEqual(['failed', 'sent', 'skipped']);
    await f.close();
  });
  check('callbacks go only to OpenAI, must prove themselves, and stop when ChatGPT is disconnected', async () => {
    const f = await fixture(), { access_token: t } = await f.signIn();
    for (const url of ['https://evil.test/x', 'https://notopenai.com/x', 'http://events.openai.com/x', 'https://127.0.0.1/x', 'https://events.openai.com:8443/x', 'https://a:b@events.openai.com/x', 'nope']) expect((await f.watch(t, {}, { url })).error.code).toBe(-32602);
    for (const secret of ['whsec_c2hvcnQ=', 'plain', undefined]) expect((await f.watch(t, {}, { secret })).error.code).toBe(-32602);
    expect((await f.watch(t, { everything: true })).error.code).toBe(-32602);
    // A plain agent key can use the tools but cannot ask for signals.
    expect((await f.watch(key)).error.code).toBe(-32601);
    await f.watch(t); expect((await f.post('/v1/connection', {})).body).toMatchObject({ connected: true, watching: [{ only_questions: false }] });
    expect((await f.post('/v1/disconnect', {})).body).toEqual({ connected: false, watching: [], recent: [] });
    expect((await f.post('/mcp', {}, t)).status).toBe(401);
    await f.pay('Rs.20 spent on Card XX1111 at SWIGGY.'); await f.chatgpt.run(); expect(f.sent).toHaveLength(0);
    const { access_token: next } = await f.signIn(); f.badEcho();
    expect((await f.watch(next)).error).toMatchObject({ code: -32015, data: { reason: 'challenge_failed' } });
    await f.close();
  });
}
