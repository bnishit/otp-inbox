import { equal, parseOtp } from './bridge';

// An amount and a payment word. The iPhone Shortcut uses the same pattern; the spending inbox makes the real decision.
const PAYMENT = /^(?=[\s\S]*(?:\b(?:rs|inr|usd|eur|gbp|aed)\.?\s*\d|₹\s*\d|\b(?:debited|credited) by \d))(?=[\s\S]*\b(?:debited|credited|spent|withdrawn|wdl|sent|paid|payment|charged|purchase|refund(?:ed)?|revers(?:ed|al)|txn|transaction|money transfer)\b)/i;
type Handler = (req: Request) => Promise<Response>;

// Pass bank texts on to the spending inbox, so the phone needs only one address.
// Any text that may hold a code goes through the login-code inbox first, and never waits for this.
export const relayPayments = (bridge: Handler, ingestKey: string, url: string, key: string, send: (url: string, init: RequestInit) => Promise<Response> = fetch): Handler => async req => {
  if (new URL(req.url).pathname !== '/v1/sms' || !equal(req.headers.get('authorization') || '', 'Bearer ' + ingestKey)) return bridge(req);
  const data = await req.clone().json().catch(() => null);
  if (typeof data?.message !== 'string' || data.message.length > 8000 || !PAYMENT.test(data.message)) return bridge(req);
  const once = async () => {
    const r = await send(url, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify({ message: data.message, received_at: data.received_at }), signal: AbortSignal.timeout(9e3) });
    if (!r.ok) throw r.status;
    return await r.json();
  };
  // Safe to repeat: the spending inbox drops duplicates.
  const relay = () => once().catch(once).catch(() => (console.error('payment_relay_failed'), null));
  if (!parseOtp(data.message)?.candidateCount) {
    const saved = await relay();
    if (saved?.accepted || saved?.reason === 'duplicate') return Response.json(saved);
    return bridge(req);
  }
  const response = await bridge(req);
  if ((await response.clone().json()).reason === 'not_recognized_as_otp') void relay();
  return response;
};
