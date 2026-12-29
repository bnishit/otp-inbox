// Reads one bank message into a receipt with fixed rules. Web APIs only: no Bun or Node imports, no AI and no network.
// A detail the message does not state clearly is null and listed in `needs`, so a person can be asked. Never guess.
import {withoutUrls} from '../login';

// The calendar day in India for a moment in time.
export const india = (time: number) => new Date(time + 5.5 * 3_600_000).toISOString().slice(0, 10);
export type Need = 'amount' | 'merchant' | 'date' | 'category';
export type Method = 'credit card' | 'debit card' | 'card' | 'UPI' | 'bank transfer' | 'autopay' | 'wallet' | 'cash machine' | 'bank account';
export type Receipt = {
  status: 'read' | 'unsure'; kind: 'spent' | 'received' | 'refund' | 'transfer'; amount: string | null; currency: string | null;
  merchant: string | null; date: string | null; date_source: 'message' | 'arrival' | null; last4: string | null;
  bank: string | null; method: Method;
  category: string | null; needs: Need[];
  /** Set when a model chose the category, so the owner can check it. */ sorted?: 'agent';
};
export type Ignored = { status: 'ignored'; reason: 'login_code' | 'not_completed' | 'not_a_receipt' };

// First match wins. A category is a suggestion; an unknown name has none.
const CATEGORIES: [string, RegExp][] = [
  ['Cash', /^atm\b/i],
  ['Groceries', /\b(?:big ?basket|blinkit|zepto|instamart|grofers|dmart|jiomart|reliance (?:fresh|smart))\b/i],
  ['Food', /\b(?:swiggy|zomato|domino'?s|mcdonald'?s|kfc|starbucks|pizza|restaurant|cafe)\b/i],
  ['Travel', /\b(?:uber|ola|rapido|irctc|indigo|air india|makemytrip|redbus|goibibo|fastag|metro)\b/i],
  ['Fuel', /\b(?:indian ?oil|iocl|hpcl|bpcl|bharat petroleum|hindustan petroleum|petrol)\b/i],
  ['Entertainment', /\b(?:netflix|spotify|hotstar|bookmyshow|pvr|inox|youtube)\b/i],
  ['Bills', /\b(?:airtel|jio|vodafone|bsnl|electricity|broadband|tata power|bescom|insurance)\b/i],
  ['Health', /\b(?:apollo|pharmeasy|1mg|netmeds|pharmacy|hospital|clinic)\b/i],
  ['Loans', /\b(?:emi|loan)\b/i],
  ['Shopping', /\b(?:amazon|flipkart|myntra|ajio|nykaa|meesho|croma|decathlon|ikea)\b/i],
];
const CODE = /\b(?:otp|one[ -]?time (?:password|passcode|pin|code)|verification code|security code|authentication code|passcode|login code)\b/i;
// "Never share your OTP" is ordinary receipt advice; the rest of the message decides.
const CODE_ADVICE = /\b(?:do not|don'?t|never|not to)\s+(?:share|disclose|reveal|give)\b[^.\n!]*/ig;
const UNFINISHED = /\b(?:will|shall|to|would) be (?:auto[ -]?)?(?:debited|deducted|charged|paid|credited|refunded)\b|\b(?:failed|declined|unsuccessful|rejected|not (?:been )?(?:processed|completed|successful)|could not|requested|requesting|is due|due (?:on|date|by)|overdue|pending|scheduled|upcoming)\b/i;
// Paying your own card bill is not new spending or income; the purchases were already counted.
const CARD_BILL = /\bpayment\b[^.\n]{0,60}\breceived\b[^.\n]{0,40}\bcredit card\b|\b(?:towards|for|to) (?:your )?(?:[a-z]+ bank )?credit card (?:bill|payment|dues)\b/i;
// An offer names the deal before any amount; a receipt may still carry an advert at the end.
const OFFER = /\b(?:pre-?approved|congratulations|offer|apply now|eligible|get|win|earn)\b/i;
const OUT = /\b(?:money transfer|(?:txn|transaction)\b[^.\n]{0,30}(?:rs\.?|inr|₹)\s*\d[\d,.]*[^\n]{0,60}\b(?:card|a\/c)|(?:wdl|withdrawal) of|payment\b[^\n]{0,60}\b(?:succeeded|successful)|spent|debited|deducted|withdrawn|charged|sent|paid|purchase of|(?:card|a\/c)\b[^.\n]{0,40}\bused for)\b/i;
const IN = /\b(?:credited|received|deposited)\b/i;
const BACK = /\b(?:refund(?:ed)?|revers(?:ed|al)|cashback)\b/i;
const MONEY = /(?:\b(INR|USD|EUR|GBP|AED|SGD)|\b(Rs)\.?|(₹)|(\$))\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d,]*\.?\d)/ig;
const HOLDING = /\b(?:bal(?:ance)?|lmt|limit|outstanding|o\/s)\b(?:\s+(?:is|in|of|as|on|a\/c|now))*[\s:.;-]*$/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = /\b(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[-/. ]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-/. ,]*(\d{4}|\d{2})|(\d{1,2})[-/](\d{1,2})[-/](\d{4}|\d{2}))(?!\d)/ig;
const DAY = 86_400_000;

