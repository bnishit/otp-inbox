// Joins the sign-in and the new-payment signal, so the spending inbox needs one optional extra to work with ChatGPT.
import {SQL} from 'bun';
import {equal, reply} from '../bridge';
import {createSignals, type Payment} from './events';
import {createSignIn} from './oauth';

export type ChatGPT = Awaited<ReturnType<typeof connectChatGPT>>;

export async function connectChatGPT(database: string, publicUrl: string, ownerKey: string, options: { hosts?: string[]; now?: () => number; wait?: number; send?: typeof fetch } = {}) {
  const base = new URL(publicUrl).origin, now = options.now || Date.now;
  if (!base.startsWith('https://') || publicUrl.replace(/\/$/, '') !== base) throw Error('SPENDING_PUBLIC_URL must be an https address with no path');
  const sqlite = database.startsWith('sqlite:'), sql = sqlite ? new SQL(database) : new SQL(database, { max: 2, connectionTimeout: 5 });
  if (sqlite) await sql`PRAGMA busy_timeout = 5000`;
  let describe: (id: string) => Promise<Payment | null> = async () => null;
  const signIn = await createSignIn(sql, base, ownerKey, now);
  const signals = await createSignals(sql, { hosts: options.hosts || ['openai.com', 'chatgpt.com'], allowed: signIn.connected, describe: id => describe(id), now, wait: options.wait, send: options.send });
  const run = () => signals.run().catch(() => console.error('Could not send new-payment signals. They will be tried again.'));

  return {
    challenge: signIn.challenge, signedIn: signIn.valid, rpc: signals.rpc, run,
    describePayments(work: typeof describe) { describe = work; },
    /** A payment is already saved when this runs, so a failure here must never make its capture fail. */
    async added(id: string, received: number, unclear = false) {
      try { await signals.added(id, received, unclear); void run(); } catch { console.error('Could not queue a new-payment signal.'); }
    },
    async handle(req: Request): Promise<Response | null> {
      const path = new URL(req.url).pathname;
      if (path !== '/v1/connection' && path !== '/v1/disconnect') return signIn.handle(req);
      if (!equal(req.headers.get('authorization')?.replace(/^Bearer /, '') || '', ownerKey)) return reply({ error: 'unauthorized' }, 401);
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (path === '/v1/disconnect') { await signIn.revoke(); await signals.clear(); }
      return reply({ connected: await signIn.connected(), ...await signals.status() });
    },
    close: () => sql.close(),
  };
}
