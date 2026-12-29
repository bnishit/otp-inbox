import {SQL} from 'bun';
import type {Clue, Method, Need, Receipt} from './receipts';

export type Source = 'sms' | 'email';
export type Row = { id: string; received_at: string; kind: Receipt['kind']; amount_minor: number | null; currency: string | null;
  merchant: string | null; label: string | null; date: string | null; last4: string | null; category: string | null; bank: string | null; method: Method; sources: string;
  /** The owner's own words about this payment. */ note: string | null;
  /** What the bank's message said it was, kept once the owner's answer changes `kind`. */ said: Receipt['kind'] | null;
  /** 'agent' when the agent chose the category by itself, so the owner can check it. */ sorted: string | null };
export type Question = Row & { question_id: string; needs: Need[]; asked_at: string };
export type Email = Pick<Clue, 'sender' | 'subject' | 'about'> & { received_at: string; sums: string[] };
export type Changes = Partial<Pick<Row, 'amount_minor' | 'currency' | 'label' | 'date' | 'category' | 'kind' | 'note'>>;

const row = (r: any): Row => ({ id: r.id, received_at: r.received_at, kind: r.kind, amount_minor: r.amount_minor === null ? null : Number(r.amount_minor), currency: r.currency,
  merchant: r.merchant, label: r.label, date: r.date, last4: r.last4, category: r.category, bank: r.bank, method: r.method, sources: r.sources, note: r.note, said: r.said, sorted: r.sorted });
// "SWIGGY*8842" and "Swiggy" are the same shop.
export const shop = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}@]+/gu, ' ').replace(/(?: \d+)+$/, '').trim();
const question = (r: any): Question => ({ ...row(r), question_id: r.question_id, needs: r.needs.split(','), asked_at: r.asked_at });
// A phone retries a text within minutes; a mailbox check can return the same email days later.
const REPEAT = { sms: 10 * 60_000, email: 7 * 24 * 3_600_000 }, OTHER_CHANNEL = 24 * 3_600_000;
// Two emails about one payment: an autopay and its card charge, or a debit and the transfer that made it.
const PAIRS: Record<string, string> = { autopay: 'credit card', 'credit card': 'autopay', 'bank account': 'bank transfer', 'bank transfer': 'bank account' }, PAIR = 15 * 60_000;

