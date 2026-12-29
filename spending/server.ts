import {createSpending} from './app';
import {connectChatGPT} from './chatgpt';
import {createReader} from './reader';
import {createSpendingStore} from './store';
import page from './page.html' with {type: 'text'};

const url = Bun.env.SPENDING_DATABASE_URL;
if (!url) throw Error('SPENDING_DATABASE_URL is missing');
const owner = Bun.env.SPENDING_OWNER_TOKEN || '', address = Bun.env.SPENDING_PUBLIC_URL, hosts = Bun.env.SPENDING_CALLBACK_HOSTS;
const chatgpt = address ? await connectChatGPT(url, address, owner, { hosts: hosts ? hosts.split(',').map(host => host.trim()).filter(Boolean) : undefined }) : undefined;
if (chatgpt) setInterval(chatgpt.run, 5000);
// Optional. Without a key, only the fixed rules read messages.
const key = Bun.env.SPENDING_AI_OPENAI_KEY, read = key ? createReader({ key, openrouterKey: Bun.env.SPENDING_AI_OPENROUTER_KEY }) : undefined;
const app = createSpending(await createSpendingStore(url), { ingest: Bun.env.SPENDING_INGEST_TOKEN || '', owner,
  agents: JSON.parse(Bun.env.SPENDING_AGENT_TOKENS || '{}') }, page as unknown as string, Number(Bun.env.SPENDING_RETENTION_DAYS || 90), Date.now, chatgpt, read);
// Room for a whole bank email. The app sets the real limits, and small ones for everything but messages.
Bun.serve({ port: Number(Bun.env.PORT || 8788), maxRequestBodySize: 131_072, fetch: app, error: () => Response.json({ error: 'internal_error' }, { status: 500 }) });