function amountOf(text: string) {
  const found = new Map<string, { amount: string; currency: string }>();
  for (const m of text.matchAll(MONEY)) {
    if (HOLDING.test(text.slice(0, m.index))) continue;
    // "Rs.1.5 lakh" is not 1.50.
    if (/^\s*(?:lakhs?|lacs?|crores?|cr|k|mn)\b/i.test(text.slice(m.index! + m[0].length))) return null;
    const [whole, paise = ''] = m[5].replace(/,/g, '').split('.');
    const amount = `${BigInt(whole)}.${paise.padEnd(2, '0')}`;
    const currency = m[1]?.toUpperCase() || (m[4] ? 'USD' : 'INR');
    found.set(currency + amount, { amount, currency });
  }
  // SBI writes "debited by 180.0" with no currency.
  if (!found.size) {
    const bare = text.match(/\b(?:debited|credited) by (\d[\d,]*(?:\.\d{1,2})?)(?=\s)/i)?.[1];
    if (bare) { const [whole, paise = ''] = bare.replace(/,/g, '').split('.'); return { amount: `${BigInt(whole)}.${paise.padEnd(2, '0')}`, currency: 'INR' }; }
  }
  const values = [...found.values()];
  return values.length === 1 && Number(values[0].amount) > 0 ? values[0] : null;
}

