// Runs on Bun and on Workers: web APIs only, no Bun or Node imports.
import type {AuditStore, AuditEvent} from './audit';
import type {SmsShadow} from './sms-shadow';
import type {OtpResolver} from './otp-ai';
import {memoryStore, type Entry, type InboxStore} from './store';
import {withoutUrls, parseLoginLink, emailAddress, validateLinkRules, type LoginLinkRule} from './login';

const RETENTION = 10 * 60_000;
export const LABEL = /\b(?:otp|one[ -]?time(?: password| code| pin)?|verification(?: code)?|security code|authentication code|authorization code|auth code|login code|log[ -]?in code|sign[ -]?in code|access code|confirmation code|passcode|temporary (?:password|pin)|reset code|code|tac|mtan)\b|验证码|校验码|动态码|رمز التحقق|सत्यापन कोड/ig;
const BRAND = /\b(aadhaar|aadhar|adhaar|uidai|cashfree|amazon|google|gmail|microsoft|outlook|apple|openai|chatgpt|anthropic|claude|github|gitlab|slack|notion|razorpay|phonepe|paytm|whatsapp|telegram|instagram|facebook|linkedin|twitter|uber|ola|swiggy|zomato|airtel|jio|hdfc|icici|sbi|axis|kotak|adobe|dropbox|zoom|netflix|flipkart|mybillbook|flobiz)\b/i;
const responseHeaders = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: responseHeaders });
const bytes = (text: string) => new TextEncoder().encode(text);
// Constant-time for equal lengths; key lengths are not secret.
export const equal = (a: string, b: string) => {
  const left = bytes(a), right = bytes(b);
  let difference = left.length ^ right.length;
  for (let i = 0; i < right.length; i++) difference |= (left[i] ?? 0) ^ right[i];
  return right.length > 0 && difference === 0;
};
const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');

