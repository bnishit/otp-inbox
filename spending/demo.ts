// A throwaway copy of the spending inbox with made-up payments, kept in memory. Run: bun run spending/demo.ts
import {createSpending} from './app';
import {createSpendingStore} from './store';
import page from './page.html' with {type: 'text'};

const DAY = 86_400_000, key = () => crypto.randomUUID() + crypto.randomUUID();
const keys = { ingest: key(), owner: key(), agents: { demo: key() } };
let clock = Date.now();
const app = createSpending(await createSpendingStore('sqlite://:memory:'), keys, page as unknown as string, 90, () => clock);
const texts: [number, string][] = [[2, 'Rs.2,140.00 debited from HDFC Bank a/c XX1234 at BIGBASKET.'], [3, 'Rs.386 spent on ICICI Credit Card XX1111 at SWIGGY.'], [5, 'Rs.1,100 paid to AIRTEL from HDFC Bank a/c XX1234.'], [6, 'Rs.899 spent on ICICI Credit Card XX1111 at MYNTRA.'],
  [8, 'Sent Rs.650.00 from HDFC Bank a/c XX1234 to RAMESH KUMAR.'], [9, 'Rs.742 spent on ICICI Credit Card XX1111 at ZOMATO.'], [11, 'INR 2,300.50 spent on ICICI Credit Card XX1111 at IRCTC.'], [12, 'Rs.649 spent on ICICI Credit Card XX1111 at NETFLIX.'],
  [14, 'Rs.18,000 debited from HDFC Bank a/c XX1234 to EXAMPLE HOMES.'], [15, 'Rs.450 debited from HDFC Bank a/c XX1234.'], [16, 'Refund of Rs.899.00 from MYNTRA credited to your card XX1111.'], [18, 'Rs.1,620.00 debited from HDFC Bank a/c XX1234 at BIGBASKET.'],
  [20, 'Rs 8,200 debited from HDFC Bank a/c XX1234 towards Credit Card payment.'], [21, 'USD 20.00 (Rs 1,700.00) spent on ICICI Credit Card XX1111 at EXAMPLE SHOP.'], [22, 'Rs.310 spent on ICICI Credit Card XX1111 at UBER INDIA.']];
const actual = clock, month = new Date(actual + 5.5 * 3_600_000).toISOString().slice(0, 7), first = Date.parse(month + '-01T12:00:00+05:30');
const before = Date.parse(new Date(first - 20 * DAY).toISOString().slice(0, 7) + '-01T12:00:00+05:30');
for (const start of [before, first]) for (const [index, [day, message]] of texts.entries()) {
  if (start === before && [0, 4, 9, 13].includes(index)) continue;
  clock = start + (day - 1) * DAY;
  if (clock > actual) continue;
  await app(new Request('http://demo/v1/message', { method: 'POST', headers: { authorization: 'Bearer ' + keys.ingest }, body: JSON.stringify({ message, received_at: new Date(clock).toISOString() }) }));
}
// A shop email with the same amount as a nameless payment, to show how evidence looks.
const mailed = Math.min(actual, first + 14 * DAY);
await app(new Request('http://demo/v1/import', { method: 'POST', headers: { authorization: 'Bearer ' + keys.owner }, body: JSON.stringify({ source: 'email', sender: 'Example Store <orders@store.example>', message: 'Your order is confirmed\nOrder total Rs. 450.00', received_at: new Date(mailed).toISOString() }) }));
clock = actual; setInterval(() => { clock = Date.now(); }, 1000).unref();
const server = Bun.serve({ hostname: '127.0.0.1', port: Number(Bun.env.PORT || 8788), fetch: app });
console.log(`Made-up spending at http://127.0.0.1:${server.port}\nDashboard key for this run: ${keys.owner}\nAgent key for this run: ${keys.agents.demo}`);