/** Every sum in a message that is not a balance or a limit. Used to check the amount a model says it read. */
export function amounts(text: string) {
  const sign = /(?:\b(INR|USD|EUR|GBP|AED|SGD)|\b(Rs)|(₹)|(\$))\.?\s*$/i;
  return [...text.matchAll(/(?<=^|[\s(:;,=₹$]|\b(?:rs|inr|usd|eur|gbp|aed|sgd)\.?)\d[\d,]*(?:\.\d{1,2})?(?![\d*]|[\/.-]\d|\s*(?:lakhs?|lacs?|crores?|cr|k|mn)\b)/ig)].flatMap(m => {
    const before = text.slice(0, m.index), by = before.match(sign), written = m[0].replace(/,/g, ''), [whole, paise = ''] = written.split('.');
    // A long number with no currency is a reference.
    if (HOLDING.test(before.replace(sign, '')) || whole.length > (by ? 9 : 7) || !Number(written)) return [];
    return [{ written, amount: `${BigInt(whole)}.${paise.padEnd(2, '0')}`, currency: by ? by[1]?.toUpperCase() || (by[4] ? 'USD' : 'INR') : null }];
  });
}

function dateOf(text: string, received: number): Pick<Receipt, 'date' | 'date_source'> {
  const dates = new Set<string | null>();
  for (const m of text.matchAll(DATE)) {
    const year = Number(m[1] || m[6] || m[9]), month = m[5] ? MONTHS.indexOf(m[5].toLowerCase()) + 1 : Number(m[2] || m[8]), day = Number(m[3] || m[4] || m[7]);
    const time = Date.UTC(year < 100 ? 2000 + year : year, month - 1, day), date = new Date(time);
    // Impossible, future or months-old dates are misreadings, not receipts for that day.
    dates.add(date.getUTCDate() === day && date.getUTCMonth() === month - 1 && time <= received + DAY && time >= received - 60 * DAY ? date.toISOString().slice(0, 10) : null);
  }
  if (!dates.size) return { date: india(received), date_source: 'arrival' };
  const [only] = dates;
  return dates.size === 1 && only ? { date: only, date_source: 'message' } : { date: null, date_source: null };
}

const NAME = "(@?[A-Z0-9][A-Z0-9 &'@._*/-]{1,48}?)";
const END = String.raw`(?=\s*(?:[;,\n(]|\.(?:\s|$|[A-Z])|$|\b(?:on|dt|ref(?:no)?|upi|thru|through|via|using|from|by|avl|bal|not|if|credited|at|to your|succeeded|successful|was|is|has)\b))`;
const OWN = /^(?:(?:your|you|a\/?c|acct|account|card|upi|neft|imps|rtgs)\b|(?:[a-z]+ ){0,3}(?:bank|card|a\/c)\b|\d+$|block\b|\d{1,2}[-/ ]?(?:\d|[a-z]{3}))/i;
function merchantOf(text: string, kind: Receipt['kind']) {
  if (/\b(?:withdrawn|wdl|withdrawal|ATM)\b/i.test(text) && kind === 'spent') return 'ATM';
  const lead = kind === 'spent' ? ['at', 'trf to', 'to', 'towards', 'for', 'on'] : ['from', 'by', 'at'];
  const names = lead.map(word => String.raw`\b${word}\s+${NAME}${END}`);
  // ICICI: "debited for Rs 598.10 on 02-Dec-26; Dominos Pizza credited."
  if (kind === 'spent') names.unshift(String.raw`;\s*${NAME}\s+credited\b`);
  names.push(String.raw`\b(?:VPA|Info:)\s*${NAME}${END}`);
  // Axis puts the merchant alone on the line after the date.
  if (kind === 'spent') names.push(String.raw`\bIST\s*\n\s*${NAME}\s*(?=\n)`);
  for (const pattern of names) for (const m of text.matchAll(new RegExp(pattern, 'ig'))) {
    const name = m[1].trim().replace(/^@?(?:VPA |UPI_)/i, '').replace(/[.\-\s]+$/, '');
    if (name.length > 1 && !OWN.test(name) && !/^(?:rs|inr|usd)\b/i.test(name)) return name;
  }
  return null;
}

const BANKS: [string, RegExp][] = [['HDFC', /\bhdfc/i], ['ICICI', /\bicici/i], ['SBI', /\b(?:sbi|state bank of india)/i], ['Axis', /\baxis\b/i], ['Kotak', /\bkotak/i], ['PNB', /\b(?:pnb|punjab national)/i],
  ['Bank of Baroda', /\b(?:bob|bank of baroda)/i], ['Canara', /\bcanara/i], ['Union Bank', /\bunion bank/i], ['IDFC First', /\bidfc/i], ['IndusInd', /\bindusind/i], ['Yes Bank', /\byes ?bank/i], ['Federal', /\bfederal ?bank/i],
  ['RBL', /\brbl/i], ['AU', /\bau (?:small|bank)/i], ['HSBC', /\bhsbc/i], ['Standard Chartered', /\b(?:standard chartered|scb)\b/i], ['American Express', /\b(?:amex|american ?express)/i], ['OneCard', /\bonecard/i]];
// The first bank named is the owner's. A UPI address such as shop@okhdfcbank names the other side's bank, so it is skipped.
export const bankOf = (text: string) => BANKS.map(([name, words]) => ({ name, at: text.search(words) })).filter(b => b.at >= 0).sort((a, b) => a.at - b.at)[0]?.name ?? null;
function methodOf(text: string, kind: Receipt['kind']): Method {
  if (kind === 'transfer') return 'bank account';
  if (/\b(?:withdrawn|wdl|withdrawal|ATM)\b/i.test(text)) return 'cash machine';
  if (/\bcredit card\b/i.test(text)) return 'credit card';
  if (/\bdebit card\b/i.test(text)) return 'debit card';
  if (/\bcard\b/i.test(text)) return 'card';
  if (/\bwallet\b/i.test(text)) return 'wallet';
  if (/\b(?:upi|vpa)\b|@[a-z]/i.test(text)) return 'UPI';
  if (/\b(?:neft|imps|rtgs)\b/i.test(text)) return 'bank transfer';
  if (/\b(?:autopay|auto[- ]?debit(?:ed)?|ach|nach|mandate|standing instruction)\b/i.test(text)) return 'autopay';
  return 'bank account';
}

export function parseReceipt(message: string, received: number, sender = ''): Receipt | Ignored {
  const text = withoutUrls(message.normalize('NFKC')).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  const body = text.replace(CODE_ADVICE, ' ');
  // Checked first: a message that delivers a code belongs to the ten-minute inbox and must never be stored as a receipt.
  if (CODE.test(body)) return { status: 'ignored', reason: 'login_code' };
  if (UNFINISHED.test(body)) return { status: 'ignored', reason: 'not_completed' };
  const offer = body.search(OFFER), firstMoney = body.search(MONEY);
  if (offer >= 0 && (firstMoney < 0 || offer < firstMoney)) return { status: 'ignored', reason: 'not_a_receipt' };
  const kind = CARD_BILL.test(body) ? 'transfer' : BACK.test(body) ? 'refund' : OUT.test(body) ? 'spent' : IN.test(body) ? 'received' : null;
  const hasMoney = firstMoney >= 0 || /\b(?:debited|credited) by \d/i.test(body);
  const isBank = /\b(?:a\/?c|acct|account|card|upi|bank|neft|imps|wallet)\b/i.test(body);
  if (!kind || !hasMoney || !isBank) return { status: 'ignored', reason: 'not_a_receipt' };
  const money = amountOf(body), merchant = kind === 'transfer' ? null : merchantOf(body, kind), when = dateOf(body, received);
  const category = merchant ? CATEGORIES.find(([, names]) => names.test(merchant))?.[0] ?? null : null;
  const last4 = body.match(/\b(?:a\/?c|acct|account|card)\b(?:\s*(?:no\.?|number|ending|with|in))*\s*[*xX]*\s*(\d{4})(?!\d)/i)?.[1] ?? null;
  const needs: Need[] = [];
  if (!money) needs.push('amount');
  if (!merchant && kind !== 'transfer') needs.push('merchant');
  if (!when.date) needs.push('date');
  if (!category && kind !== 'received' && kind !== 'transfer') needs.push('category');
  return { status: needs.length ? 'unsure' : 'read', kind, amount: money?.amount ?? null, currency: money?.currency ?? null, merchant, ...when, last4, bank: bankOf(body.replace(/\S+@\S+/g, ' ')) ?? bankOf(sender), method: methodOf(body, kind), category, needs };
}

// Bank emails carry footers full of other shops, cards and advice, so only the payment itself is read.
// Each row is one bank wording: what kind it is, and where the amount, shop and account are. An unlisted wording falls back to its one sentence about money.
const SUM = String.raw`(?<sum>(?:INR|Rs\.?|₹|USD|EUR|GBP|AED|SGD)\s*[\d,]+(?:\.\d+)?)`, ACCOUNT = String.raw`(?<account>[*xX\d]+(?: [*xX\d]{4})*)`, SHOP = '(?<shop>.{2,60}?)';
const MAILS: [Receipt['kind'], Method, string][] = [
  // ICICI
  ['spent', 'credit card', String.raw`credit card ${ACCOUNT} has been used for a transaction of ${SUM} on (?<when>.{6,30}?)\. Info: ${SHOP}\.?(?= (?:The|Your|If|In case|Available)\b|$)`],
  ['transfer', 'bank account', String.raw`received (?:a |your )?payment of ${SUM} (?:on|towards|for) your .{0,40}?credit card(?: account)?(?: ${ACCOUNT})?`],
  ['spent', 'autopay', String.raw`successfully processed your payment of ${SUM} towards ${SHOP}(?=\.? (?:on|from|through|via|using|by|as per|The|Your|If|for)\b|\.(?: |$)|,)(?:.{0,200}?credit card (?:ending (?:in |with )?)?${ACCOUNT})?`],
  // HDFC
  ['spent', 'credit card', String.raw`${SUM} (?:has been|is|was) debited from your .{0,30}?credit card \(?ending (?:in |with )?${ACCOUNT}\)?,? (?:towards|at|paid to|to)(?: VPA)? ${SHOP}(?=,? on \d| Date\b|\.(?: |$)|$)`],
  ['spent', 'UPI', String.raw`${SUM} (?:has been|is|was) debited from (?:your )?(?:account|a/c)(?: ending)? ${ACCOUNT} to (?:VPA )?${SHOP}(?= on \d|\.(?: |$)|$)`],
  ['refund', 'card', String.raw`(?:transaction )?reversal of ${SUM} has been initiated(?:.{0,80}?ending (?:in |with )?${ACCOUNT})?.{0,300}?From Merchant ?: ?${SHOP}(?= Date\b)`],
  // IDFC First: a debit email names no shop.
  ['transfer', 'bank account', String.raw`Payment of ${SUM} (?:was|has been) received on your .{0,40}?credit card(?: (?:ending (?:in |with )?)?${ACCOUNT})?`],
  ['spent', 'bank transfer', String.raw`Your beneficiary ${SHOP} has received ${SUM}`],
  ['spent', 'bank account', String.raw`Your A/C ${ACCOUNT} has been debited (?:by|with|for) ${SUM} on (?<when>[^ ]+)(?:.{0,80}? paid to ${SHOP}(?=\.(?: |$)))?`],
  ['received', 'bank account', String.raw`Your A/C ${ACCOUNT} has been credited (?:by|with|for) ${SUM} on (?<when>[^ ]+)(?:.{0,80}?received from ${SHOP}(?=\.(?: |$)|,| on\b| via\b| New\b))?`],
  // Axis and Federal use labels.
  ['spent', 'credit card', String.raw`Transaction Amount ?(?:\(INR\))? ?: ?${SUM} Merchant Name ?: ?${SHOP}(?: AutoPay ID ?:? ?\S+)? (?:Axis Bank )?(?:Credit )?Card(?: No\.?| number)? ?:? ?${ACCOUNT} (?:Date|Available|Max)`],
  ['spent', 'credit card', String.raw`Transaction Amount ?(?:\(INR\))? ?: ?${SUM} Merchant Name ?: ?${SHOP}(?= (?:AutoPay|Axis Bank|Card|Credit|Date|Transaction|Available|Total|If)\b|$)`],
  ['spent', 'credit card', String.raw`your (?:payment|transaction) on .{6,300}?Credit Card ending (?:in |with )?${ACCOUNT}.{0,60}?Amount ?:? ?${SUM} Merchant ?:? ?${SHOP}(?= (?:Date|Transaction|Card|If|For|Thank|Status|Reference|Category|Location|Type|You|Not you|This)\b|\.(?: |$)|$)`],
];
const DELIVERS_CODE = new RegExp(`${CODE.source}[^.]{0,40}\\b\\d{4,8}\\b|\\b\\d{4,8}\\b[^.]{0,40}${CODE.source}`, 'i');

// An email from a shop, not a bank: an order, bill, booking or refund. It adds no payment; it explains one of the same amount.
export type Clue = { sender: string; subject: string; about: 'refund' | 'order'; sums: { amount: string; currency: string }[] };
const REFUND = /\b(?:refund(?:s|ed)?|revers(?:ed|al)|cancell?(?:ed|ation)|returned)\b/i, ORDER = /\b(?:orders?|ordered|invoice|receipt|bill|booking|booked|tickets?|trip|ride|purchased?|payment|paid|subscription|renew(?:ed|al)|statement of charges)\b/i;
const CHARGED = /\b(?:order (?:total|id|no|number)|(?:amount|total) paid|grand total|total amount|invoice (?:no|number|value)|amount charged)\b/i;
/** True for a sender that is a shop or service. Anything that may be a bank is read as a bank. */
export const fromShop = (sender: string) => /@/.test(sender) && !bankOf(sender) && !/@[^\s>]*(?:bank|card)/i.test(sender);
export function parseClue(message: string, sender: string): Clue | null {
  const lines = withoutUrls(message.normalize('NFKC')).replace(/\r\n?/g, '\n').trim().split('\n');
  const clean = (text: string) => text.replace(/[\p{C}\s]+/gu, ' ').trim(), subject = clean(lines[0]), flat = clean(lines.slice(1).join(' '));
  // A login code must never be kept, in the subject or anywhere else.
  if (CODE.test(subject) || DELIVERS_CODE.test(`${subject}. ${flat}`.replace(CODE_ADVICE, ' '))) return null;
  const about = REFUND.test(subject) ? 'refund' : ORDER.test(subject) || CHARGED.test(flat) ? 'order' : null;
  if (!about) return null;
  const sums = new Map<string, Clue['sums'][0]>();
  for (const m of `${subject} ${flat}`.matchAll(MONEY)) {
    const sum = amountOf(m[0]);
    if (sum && sums.size < 30) sums.set(sum.currency + sum.amount, sum);
  }
  const name = clean(sender.replace(/<[^>]*>/, '').replace(/"/g, '')) || sender.match(/@([\w.-]+)/)?.[1] || '';
  return sums.size && name ? { sender: name.slice(0, 60), subject: subject.slice(0, 140), about, sums: [...sums.values()] } : null;
}

// `message` is the subject on the first line, then the body as text.
export function parseMail(message: string, received: number, sender = ''): Receipt | Ignored {
  const lines = withoutUrls(message.normalize('NFKC')).replace(/\r\n?/g, '\n').trim().split('\n'), subject = lines[0];
  const flat = lines.slice(lines.length > 1 ? 1 : 0).join(' ').replace(/[\s\u200b-\u200f\u034f\ufeff]+/g, ' ').trim();
  if (DELIVERS_CODE.test(`${subject}. ${flat}`.replace(CODE_ADVICE, ' '))) return { status: 'ignored', reason: 'login_code' };
  if (UNFINISHED.test(subject)) return { status: 'ignored', reason: 'not_completed' };
  const bank = bankOf(sender);
  for (const [kind, method, wording] of MAILS) {
    const found = flat.match(new RegExp(wording, 'i'));
    if (!found) continue;
    if (UNFINISHED.test(found[0])) return { status: 'ignored', reason: 'not_completed' };
    const { sum, shop = '', account = '', when = '' } = found.groups!, money = amountOf(sum);
    const name = shop.replace(/^(?:UPI|POS|ECOM|IMPS)[-/ *]+(?:\d+[-/ *]*)?/i, '').replace(/^VPA /i, '').replace(/[.,\-\s]+$/, '').trim();
    const merchant = kind === 'transfer' || name.length < 2 || /^\d+$/.test(name) ? null : name;
    const category = merchant ? CATEGORIES.find(([, names]) => names.test(merchant))?.[0] ?? null : null;
    // Nearly every bank email is sent within minutes, so an unreadable date falls back to its arrival.
    const read = dateOf(when || flat.slice(found.index, found.index! + found[0].length + 60), received), date = read.date ? read : { date: india(received), date_source: 'arrival' as const };
    const needs: Need[] = [];
    if (!money) needs.push('amount');
    if (!merchant && kind !== 'transfer') needs.push('merchant');
    if (!category && kind !== 'received' && kind !== 'transfer') needs.push('category');
    return { status: needs.length ? 'unsure' : 'read', kind, amount: money?.amount ?? null, currency: money?.currency ?? null, merchant, ...date, last4: account.replace(/ /g, '').match(/\d{4}$/)?.[0] ?? null, bank, method, category, needs };
  }
  const sentence = flat.split(/(?<=[\w)]{2}\.)(?<!\b(?:[Nn]o|[Rr]s|[Rr]ef)\.) (?=[A-Z])/).find(part => [...part.matchAll(MONEY)].some(m => !HOLDING.test(part.slice(0, m.index))));
  return sentence ? parseReceipt(sentence.slice(-600), received, sender) : { status: 'ignored', reason: 'not_a_receipt' };
}
