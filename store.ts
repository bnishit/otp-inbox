export type Entry = { capture_method: 'iphone' | 'android' | 'email_poll' | 'gmail_push'; channel: 'sms' | 'email'; account: string | null; id: string; message: string; sender: string; code: string | null; serviceHint: string | null;
  candidateCount: number; confidence: string; preview: string; received: number; expires: number; claimedBy?: string;
  mailbox: string | null; link: string | null; linkOrigin: string | null; reviewReason: string | null; kind: 'code' | 'link' };
export type Health = { status: string; checked_at: string; truncated: boolean; push_status?: string; watch_expires_at?: string | null; last_push_at?: string | null };

export interface InboxStore {
  prune(now: number): Promise<void>;
  full(): Promise<boolean>;
  seen(digest: string): Promise<boolean>;
  /** False when the digest was already stored. */
  remember(digest: string, expires: number, ttl: number): Promise<boolean>;
  forget(digest: string): Promise<void>;
  add(entry: Entry, ttl: number): Promise<void>;
  list(now: number): Promise<Entry[]>;
  get(id: string, now: number): Promise<Entry | undefined>;
  /** False when another client holds the entry or it is gone. */
  claim(id: string, owner: string, now: number): Promise<boolean>;
  health(): Promise<Map<string, Health>>;
  setHealth(source: string, health: Health): Promise<void>;
  counts(): Promise<Map<string, Record<string, number>>>;
  count(source: string, reason: string): Promise<void>;
  /** Resolves when the inbox may have changed, or after ms. */
  change(ms: number): Promise<void>;
}
export const MAX_ENTRIES = 500, MAX_SEEN = 1000;

export function memoryStore(): InboxStore {
  const entries = new Map<string, Entry>(), digests = new Map<string, number>();
  const health = new Map<string, Health>(), counts = new Map<string, Record<string, number>>();
  const waiters = new Set<() => void>();
  const wake = () => { for (const resolve of waiters) resolve(); waiters.clear(); };
  const later = (run: () => void, ms: number) => setTimeout(run, Math.max(1, ms)).unref();
  const prune = (now: number) => {
    for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id);
    for (const [digest, expiry] of digests) if (expiry <= now) digests.delete(digest);
  };
  return {
    prune: async now => prune(now),
    full: async () => entries.size >= MAX_ENTRIES || digests.size >= MAX_SEEN,
    seen: async digest => digests.has(digest),
    remember: async (digest, expires, ttl) => {
      if (digests.has(digest)) return false;
      digests.set(digest, expires); later(() => digests.delete(digest), ttl);
      return true;
    },
    forget: async digest => { digests.delete(digest); },
    add: async (entry, ttl) => { entries.set(entry.id, entry); later(() => { entries.delete(entry.id); wake(); }, ttl); wake(); },
    list: async now => { prune(now); return [...entries.values()]; },
    get: async (id, now) => { prune(now); return entries.get(id); },
    claim: async (id, owner, now) => {
      prune(now);
      const entry = entries.get(id);
      if (!entry || (entry.claimedBy && entry.claimedBy !== owner)) return false;
      entry.claimedBy = owner; wake();
      return true;
    },
    health: async () => health,
    setHealth: async (source, value) => { health.set(source, value); },
    counts: async () => counts,
    count: async (source, reason) => { const values = counts.get(source) || {}; values[reason] = (values[reason] || 0) + 1; counts.set(source, values); },
    change: ms => new Promise(resolve => {
      const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
      const timer = setTimeout(done, Math.max(1, ms)); waiters.add(done);
    }),
  };
}
