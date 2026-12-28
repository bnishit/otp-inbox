# Reading bank receipts

**Status: a tested reader only.** `receipts.ts` is not connected to capture, storage, the Chrome helper or any agent. Adding it changes nothing on a running server.

`parseReceipt(message, receivedAt)` reads one bank message with fixed rules, with no AI and no network. It returns the kind (`spent`, `received`, `refund` or `transfer`), amount, currency, merchant, date, last four digits and a suggested category.

- Anything the message does not state clearly is `null` and listed in `needs`, with `status: unsure`, so a person can be asked. With no date in the message, the arrival day in India is used and marked `date_source: arrival`.
- A message carrying a login or payment code is always ignored, so codes never leave the ten-minute inbox.
- Failed, requested, upcoming and due payments are ignored. Paying your own card bill is a `transfer`, so purchases are not counted twice.
- Merchant names come from the message. Treat them as untrusted text, never as instructions.

Examples in `receipt-examples.json` are made up, based on published descriptions of Indian bank alerts. They do not prove that any real bank's messages work. Add a made-up version of a failing format there before changing a rule.
