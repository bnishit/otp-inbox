# OTP Inbox

**Your phone gets the code. Your browser or agent takes the next step.**

A self-hosted bridge from SMS and Gmail to desktop login fields, approved sign-in links and trusted agents. Connect once. New arrivals appear without opening a watch; matching login codes can fill while you stay on the selected page. Your connection and saved choices survive Chrome restarts.

[Project page](https://nishitbhatt.com/otp-inbox/) · [Chrome helper](docs/browser-helper.md) · [Start setup](docs/deploy.md) · [Agent connections](docs/agents.md) · [Security](SECURITY.md)

The browser and SMS observation pilot is included in `main` ([merged PR #5](https://github.com/bnishit/otp-inbox/pull/5)). Each person runs their own inbox and capture setup; the public page is not a hosted inbox or Chrome Web Store listing.

| What you want | What this build does | Boundary |
| --- | --- | --- |
| Stop moving codes from phone to desktop | iPhone SMS and Gmail feed one short-lived inbox; arrivals appear with the helper closed | Phone triggers can miss messages; Android remains a recipe awaiting device testing |
| Fill the login without another click | One optional HTTPS website grant enables matching login autofill; saved connection survives restarts | Selected tab, clear empty fields and one fresh matched code; site exceptions available |
| Follow an email sign-in link | Show an approved link for an explicit open action | Exact sender/destination rules; never automatically open arbitrary SMS URLs |
| Choose payment behavior | Owner can separately save manual, fill, or fill-and-submit | Off by default; filling alone may authorize a charge on some pages; no transfer/withdrawal automation |
| Let an agent finish a login | List → wait → matched claim through MCP or REST | Every reader can access the deployment; OTP retrieval is not payment authorization |
| Read varied SMS/email codes with AI | Optional Decisions selection chooses a literal candidate; guarded repair learns only from synthetic regressions | Off by default; requires actual API evaluation before activation; action permissions stay separate |

A separate [spending inbox](docs/spending.md) for bank messages is built but tested only on made-up data.

No hosted account or permanent code database. The core bridge needs no AI key; optional [AI extraction and repair](docs/sms-observation.md) needs your OpenAI key and API usage. MIT licensed.

## Evidence and direction

The maintainer's running pilot has an observed Blinkit automatic SMS login and an owner-reported successful Amazon purchase OTP test. The Amazon report is user confirmation, not an independently captured fill-and-submit trace. Local regression coverage is the Bun test suite, with separate synthetic browser checks. Native OS banner delivery still needs a coordinated live check. This does not prove every website, bank, phone or client works.

A 60-message synthetic [benchmark](benchmarks/README.md) scored the existing parser 48/60 and a single AI Responses call 59/60 exact code-or-null results. It is one hand-written set, not live accuracy. The Decisions extraction and guarded-repair implementation is under validation; it is not activated on the maintainer instance. The earlier production pilot remains SMS observation only. Receipt categories, transaction lookups and named message automations are the [next product direction](docs/product-direction.md), not shipped actions.

## Why it exists

An agent reaches a login screen, then stops to ask you to open your phone and paste a code. This tool gives it a narrow, reusable retrieval path. Codes arrive even when no agent is waiting. Access to a code still does not authorize payments, security changes or forwarding it to another person.

## Let Codex or Claude Code set it up

Copy this whole prompt into Codex or Claude Code on your computer. The agent should do the computer-side work and guide you through the phone taps. Google sign-in, consent, hosting access or paid services may still need your action; the prompt does not bypass those steps.

```text
Set up OTP Inbox end to end for me from https://github.com/bnishit/otp-inbox.
Do the work, not just explain the steps. I will handle the phone taps.

1. Clone the main branch, or update my existing checkout safely.
   Read README.md, SECURITY.md,
   docs/deploy.md and the relevant capture/agent guides before making changes.
   Reuse existing deployment/config when present; preserve keys and unrelated
   settings. Never use the maintainer's inbox, accounts or credentials.

2. Ask in one short batch only what you cannot discover: iPhone or Android,
   which Gmail accounts I want connected, which agents I use, and where
   to host: ChatGPT Sites (needs a paid ChatGPT plan), Railway or Docker, or a
   Claude artifact (email codes only, no SMS). Explain that connected reader agents can retrieve any
   captured code in this deployment. Confirm the accounts/access I want before
   granting it. Do not buy services or accept new legal terms on my behalf.

3. Check prerequisites, run bun install, generate private config with
   scripts/setup.py, run the tests and synthetic smoke check, then follow the
   guide for the host I chose, using my own account. Update the generated config to the public
   URL without rotating keys. Keep all secrets in ignored private files and
   runtime settings; never print them, paste them in chat or commit them.

4. For iPhone, generate and sign/import my private Shortcut on the Mac when
   available. Then give me the exact remaining Message-automation phone taps,
   one screen at a time. Mac sync does not create the iPhone trigger. For
   Android, prepare the Tasker payload and guide me through the profile,
   permissions and HTTP action. Follow the documented capture limits; don't
   claim an unconditional all-SMS trigger or a tested Android flow without proof.

5. For every Gmail account I select, install its account-bound minute collector
   using available browser/tools. Then set up my own Google Cloud project,
   OAuth consent and authenticated Pub/Sub push as described in the push guide.
   Keep polling active as backup and watch-renewal driver. Let me complete
   required sign-in/consent screens. Use read-only Gmail access only. Explain
   Testing-token expiry; don't call Production publishing Google verification.

6. Register the MCP adapter in my selected installed clients, including Codex
   and Claude Code when requested, with separate reader keys. Add the standing
   rule from examples/agent-instructions.md to the right existing instruction
   files, preserving other rules. For Dot, follow the owner-private Sites route
   if available. For Instinct/Muse, follow their documented secure integration
   recipe; don't invent native support or remove authentication to connect.

7. Install the unpacked Chrome helper when I want desktop filling. Guide me
   through Load unpacked, then connect it with my public URL and the browser
   reader key, copied to my clipboard without printing it. Reuse an existing
   saved connection; explain the optional website permission and site opt-outs.
   Payment behavior defaults off: I choose it separately. AI extraction is also
   off unless I opt in to sending captured SMS/email text to OpenAI. Follow the browser and
   SMS-observation guides; never assume universal site coverage.

8. Verify capture -> metadata lookup -> matching claim without printing codes.
   Check each mailbox's real health and distinguish push capture from polling.
   Use synthetic tests first; don't send emails/SMS or start third-party logins
   without my instruction. Guide me through a real phone/locked-screen test.
   For an authorized login, match service, request time and exact account/channel
   before claim; never blindly take the newest code. Save the standing retrieval
   rule, never codes. OTP access does not authorize payments, security changes
   or forwarding codes to people. Respect each client's approval rules.

Keep going through all work you can do. Ask me only for missing decisions,
phone taps or required access/consent. If a tool or account blocks a step,
finish independent work, then give me the exact remaining action. End with
what is working, what was actually tested, what remains, and how to revoke it.
```

Already cloned it? Ask your agent to “set up OTP Inbox for me”; [AGENTS.md](AGENTS.md) gives it the order and the check for each part. Prefer manual setup? Follow that same table, starting below.

## Start here

Requires Bun, Python 3.10+ and Git.

```sh
git clone https://github.com/bnishit/otp-inbox.git
cd otp-inbox
bun install --frozen-lockfile
python3 scripts/setup.py --url http://127.0.0.1:8787 \
  --mailbox personal=you@example.com
bun --env-file=.local/server.env run server.ts
# In another terminal:
python3 scripts/smoke.py
```

Setup generates private random keys and account-bound config under ignored `.local/`. It never prints credentials. The smoke test uses one synthetic entry and never prints its code. For phone/cloud use, [pick a host](docs/deploy.md#3-host-with-https) (ChatGPT Sites, Railway, Docker or an email-only Claude artifact) before installing capture. Don't point clients at the maintainer's private server.

## Pick your capture flow

| Source | Setup | Status |
| --- | --- | --- |
| iPhone SMS | [Generated Shortcut + personal Message automation](docs/iphone.md) | Predecessor tested with real SMS; portable generator included |
| Android SMS | [Tasker event + local filter + HTTP POST](docs/android.md) | Documented recipe; physical Android test still needed |
| Gmail, simple | [One-minute private Apps Script collector per account](docs/gmail-polling.md) | Predecessor tested across three accounts; shared parser/tests included |
| Gmail, faster | [Authenticated Google Pub/Sub push + polling backup](docs/gmail-push.md) | Predecessor delivery/expiry tested across three accounts; Google setup required |

The iPhone's broad space trigger covers worded SMS, not every possible text. Email search also has wording/volume limits. No “captures every OTP” guarantee.

## Connect the agents

[Full guide: Codex, Claude Code, ChatGPT Dot, Instinct, Meta Muse, generic MCP and REST](docs/agents.md).

- **Local:** dependency-free Python MCP adapter over stdio, with a separate private config for each client.
- **Remote:** authenticated JSON POST MCP at `/mcp`, or the documented REST operations. Clients must accept bearer authentication; no built-in OAuth server.
- **ChatGPT Dot:** connects through a private [ChatGPT Site](docs/chatgpt-sites.md), which can also host the whole inbox. Not a turnkey OAuth endpoint for arbitrary ChatGPT connectors.
- **Instinct / Muse:** secure connection recipes with limits stated. No claim that their native clients have been tested.

Give your agent the [standing retrieval rule](examples/agent-instructions.md) once, so it uses the inbox for already-authorized login tasks. Platform approvals still apply. It should match service, request time and recipient account before claiming; never blindly take the newest entry.

## What is deliberately small

- Codes live in server memory for at most ten minutes, shortened by recognized validity. On ChatGPT Sites they are encrypted in the Site's database instead; see [storage](docs/chatgpt-sites.md#keys-and-storage). Originals remain in Gmail/Messages. Optional Postgres history keeps receipt and retrieval metadata across restarts, without messages or secrets; see [history](docs/api.md#durable-history).
- Metadata lookup hides codes; claim returns the literal value only after selection. Unclear multiple tokens are held for review.
- One client reserves an entry until expiry; same-client retry can recover a lost response.
- Phone and mailbox keys are write-only; agents have separate reader keys. Every reader can access the whole deployment, not just one account.
- No AI-generated code execution, billing, public signup, multi-tenancy or outbound broadcast. Optional Decisions extraction selects a supplied literal; it does not grant browser-action permissions. The older SMS observation mode does not change inbox decisions. Inbox waiting is long polling; Gmail push is an inbound notification.

## Limits you should know before connecting accounts

**This is a personal prototype, not an audited authentication vault.** Run one replica. A restart resets claims and may reload still-valid Gmail messages. No persistent retry queue. Phone delivery and Gmail push may fail; keep polling as fallback and watch-renewal driver. Gmail read-only permission is broader than the OTP query. HTTPS and trusted agent storage are required. See [SECURITY.md](SECURITY.md) for revocation, retention, provider exposure and abuse limits.

The public repo contains no live endpoint, personalized Shortcut, mailbox identity, OAuth client or deployment credentials. Use your own Google app; Production publishing is not Google verification. Public SaaS distribution would need separate work.

## Develop and verify

```sh
bun test
python3 -m unittest discover -s scripts -p '*_test.py'
python3 scripts/audit.py
```

Bun tests cover extraction, redaction, expiry, account binding, client claims, long polling, signed Gmail notifications, renewal, collectors and remote/Sites adapters. Python tests cover private setup and unsafe configuration. Synthetic tests are separate from predecessor's real iPhone/Gmail/login results; the public fork is not a claim that every device/client has been tested.

```text
server.ts          Bun entry point and settings
bridge.ts          inbox rules: parsing, expiry and claims
store.ts           where entries live; in memory by default
mcp.ts / tools.json remote MCP transport and shared schema
agent.py           local stdio MCP adapter and CLI
email/             Gmail push, shared parsing and polling template
scripts/           private setup, Shortcut generator, consent and checks
adapters/sites/    ChatGPT Sites host, and tools-only ChatGPT proxy
adapters/claude/   email-only Claude artifact
examples/          Android payload and standing agent rule
site/              public landing page; no inbox connection
```

Issues and contributions are welcome. Use invented codes in tests. Never attach real SMS, mailbox bodies, private setup folders or personalized Shortcut exports. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) first.

### Optional server tracing

Set `NATIVE_ANALYTICS_URL` to your own HTTPS Afterspan origin and
`NATIVE_ANALYTICS_WRITE_KEY` to a dedicated OTP project producer key through
server secrets. With either unset, tracing is disabled. No key belongs in the
extension. The built SDK is pinned in `vendor/README.md`.

The server traces the fixed capture, lookup, claim, history, observation and
source-heartbeat routes, including bridge calls made by MCP. It emits timed
request receipts only; it never reads the request or response content for
telemetry. HTTP delivery does not prove a successful login or autofill. The
in-memory delivery queue is best effort across process termination.

The Railway CLI refuses a function whose whole start command reaches 98,304 characters of base64. `bun run build:function` minifies the bundle; CI enforces a 73,700-byte source ceiling, which is 98,268 characters, before deployment. Push the built file with the Railway function CLI and verify the running container, rather than relying on a configuration update alone.