// Postgres when hosted; `sqlite://:memory:` for tests and the demo. The SQL is the same for both.
// Message text is never stored, only a hash used to notice a repeat.
export async function createSpendingStore(url: string) {
  const sqlite = url.startsWith('sqlite:');
  const sql = sqlite ? new SQL(url) : new SQL(url, { max: 3, connectionTimeout: 5 });
  if (sqlite) await sql`PRAGMA foreign_keys = ON`;
  await sql`CREATE TABLE IF NOT EXISTS spending_receipts (
    id TEXT PRIMARY KEY, digest TEXT NOT NULL, other_digest TEXT, received_at TEXT NOT NULL, kind TEXT NOT NULL, amount_minor BIGINT, currency TEXT,
    merchant TEXT, label TEXT, date TEXT, last4 TEXT, category TEXT, bank TEXT, method TEXT NOT NULL, sources TEXT NOT NULL)`;
  // What the owner has taught it. This outlives the payments, which are deleted on a schedule.
  await sql`CREATE TABLE IF NOT EXISTS spending_shops (shop TEXT PRIMARY KEY, category TEXT NOT NULL, updated_at TEXT NOT NULL)`;
  // Added after the first version, so a store that already holds payments gains them here.
  for (const [table, column] of [['spending_receipts', 'note'], ['spending_receipts', 'said'], ['spending_receipts', 'sorted'], ['spending_shops', 'kind'], ['spending_shops', 'sorted']]) {
    if (!sqlite) await sql.unsafe(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} TEXT`);
    else if (!(await sql.unsafe(`PRAGMA table_info(${table})`)).some((c: any) => c.name === column)) await sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
  await sql`CREATE INDEX IF NOT EXISTS spending_receipts_time ON spending_receipts (received_at)`;
  await sql`CREATE TABLE IF NOT EXISTS spending_questions (
    id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE REFERENCES spending_receipts(id) ON DELETE CASCADE,
    needs TEXT NOT NULL, status TEXT NOT NULL, asked_at TEXT NOT NULL, answered_at TEXT, answered_by TEXT)`;
  // Orders and refunds read from shop emails: who sent it, its subject and the amounts in it. Never the body.
  await sql`CREATE TABLE IF NOT EXISTS spending_emails (digest TEXT PRIMARY KEY, received_at TEXT NOT NULL, sender TEXT NOT NULL, subject TEXT NOT NULL, about TEXT NOT NULL, sums TEXT NOT NULL)`;
  // One server owns this store, so running writes one at a time is enough to stop two copies of a message racing.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const next = last.then(work, work); last = next.catch(() => {}); return next; };
  const iso = (time: number) => new Date(time).toISOString();

  const known = async (merchant: string) => (await sql`SELECT category, kind, sorted FROM spending_shops WHERE shop = ${shop(merchant)}`)[0] as { category: string; kind: string | null; sorted: string | null } | undefined;
  // The text and the email each leave something out. What one is missing is taken from the other, and a question this answers is closed.
  async function combine(same: any, receipt: Receipt, digest: string, now: number) {
    const next = row(same), address = (name: string | null) => !!name && /\S@\S/.test(name);
    if (next.kind !== 'transfer' && receipt.merchant && (!next.merchant || (address(next.merchant) && !address(receipt.merchant)))) next.merchant = receipt.merchant;
    next.last4 ??= receipt.last4; next.bank ??= receipt.bank;
    if (next.method === 'bank account' && next.kind !== 'transfer') next.method = receipt.method;
    if (next.kind === 'spent' && !next.category && next.merchant) {
      const shopped = await known(next.merchant);
      next.category = shopped?.category ?? receipt.category; next.sorted = shopped ? shopped.sorted : receipt.sorted ?? null;
      if (shopped?.kind === 'transfer') { next.kind = 'transfer'; next.said = 'spent'; }
    }
    const [asked] = await sql`SELECT id, needs FROM spending_questions WHERE receipt_id = ${same.id} AND status = 'open'`;
    const left = asked?.needs.split(',').filter((need: string) => !(need === 'merchant' && next.merchant) && !(need === 'category' && next.category));
    await sql.begin(async tx => {
      await tx`UPDATE spending_receipts SET sources = 'sms+email', other_digest = ${digest}, merchant = ${next.merchant}, last4 = ${next.last4}, bank = ${next.bank}, method = ${next.method},
        category = ${next.category}, kind = ${next.kind}, said = ${next.said}, sorted = ${next.sorted} WHERE id = ${same.id}`;
      if (asked) await (left.length ? tx`UPDATE spending_questions SET needs = ${left.join(',')} WHERE id = ${asked.id}`
        : tx`UPDATE spending_questions SET status = 'answered', answered_at = ${iso(now)}, answered_by = 'bank message' WHERE id = ${asked.id}`);
    });
  }

  // The same shop may be waiting more than once. One answer settles its category for all of them, and the owner's replaces what the agent chose.
  async function settle(tx: any, name: string, to: { category: string; sorted: string | null; moved?: boolean }, by: string, now: number, except = '') {
    const waiting = await tx`SELECT q.id, q.needs, q.status, r.id AS receipt_id, r.merchant FROM spending_receipts r LEFT JOIN spending_questions q ON q.receipt_id = r.id
      WHERE r.id <> ${except} AND r.kind = 'spent' AND r.merchant IS NOT NULL AND ((q.status = 'open' AND r.category IS NULL) OR (r.sorted = 'agent' AND ${to.sorted === 'agent' ? 1 : 0} = 0))`;
    let settled = 0;
    for (const other of waiting) {
      if (shop(other.merchant) !== name) continue;
      settled++;
      const rest = (other.needs || '').split(',').filter((need: string) => need && need !== 'category' && !(to.moved && need === 'merchant'));
      await tx`UPDATE spending_receipts SET category = ${to.category}, kind = ${to.moved ? 'transfer' : 'spent'}, said = ${to.moved ? 'spent' : null}, sorted = ${to.sorted} WHERE id = ${other.receipt_id}`;
      if (other.status !== 'open') continue;
      await (rest.length ? tx`UPDATE spending_questions SET needs = ${rest.join(',')} WHERE id = ${other.id}`
        : tx`UPDATE spending_questions SET status = 'answered', answered_at = ${iso(now)}, answered_by = ${by} WHERE id = ${other.id}`);
    }
    return settled;
  }

  return {
    add: (receipt: Receipt, amount_minor: number | null, digest: string, source: Source, received: number, now: number, quiet = false) => inTurn(async () => {
      const [repeat] = await sql`SELECT id FROM spending_receipts WHERE (digest = ${digest} OR other_digest = ${digest})
        AND received_at >= ${iso(received - REPEAT[source])} AND received_at <= ${iso(received + REPEAT[source])}`;
      if (repeat) return { id: repeat.id as string, duplicate: true, asked: false };
      // The bank's text and email about one payment differ in wording. Each receipt can absorb only one from the other channel.
      if (amount_minor !== null && receipt.date) {
        // A bank debit already matched to a card bill is now a transfer, but its text still says spent.
        const [same] = await sql`SELECT * FROM spending_receipts WHERE sources = ${source === 'sms' ? 'email' : 'sms'} AND (COALESCE(said, kind) = ${receipt.kind} OR (kind = 'transfer' AND ${receipt.kind} = 'spent'))
          AND amount_minor = ${amount_minor} AND currency = ${receipt.currency} AND date = ${receipt.date}
          AND (last4 = ${receipt.last4} OR last4 IS NULL OR ${receipt.last4 ?? ''} = '')
          AND received_at >= ${iso(received - OTHER_CHANNEL)} AND received_at <= ${iso(received + OTHER_CHANNEL)}
          ORDER BY CASE WHEN COALESCE(said, kind) = ${receipt.kind} THEN 0 ELSE 1 END, received_at LIMIT 1`;
        if (same) { await combine(same, receipt, digest, now); return { id: same.id as string, duplicate: true, asked: false }; }
      }
      let replaced: string | null = null;
      if (source === 'email' && receipt.kind === 'spent' && amount_minor !== null && receipt.bank && PAIRS[receipt.method]) {
        const near = await sql`SELECT r.*, q.status FROM spending_receipts r LEFT JOIN spending_questions q ON q.receipt_id = r.id WHERE COALESCE(r.said, r.kind) = 'spent' AND r.sources <> 'sms' AND r.bank = ${receipt.bank}
          AND r.method = ${PAIRS[receipt.method]} AND r.amount_minor = ${amount_minor} AND r.currency = ${receipt.currency}
          AND r.received_at >= ${iso(received - PAIR)} AND r.received_at <= ${iso(received + PAIR)} ORDER BY r.received_at`;
        // A transfer is half of a debit that names nobody, or the same person. Two known accounts must be the same one.
        const card = /autopay|card/.test(receipt.method);
        const other = near.find((r: any) => (card || !(receipt.method === 'bank account' ? receipt.merchant : r.merchant) || shop(r.merchant || '') === shop(receipt.merchant || '')) && (!r.last4 || !receipt.last4 || r.last4 === receipt.last4));
        // Keep the one that names someone, unless the owner has already explained the other.
        if (other && (other.merchant || other.label || other.note || other.said || other.status === 'answered' || !receipt.merchant)) return { id: other.id as string, duplicate: true, asked: false };
        replaced = other?.id ?? null;
      }
      let { category, kind } = receipt, needs = receipt.needs, said: Row['said'] = null, sorted: string | null = receipt.sorted ?? null;
      if (receipt.merchant && receipt.kind === 'spent') {
        // The owner's own choice wins over the built-in suggestion.
        const taught = await known(receipt.merchant);
        if (taught) { ({ category, sorted } = taught); needs = needs.filter(need => need !== 'category'); }
        if (taught?.kind === 'transfer') { kind = 'transfer'; said = 'spent'; }
      }
      // Paying a card bill shows up twice: a debit with no name, and the card saying it was paid. Neither is new spending.
      let debit: string | null = null;
      if (!said && amount_minor !== null && receipt.date && (kind === 'transfer' || (kind === 'spent' && !receipt.merchant && receipt.method === 'bank account'))) {
        const day = (days: number) => new Date(Date.parse(receipt.date!) + days * 86_400_000).toISOString().slice(0, 10);
        const near = await sql`SELECT id, kind, merchant, label, method FROM spending_receipts WHERE amount_minor = ${amount_minor} AND currency = ${receipt.currency} AND date >= ${day(-1)} AND date <= ${day(1)} AND said IS NULL ORDER BY date`;
        // Payments the owner explained are left out: theirs is not a card bill.
        // An odd number of transfers means one is still without its other half.
        const waiting = near.filter((r: any) => r.kind === 'transfer').length % 2 === 1;
        if (kind === 'spent' && waiting) { kind = 'transfer'; needs = []; }
        else if (kind === 'transfer' && !waiting) debit = near.find((r: any) => r.kind === 'spent' && !r.merchant && !r.label && r.method === 'bank account')?.id ?? null;
      }
      if (quiet && !receipt.merchant) needs = [];
      const id = crypto.randomUUID();
      await sql.begin(async tx => {
        if (replaced) await tx`DELETE FROM spending_receipts WHERE id = ${replaced}`;
        await tx`INSERT INTO spending_receipts (id, digest, received_at, kind, amount_minor, currency, merchant, label, date, last4, category, bank, method, sources, said, sorted)
          VALUES (${id}, ${digest}, ${iso(received)}, ${kind}, ${amount_minor}, ${receipt.currency}, ${receipt.merchant}, ${null}, ${receipt.date}, ${receipt.last4}, ${category}, ${receipt.bank}, ${receipt.method}, ${source}, ${said}, ${sorted})`;
        if (needs.length) await tx`INSERT INTO spending_questions (id, receipt_id, needs, status, asked_at) VALUES (${crypto.randomUUID()}, ${id}, ${needs.join(',')}, 'open', ${iso(now)})`;
        if (debit) { await tx`UPDATE spending_receipts SET kind = 'transfer' WHERE id = ${debit}`; await tx`DELETE FROM spending_questions WHERE receipt_id = ${debit}`; }
      });
      return { id, duplicate: false, asked: needs.length > 0 };
    }),
    // A receipt with an unknown date sits on the day it arrived.
    async all(): Promise<Row[]> { return (await sql`SELECT * FROM spending_receipts ORDER BY COALESCE(date, substr(received_at, 1, 10)) DESC, received_at DESC, id`).map(row); },
    async questions(): Promise<Question[]> {
      return (await sql`SELECT r.*, q.id AS question_id, q.needs, q.asked_at FROM spending_questions q JOIN spending_receipts r ON r.id = q.receipt_id WHERE q.status = 'open' ORDER BY q.asked_at, q.id`).map(question);
    },
    async question(id: string): Promise<{ status: string; question: Question } | null> {
      const [found] = await sql`SELECT r.*, q.id AS question_id, q.needs, q.asked_at, q.status FROM spending_questions q JOIN spending_receipts r ON r.id = q.receipt_id WHERE q.id = ${id}`;
      return found ? { status: found.status, question: question(found) } : null;
    },
    // `expected` guards an answer: it is refused if another place answered the same question first.
    change: (id: string, changes: Changes, by: string, now: number, expected?: { question: string; needs: Need[] }, how: { remember?: boolean; agent?: boolean } = {}) => inTurn(async () => {
      const [found] = await sql`SELECT * FROM spending_receipts WHERE id = ${id}`;
      const [asked] = await sql`SELECT * FROM spending_questions WHERE receipt_id = ${id}`;
      if (!found) return null;
      if (expected && (asked?.id !== expected.question || asked.status !== 'open' || asked.needs !== expected.needs.join(','))) return 'conflict' as const;
      const before = row(found), next = { ...before, ...changes };
      if (next.kind !== before.kind) next.said = before.said ?? before.kind;
      // Their own words explain a payment as well as a category does. Only a missing amount or date still matters, because totals need it.
      const explained = next.kind === 'transfer' || (!!changes.note && !how.agent);
      if (how.agent) next.sorted = 'agent'; else if (changes.category || changes.kind || changes.note) next.sorted = null;
      const missing: Record<Need, boolean> = { amount: next.amount_minor === null, merchant: !next.merchant && !next.label, date: !next.date, category: !next.category };
      const left = asked?.status === 'open' ? (asked.needs.split(',') as Need[]).filter(need => missing[need] && !(explained && (need === 'merchant' || need === 'category'))) : [];
      await sql.begin(async tx => {
        await tx`UPDATE spending_receipts SET amount_minor = ${next.amount_minor}, currency = ${next.currency}, label = ${next.label}, date = ${next.date}, category = ${next.category}, kind = ${next.kind}, note = ${next.note}, said = ${next.said}, sorted = ${next.sorted} WHERE id = ${id}`;
        if (asked?.status === 'open') await (left.length ? tx`UPDATE spending_questions SET needs = ${left.join(',')} WHERE id = ${asked.id}`
          : tx`UPDATE spending_questions SET status = 'answered', answered_at = ${iso(now)}, answered_by = ${by} WHERE id = ${asked.id}`);
        if (!next.merchant || how.remember === false) return;
        const name = shop(next.merchant), moved = next.kind === 'transfer';
        if (next.kind === 'spent' && before.kind === 'transfer') await tx`DELETE FROM spending_shops WHERE shop = ${name} AND kind = 'transfer'`;
        // A category is remembered unless the owner's answer was about this payment only. "Not spending" hides money from the totals, so it is remembered only when asked.
        if (moved ? !how.remember || (next.said ?? next.kind) !== 'spent' : next.kind !== 'spent' || !changes.category) return;
        const category = next.category || 'Not spending';
        await tx`INSERT INTO spending_shops (shop, category, updated_at, kind, sorted) VALUES (${name}, ${category}, ${iso(now)}, ${moved ? 'transfer' : null}, ${next.sorted})
          ON CONFLICT (shop) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at, kind = excluded.kind, sorted = excluded.sorted`;
        await settle(tx, name, { category, sorted: next.sorted, moved }, by, now, id);
      });
      return { receipt: next, still_needed: left };
    }),
    // Merchants known from elsewhere, such as another ledger. A guess never replaces anything, and nothing replaces what the owner chose here.
    learn: (list: { name: string; category: string; told: boolean }[], by: string, now: number) => inTurn(() => sql.begin(async tx => {
      const result = { learned: 0, kept: 0, payments: 0 };
      for (const entry of list) {
        const name = shop(entry.name), sorted = entry.told ? null : 'agent';
        const [old] = await tx`SELECT sorted FROM spending_shops WHERE shop = ${name}`;
        if (!name || (old && (old.sorted !== 'agent' || !entry.told))) { result.kept++; continue; }
        await tx`INSERT INTO spending_shops (shop, category, updated_at, kind, sorted) VALUES (${name}, ${entry.category}, ${iso(now)}, ${null}, ${sorted})
          ON CONFLICT (shop) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at, kind = excluded.kind, sorted = excluded.sorted`;
        result.learned++; result.payments += await settle(tx, name, { category: entry.category, sorted }, by, now);
      }
      return result;
    })),
    addEmail: (clue: Clue, sums: string[], digest: string, received: number) => inTurn(async () =>
      (await sql`INSERT INTO spending_emails (digest, received_at, sender, subject, about, sums) VALUES (${digest}, ${iso(received)}, ${clue.sender}, ${clue.subject}, ${clue.about}, ${sums.join(' ')}) ON CONFLICT (digest) DO NOTHING RETURNING digest`).length > 0),
    emails: async (): Promise<Email[]> => (await sql`SELECT * FROM spending_emails ORDER BY received_at DESC`).map((r: any) => ({ sender: r.sender, subject: r.subject, about: r.about, received_at: r.received_at, sums: r.sums.split(' ') })),
    remove: (id: string) => inTurn(async () => (await sql`DELETE FROM spending_receipts WHERE id = ${id} RETURNING id`).length > 0),
    shops: async () => (await sql`SELECT shop, category FROM spending_shops ORDER BY shop`).map((r: any) => ({ shop: r.shop as string, category: r.category as string })),
    removeAll: () => inTurn(async () => { await sql`DELETE FROM spending_shops`; await sql`DELETE FROM spending_emails`; return (await sql`DELETE FROM spending_receipts RETURNING id`).length; }),
    prune: (before: number) => inTurn(async () => { for (const table of ['spending_receipts', 'spending_emails']) await sql`DELETE FROM ${sql(table)} WHERE received_at < ${iso(before)}`; }),
    close: () => sql.close(),
  };
}
export type SpendingStore = Awaited<ReturnType<typeof createSpendingStore>>;
