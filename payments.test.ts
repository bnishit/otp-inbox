import { expect, test } from 'bun:test';
import { createBridge, parseOtp } from './bridge';
import { createRelay, relayPayments } from './payments';
import { parseReceipt } from './spending/receipts';
import examples from './spending/receipt-examples.json';

const ingest = 'i'.repeat(40), reader = 'r'.repeat(40), spending = 's'.repeat(40);
// Stands in for the AI check, which finds no code in a bank text such as "never share your OTP".
const noCode: any = { resolve: async () => ({ reason: 'no_code', code: null }), snapshot: () => ({}) };
function fixture(fail = 0, resolver?: any) {
  const sent: any[] = [];
  const handler = relayPayments(createBridge(ingest, { codex: reader }, Date.now, {}, [], undefined, resolver), ingest, createRelay('https://spend.test/v1/message', spending, async (url, init) => {
    if (fail-- > 0) throw Error('down');
    const body = JSON.parse(init.body as string), receipt = parseReceipt(body.message, Date.parse(body.received_at));
    sent.push({ url, key: (init.headers as any).authorization, ...body });
    return Response.json(receipt.status === 'ignored' ? { accepted: false, reason: receipt.reason } : { accepted: true });
  }));
  const post = async (path: string, data: object, key = ingest) => {
    const r = await handler(new Request('https://bridge.test/v1/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(data) }));
    return { status: r.status, body: await r.json() as any };
  };
  const at = new Date().toISOString();
  return { sent, post, at, sms: (message: string, key = ingest) => post('sms', { message, received_at: at }, key) };
}

test('every example payment reaches the spending inbox with its own time, and never the login-code inbox', async () => {
  for (const { text } of (examples as any[]).filter(e => e.kind)) {
    const f = fixture(0, parseOtp(text)?.candidateCount ? noCode : undefined);
    await f.sms(text); await Bun.sleep(0);
    expect(f.sent).toEqual([{ url: 'https://spend.test/v1/message', key: 'Bearer ' + spending, message: text, received_at: f.at }]);
    expect((await f.post('recent', {}, reader)).body.items).toHaveLength(0);
  }
});
test('login and payment codes stay in the login-code inbox', async () => {
  for (const text of ['Cashfree OTP: 654321. Valid for 2 minutes.', '849203', '654321 is your OTP for payment of Rs 500 at SHOP.', 'Use code 7351 to approve Rs.500 paid to SHOP']) {
    const f = fixture();
    expect((await f.sms(text)).body.accepted).toBe(true); await Bun.sleep(0);
    expect(f.sent).toHaveLength(0);
  }
});
test('ordinary texts, blank texts and wrong keys are not passed on', async () => {
  const f = fixture();
  expect((await f.sms('Hello there')).body.reason).toBe('not_recognized_as_otp');
  expect((await f.sms('')).body.accepted).toBe(false);
  expect((await f.sms('Rs.500 debited from a/c XX0000 to SHOP', reader)).status).toBe(401);
  await Bun.sleep(0); expect(f.sent).toHaveLength(0);
});
test('one failure is retried, and a spending inbox that stays down does not break the reply', async () => {
  const text = 'Rs.500 debited from a/c XX0000 to SHOP', once = fixture(1), down = fixture(99);
  expect((await once.sms(text)).body.accepted).toBe(true);
  expect(once.sent).toHaveLength(1);
  expect((await down.sms(text)).body).toEqual({ accepted: false, reason: 'not_recognized_as_otp' });
  expect((await down.sms('Your login code is 7351')).body.accepted).toBe(true);
});
test('a personal text never reaches the login-code inbox or its AI check', async () => {
  const seen: string[] = [], resolver = { ...noCode, resolve: async (text: string) => { seen.push(text); return noCode.resolve(); } };
  const f = fixture(0, resolver);
  for (const text of ['Hello there, see you at 8', 'I paid the plumber, call 98765', 'Lunch was Rs 300, I paid', '']) expect((await f.sms(text)).body).toEqual({ accepted: false, reason: 'not_recognized_as_otp' });
  expect(seen).toEqual([]);
  await f.sms('Your login code is 7351'); await f.sms('849203');
  expect(seen).toEqual(['Your login code is 7351', '849203']);
});
