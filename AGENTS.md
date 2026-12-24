# OTP Inbox: agent entry point

**Setting it up for someone?** Run the eight steps in the setup prompt in [README.md](README.md#let-codex-or-claude-code-set-it-up). The parts depend on each other, so work in this order:

| Order | Part | Guide | Done when |
| --- | --- | --- | --- |
| 1 | Server, on this computer | [deploy](docs/deploy.md) | `python3 scripts/smoke.py` prints PASS |
| 2 | Server, on public HTTPS (the phone needs this). Ask which host: ChatGPT Sites, or Railway/Docker | [ChatGPT Sites](docs/chatgpt-sites.md), [others](docs/deploy.md#3-host-with-https) | Smoke check prints PASS against the public URL |
| 3 | iPhone or Android texts | [iPhone](docs/iphone.md), [Android](docs/android.md) | A real text shows up in `otp_list_recent` |
| 4 | Gmail (optional) | [polling](docs/gmail-polling.md), then [push](docs/gmail-push.md) | That mailbox shows `status: ok` under `sources` |
| 5 | Chrome helper | [browser helper](docs/browser-helper.md#install-or-update) | The popup shows the inbox instead of "Connect your bridge" |
| 6 | Agent tools (MCP) | [agents](docs/agents.md) | The client lists metadata without claiming a code |

Only want email codes on a page, with no server? Skip the table and use the [Claude artifact](docs/claude-artifact.md).

The person must do the phone taps, sign-ins, consent screens and Chrome's **Load unpacked** click. Give them one step at a time. `.local/` holds their keys: pass keys by file or clipboard, never through chat, logs or Git.

**Changing the code?** Read [CONTRIBUTING.md](CONTRIBUTING.md).
