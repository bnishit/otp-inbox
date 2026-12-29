# Spending inbox

**Status: new.** It runs on one private server and has been tried with ChatGPT. Reading is tested on made-up messages; expect some bank wordings to need a new rule.

It turns bank messages into a list of payments, shows them on a dashboard, and lets an agent ask you about the ones it can't sort.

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
| Agent, one for each | Use the four tools below. Cannot export or delete |
| Dashboard | See, correct, export and delete payments |

A message carrying a login or payment code is refused. Message text is never stored: only the amount, merchant, date, last four digits, category, your label, and a hash used to notice repeats. Payments are deleted 90 days after they arrive; change `SPENDING_RETENTION_DAYS` to keep them for longer or shorter.

**What an agent's provider sees.** Reading messages uses fixed rules, with no AI. But when an agent such as ChatGPT answers a question about spending, its provider receives the amounts, merchants, dates, categories, labels and account names (bank, type and last four digits) the agent looked up.

## Agent tools

Remote MCP at `/mcp`, as authenticated JSON POST like the [login-code tools](api.md).

| Tool | What it does |
| --- | --- |
| `spending_summary` | One month's totals by category, account, payment method and merchant, the month before up to the same day, and tips |
| `spending_list` | Payments, filtered by day, category, merchant, account or method, or only what arrived since the last check |
| `spending_questions` | Payments waiting for your explanation |
| `spending_answer` | Saves your answer to one waiting question. The only tool that changes anything |

An answer fills a gap; it can't overwrite an amount or date the bank stated. The first answer closes the question on the dashboard and for every agent. A category you give for a merchant is used for its other waiting payments and its next ones. It is remembered after the payments themselves are deleted; **Delete everything** forgets it. You can correct any category on the dashboard.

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

## Run it

```sh
python3 scripts/setup_spending.py --agent chatgpt
bun --env-file=.local/spending.env run spending/server.ts
```

This keeps payments in `.local/spending.sqlite`. When hosted, set `SPENDING_DATABASE_URL` to a private Postgres database, use HTTPS and run one copy. Build it with `docker build -f spending/Dockerfile .`. On Railway, add a second service, set its variable `RAILWAY_DOCKERFILE_PATH` to `spending/Dockerfile`, and check that you are deploying to that service, not the login-code one. Give it its own database and database user, so it can't read the login-code history. It is a separate service because the login-code server is close to the size limit for a Railway Function, and so spending tools can never read a login code.

`POST /v1/message` with the capture key takes `message`, `received_at` (ISO time) and `source` (`sms` or `email`). Messages more than seven days old are refused. To bring in history, send older messages the same way to `/v1/import` with the dashboard key, as far back as payments are kept. Imported payments that name nobody are listed but not asked about. For an email, put the subject on the first line of `message` and the address in `sender`.

## Send new bank texts from a phone

The phone keeps using the login-code address. Set two variables on the **login-code server** and redeploy it:

| Setting | Meaning |
| --- | --- |
| `SPENDING_URL` | `https://YOUR-SPENDING-ADDRESS/v1/message` |
| `SPENDING_KEY` | The spending inbox's capture key, which can only add messages |
| `SPENDING_MAIL` | Optional, needs [Gmail push](gmail-push.md). JSON of mailbox source to Gmail search, such as `{"personal":"from:(alerts@bank.example) (debited OR spent)"}` |

The login-code server then passes on texts that mention an amount and a payment word and hold no login code. A text that is neither a payment nor looks like a login code is dropped there, before the login-code inbox and its AI check. A text that may hold a code is always checked for one first. With AI checking off, a bank text that mentions an OTP and also a stray word in capitals can be mistaken for a login code and not passed on. If the spending inbox is down, it tries twice, then logs `payment_relay_failed` without the message; that payment is lost.

With `SPENDING_MAIL`, matching emails from the last day are passed on in full, each time Gmail reports new mail. Failures are tried again at the next one. Keep the search to your bank's alert addresses. The spending inbox stores only the payment details, never the email.

The [login-code Shortcut](iphone.md) drops bank texts on the phone, so its filter has to be wider. Run `python3 scripts/make_shortcut.py --payments`, then either sign and import the new file, or copy its **Match Text** pattern into your existing `OTP Inbox` shortcut, which keeps your automation. Or use `(?s).+` as the pattern to send every text whole and let the server sort them. This has not been tested on a phone yet.
