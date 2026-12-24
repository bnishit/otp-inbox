# See email codes in a Claude artifact

A private Claude page that lists login codes from the last ten minutes of your Gmail, with Copy and Show buttons. No server, keys or phone setup.

**It is email only.** An artifact cannot receive a request from your phone, so it cannot take SMS, feed the Chrome helper or serve other agents. For those, use [ChatGPT Sites](chatgpt-sites.md) or [another host](deploy.md#3-host-with-https).

**Status:** tested with synthetic email. The live Gmail connection has not been tested.

1. In Claude, connect Gmail under Settings → Connectors.
2. Build the page: `bun install --frozen-lockfile`, then `python3 scripts/build_claude_page.py`.
3. Ask Claude Code: “Publish `.local/claude/index.html` as a private artifact. Declare the `mcp` capability for the `Gmail` connector with only `search_threads` and `get_message`.”
4. Open it and allow Gmail when asked. It checks every 20 seconds while the page is visible.

The page keeps codes in its own memory only and never writes to Gmail. Each viewer sees their own Gmail, never yours. When an email holds two possible codes, it links to the email instead of guessing. To stop, delete the artifact.
