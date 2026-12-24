# Your codes and sign-in links arrive automatically

Connect the Chrome helper once in this Chrome profile. It then checks the existing inbox automatically, even with its panel closed. There is no per-login watch, timer, service form or account form to start.

## Everyday use

- A new captured OTP or approved email sign-in link appears in the recent inbox. The toolbar badge shows available items. Optional desktop alerts say only that a login item arrived; they never include the code, full URL, account or sender.
- Click the bridge icon to open the inbox popup. It shows time saved so far, whether automatic fill is on for the current site, and each recent code with its service and age. Codes and complete links stay out of the inbox metadata cache. Automatic fill may claim a fresh login code on a matching login page after automatic filling is enabled.
- **Copy** works on any page. Paste it only into the login you requested. Clipboard contents remain until replaced; the helper does not read the clipboard or clear something you copied later.
- **Fill** acts on the tab the popup was opened from. It checks the website again, then fills a clear code field or split-digit group. A box counts when its name, label or placeholder says code or OTP (including names like smsCode or login_code), or when it is the only box under words asking for a code; promo, referral and postal PIN codes never count. Codes with a dash, like 482-916, go in without the dash when the boxes need it. A manual Fill never presses a button, though a website may submit on input.
- **Open sign-in link** opens an approved link in a new tab. It checks the exact HTTPS destination against the server's safe metadata. It does not overwrite the current tab or require you to open the service first. Some providers bind sign-in to the original browser context and may still reject a token.
- Outside supported automatic login pages, nothing is claimed, copied, filled or opened on arrival. If multiple items match the same account/service, actions stay off. Request a fresh code instead; the helper does not pick the newest.

## Delivery and connection limits

Background inbox checks run about every 30 seconds while Chrome is awake; an open popup refreshes about every five seconds. Automatic fill does not wait for these: on a page with a code field, the helper holds one request open to the bridge for up to 20 seconds, and the bridge answers as soon as a matching code is captured. Capture itself is not instant. Laptop sleep, Chrome throttling, forwarding delays, network failure and operating-system notification settings can delay or suppress an alert. Existing capture still has its own source limits.

The dedicated browser reader key is saved in Chrome extension local storage, restricted to trusted extension contexts. It is not synced to other devices and never enters a login page or content script. This is profile storage, not an OS keychain or an encrypted vault: someone who controls the browser profile or extension developer tools can access it. Closing Chrome, restarting the computer or reloading the extension no longer clears the connection. An invalid or revoked key still needs replacement. **Disconnect bridge** removes the saved key and seen-item history, clears the cached inbox and badge, stops polling, and removes the bridge host grant. Uninstalling also removes extension storage.

Every configured reader can access captured items across that deployment. Separate client keys isolate claims, not mailbox permissions. Background inbox checks read metadata only. The separate automatic-fill path claims one matching fresh code only for a matching site with a selected, ready login page. Cached metadata is allowlisted, bounded and removed on expiry. Seen IDs prevent repeated alerts across worker and Chrome restarts. First connection shows recent items silently rather than alerting about old mail. A restart checks for still-valid arrivals missed while Chrome was closed and alerts only for unseen ones.

## Install or update

Chrome 124 or newer is required. There is nothing to build: this is the `extension` folder of the repo, not a store release. Set up the [server](deploy.md) first.

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the clone's `extension` folder. Keep that folder; Chrome runs the helper from it.
2. From the repo, copy the browser key without showing it (on Windows or Linux, replace `pbcopy` with your clipboard command):

   ```sh
   python3 -c "import json;print(json.load(open('.local/settings.json'))['clients']['browser'],end='')" | pbcopy
   ```

   If this reports `KeyError: 'browser'`, your settings predate the browser key. Add a `browser` entry with a new random key of at least 32 characters under `clients` in `.local/settings.json`, rerun `scripts/setup.py --url` with your existing address, and update the host's variables.
3. Click the helper's icon. Enter your server's address as **Bridge address**, paste the **Browser key**, and on ChatGPT Sites also the **Site key** (copy it with the same command, replacing `['clients']['browser']` with `['site_token']`). Click **Connect** and allow access to that address.
4. Optional: under Settings, turn on **Fill codes on every site** and approve Chrome's website access.

