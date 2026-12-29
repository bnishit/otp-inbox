// Tries the real model on made-up bank messages that the fixed rules can't fully read. Needs SPENDING_AI_OPENAI_KEY; prints no key.
import cases from './reader-examples.json';
import {parseMail, parseReceipt} from './receipts';
import {createReader} from './reader';

const key = Bun.env.SPENDING_AI_OPENAI_KEY;
if (!key) throw Error('SPENDING_AI_OPENAI_KEY is missing');
const received = Date.parse('2026-12-22T06:30:00Z'), names = ['Groceries', 'Food', 'Travel', 'Shopping', 'Bills', 'Rent', 'Family and friends', 'Health', 'Entertainment', 'Fuel', 'Subscriptions', 'Education', 'Loans', 'Other'];
const read = createReader({ key, openrouterKey: Bun.env.SPENDING_AI_OPENROUTER_KEY });
let wrong = 0;
for (const [index, e] of (cases as any[]).entries()) {
  const rules = (e.bank ? parseMail : parseReceipt)(e.text, received, e.bank || '');
  const got: any = await read(e.text, received, e.bank ?? null, rules, names), bad = Object.entries(e.want).filter(([field, value]) => (got[field] ?? null) !== value);
  if (bad.length) { wrong++; console.log(`${index + 1}. WRONG ${bad.map(([field, value]) => `${field}: wanted ${value}, got ${got[field]}`).join('; ')}\n   ${e.text.slice(0, 90).replace(/\n/g, ' ')}`); }
}
console.log(`${cases.length - wrong} of ${cases.length} read as expected`);
process.exit(wrong ? 1 : 0);
