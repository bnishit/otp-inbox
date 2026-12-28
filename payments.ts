import { equal, parseOtp } from './bridge';

// An amount and a payment word. The iPhone Shortcut uses the same pattern; the spending inbox makes the real decision.
const PAYMENT = /^(?=.*(?:\b(?:rs|inr|usd|eur|gbp|aed)\.?\s*\d|₹\s*\d|\b(?:debited|credited) by \d))(?=.*\b(?:debited|credited|spent|withdrawn|wdl|sent|paid|payment|charged|purchase|refund(?:ed)?|revers(?:ed|al)|txn|transaction|money transfer)\b)/is;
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

// Pass bank texts on to the spending inbox, so the phone needs only one address.
// Any text that may hold a code goes through the login-code inbox first, and never waits for this.
export const relayPayments = (bridge: Handler, ingestKey: string, relay: Relay): Handler => async req => {
  if (new URL(req.url).pathname !== '/v1/sms' || !equal(req.headers.get('authorization') || '', 'Bearer ' + ingestKey)) return bridge(req);
  const data = await req.clone().json().catch(() => null);
  if (typeof data?.message !== 'string' || data.message.length > 8000 || !PAYMENT.test(data.message)) return bridge(req);
  const { message, received_at } = data, body = { message, received_at };
  if (!parseOtp(message)?.candidateCount) {
    const saved = await relay(body);
    return saved?.accepted || saved?.reason === 'duplicate' ? Response.json(saved) : bridge(req);
  }
  const response = await bridge(req);
  if ((await response.clone().json()).reason === 'not_recognized_as_otp') void relay(body);
  return response;
};
