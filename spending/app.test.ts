import {afterAll, expect, test} from 'bun:test';
import {SQL} from 'bun';
import {createBridge} from '../bridge';
import {createSpending} from './app';
import {createSpendingStore} from './store';

const ingest = 'i'.repeat(40), owner = 'o'.repeat(40), chatgpt = 'c'.repeat(40), claude = 'd'.repeat(40);
const PAGE = '<html><script>1</script></html>', NOON = Date.parse('2026-12-22T06:30:00Z'), DAY = 86_400_000;
const postgres = Bun.env.OTP_TEST_DATABASE_URL;
// The same tests run on Postgres in CI, because that is what a hosted copy uses.
for (const [name, url] of [['sqlite', 'sqlite://:memory:'], ...(postgres ? [['postgres', postgres]] : [])]) {
  const fixture = async (retention = 90) => {
    if (url === postgres) { const sql = new SQL(url); await sql`DROP TABLE IF EXISTS spending_questions, spending_receipts, spending_shops`; await sql.close(); }
    const store = await createSpendingStore(url); let clock = NOON;
    const app = createSpending(store, { ingest, owner, agents: { chatgpt, claude } }, PAGE, retention, () => clock);
    const post = async (path: string, data: unknown, token = owner, headers = {}) => { const r = await app(new Request('https://spend.test' + path, { method: 'POST', headers: { authorization: 'Bearer ' + token, ...headers }, body: JSON.stringify(data) })); return { status: r.status, body: await r.json() }; };
    return { app, store, post, at: (time: number) => { clock = time; },
      send: async (message: string, source = 'sms', when = clock) => (await post('/v1/message', { message, source, received_at: new Date(when).toISOString() }, ingest)).body,
      tool: async (tool: string, args: unknown = {}, token = chatgpt) => { const r = (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, token)).body.result; return { error: r.isError, ...JSON.parse(r.content[0].text) }; } };
  };
  const check = (title: string, work: () => Promise<void>) => test(`${name}: ${title}`, work);

  check('a payment appears once, and its text and any login code are never stored', async () => {
    const f = await fixture(), text = 'Rs.386.50 spent on Card XX1111 at SWIGGY. Ref 777888999.';
    expect((await f.send(text)).accepted).toBe(true);
    expect(await f.send(text)).toEqual({ accepted: false, reason: 'duplicate' });
    expect(await f.send('246810 is OTP for Rs 499.00 at AMAZON on card XX1111.')).toEqual({ accepted: false, reason: 'login_code' });
    const both = await Promise.all([f.send('Rs.99 spent on Card XX1111 at NETFLIX.'), f.send('Rs.99 spent on Card XX1111 at NETFLIX.')]);
    expect(both.filter(r => r.accepted)).toHaveLength(1);
    const everything = JSON.stringify((await f.post('/v1/export', {})).body);
    expect(JSON.parse(everything).payments).toHaveLength(2);
    for (const secret of ['246810', '777888999', 'spent on Card']) expect(everything).not.toContain(secret);
    await f.store.close();
  });
  check('a text and an email about one payment count once; two equal payments count twice', async () => {
    const f = await fixture(), email = 'Your card ending 1111 was charged Rs 250.00 for SWIGGY on 22 Dec 2026.';
    await f.send('Rs.250 spent on Card XX1111 at SWIGGY on 22-12-26.');
    expect((await f.send(email, 'email')).reason).toBe('duplicate');
    f.at(NOON + DAY);
    expect((await f.send(email, 'email')).reason).toBe('duplicate');
    f.at(NOON + 3_600_000);
    expect((await f.send('Rs.250 spent on Card XX1111 at SWIGGY on 22-12-26. Avl Lmt Rs.900')).accepted).toBe(true);
    expect((await f.tool('spending_summary')).currencies[0].spent).toBe('500.00');
    await f.store.close();
  });
  check('totals skip card bills, keep currencies apart and compare the same days', async () => {
    const f = await fixture();
    for (const [days, text] of [[34, 'Rs.100 spent on Card XX1111 at SWIGGY.'], [24, 'Rs.900 spent on Card XX1111 at SWIGGY.']] as const) { f.at(NOON - days * DAY); await f.send(text); }
    f.at(NOON);
    for (const text of ['Rs.300.10 spent on Card XX1111 at SWIGGY.', 'Rs.0.20 spent on Card XX1111 at SWIGGY.', 'Refund of Rs.50 from AMAZON credited to card XX1111.', 'Rs 8,200 debited from a/c XX1234 towards Credit Card payment.', 'USD 20.00 spent on Card XX1111 at NETFLIX.', 'USD 5.00 (Rs 425.00) spent on Card XX1111 at SWIGGY.']) expect((await f.send(text)).accepted).toBe(true);
    const s = await f.tool('spending_summary');
    expect(s.currencies[0]).toEqual({ currency: 'INR', spent: '300.30', refunds: '50.00', net: '250.30', received: '0.00', categories: [{ category: 'Food', total: '300.30', payments: 2 }] });
    expect(s.currencies[1]).toMatchObject({ currency: 'USD', spent: '20.00' });
    expect(s).toMatchObject({ month: '2026-12', not_counted: 1, open_questions: 1, previous: { month: '2026-11', through_day: 22, currencies: [{ spent: '100.00' }] } });
    expect((await f.tool('spending_summary', { month: '2026-11' })).currencies[0].spent).toBe('1000.00');
    expect((await f.tool('spending_summary', { month: '2026-13' })).error).toBe('invalid_month');
    await f.store.close();
  });
  check('one answer closes the question everywhere and is remembered for that merchant', async () => {
    const f = await fixture(); await f.send('Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.');
    const [q] = (await f.tool('spending_questions')).questions;
    expect(q).toMatchObject({ needs: ['category'], payment: { merchant: 'RAMESH KUMAR', amount: '650.00' } });
    expect((await f.tool('spending_answer', { question_id: q.question_id, category: 'Home', amount: '1' })).error).toBe('amount_not_asked');
    const answers = await Promise.all([f.tool('spending_answer', { question_id: q.question_id, category: 'Home', label: 'Plumber' }), f.tool('spending_answer', { question_id: q.question_id, category: 'Food' }, claude)]);
    expect(answers.filter(a => a.saved)).toHaveLength(1);
    expect((await f.post('/v1/answer', { question_id: q.question_id, category: 'Food' })).body.reason).toBe('already_answered');
    expect((await f.post('/v1/dashboard', {})).body.questions).toHaveLength(0);
    f.at(NOON + DAY);
    expect((await f.send('Sent Rs.700 from a/c XX1234 to RAMESH KUMAR.')).question).toBe(false);
    await f.store.close();
  });
  check('one answer settles every waiting payment to the same merchant', async () => {
    const f = await fixture(); for (const amount of [650, 700]) await f.send(`Sent Rs.${amount} from a/c XX1234 to RAMESH KUMAR.`); await f.send('Sent Rs.5 from a/c XX1234 to SITA DEVI.');
    const q = (await f.tool('spending_questions')).questions.find((q: any) => q.payment.amount === '650.00');
    await f.tool('spending_answer', { question_id: q.question_id, category: 'Home' });
    expect((await f.tool('spending_questions')).questions.map((q: any) => q.payment.merchant)).toEqual(['SITA DEVI']);
    expect((await f.tool('spending_list', { category: 'Home' })).total).toBe(2);
    await f.store.close();
  });
  check('a partial answer keeps the rest open, and an unclear amount joins the totals once given', async () => {
    const f = await fixture(); await f.send('USD 20.00 (Rs 1,700.00) spent on Card XX1111 at EXAMPLE SHOP.');
    const [{ question_id }] = (await f.tool('spending_questions')).questions;
    expect((await f.tool('spending_answer', { question_id, category: 'shopping' })).still_needed).toEqual(['amount']);
    expect((await f.tool('spending_answer', { question_id, amount: '17e2' })).error).toBe('invalid_amount');
    expect((await f.tool('spending_answer', { question_id, amount: '1700' })).still_needed).toEqual([]);
    expect(await f.tool('spending_summary')).toMatchObject({ not_counted: 0, currencies: [{ currency: 'INR', spent: '1700.00', categories: [{ category: 'Shopping' }] }] });
    await f.store.close();
  });
  check('a taught category outlives the payments and beats the built-in suggestion', async () => {
    const f = await fixture(30); await f.send('Rs.10 spent on Card XX1111 at SWIGGY.');
    await f.post('/v1/correct', { id: (await f.tool('spending_list')).payments[0].id, category: 'Office lunch' });
    f.at(NOON + 40 * DAY); expect((await f.tool('spending_list')).total).toBe(0);
    await f.send('Rs.20 spent on Card XX1111 at SWIGGY*8842.');
    expect((await f.tool('spending_list')).payments[0].category).toBe('Office lunch');
    expect((await f.post('/v1/export', {})).body.categories_learned).toEqual([{ shop: 'swiggy', category: 'Office lunch' }]);
    await f.store.close();
  });
  check('groups by account, method and merchant, and lists only what is new', async () => {
    const f = await fixture();
    await f.send('Rs.300 spent on HDFC Bank Credit Card XX1111 at SWIGGY.');
    await f.send('Sent Rs.200 from Kotak Bank AC X5555 to shop@okhdfcbank. UPI Ref 1.');
    await f.send('Rs.5000 withdrawn from SBI A/c XX1234 at ATM.');
    const s = await f.tool('spending_summary');
    expect(s.accounts.map((a: any) => [a.name, a.total])).toEqual([['SBI account ••1234', '5000.00'], ['HDFC credit card ••1111', '300.00'], ['Kotak account ••5555', '200.00']]);
    expect(s.methods.map((m: any) => m.name)).toEqual(['cash machine', 'credit card', 'UPI']);
    expect((await f.tool('spending_list', { account: 'hdfc credit' })).total).toBe(1);
    expect((await f.tool('spending_list', { method: 'upi' })).total).toBe(1);
    const last = (await f.tool('spending_list')).payments[0].seen_at;
    f.at(NOON + 60_000); await f.send('Rs.99 spent on Card XX1111 at NETFLIX.');
    expect((await f.tool('spending_list', { seen_after: last })).payments.map((p: any) => p.merchant)).toEqual(['NETFLIX']);
    await f.store.close();
  });
  check('tips state only what the payments show', async () => {
    const f = await fixture();
    f.at(NOON - 30 * DAY); await f.send('Rs.649 spent on Card XX1111 at NETFLIX.'); await f.send('Rs.1000 spent on Card XX1111 at SWIGGY.');
    f.at(NOON); expect((await f.tool('spending_summary')).tips).toEqual([]);
    await f.send('Rs.649 spent on Card XX1111 at NETFLIX.');
    for (let i = 0; i < 5; i++) await f.send(`Rs.${400 + i} spent on Card XX1111 at SWIGGY.`);
    expect((await f.tool('spending_summary')).tips).toEqual(['Food is ₹1,010 higher than at this point last month.', 'You paid SWIGGY 5 times, ₹2,010 in all.', 'Same amount two months running: NETFLIX ₹649. Check you still want any subscriptions.']);
    await f.store.close();
  });
  check('a card bill and the bank debit that paid it are not spending, in either order', async () => {
    const f = await fixture(), debit = (n: number) => `Rs.${n} debited from a/c XX1234 on 22-12-26. Avl Bal Rs.900`, bill = (n: number) => `Payment of Rs ${n} received for your Credit Card XX1111 on 21-12-26. Thank you.`;
    for (const text of [debit(500), bill(500), bill(700), debit(700), 'Rs.500 debited from a/c XX1234 on 22-12-26. Bal Rs.400']) expect((await f.send(text)).accepted).toBe(true);
    const s = await f.tool('spending_summary');
    expect(s.currencies[0].spent).toBe('500.00'); expect(s.open_questions).toBe(1);
    await f.store.close();
  });
  check('two emails about one payment count once, and separate payments stay separate', async () => {
    const f = await fixture(), MIN = 60_000;
    const mail = async (from: string, text: string, minutes: number) => (await f.post('/v1/message', { source: 'email', sender: from, message: 'Alert\n' + text, received_at: new Date(NOON - 60 * MIN + minutes * MIN).toISOString() }, ingest)).body;
    const icici = 'a@icici.bank.in', idfc = 'a@idfcfirstbank.com';
    const card = (n: number, last4 = 1007) => `Your ICICI Bank Credit Card XX${last4} has been used for a transaction of INR ${n}.00 on Dec 22, 2026 at 10:11:12. Info: EXAMPLE SHOP.`;
    const auto = (n: number) => `We have successfully processed your payment of INR ${n}.00 towards EXAMPLE, through your ICICI Bank Credit Card 1007.`;
    const debit = (n: number, time = '10:11') => `Your A/C XX4321 has been debited by INR ${n}.00 on 22/12/26 ${time}. New balance is INR 5.00.`, sent = (n: number) => `Your beneficiary TEST PERSON has received INR ${n}.00 on 22/12/26 via NEFT.`;
    expect((await mail(icici, card(100), 0)).accepted).toBe(true); expect((await mail(icici, auto(100), 5)).reason).toBe('duplicate');
    expect((await mail(icici, auto(200), 0)).accepted).toBe(true); expect((await mail(icici, card(200), 5)).reason).toBe('duplicate');
    // The transfer names the person, so it replaces the nameless debit, and a second look at that debit adds nothing.
    expect((await mail(idfc, debit(300), 0)).accepted).toBe(true); expect((await mail(idfc, sent(300), 5)).accepted).toBe(true); expect((await mail(idfc, debit(300), 0)).reason).toBe('duplicate');
    let list = (await f.tool('spending_list')).payments;
    expect(list).toHaveLength(3); expect(list.find((p: any) => p.amount === '300.00').merchant).toBe('TEST PERSON');
    const named = (n: number, who: string) => `Your A/C XX4321 has been debited by INR ${n}.00 on 22/12/26 10:11 for NEFT payment reference EX1 paid to ${who}. New balance is INR 5.00.`;
    expect((await mail(idfc, named(600, 'Test Person'), 0)).accepted).toBe(true); expect((await mail(idfc, sent(600), 5)).reason).toBe('duplicate');
    expect((await mail(idfc, named(700, 'SOMEONE ELSE'), 0)).accepted).toBe(true); expect((await mail(idfc, sent(700), 5)).accepted).toBe(true);
    // Another card, a later time, or two alike.
    for (const [from, text, at] of [[icici, card(100, 2002), 0], [icici, auto(100), 40], [idfc, debit(400), 0], [idfc, debit(400, '10:12'), 1]] as const) expect((await mail(from, text, at)).accepted, text).toBe(true);
    expect((await f.tool('spending_list')).total).toBe(10);
    await f.store.close();
  });
  check('an imported payment is asked about only when it names someone', async () => {
    const f = await fixture(), received_at = new Date(NOON - 30 * DAY).toISOString();
    for (const message of ['Rs.450 debited from a/c XX1234. Avl Bal Rs.900', 'Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.']) expect((await f.post('/v1/import', { message, received_at })).body.accepted).toBe(true);
    expect((await f.tool('spending_questions')).questions).toHaveLength(1);
    expect((await f.tool('spending_list')).total).toBe(2);
    await f.store.close();
  });
  check('older messages can be imported only with the dashboard key, keeping their dates', async () => {
    const f = await fixture(), old = { message: 'Rs.10 spent on Card XX1111 at SWIGGY.', received_at: new Date(NOON - 60 * DAY).toISOString() };
    expect((await f.post('/v1/message', old, ingest)).body.reason).toBe('stale_or_missing_timestamp');
    expect((await f.post('/v1/import', old, chatgpt)).status).toBe(401);
    expect((await f.post('/v1/import', old)).body.accepted).toBe(true);
    expect((await f.tool('spending_list')).payments[0].date).toBe('2026-10-23');
    await f.store.close();
  });
  check('each key opens only its own door, and none opens the login-code inbox', async () => {
    const f = await fixture(); await f.send('Rs.10 spent on Card XX1111 at SWIGGY.');
    for (const [path, good] of [['/v1/message', ingest], ['/mcp', chatgpt], ['/v1/dashboard', owner], ['/v1/export', owner], ['/v1/delete-all', owner]]) for (const key of [ingest, owner, chatgpt, '', 'x'.repeat(40)]) if (key !== good) expect((await f.post(path, {}, key)).status).toBe(401);
    expect((await f.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, chatgpt, { origin: 'https://other.test' })).status).toBe(403);
    const names = (await f.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, chatgpt)).body.result.tools.map((t: any) => t.name);
    expect(names).toEqual(['spending_summary', 'spending_list', 'spending_questions', 'spending_answer']);
    for (const tool of ['otp_claim', '/v1/export', 'constructor']) expect((await f.tool(tool)).error).toBe('unknown_tool_or_arguments');
    const codes = createBridge('p'.repeat(40), { codex: 'q'.repeat(40) });
    for (const key of [ingest, owner, chatgpt]) expect((await codes(new Request('https://codes.test/v1/claim', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: '{}' }))).status).toBe(401);
    expect(() => createSpending(f.store, { ingest, owner: ingest, agents: {} }, PAGE)).toThrow();
    const page = await f.app(new Request('https://spend.test/'));
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'"); expect(await page.text()).not.toContain('SWIGGY');
    await f.store.close();
  });
  check('correct, delete, export, delete all and automatic deletion', async () => {
    const f = await fixture(30); await f.send('Rs.10 spent on Card XX1111 at SWIGGY.'); await f.send('Rs.20 spent on Card XX1111 at UBER INDIA.');
    const [a, b] = (await f.tool('spending_list')).payments;
    expect((await f.post('/v1/correct', { id: a.id, category: 'Office' })).body.payment.category).toBe('Office');
    expect((await f.tool('spending_list', { category: 'office' })).total).toBe(1);
    expect((await f.tool('spending_list', { limit: 1 })).next_offset).toBe(1);
    expect((await f.tool('spending_list', { since: '2026-02-31' })).error).toBe('invalid_since');
    expect((await f.post('/v1/delete', { id: b.id })).body.deleted).toBe(1);
    expect((await f.post('/v1/delete-all', {})).status).toBe(400);
    f.at(NOON + 31 * DAY); expect((await f.tool('spending_list')).total).toBe(0);
    await f.send('Rs.10 spent on Card XX1111 at SWIGGY.'); expect((await f.post('/v1/delete-all', { confirm: 'delete everything' })).body.deleted).toBe(1);
    await f.store.close();
  });
}
test.skipIf(!postgres)('postgres: payments and open questions survive a restart', async () => {
  let store = await createSpendingStore(postgres!); await store.removeAll();
  const start = () => createSpending(store, { ingest, owner, agents: { chatgpt } }, PAGE, 90, () => NOON);
  const post = async (path: string, data: unknown, key: string) => (await start()(new Request('https://spend.test' + path, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(data) }))).json();
  await post('/v1/message', { message: 'Sent Rs.650 from a/c XX1234 to RAMESH KUMAR.', received_at: new Date(NOON).toISOString() }, ingest);
  await store.close(); store = await createSpendingStore(postgres!);
  const view = await post('/v1/dashboard', {}, owner); expect(view.payments).toHaveLength(1); expect(view.questions).toHaveLength(1);
  await store.close();
});
