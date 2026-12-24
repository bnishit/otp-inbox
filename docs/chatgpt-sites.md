# Host the inbox on ChatGPT Sites

The whole inbox runs as a private ChatGPT Site with its own small database. No Railway account or server is needed. You need ChatGPT Plus, Pro, Business or Enterprise with Sites enabled. See OpenAI's [current hosting cost](https://learn.chatgpt.com/docs/sites/usage-and-cost).

**Status:** tested with synthetic codes in the Workers runtime with a D1 database and a stand-in for the private sign-in gate, including the real Chrome helper. Not yet tested on a published Site or with a real phone.

| Works on a Site | Needs another host |
| --- | --- |
| iPhone and Android texts, Gmail minute polling, Chrome helper, every agent, ChatGPT tools | Gmail push (Google cannot send the Site key), durable history, AI extraction, server tracing |

Use a personal ChatGPT account where you can: in a workspace, admins can open the Site too.

## Set up

1. From the clone, create your keys and build the Site. The build contains no keys.

   ```sh
   bun install --frozen-lockfile
   python3 scripts/setup.py --url http://127.0.0.1:8787 --mailbox personal=you@example.com
   python3 scripts/build_sites.py
   ```

2. In the ChatGPT desktop app or Codex with Sites access, give this brief:

   > Publish the built Worker in `.local/sites` as a new Site named OTP Inbox. Use `server/index.js` unchanged and `.openai/hosting.json`, with a D1 database bound as `DB`. Keep access to only me; never make it public. Do not read `.local/settings.json` or `.local/server.env`, and do not put secrets in source or chat. Tell me the Site's address.

3. In ChatGPT, open **Sites → your site → More actions → Settings**. Add these as secrets, copying each value from `.local/server.env`: `OTP_INGEST_TOKEN`, `OTP_CLIENT_TOKENS`, `OTP_EMAIL_SOURCES`, `OTP_STORAGE_KEY`, and `OTP_LOGIN_LINK_RULES` if present. Add `OTP_OWNER_EMAIL` with the email you use for ChatGPT.
4. Ask ChatGPT: “Generate a Sign in with ChatGPT bypass token for this site.” This **Site key** lets your phone and helper through the private gate; each still needs its own inbox key. Copy it, then save it without printing it (on Windows or Linux, replace `pbpaste`):

   ```sh
   pbpaste | python3 scripts/setup.py --url https://YOUR-SITE-ADDRESS --site-token-stdin
   python3 scripts/smoke.py
   ```

   Done when the smoke check prints PASS.
5. Continue with [iPhone](iphone.md) or [Android](android.md), [Gmail polling](gmail-polling.md), the [Chrome helper](browser-helper.md#install-or-update) and [agents](agents.md). Generated files already include the Site key. For ChatGPT itself, connect the Site's own private plugin; it signs you in as the owner and needs no key.

## Keys and storage

- Every request passes two checks: the Site key in `OAI-Sites-Authorization`, then the client's own key in `Authorization`.
- Making a new Site key replaces the old one, which can work for up to five more minutes. Repeat step 4, then regenerate the iPhone Shortcut, repaste the Gmail collector and reconnect the Chrome helper.
- Messages are encrypted before they reach the database with `OTP_STORAGE_KEY`, which is kept outside it. Expired messages are never returned. They are deleted on the next inbox request, so an unused Site can hold encrypted leftovers for longer.
- Never deploy this Worker outside Sites. It trusts the owner identity that Sites adds to each request.
- To stop, delete the Site and disable the phone automation and Gmail trigger.

## Keep your inbox elsewhere, use Sites only for ChatGPT

If your inbox runs on Railway or another host, build with `python3 scripts/build_sites.py --tools-only` and publish it the same way, without a database. Set only `OTP_BRIDGE_URL` (your inbox address), `OTP_OWNER_EMAIL` and `OTP_AGENT_TOKEN` (the `dot` reader key).

OpenAI's guides: [private Site keys and storage](https://learn.chatgpt.com/docs/sites/data-and-connections), [Site settings](https://learn.chatgpt.com/docs/sites/managing-a-site), [sharing](https://learn.chatgpt.com/docs/sites/publishing-and-sharing).
