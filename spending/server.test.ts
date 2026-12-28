import {expect, test} from 'bun:test';

// The real server, because its own size limit once refused emails the app accepts.
test('a long bank email gets through the running server', async () => {
  const port = 20_000 + Math.floor(Math.random() * 20_000), owner = 'o'.repeat(40), url = `http://127.0.0.1:${port}`;
  const server = Bun.spawn([process.execPath, 'run', import.meta.dir + '/server.ts'], { stdout: 'ignore', stderr: 'ignore', env: { PATH: Bun.env.PATH, PORT: String(port), SPENDING_DATABASE_URL: 'sqlite://:memory:', SPENDING_INGEST_TOKEN: 'i'.repeat(40), SPENDING_OWNER_TOKEN: owner } });
  try {
    for (let i = 0; i < 100 && !await fetch(url + '/health').then(r => r.ok, () => false); i++) await Bun.sleep(50);
    const send = (footer: string) => fetch(url + '/v1/import', { method: 'POST', headers: { authorization: 'Bearer ' + owner }, body: JSON.stringify({ source: 'email', sender: 'alerts@bank.test', received_at: new Date().toISOString(), message: 'Alert\nRs.90.00 was debited from your A/c XX1234 to CHAI POINT. ' + footer }) });
    expect(await (await send('Terms ₹ apply. '.repeat(2000))).json()).toMatchObject({ accepted: true });
    expect((await send('x'.repeat(70_000))).status).toBe(413);
  } finally { server.kill(); }
});
