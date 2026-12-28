import { equal, LABEL, parseOtp, reply } from './bridge';

// An amount and a payment word. The iPhone Shortcut uses the same pattern; the spending inbox makes the real decision.
const PAYMENT = /^(?=.*(\b(rs|inr|usd|eur|gbp|aed)\.?\s*\d|₹\s*\d|\b(debited|credited) by \d))(?=.*\b(debited|credited|spent|withdrawn|wdl|sent|paid|payment|charged|purchase|refund(ed)?|revers(ed|al)|txn|transaction|money transfer)\b)/is;
type Handler = (req: Request) => Promise<Response>;
export type Relay = (body: object) => Promise<{ accepted: boolean; reason?: string } | null>;

// Adds one bank message to the spending inbox. Null means it could not be reached.
export const createRelay = (url: string, key: string, send: (url: string, init: RequestInit) => Promise<Response> = fetch): Relay => async body => {
  const once = async () => {
    const r = await send(url, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(body), signal: AbortSignal.timeout(9e3) });
    if (!r.ok) throw r.status;
    return await r.json();
  };
  // Safe to repeat: the spending inbox drops duplicates.
  return once().catch(once).catch(() => (console.error('payment_relay_failed'), null));
};

// Lets a phone send every text to one address. Bank texts go on to the spending inbox.
// Only a text with a code word, or nothing but a code, reaches the login-code inbox and its AI check. The rest are dropped here.
export const relayPayments = (bridge: Handler, ingestKey: string, relay: Relay): Handler => async req => {
  if (new URL(req.url).pathname !== '/v1/sms' || !equal(req.headers.get('authorization') || '', 'Bearer ' + ingestKey)) return bridge(req);
  const { message, received_at } = await req.clone().json().catch(() => 0) || {}, body = { message, received_at };
  if (typeof message !== 'string' || message.length > 8000) return bridge(req);
  const payment = PAYMENT.test(message);
  if (payment && !parseOtp(message)?.candidateCount) {
    const saved = await relay(body);
    if (saved?.accepted || saved?.reason === 'duplicate') return reply(saved);
  }
  if (message.search(LABEL) < 0 && !parseOtp(message)) return reply({ accepted: false, reason: 'not_recognized_as_otp' });
  const response = await bridge(req);
  if (payment && (await response.clone().json()).reason === 'not_recognized_as_otp') void relay(body);
  return response;
};