To update, pull the repo and click reload on the helper's card in `chrome://extensions`. The saved connection survives. Do not use a source or phone ingest key as the browser reader key.

The helper requests network access only to the configured bridge host and uses `activeTab` for explicit page filling. Its key never enters the login page. The background worker does not read browsing history. On permitted sites it checks the selected tab for a login code field; an isolated site script sends interaction timestamps, not credentials or phone numbers. Notifications are separately opt-in. The normal REST API is used; browser-origin `/mcp` remains blocked, with no broad CORS exception.

## SMS and automatic popups

Captured SMS codes follow the same automatic inbox, badge and arrival-popup flow as email codes. The Chrome helper cannot read the phone directly. An [iPhone message automation](iphone.md) or [Android forwarding task](android.md) must first send matching SMS to the bridge. A shortcut synced to the Mac does not prove that the phone trigger exists. RCS and WhatsApp are not covered by these recipes.

Enable **arrival popups** once in the helper. Chrome retains that permission across restart. Popups are OS notifications with no code, account or full link. Clicking opens the toolbar popup, or a small helper window if Chrome refuses. Choose Copy, Fill, or Open. Notification creation and OS display are distinct, and OS settings can suppress display. Turn on **Fill codes on every site** under Settings once and approve Chrome’s all-HTTPS website access. The saved setting survives restarts. On a selected login page, the real website domain is matched to one fresh SMS or email code; a Public Suffix List parser handles country domains and private hosting suffixes without trusting subdomain names. Unknown brands can match their exact name in a redacted message preview. No watch, reconnect, per-site setup or Fill click is needed. Some sites continue on fill. Multiple matching messages or email accounts remain manual. Custom service/channel/account rules and per-site opt-outs remain under **Not matching on this site?**

**When the helper can't tell which box is the code box.** Some sites draw their code box in ways the rules don't recognise. If a code that names the site arrives while the page asks for a code, a chip says "Code from Mybillbook · click the code box to fill it". Click the box: the code goes in and Verify is pressed. The helper remembers that box for the site, so the next login there fills by itself. If Chrome's built-in AI (Gemini Nano) is already on the computer, it guesses the box while you wait for the text, and the chip sits under that box asking "fill this box?" with **Fill & go**; you can still click a different box. The AI runs on the laptop, sees only the page's words and the empty boxes' labels, never the code, and never fills on its own. Without it, you just click the box. Esc or Cancel stops it. This chip never appears for a code that names another company, payment pages, or password-reset codes, and it never shows the code.

**When no code names the site.** Many codes carry no brand name, or a different one (ChatGPT codes for openai.com). If exactly one fresh code arrived since you started this login, a small chip appears under the code box: "Code from KRNCLB · 1s ago · filling in 3s", with a draining bar. When the bar runs out it fills the code and presses Verify. **Fill now** does it at once; **Cancel**, Esc, or typing anything stops it, and the chip does not come back for that login. If the code names a different company than the site, there is no countdown: the chip says "not this site's name" and waits for **Fill & go**. The chip never shows the code. It never appears for payment pages, bank-transfer or password-reset codes, two or more fresh codes, or login boxes inside another site's frame. A login panel framed from the site itself (mybillbook's) counts as the page.

A successful automatic fill shows a short card on the page, with an optional chime, saying what was done and the estimated time saved (about 20 seconds per code, an estimate). The card never contains the code. The popup also shows the last fill time.

**Press Verify after filling** (on by default) presses the code's own button for login codes. It works the same on every site: after the code is in, it takes the first go-ahead button (Confirm, Verify, Continue, Submit, Next, Log in and similar) that follows the code box in page order, with no other field in between, staying inside a popup when the code box is in one. It waits up to five seconds for a greyed-out button to turn on, and skips buttons that start with resend, send, get, change, close, cancel, back or help, and "Continue with Google"-style buttons. Links and styled boxes drawn as buttons count too. If the site already moved on after the last digit, nothing is pressed. A login button above the code box, such as one behind an authentication popup, is never pressed, because pressing it would request a new code.