export function parseOtp(message: string, sender = '') {
  const normalized = withoutUrls(message.normalize('NFKC'));
  // Android SMS Retriever uses a trailing 11-character app hash, not another OTP.
  const text = /^<#>/.test(normalized)
    ? normalized.replace(/[ \t][A-Za-z0-9+/]{11}[ \t]*(?=\r?\n(?:-[^\r\n]+)?\s*$|$)/, ' ') : normalized;
  const labels = [...text.matchAll(new RegExp(LABEL))];
  const bare = /^[A-Z0-9-]{4,12}$/i.test(text.trim()) && /\d/.test(text);
  if (!labels.length && !bare) return null;
  if (/\b(?:promo|discount|coupon|tracking|referral|order) code\b/i.test(text) && !/\b(?:otp|one[ -]?time|verification|authentication|security code)\b/i.test(text)) return null;
  // Request dates, card suffixes, amounts, references and bank warnings are not codes.
  const details = [...text.matchAll(/\b(?:aadhaar|aadhar|adhaar)\s*\([x*]{2,8}\d{4}\)|\bOTPs\s+are\s+(?:SECRET|CONFIDENTIAL)\b|\b(?:card|account|a\/c)(?:\s+(?:number|no\.?|ending|ends|in|with|xx+)|[ *xX:-]){0,8}\s*\d{4}\b|(?:\bINR\b|\bRs\.?|₹|\bUSD\b|\$)\s*[\d,]+(?:\.\d+)?|\b(?:ref(?:erence)?|txn|transaction)\s*(?:id|no\.?|number)\s*[:#-]?\s*[A-Z0-9-]+/ig)];
  details.push(...text.matchAll(/\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/ig));
  const tokens = [...text.matchAll(/\b[A-Z0-9]{4,12}(?:-[A-Z0-9]{3,6})?\b/ig)]
    .filter(m => (/\d/.test(m[0]) || (/^[A-Z]{4,12}$/.test(m[0]) && !BRAND.test(m[0]) && !/^(YOUR|THIS|THAT|VALID|NEVER|SHARE|WITH|ANYONE|PLEASE|ENTER|ONLY|MINUTES|SECONDS|PASSWORD|SECURITY|CONFIRM|REQUEST|RECEIVED|IGNORE|LOGIN|RESET|FROM)$/.test(m[0]))) &&
      (!/^\d+$/.test(m[0]) || m[0].length <= 8) && !labels.some(label => m.index! >= label.index! && m.index! < label.index! + label[0].length));
  const candidates = tokens.filter(token => !details.some(detail => token.index! >= detail.index! && token.index! < detail.index! + detail[0].length));
  // More than one plausible token is retained for review, never resolved by recency or guesswork.
  const codes = [...new Set(candidates.map(m => m[0]))];
  const serviceHint = (text.match(BRAND)?.[1] || sender.match(BRAND)?.[1] || null)?.toLowerCase() || null;
  const validity = text.match(/(?:valid|expires?|expiry)[^\d]{0,20}(\d{1,3})\s*(seconds?|secs?|minutes?|mins?)\b/i);
  const validFor = validity ? Number(validity[1]) * (/^s/i.test(validity[2]) ? 1000 : 60_000) : RETENTION;
  return { code: codes.length === 1 ? codes[0] : null, candidateCount: codes.length, serviceHint,
    expiresIn: Math.min(RETENTION, validFor), confidence: bare ? 'bare_code' : 'labelled',
    preview: codes.reduce((value, code) => value.split(code).join('[redacted]'), text).replace(/\b[A-Z0-9]*\d[A-Z0-9-]*\b/ig, '[redacted]').slice(0, 240) };
}

type EmailSource = { email: string; label: string; token: string; aliases?: string[] };

export function createBridge(ingestKey: string, clients: Record<string, string>, now = Date.now, emailSources: Record<string, EmailSource> = {}, linkRules: LoginLinkRule[] = [], smsShadow?:SmsShadow, resolver?:OtpResolver, diagnosticsToken='', audit?: AuditStore, store: InboxStore = memoryStore()) {
  if(diagnosticsToken&&diagnosticsToken.length<32)throw Error('Diagnostic credential is too short');
  validateLinkRules(linkRules);
  for (const source of Object.values(emailSources)) {
    if (source.aliases !== undefined && (!Array.isArray(source.aliases) || source.aliases.length > 30 || source.aliases.some(alias => !emailAddress(alias)))) throw Error('Invalid recipient aliases');
  }
  const metadata = (entry: Entry, owner: string) => ({ id: entry.id, capture_method: entry.capture_method, channel: entry.channel, account: entry.account, service_hint: entry.serviceHint,
    mailbox: entry.mailbox, secret_type: entry.kind, link_origin: entry.linkOrigin, review_reason: entry.reviewReason,
    sender: withoutUrls(entry.sender) || null, received_at: new Date(entry.received).toISOString(), expires_at: new Date(entry.expires).toISOString(),
    status: entry.claimedBy ? (entry.claimedBy === owner ? 'claimed_by_you' : 'claimed') : (entry.code || entry.link) ? 'available' : 'needs_review',
    candidate_count: entry.candidateCount, confidence: entry.confidence, preview: entry.preview });
  const record = async (event: AuditEvent['event'], entry?: Partial<Entry>, client: string | null = null, reason: string | null = null) => {
    if (!audit) return true;
    try {
      await audit.append({event, occurred_at: new Date(now()).toISOString(), entry_id: entry?.id || null, client,
        service: entry?.serviceHint || null, channel: entry?.channel || null, account: entry?.account || null,
        capture_method: entry?.capture_method || null, received_at: Number.isFinite(entry?.received) ? new Date(entry!.received!).toISOString() : null,
        expires_at: Number.isFinite(entry?.expires) ? new Date(entry!.expires!).toISOString() : null, reason});
      return true;
    } catch { return false; }
  };
  const unavailable = () => reply({error: 'audit_unavailable', retryable: true}, 503);
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname;
    if (req.method === 'GET' && path === '/health') return reply({ status: 'ok', service: 'otp-inbox', version: 3 });
    if (req.method !== 'POST') return reply({ error: 'not_found' }, 404);
    const key = req.headers.get('authorization')?.replace(/^Bearer /, '') || '';
    const owner = Object.entries(clients).find(([, value]) => equal(key, value))?.[0];
    const emailSource = Object.entries(emailSources).find(([, source]) => equal(key, source.token));
    const isEmailWrite = path === '/v1/email' || path === '/v1/source-heartbeat';
    const diagnosticsOnly=path==='/v1/observation'&&equal(key,diagnosticsToken);
    if (path === '/v1/sms' ? !equal(key, ingestKey) : isEmailWrite ? !emailSource : !owner&&!diagnosticsOnly) return reply({ error: 'unauthorized' }, 401);
    if (Number(req.headers.get('content-length') || 0) > 8192) return reply({ error: 'too_large' }, 413);
    let data: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 8192) return reply({ error: 'too_large' }, 413);
      data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    } catch { return reply({ error: 'invalid_json' }, 400); }
    await store.prune(now());
    if (path === '/v1/history') {
      if (!audit) return reply({error: 'history_not_configured'}, 503);
      const service = typeof data.service === 'string' ? data.service.trim().toLowerCase() : '';
      const account = typeof data.account === 'string' ? data.account.trim().toLowerCase() : '';
      const channel = data.channel === undefined ? '' : String(data.channel);
      const since = data.since === undefined ? 0 : Date.parse(String(data.since));
      const before = data.before === undefined ? '9223372036854775807' : String(data.before);
      const limit = data.limit === undefined ? 50 : Number(data.limit);
      if (service.length > 100 || account.length > 254 || !['', 'sms', 'email'].includes(channel) || !Number.isFinite(since) ||
          !/^\d{1,19}$/.test(before) || BigInt(before) > 9223372036854775807n || !Number.isInteger(limit) || limit < 1 || limit > 100)
        return reply({error: 'invalid_filter'}, 400);
      try {
        const rows = await audit.history({service, account, channel, since: new Date(since).toISOString(), before, limit});
        const items = rows.slice(0, limit);
        return reply({items, next_cursor: rows.length > limit ? items.at(-1).id : null,
          evidence: 'Bridge receipt and retrieval only; not proof of successful authentication or human identity.'});
      } catch { return unavailable(); }
    }
    if (path === '/v1/observation') return reply(resolver?.snapshot()||smsShadow?.snapshot()||{enabled:false,mode:'observe_only'});
    if (path === '/v1/source-heartbeat') {
      const checked = Date.parse(String(data.checked_at));
      if (!Number.isFinite(checked) || Math.abs(checked - now()) > 60_000 || !['ok', 'error'].includes(String(data.status))) return reply({ error: 'invalid_heartbeat' }, 400);
      const previous = (await store.health()).get(emailSource![0]);
      await store.setHealth(emailSource![0], { status: String(data.status), checked_at: new Date(checked).toISOString(), truncated: data.truncated === true,
        push_status: typeof data.push_status === 'string' ? data.push_status : previous?.push_status,
        watch_expires_at: data.watch_expires_at === undefined ? previous?.watch_expires_at : data.watch_expires_at as string|null,
        last_push_at: data.last_push_at === undefined ? previous?.last_push_at : data.last_push_at as string|null });
      return reply({ accepted: true });
    }
    if (path === '/v1/sms' || path === '/v1/email') {
      if (typeof data.message !== 'string') return reply({ error: 'message_required' }, 400);
      const received = typeof data.received_at === 'string' ? Date.parse(data.received_at) : NaN;
      const sender = typeof data.sender === 'string' ? data.sender.slice(0, 160) : '';
      const channel = path === '/v1/email' ? 'email' as const : 'sms' as const;
      const source = emailSource?.[1];
      const mailbox = source?.email.toLowerCase() || null;
      let account = mailbox;
      const reject = async (reason: string, status = 200) => {
        if (emailSource) await store.count(emailSource[0], reason);
        return await record('rejected', {channel, account: mailbox, received,
          serviceHint: (data.message as string).match(BRAND)?.[1]?.toLowerCase() || null}, null, reason)
          ? reply({accepted:false, reason}, status) : unavailable();
      };
      if (!Number.isFinite(received) || received > now() + 15_000 || received <= now() - RETENTION) return reject('stale_or_missing_timestamp');
      if (source && data.recipient !== undefined) {
        account = emailAddress(data.recipient);
        if (!account || data.recipient_conflict === true) return reject('ambiguous_recipient');
        if (![source.email, ...(source.aliases || [])].some(address => address.toLowerCase() === account)) return reject('recipient_not_approved');
      }
      let parsed = parseOtp(data.message, sender);
      if(channel==='sms'){try{smsShadow?.observe(data.message,parsed?.code??null);}catch{}}
      const login = channel === 'email' ? parseLoginLink(data.message, sender, data.authenticated_domain, linkRules) : null;
      if (channel === 'email' && (typeof data.message_id !== 'string' || !data.message_id || data.message_id.length > 200)) return reply({ error: 'message_id_required' }, 400);
      const digest = await sha256(channel + '\0' + mailbox + '\0' + (channel === 'email' ? data.message_id : sender + '\0' + data.message));
      if (await store.seen(digest)) return reject('duplicate');
      let aiReason:string|null=null;
      if(resolver&&!login){
        const result=await resolver.resolve(data.message);
        if(result.reason==='no_code')return reject('not_recognized_as_otp');
        if(result.code){
          const base=parsed||parseOtp('OTP '+data.message,sender)!;
          parsed={...base,code:result.code,candidateCount:1,confidence:'ai_decision',preview:base.preview.split(result.code).join('[redacted]')};
        }else if(result.reason==='ai_uncertain'&&parsed?.code){
          parsed={...parsed,confidence:'rules_fallback'};
        }else if(result.reason==='multiple_codes'||result.reason==='ai_uncertain'){
          parsed={...(parsed||parseOtp('OTP '+data.message,sender)!),code:null,candidateCount:Math.max(2,parsed?.candidateCount||0)};
          aiReason=result.reason;
        }else if(!parsed?.code){aiReason=result.reason;}
      }
      if (!parsed && !login) return reject('not_recognized_as_otp');
      const mixed = !!login && !!parsed?.candidateCount;
      const details = parsed || {code:null, candidateCount:0, serviceHint:null, expiresIn:RETENTION, confidence:'labelled', preview:''};
      const kind = login ? 'link' as const : 'code' as const;
      const link = !mixed ? login?.url || null : null;
      const reviewReason = mixed ? 'multiple_secret_types' : login?.reason || aiReason;
      if (await store.full()) return reject('capacity', 429);
      const expires = Math.min(received + Math.min(details.expiresIn, login?.expiresIn ?? RETENTION), now() + RETENTION);
      if (expires <= now()) return reject('expired');
      const entry: Entry = { capture_method: channel === 'sms' ? (data.capture_method === 'android' ? 'android' : 'iphone') : data.capture_method === 'gmail_push' ? 'gmail_push' : 'email_poll', channel, account, id: crypto.randomUUID(), message: withoutUrls(data.message), sender, code: login ? null : details.code,
        mailbox, link, linkOrigin: link ? login!.origin : null, reviewReason, kind,
        serviceHint: login?.service || details.serviceHint, candidateCount: login ? login.candidateCount + (mixed ? details.candidateCount : 0) : details.candidateCount, confidence: login ? 'login_link' : details.confidence,
        preview: login ? 'Sign-in link. Secret hidden.' : details.preview, received, expires };
      // Atomic: of two simultaneous deliveries, only one is stored.
      if (!await store.remember(digest, now() + RETENTION, RETENTION)) return reject('duplicate');
      if (!await record('received', entry, null, reviewReason || ((entry.code || entry.link) ? 'available' : 'needs_review'))) {
        await store.forget(digest); return unavailable();
      }
      await store.add(entry, expires - now());
      if (emailSource) await store.count(emailSource[0], reviewReason || 'accepted');
      return reply({ accepted: true, id: entry.id, status: (entry.code || entry.link) ? 'available' : 'needs_review', secret_type: entry.kind, expires_at: new Date(expires).toISOString() });
    }
    if (path === '/v1/recent') {
      const service = typeof data.service === 'string' ? data.service.trim().toLowerCase() : '';
      const account = typeof data.account === 'string' ? data.account.trim().toLowerCase() : '';
      const channel = data.channel;
      if (account.length > 254 || (channel !== undefined && channel !== 'sms' && channel !== 'email')) return reply({ error: 'invalid_filter' }, 400);
      const maxAge = data.max_age_seconds === undefined ? 300 : Number(data.max_age_seconds);
      const waitSeconds = data.wait_seconds === undefined ? 0 : Number(data.wait_seconds);
      if (!Number.isFinite(maxAge) || maxAge <= 0 || maxAge > 600 || !Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > 25 || service.length > 100) return reply({ error: 'invalid_filter' }, 400);
      const since = data.since === undefined ? now() - maxAge * 1000 : Date.parse(String(data.since));
      if (!Number.isFinite(since) || since > now() + 15_000) return reply({ error: 'invalid_since' }, 400);
      const cutoff = Math.max(since, now() - maxAge * 1000);
      const find = async () => {
        const [entries, sourceHealth, counts] = await Promise.all([store.list(now()), store.health(), store.counts()]);
        const items = entries.filter(entry => entry.received >= cutoff &&
          (data.include_claimed === true || !entry.claimedBy) &&
          (!account || entry.account?.toLowerCase() === account) && (!channel || entry.channel === channel) &&
          (!service || (entry.sender + ' ' + entry.message + ' ' + (entry.serviceHint || '')).toLowerCase().includes(service)))
          .sort((a, b) => b.received - a.received).slice(0, 100).map(entry => metadata(entry, owner!));
        const ready = items.filter(item => item.status === 'available');
        return { status: ready.length === 1 ? 'ready' : ready.length > 1 ? 'ambiguous' : items.length ? 'needs_review' : 'waiting', items, sources: Object.entries(emailSources).map(([id, source]) => {
          const health = sourceHealth.get(id);
          return { id, account: source.email, label: source.label, channel: 'email', status: !health ? 'awaiting_setup' : now() - Date.parse(health.checked_at) > 180_000 ? 'stale' : health.status, checked_at: health?.checked_at || null, truncated: health?.truncated || false, push_status:health?.push_status, watch_expires_at:health?.watch_expires_at, capture_counts: counts.get(id) || {}, last_push_at:health?.last_push_at };
        }) }; 
      };
      const deadline = Date.now() + waitSeconds * 1000;
      while (true) {
        const left = deadline - Date.now();
        // Subscribe before reading, so an arrival in between is not missed.
        const changed = left > 0 ? store.change(left) : null;
        const result = await find();
        if (result.status !== 'waiting' || !changed) return reply(result);
        await changed;
      }
    }
    if (path === '/v1/claim') {
      const entry = await store.get(String(data.id || ''), now());
      const denied = async (reason: string, status = 409) => await record('claim_denied', entry || (/^[a-f0-9-]{36}$/i.test(String(data.id)) ? {id: String(data.id)} : undefined), owner!, reason)
        ? reply({error: reason}, status) : unavailable();
      if (!entry) return denied('not_found_or_expired', 404);
      if (entry.claimedBy && entry.claimedBy !== owner) return denied('claimed_by_another_agent');
      if (!entry.code && !entry.link) return denied(entry.reviewReason || 'ambiguous_code_requires_review');
      const service = typeof data.service === 'string' ? data.service.trim().toLowerCase() : '';
      if (service && !(entry.sender + ' ' + entry.message + ' ' + (entry.serviceHint || '')).toLowerCase().includes(service)) return denied('service_mismatch');
      const retry = !!entry.claimedBy;
      if (!await store.claim(entry.id, owner!, now())) return denied('claimed_by_another_agent');
      entry.claimedBy = owner;
      if (!await record('claimed', entry, owner!, retry ? 'same_client_retry' : 'retrieved')) return unavailable();
      if (entry.expires <= now()) return denied('not_found_or_expired', 404);
      // Repeating the same claim by this client recovers a lost response; other clients are excluded.
      return reply({ ...metadata(entry, owner!), ...(entry.link ? {link:entry.link} : {code:entry.code}) });
    }
    return reply({ error: 'not_found' }, 404);
  };
}
