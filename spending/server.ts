import {createSpending} from './app';
import {createSpendingStore} from './store';
import page from './page.html' with {type: 'text'};

const url = Bun.env.SPENDING_DATABASE_URL;
if (!url) throw Error('SPENDING_DATABASE_URL is missing');
const app = createSpending(await createSpendingStore(url), { ingest: Bun.env.SPENDING_INGEST_TOKEN || '', owner: Bun.env.SPENDING_OWNER_TOKEN || '',
  agents: JSON.parse(Bun.env.SPENDING_AGENT_TOKENS || '{}') }, page as unknown as string, Number(Bun.env.SPENDING_RETENTION_DAYS || 90));
Bun.serve({ port: Number(Bun.env.PORT || 8788), maxRequestBodySize: 16384, fetch: app, error: () => Response.json({ error: 'internal_error' }, { status: 500 }) });