When the text beside the code box names only the phone or only email, the helper waits for a code from that channel. OS settings can suppress display. Under **Payment codes**, choose Keep manual, Fill, or Fill and submit. Filling may itself approve a charge on some bank pages; submit mode also clicks one clear confirmation button in the code field’s form. Masked OTP fields are supported only in this payment mode. Card checks such as Amex SafeKey run in the bank's own frame inside the shop's page; in payment mode the helper fills that frame, and the bridge matches the shop's name in the full bank message (previews hide it). When the bank sends the same code by SMS and email, both are claimed and filled only if the two codes are identical. Ambiguous buttons or codes are not guessed; a greyed-out Continue is pressed once it turns on, within two seconds. This is a user-enabled option; live charges are not used for automated QA.

Global-off stops the global behavior while keeping custom rules and the granted browser permission. A site opt-out overrides global mode. Disconnect removes saved settings and all host grants, including all-HTTPS access. Website access is broader; email and SMS inbox scopes and backend permissions do not change.

## Supported cases

| Case | Behavior |
|---|---|
| SMS/email codes captured by current sources | Automatic inbox, badge; automatic login fill on matching permitted sites; explicit copy/fill elsewhere |
| Approved alias inside a connected mailbox | Exact recipient kept separately from mailbox |
| Approved authenticated email sign-in link | Explicit open in a new tab |
| Unknown email link, mixed code/link mail, multiple matching items | Review-only; no guessing |
| SMS-only link or custom deep link | Unsupported; source filters may not capture it |
| Password/search/hidden fields, unclear fields, login boxes in cross-origin frames | No guessed fill; use copy/paste |
| TOTP, passkeys, hardware keys, QR/device flows, push approval, CAPTCHA | Continue with the provider's own flow |
| Card-payment codes | Optional saved fill or fill-and-submit choice; one issuer-matched fresh code and one clear form button required |
| Recovery, transfers, withdrawals or security changes | Remain manual; inbox access alone does not authorize them |

## Verification

Run `bun test`, the Python suite, public-file audit and `python3 scripts/browser-check.py`. Background tests cover arrivals without any panel/watch, badge updates, optional alerts, deduplication across worker restarts, expiry, network failures, disconnect races and rejection of web-page messages. Actual Chromium field regressions cover the fill function. `python3 scripts/browser-restart-check.py --chromium /path/to/Chrome-for-Testing` launches an isolated extension profile, connects to a synthetic localhost inbox, fully closes and reopens the browser, checks a new SMS badge with the panel closed, verifies a new HTTPS site fills with no per-site rule after restart, and verifies disconnect survives another restart. The isolated test manifest grants localhost and HTTPS access; it uses no real credentials or phone messages. A full extension pilot and fresh real sign-in are separate from local/simulated browser checks.

Primary platform references: [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms), [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage), and [network access](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests).

### Automatic-fill limits

A page interaction starts a two-minute freshness boundary internally; there is no Watch button or setup for each login. Page checks run about every second on permitted sites with a visible input. They require a clear marked code field, visible login or sent-code instructions, one matching unexpired code (or one identical SMS/email pair for a card check), and the currently selected tab. The helper recognizes account-checkup and authentication popups; it reads the popup context before unrelated text behind it. Clicking the code field keeps the original request time; requesting another code starts a new boundary. Login boxes in cross-origin frames, ambiguous/review-only items, old codes, recognizable recovery contexts and payments without a saved payment choice and unmatched websites remain manual. The write is bound to the exact document so navigation cannot redirect it. These checks are conservative heuristics, not a proof of transaction meaning. The payment option may authorize a charge; the owner must enable that saved behavior deliberately. Account recovery, bank transfers, withdrawals and security changes remain outside this mode. Full sign-in-link auto-opening is not included. OS notification display also requires Chrome alerts enabled in macOS settings.

Rebuild the bundled domain parser with `bun run scripts/build-domains.ts` after updating its pinned `tldts` dependency. Its MIT license is shipped with the extension.
