# Hoard

A Mac app for the four-account method: Main, Living, Fun and Savings. It tells you what's left to spend, whether a purchase fits, and keeps your savings move on track. Data stays on your Mac in a SQLite file.

## Build the app on your Mac (one time, about 15 minutes)

1. Install the Xcode command line tools. In Terminal:
   ```
   xcode-select --install
   ```
2. Install Rust:
   ```
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```
   Close and reopen Terminal afterwards.
3. Install Node 22.13 or newer from https://nodejs.org (the LTS download is fine).
4. In Terminal, go to this folder and build:
   ```
   cd path/to/hoard
   npm install
   npm run app
   ```
   The first build takes several minutes while Rust compiles.
5. Open `src-tauri/target/release/bundle/dmg/`, double-click the `.dmg` (named like `StashMe_0.1.0_aarch64.dmg`), and drag **StashMe** into Applications. It installs beside Hoard and doesn't replace it. If the DMG step fails, the finished app is also at `src-tauri/target/release/bundle/macos/StashMe.app`, which you can drag into Applications directly.
6. The app isn't signed with an Apple developer certificate, so the first time, right-click it in Applications and choose **Open**, then **Open** again. If macOS still blocks it, go to System Settings > Privacy & Security and choose **Open Anyway**.

To try changes without building a DMG, `npm run tauri dev` opens the app with live reload. `npm run dev` runs the screens in a browser with sample data kept in the browser only.

## First run

Pick **Set up my four accounts** or **Explore a sample month**. Then open Budget & bills to enter your take-home pay, allowances, savings goal and recurring bills.

## Bank sync with Plaid

1. In Settings > Bank links, paste your Plaid client ID and secret. They're saved in your Mac's Keychain, never in the database or a file.
2. Start with the **Sandbox** environment to try it with Plaid's test bank (user `user_good`, password `pass_good`).
3. Switch to **Production** when your Plaid account is approved for it. Banks that sign you in on their own website (OAuth) need your Plaid dashboard's Application profile and Company profile filled in, and the bank shown as ready on the OAuth institutions page. No redirect URI is needed.
4. Click **Link a bank**. Plaid opens in your default browser, where you pick the bank and sign in. Hoard picks up the accounts when you finish; then match each one to Main, Living, Fun or Savings.

Balances refresh when the app opens, every 30 minutes (change it in Settings), and when you come back to the window. New charges land in **To sort** with a guessed stash. One tap confirms or swaps it, and **Split** handles a mixed receipt like groceries plus a game.

## Close out the month

Near month end, and up to the 15th of the next month, Today offers **Close {Month}**. It shows what moves to Savings: Main's extra above the buffer, plus each stash's leftover if you choose **To savings** instead of **Roll over**. An overspent stash is never swept; the shortfall comes off next month. Closing records the moves so the books match; the bank transfers are still yours to make. Budget & bills keeps the history, with **Reopen** if you change your mind.

## Receipts

**Receipt** on Transactions (or File > Import Receipt…, ⌘⇧R) takes a dictated receipt or a Markdown note, lists each item with a guessed stash and category, and spreads the tax across them to the cent. If a bank charge with the same total is already there, it splits that charge instead of adding a second one.

For Siri, add a second Shortcut: **Dictate Text**, then **Run Shell Script** with `receipt "$1"` (Settings > Siri shows the full line). Say something like "Target, groceries 54.20, Zelda 69.99, tax 8.31". The receipt waits in **To sort** until you check it.

## Obsidian

File > Export to Obsidian… (⌘⇧E), or Settings > Data, writes one Markdown note per month (stashes, savings, bills, categories and every transaction by day) plus a `Hoard.md` index. Pick a folder inside your vault; exporting again updates the same notes.

## PDF reports

File > Export as PDF… (⌘P), or Settings > Data, makes a printable report for any month: a monthly report (stashes, bills, spending by category, savings), a close-out summary (what moved to savings and how next month starts; an open month shows as a preview), or a transaction list. Hoard opens the report and the Mac print sheet: choose PDF > Save as PDF. The page is built on your Mac with system fonts (Charter), and nothing is sent anywhere. The look follows Kami's parchment design (github.com/tw93/kami).

## Extras (Settings > Features)

Each of these has its own switch, and all four start on.

- **Wishlist with a wait:** park something you want, from the Wishlist card or from "Can I afford it?". After the wait (2 days unless you change it), Hoard asks whether you still want it and shows whether it still fits. Skipped items add up as money kept in your stashes.
- **Menu bar number:** today's spending room, Living and Fun together, in your Mac's menu bar. Click it to open Hoard.
- **Eating out challenge:** a weekly limit and a streak of weeks under it. Weeks run Monday to Sunday. You can point it at another category.
- **Savings celebrations:** a short animation when a savings goal passes 25, 50, 75 and 100%. With Calm animations it stays still.

