import {expect, test} from 'bun:test';

// The real server, because its own size limit once refused emails the app accepts.
test('a long bank email gets through the running server', async () => {
  // A port the system says is free. A random one can already be taken, and then the server never starts.
  const spare = Bun.serve({ port: 0, fetch: () => new Response() }), port = spare.port; await spare.stop(true);
  const owner = 'o'.repeat(40), url = `http://127.0.0.1:${port}`;
  const server = Bun.spawn([process.execPath, 'run', import.meta.dir + '/server.ts'], { stdout: 'ignore', stderr: 'pipe', env: { PATH: Bun.env.PATH, PORT: String(port), SPENDING_DATABASE_URL: 'sqlite://:memory:', SPENDING_INGEST_TOKEN: 'i'.repeat(40), SPENDING_OWNER_TOKEN: owner } });
  try {
    for (let i = 0; i < 100 && !await fetch(url + '/health').then(r => r.ok, () => false); i++) {
      if (server.exitCode !== null) throw Error('The server did not start: ' + await new Response(server.stderr).text());
      await Bun.sleep(50);
    }
    const send = (footer: string) => fetch(url + '/v1/import', { method: 'POST', headers: { authorization: 'Bearer ' + owner }, body: JSON.stringify({ source: 'email', sender: 'alerts@bank.test', received_at: new Date().toISOString(), message: 'Alert\nRs.90.00 was debited from your A/c XX1234 to CHAI POINT. ' + footer }) });
    expect(await (await send('Terms ₹ apply. '.repeat(2000))).json()).toMatchObject({ accepted: true });
    expect((await send('x'.repeat(70_000))).status).toBe(413);
  } finally { server.kill(); }
});
