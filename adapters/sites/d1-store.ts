import {MAX_ENTRIES, MAX_SEEN, type Entry, type Health, type InboxStore} from '../../store';

type Statement = {bind(...values: unknown[]): Statement; run(): Promise<{meta: {changes: number}}>; all<T>(): Promise<{results: T[]}>; first<T>(): Promise<T | null>};
export type D1 = {prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown>};
type Row = {id: string; body: string; claimed_by: string | null};

const text = new TextEncoder();
const encode = (data: Uint8Array) => btoa(Array.from(data, byte => String.fromCharCode(byte)).join(''));
const decode = (data: string) => Uint8Array.from(atob(data), char => char.charCodeAt(0));
const ready = new WeakMap<D1, Promise<unknown>>();
const tables = (db: D1) => {
  let done = ready.get(db);
  if (!done) {
    done = db.batch([
      'CREATE TABLE IF NOT EXISTS otp_entries (id TEXT PRIMARY KEY, body TEXT NOT NULL, expires INTEGER NOT NULL, claimed_by TEXT)',
      'CREATE INDEX IF NOT EXISTS otp_entries_expires ON otp_entries (expires)',
      'CREATE TABLE IF NOT EXISTS otp_seen (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
      'CREATE INDEX IF NOT EXISTS otp_seen_expires ON otp_seen (expires)',
      'CREATE TABLE IF NOT EXISTS otp_health (source TEXT PRIMARY KEY, body TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS otp_counts (source TEXT, reason TEXT, total INTEGER NOT NULL, PRIMARY KEY (source, reason))',
    ].map(sql => db.prepare(sql)));
    done.catch(() => ready.delete(db));
    ready.set(db, done);
  }
  return done;
};

/** D1 keeps deleted rows in its backups, so messages are encrypted and duplicate hashes keyed with a secret held outside the database. */
export async function d1Store(db: D1, secret: string): Promise<InboxStore> {
  if (secret.length < 32) throw Error('Storage key is missing');
  const material = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, ['deriveKey']);
  const derive = (info: string, type: any, usage: KeyUsage[]) => crypto.subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: text.encode(info)}, material, type, false, usage);
  const [seal, mac] = await Promise.all([derive('otp-inbox entries', {name: 'AES-GCM', length: 256}, ['encrypt', 'decrypt']), derive('otp-inbox digests', {name: 'HMAC', hash: 'SHA-256', length: 256}, ['sign']), tables(db)]);
  const keyed = async (digest: string) => encode(new Uint8Array(await crypto.subtle.sign('HMAC', mac, text.encode(digest))));
  const open = async (row: Row): Promise<Entry | undefined> => {
    try {
      const data = decode(row.body);
      const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: data.slice(0, 12), additionalData: text.encode(row.id)}, seal, data.slice(12));
      return {...JSON.parse(new TextDecoder().decode(plain)), claimedBy: row.claimed_by || undefined};
    } catch { return undefined; } // Written under an earlier storage key.
  };
  const total = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first<{total: number}>())!.total;
  return {
    prune: async now => { await db.batch(['otp_entries', 'otp_seen'].map(table => db.prepare(`DELETE FROM ${table} WHERE expires <= ?`).bind(now))); },
    full: async () => await total('otp_entries') >= MAX_ENTRIES || await total('otp_seen') >= MAX_SEEN,
    seen: async digest => !!await db.prepare('SELECT 1 AS found FROM otp_seen WHERE digest = ?').bind(await keyed(digest)).first(),
    remember: async (digest, expires) => (await db.prepare('INSERT OR IGNORE INTO otp_seen (digest, expires) VALUES (?, ?)').bind(await keyed(digest), expires).run()).meta.changes > 0,
    forget: async digest => { await db.prepare('DELETE FROM otp_seen WHERE digest = ?').bind(await keyed(digest)).run(); },
    add: async entry => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: text.encode(entry.id)}, seal, text.encode(JSON.stringify(entry))));
      await db.prepare('INSERT INTO otp_entries (id, body, expires) VALUES (?, ?, ?)').bind(entry.id, encode(new Uint8Array([...iv, ...sealed])), entry.expires).run();
    },
    list: async now => (await Promise.all((await db.prepare('SELECT id, body, claimed_by FROM otp_entries WHERE expires > ?').bind(now).all<Row>()).results.map(open))).filter(entry => !!entry),
    get: async (id, now) => {
      const row = await db.prepare('SELECT id, body, claimed_by FROM otp_entries WHERE id = ? AND expires > ?').bind(id, now).first<Row>();
      return row ? open(row) : undefined;
    },
    claim: async (id, owner, now) => (await db.prepare('UPDATE otp_entries SET claimed_by = ? WHERE id = ? AND expires > ? AND (claimed_by IS NULL OR claimed_by = ?)').bind(owner, id, now, owner).run()).meta.changes > 0,
    health: async () => new Map((await db.prepare('SELECT source, body FROM otp_health').all<{source: string; body: string}>()).results.map(row => [row.source, JSON.parse(row.body) as Health])),
    setHealth: async (source, health) => { await db.prepare('INSERT OR REPLACE INTO otp_health (source, body) VALUES (?, ?)').bind(source, JSON.stringify(health)).run(); },
    counts: async () => {
      const counts = new Map<string, Record<string, number>>();
      for (const row of (await db.prepare('SELECT source, reason, total FROM otp_counts').all<{source: string; reason: string; total: number}>()).results) counts.set(row.source, {...counts.get(row.source), [row.reason]: row.total});
      return counts;
    },
    count: async (source, reason) => { await db.prepare('INSERT INTO otp_counts (source, reason, total) VALUES (?, ?, 1) ON CONFLICT (source, reason) DO UPDATE SET total = total + 1').bind(source, reason).run(); },
    // Requests run in separate Workers, so waiting means looking again each second.
    change: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 1000))),
  };
}
