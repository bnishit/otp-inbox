# Spending inbox

**Status: new.** It runs on one private server and has been tried with ChatGPT. Reading is tested on made-up messages; expect some bank wordings to need a new rule.

It turns bank messages into a list of payments and shows them on a dashboard. An agent sorts them, and asks you only about the ones it can't work out.

## Try it with made-up payments

```sh
bun run spending/demo.ts
```

Open the address it prints and enter the dashboard key for that run. Nothing is saved when you stop it.

## How it stays apart from login codes

It is a second service with its own address, database tables and keys. It never loads the login-code store, and the two sets of keys don't open each other's service.

| Key | Can do |
| --- | --- |
| Capture | Add a bank message. Cannot read anything |
| Agent, one for each | Use the five tools below. Cannot export or delete |
| Dashboard | See, correct, export and delete payments |

A message carrying a login or payment code is refused. Message text is never stored: only the amount, merchant, date, last four digits, category, your label and note, and a hash used to notice repeats. For an order or refund email it keeps the sender, subject and amounts. Payments are deleted 90 days after they arrive; change `SPENDING_RETENTION_DAYS` to keep them for longer or shorter.

**What AI providers see.** Reading messages uses fixed rules, with no AI, unless you turn on [AI reading](#ai-reading). When an agent such as ChatGPT answers a question about spending, its provider receives the amounts, merchants, dates, categories, labels, notes, account names (bank, type and last four digits) and matching email subjects the agent looked up.

## Agent tools

Remote MCP at `/mcp`, as authenticated JSON POST like the [login-code tools](api.md).

| Tool | What it does |
| --- | --- |
| `spending_summary` | One month's totals by category, account, payment method and merchant, the month before up to the same day, and tips |
| `spending_list` | Payments, filtered by day, category, merchant, account or method, or only what arrived since the last check |
| `spending_questions` | Payments not explained yet, each with evidence |
| `spending_answer` | Explains one of them, from your words or from what the agent worked out |
| `spending_correct` | Changes a saved category, name, note or kind when you say it is wrong |

### How a payment gets explained

1. **Fixed rules** read the bank message, with [AI reading](#ai-reading) for what they can't, if you turned it on. If the bank's text and email both arrive, each fills in what the other leaves out. A new unclear payment waits a minute before the agent hears of it, so both can arrive.
2. **What you taught it** comes next: a merchant you have sorted before needs no question.
3. **The agent works it out** from the merchant name and the evidence: other payments of the same amount or to the same name, and shop emails naming the same amount within 14 days. It saves a category marked as its own choice, shown as “by your agent” on the dashboard. It can't decide that money was not spending, or fill in an amount.
4. **It asks you**, only if that is not enough. Answer in your own words, such as “refund for the laptop we cancelled”. A note alone is enough; you never have to pick a category.

`transfer` means not spending or income. You can't turn money that went out into a refund, because that would reduce your spending twice: say it was not spending, or keep it and add a note.

An answer fills a gap; it can't overwrite an amount or date the bank stated. The first answer closes the question on the dashboard and for every agent. A category you give for a merchant is used for its other waiting payments and its next ones, unless you say it was only for that payment, and it replaces what the agent chose. “Not spending” is remembered only if you say it always applies. It is remembered after the payments themselves are deleted; **Delete everything** forgets it. You can correct any category on the dashboard.

ChatGPT needs a sign-in instead of a key, and can be told when a payment arrives. See [Connect ChatGPT](chatgpt-spending.md).

## How messages are read

`spending/receipts.ts` returns the kind (`spent`, `received`, `refund` or `transfer`), amount, currency, merchant, date and a suggested category.

- Anything the message does not state clearly is asked about, never guessed. With no date in the message, the arrival day in India is used.
- Failed, requested, upcoming and due payments are ignored. Paying your own card bill is a `transfer`, so purchases are not counted twice.
- A bank debit with no name that matches a card bill payment by amount, within a day, is treated as paying that bill.
- Two emails from one bank about one payment count once: an autopay and its card charge, or a debit and its transfer, within 15 minutes.
- The same message sent twice counts once. So do a text and an email about one payment, matched by amount, day and account.
- Totals leave out payments with an unclear amount and say how many. Currencies are never added together.

Bank emails carry footers full of other shops and cards, so `parseMail` reads only the payment's own sentence, using a list of known wordings.

Examples in `spending/receipt-examples.json` and `spending/mail-examples.json` are made up, based on published descriptions of Indian bank alerts and on wording patterns with every real detail removed. They do not prove that any real bank's messages work. Add a made-up version of a failing format there before changing a rule.

### AI reading

Optional. Set `SPENDING_AI_OPENAI_KEY` on the spending server, and a bank message the rules can't fully read goes whole to OpenAI, which works out what it says. Clear ones are read by the rules alone. `SPENDING_AI_OPENROUTER_KEY` is a fallback, used only when OpenAI credit runs out.

- The model can only point at the message. An amount, name or account that is not in the text is thrown away, and so is a balance or limit.
- It fills gaps. It can't change what the rules read or remove a payment whose amount they found. A category it chooses is marked as the agent's, and yours replaces it.
- Never sent: anything carrying a login code, and texts without a bank's marks, such as a masked account, a long reference or a balance. A friend's text about money that quotes an account number could still be sent.
- If it is slow or down, it is tried twice, then the rules decide. It handles at most 300 messages a day.

`bun run spending/check-reader.ts` tries the real model on made-up messages.

## Run it

```sh
python3 scripts/setup_spending.py --agent chatgpt
bun --env-file=.local/spending.env run spending/server.ts
```

This keeps payments in `.local/spending.sqlite`. When hosted, set `SPENDING_DATABASE_URL` to a private Postgres database, use HTTPS and run one copy. Build it with `docker build -f spending/Dockerfile .`. On Railway, add a second service, set its variable `RAILWAY_DOCKERFILE_PATH` to `spending/Dockerfile`, and check that you are deploying to that service, not the login-code one. Give it its own database and database user, so it can't read the login-code history. It is a separate service because the login-code server is close to the size limit for a Railway Function, and so spending tools can never read a login code.

`POST /v1/message` with the capture key takes `message`, `received_at` (ISO time) and `source` (`sms` or `email`). Messages more than seven days old are refused. To bring in history, send older messages the same way to `/v1/import` with the dashboard key, as far back as payments are kept. Imported payments that name nobody are listed but not asked about. For an email, put the subject on the first line of `message` and the address in `sender`.

To bring in what another ledger knows about merchants, send `/v1/learn` with the dashboard key: `{"merchants": [{"name": "Example Cafe", "category": "Food", "told": true}]}`, up to 500 at a time. `told` marks a category you gave yourself, and it replaces one the agent chose. The rest count as the agent's choices and only fill gaps. Nothing replaces a category you chose here, and no payments are added.

## Send new bank texts from a phone

The phone keeps using the login-code address. Set two variables on the **login-code server** and redeploy it:

| Setting | Meaning |
| --- | --- |
| `SPENDING_URL` | `https://YOUR-SPENDING-ADDRESS/v1/message` |
| `SPENDING_KEY` | The spending inbox's capture key, which can only add messages |
| `SPENDING_MAIL` | Optional, needs [Gmail push](gmail-push.md). JSON of mailbox source to Gmail search, such as `{"personal":"from:(alerts@bank.example) (debited OR spent)"}` |

The login-code server then passes on texts that mention an amount and a payment word and hold no login code. A text that is neither a payment nor looks like a login code is dropped there, before the login-code inbox and its AI check. A text that may hold a code is always checked for one first. With AI checking off, a bank text that mentions an OTP and also a stray word in capitals can be mistaken for a login code and not passed on. If the spending inbox is down, it tries twice, then logs `payment_relay_failed` without the message; that payment is lost.

With `SPENDING_MAIL`, matching emails from the last day are passed on in full, each time Gmail reports new mail. Failures are tried again at the next one. Name your bank's alert addresses. To add evidence, also include order and refund emails, for example `{from:(alerts@bank.example) category:purchases subject:(refund OR refunded OR "order confirmed" OR invoice)}`. In Gmail, braces mean “any of these”. An email from a sender that is not a bank never becomes a payment. One that carries a login code is refused.

The [login-code Shortcut](iphone.md) drops bank texts on the phone, so its filter has to be wider. Run `python3 scripts/make_shortcut.py --payments`, then either sign and import the new file, or copy its **Match Text** pattern into your existing `OTP Inbox` shortcut, which keeps your automation. Or use `(?s).+` as the pattern to send every text whole and let the server sort them.
