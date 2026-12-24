import {parseOtp} from '../../bridge';
import {otpMailExcerpt} from '../../email/mail.js';

const RETENTION = 10 * 60_000;
export const SEARCH = 'newer_than:1d -in:sent {otp "one time" "one-time" "verification code" "security code" "login code" "sign-in code" "authentication code" passcode "reset code"}';
export type Code = {id: string; service: string; account: string; code: string | null; received: number; expires: number; url: string | null};
/** One Gmail connector call; resolves to its JSON payload. */
export type Call = (tool: 'search_threads' | 'get_message', input: Record<string, unknown>) => Promise<any>;

/** Codes from the last ten minutes. `known` keeps each email from being read twice. */
export async function recentCodes(call: Call, known: Map<string, Code | null>, now = Date.now()): Promise<Code[]> {
  const found = await call('search_threads', {query: SEARCH, pageSize: 25, view: 'THREAD_VIEW_METADATA_ONLY'});
  const messages = (found?.threads || []).flatMap((thread: any) => thread.messages || []);
  const time = (message: any) => Number(message.internalDate) || Date.parse(message.date);
  const fresh = messages.filter((message: any) => time(message) > now - RETENTION && !(message.labelIds || []).some((label: string) => ['SENT', 'SPAM', 'TRASH'].includes(label)));
  for (const id of known.keys()) if (!fresh.some((message: any) => message.id === id)) known.delete(id);
  await Promise.all(fresh.filter((message: any) => !known.has(message.id)).map(async (message: any) => {
    const mail = await call('get_message', {messageId: message.id, messageFormat: 'PLAIN_TEXT'});
    const name = (message.addressDisplayNames || []).find((entry: any) => entry.emailAddress === message.sender)?.displayName || message.sender || 'Unknown sender';
    const parsed = parseOtp(otpMailExcerpt(mail?.subject || '', mail?.plaintextBody || ''), name);
    const url = String(message.viewUrl || '');
    known.set(message.id, parsed && parsed.candidateCount ? {id: message.id, service: name, account: message.toRecipients?.[0] || '', code: parsed.code,
      received: time(message), expires: time(message) + parsed.expiresIn, url: url.startsWith('https://mail.google.com/') ? url : null} : null);
  }));
  return [...known.values()].filter((item): item is Code => !!item && item.expires > now).sort((a, b) => b.received - a.received);
}
