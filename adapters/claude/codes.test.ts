import {test, expect} from 'bun:test';
import {recentCodes, type Code} from './codes';

const now = Date.now();
const mail = (id: string, extra: any = {}) => ({id, internalDate: String(now - 60_000), labelIds: ['INBOX'], sender: 'login@contoso.example', toRecipients: ['owner@example.test'], addressDisplayNames: [{displayName: 'Contoso', emailAddress: 'login@contoso.example'}], viewUrl: 'https://mail.google.com/mail/#all/' + id, ...extra});
function gmail(messages: any[], bodies: Record<string, string>) {
  const calls: string[] = [];
  return {calls, call: async (tool: string, input: any) => { calls.push(tool); return tool === 'search_threads' ? {threads: messages.map(message => ({messages: [message]}))} : {subject: 'Your Contoso code', plaintextBody: bodies[input.messageId]}; }};
}
test('shows a fresh code with its account and reads each email once', async () => {
  const {call, calls} = gmail([mail('a')], {a: 'Your verification code is 246810'}), known = new Map<string, Code | null>();
  const [item] = await recentCodes(call, known, now);
  expect(item).toMatchObject({service: 'Contoso', account: 'owner@example.test', code: '246810'});
  await recentCodes(call, known, now);
  expect(calls.filter(tool => tool === 'get_message')).toHaveLength(1);
});
test('ignores old, sent and codeless mail, and forgets a code that expired', async () => {
  const {call} = gmail([mail('old', {internalDate: String(now - 11 * 60_000)}), mail('sent', {labelIds: ['SENT']}), mail('none'), mail('short')], {none: 'Welcome aboard', short: 'Your verification code is 246810. Valid for 2 minutes'}), known = new Map<string, Code | null>();
  expect((await recentCodes(call, known, now)).map(item => item.id)).toEqual(['short']);
  expect(await recentCodes(call, known, now + 90_000)).toEqual([]);
});
test('never guesses between two codes and only links to Gmail', async () => {
  const {call} = gmail([mail('two', {viewUrl: 'javascript:alert(1)'})], {two: 'Your verification code is 246810 or 135790'});
  const [item] = await recentCodes(call, new Map(), now);
  expect(item.code).toBeNull(); expect(item.url).toBeNull();
});
test('an empty mailbox answer is an empty list', async () => expect(await recentCodes(async () => ({}), new Map(), now)).toEqual([]));
