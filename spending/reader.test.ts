import {expect, test} from 'bun:test';
import {createSpending} from './app';
import {amounts, parseMail, parseReceipt} from './receipts';
import {createReader} from './reader';
import {createSpendingStore} from './store';

// Every message is made up, and the model is a stand-in.
const NOW = Date.parse('2026-12-22T06:30:00Z'), NAMES = ['Food', 'Shopping', 'Other'];
const none = { outcome: 'completed', kind: null, amount: null, currency: null, merchant: null, last4: null, date: null, method: null, category: null };
const model = (answer: object | null, seen: string[] = []) => createReader({ key: 'k', now: () => NOW, wait: 50, network: (async (_: string, init: RequestInit) => {
  seen.push(String(init.body));
  return answer ? Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ...none, ...answer }) }] }] }) : new Promise(() => {});
}) as unknown as typeof fetch });
const sms = async (text: string, answer: object | null, seen?: string[]) => model(answer, seen)(text, NOW, null, parseReceipt(text, NOW), NAMES);
const ODD = 'Dear Customer, A/c XX1234 par Rs.450/- ka bhugtan CHAI POINT ko ho gaya. Avl Bal Rs.9,000.00';

test('a wording the rules turn away is read by the model', async () => {
  expect(parseReceipt(ODD, NOW).status).toBe('ignored');
  expect(await sms(ODD, { kind: 'spent', amount: '450', currency: 'INR', merchant: 'CHAI POINT', last4: '1234', method: 'UPI', category: 'Food' })).toEqual({ status: 'read', kind: 'spent', amount: '450.00', currency: 'INR',
    merchant: 'CHAI POINT', date: '2026-12-22', date_source: 'arrival', last4: '1234', bank: null, method: 'UPI', category: 'Food', needs: [], sorted: 'agent' });
});
test('anything the message does not say is thrown away', async () => {
  for (const amount of ['9,000.00', '45', '4500', null, '1234']) expect((await sms(ODD, { kind: 'spent', amount })).status, String(amount)).toBe('ignored');
  expect(await sms(ODD, { kind: 'spent', amount: '450', merchant: 'STARBUCKS', last4: '9999', date: '2020-01-01', category: 'Food' })).toMatchObject({ merchant: null, last4: null, date: '2026-12-22', category: null, needs: ['merchant', 'category'] });
  expect(await sms(ODD, { kind: 'spent', amount: '450', merchant: 'CHAI POINT', category: 'Invented' })).toMatchObject({ category: null, needs: ['category'] });
});
test('the model fills gaps but cannot change or drop what the rules read', async () => {
  const text = 'Rs.386.50 spent on Card XX1111 at MADE UP BAKERS.';
  expect(await sms(text, { kind: 'transfer', amount: '1', merchant: 'Card', category: 'Food' })).toMatchObject({ kind: 'spent', amount: '386.50', merchant: 'MADE UP BAKERS', category: 'Food', sorted: 'agent', status: 'read' });
  expect(await sms(text, { outcome: 'not_a_payment' })).toEqual(parseReceipt(text, NOW));
  // With no amount, the rules only suspected a payment.
  const advert = 'Offers\nSpend Rs.5,000 on your card and get Rs.500 cashback.', suspected = parseMail(advert, NOW, 'Kotak');
  expect(suspected).toMatchObject({ status: 'unsure', amount: null });
  expect(await model({ outcome: 'not_a_payment' })(advert, NOW, 'Kotak', suspected, NAMES)).toEqual({ status: 'ignored', reason: 'not_a_receipt' });
});
test('login codes, clear payments and personal texts are never sent', async () => {
  const seen: string[] = [];
  for (const text of ['246810 is OTP for Rs 499.00 at AMAZON on card XX1111.', 'Rs.386.50 spent on Card XX1111 at SWIGGY.', 'Paid 500 for dinner, send me 250 on upi', 'I sent Rs 2000 to your account yaar']) expect(await sms(text, { kind: 'spent', amount: '500' }, seen)).toEqual(parseReceipt(text, NOW));
  const mail = 'Alert\nYour one time password is 246810';
  await model({}, seen)(mail, NOW, 'HDFC', parseMail(mail, NOW, 'alerts@hdfcbank.example'), NAMES);
  expect(seen).toEqual([]);
});
test('a slow or failing model leaves the rules in charge', async () => {
  const seen: string[] = [];
  expect(await sms(ODD, null, seen)).toEqual(parseReceipt(ODD, NOW));
  expect(seen).toHaveLength(2);
});
test('only sums that moved count as amounts', () => {
  expect(amounts('Rs.1,249.00 paid, INR420, ₹5 and Rs.500/- on 14-12-26. Bal Rs.12,540.00 Ref 100000000002 card XX1111 Rs.1.5 lakh').map(a => a.amount)).toEqual(['1249.00', '420.00', '5.00', '500.00']);
});
test('a category the model chose is marked, asks nothing, and gives way to the owner', async () => {
  const store = await createSpendingStore('sqlite://:memory:'), owner = 'o'.repeat(40), ingest = 'i'.repeat(40);
  const app = createSpending(store, { ingest, owner, agents: {} }, '<script>1</script>', 90, () => NOW, undefined, model({ kind: 'spent', amount: '450', merchant: 'CHAI POINT', last4: '1234', category: 'Food' }));
  const post = async (path: string, data: object, key = owner) => (await app(new Request('https://s.test' + path, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(data) }))).json() as Promise<any>;
  const send = (message: string) => post('/v1/message', { message, received_at: new Date(NOW).toISOString() }, ingest);
  expect(await send(ODD)).toMatchObject({ accepted: true, question: false });
  const [first] = (await post('/v1/dashboard', {})).payments;
  expect(first).toMatchObject({ category: 'Food', sorted_by_agent: true });
  await post('/v1/correct', { id: first.id, category: 'Office' });
  await send(ODD + ' again');
  expect((await post('/v1/dashboard', {})).payments.map((p: any) => [p.category, p.sorted_by_agent])).toEqual([['Office', false], ['Office', false]]);
  await store.close();
});