## Themes

Settings > Appearance has 13 themes. Quiet native and Goblin follow your Mac's light or dark setting. The others keep their own colours.

- **Quiet native:** system fonts and soft surfaces.
- **Goblin:** parchment, gold coins for dollars, and a goblin in the sidebar.
- **Brutal:** thick black lines, hard shadows, one loud yellow.
- **Synth panel:** a grey hardware panel with keycap buttons and a dot-matrix readout.
- **Night path:** deep blue with a mint glow.
- **Coral pocket:** warm paper, a navy sidebar and pressed-in letterpress buttons.
- **Broadsheet:** a newspaper front page on grid paper.
- **Observatory** and **Observatory day:** brass instrument dials, dark or light.
- **Almanac:** an old printed almanac in ink and vermilion.
- **Signboard:** a red shop sign with neon yellow lettering.
- **Cutout:** cardboard, tape and highlighter.
- **Jelly:** soft pastel pills that squash when pressed.

Observatory (both modes), Jelly, Signboard, Almanac, Broadsheet and Cutout also lay out the Today screen their own way, following the design mockups: a dial of the month, squishy cards, a sign board, a row of day chips, a front page, or hills of flowers that grow with your savings goal. Almanac, Broadsheet and Cutout move the menu to the top of the window.

Every theme gives buttons, tabs and switches their own shape, depth and press. With Calm animations they stay still. The fonts are bundled with the app under the SIL Open Font License (Libre Franklin, Space Mono, Doto, Nunito, Figtree, Gelasio, Anton, Archivo, Lexend, Bricolage Grotesque, Noto Serif, Noto Serif Display), so nothing loads from the web.

## Ask your budget (chat)

In Settings > Chat model, add an Anthropic or OpenAI key (kept in the Keychain), or point it at a local model such as Ollama at `http://localhost:11434/v1`. With nothing set, "can I afford" questions still work offline.

## Use it from Claude (MCP)

Settings > Claude shows a config block with the right paths filled in. Paste it into Claude Desktop's config under `mcpServers`, then restart Claude. It's read-only: Claude can see your month, stashes, bills and goals but can't change anything.

## Siri

Settings > Siri shows the exact script. In the Shortcuts app:

1. New shortcut, add **Ask for Input** (Number), prompt "How much is it?".
2. Add **Run Shell Script**, set Pass Input to "as arguments", and paste the script from Settings.
3. Add **Show Result**, or **Speak Text**.
4. Name it something like "Can I afford it". Then "Hey Siri, can I afford it" works.

## iPhone logging

Turn on **iPhone logging** in Settings > Features. Each purchase you log on your phone becomes a small file in iCloud Drive › Shortcuts › Hoard (or a synced folder you choose). Hoard looks there when it opens, when you come back to it, and every minute, and puts each purchase in To sort. Read files move into a `Processed` folder beside it, and any it can't read go to `Couldn't read`.

When the bank charge arrives through Plaid, Hoard links it to what you logged instead of counting it twice: same stash, same amount, within three days. For eating out, it also allows a tip of up to 30% when only one logged purchase could fit, and keeps the bank's amount.

On your iPhone, make a Shortcut called **Log a purchase**:

1. Open Shortcuts, tap **+**, and name it Log a purchase.
2. Add **Ask for Input**, set to Number, with the prompt "How much?".
3. Add **List** with Living, Fun and Savings, then **Choose from List** with the prompt "Which stash?".
4. Add **Ask for Input**, set to Text, with the prompt "What was it?".
5. Add **Dictionary** with four Text items: `amount` set to the first Provided Input, `stash` set to Chosen Item, `note` set to the second Provided Input, and `date` set to Current Date. Tap Current Date, choose ISO 8601 and turn on Include ISO 8601 Time.
6. Add **Save File** with the Dictionary. Turn off Ask Where to Save, keep the folder as Shortcuts, and set the subpath to `Hoard/`.
7. Optional: add **Show Notification** saying "Logged", and add the Shortcut to your Home Screen. "Hey Siri, log a purchase" works too.

A text note in that folder works as well: `12.50 fun coffee`, or lines like `amount: 12.50`, `stash: fun`, `note: coffee`. The first time, your Mac may ask whether Hoard can use iCloud Drive.

## Where things live

- Database: `~/Library/Application Support/local.hoard.app/hoard.db`
- Secrets: Keychain, under `local.hoard.app`
- Receipts from Siri: a `receipts` folder next to the database; imported ones move to `receipts/imported`.
- Backups: Settings > Data exports JSON and CSV.

## For developers

- `npm test` runs the budget math tests, including the brief's December example.
- `src/core/` holds the money math, all in integer cents. `src-tauri/` is the Rust side: Keychain, Plaid, chat and the menu bar. `mcp/server.ts` is the Claude connector and Siri helper.
