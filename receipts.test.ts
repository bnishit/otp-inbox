import {expect,test} from 'bun:test';
import {parseReceipt} from './receipts';
import examples from './receipt-examples.json';

// Every message is made up. Formats follow published descriptions of Indian bank alerts.
for (const [index, e] of (examples as any[]).entries()) test(`receipt example ${index + 1}: ${e.text.slice(0, 50).replace(/\n/g, ' ')}`, () => {
  const result = parseReceipt(e.text, Date.parse((e.received || '2026-12-22') + 'T12:00:00+05:30'));
  if (e.ignored) return expect(result).toEqual({ status: 'ignored', reason: e.ignored });
  const needs = e.needs || (e.category || e.kind === 'received' ? [] : ['category']);
  expect(result).toMatchObject({ status: needs.length ? 'unsure' : 'read', kind: e.kind, amount: e.amount,
    currency: e.amount ? e.currency || 'INR' : null, merchant: e.merchant, date: e.date, last4: e.last4, category: e.category, needs });
});
test('no message carrying a code becomes a receipt', async () => {
  const cases = async (file: string) => (await Bun.file(`benchmarks/${file}.json`).json()).cases;
  const texts = [...await Bun.file('otp-examples.json').json(), ...await cases('common-formats')].filter(c => c.code || c.expected).map(c => c.text);
  for (const c of await cases('sms-fixtures')) if (c.expected.code) texts.push(c.text);
  expect(texts.length).toBeGreaterThan(50);
  for (const text of texts) expect(parseReceipt(text, Date.now()).status, text).toBe('ignored');
});
