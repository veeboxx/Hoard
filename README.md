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
5. Open `src-tauri/target/release/bundle/dmg/`, double-click the `.dmg`, and drag **Hoard** into Applications.
6. The app isn't signed with an Apple developer certificate, so the first time, right-click it in Applications and choose **Open**, then **Open** again. If macOS still blocks it, go to System Settings > Privacy & Security and choose **Open Anyway**.

To try changes without building a DMG, `npm run tauri dev` opens the app with live reload. `npm run dev` runs the screens in a browser with sample data kept in the browser only.

## First run

Pick **Set up my four accounts** or **Explore a sample month**. Then open Budget & bills to enter your take-home pay, allowances, savings goal and recurring bills.

## Bank sync with Plaid

1. In Settings > Bank links, paste your Plaid client ID and secret. They're saved in your Mac's Keychain, never in the database or a file.
2. Start with the **Sandbox** environment to try it with Plaid's test bank (user `user_good`, password `pass_good`).
3. Switch to **Production** when your Plaid account is approved for it. Some banks use OAuth and need a redirect URI and approval set in your Plaid dashboard first.
4. Click **Link a bank**, then match each bank account to Main, Living, Fun or Savings.

Balances refresh when the app opens, every 30 minutes (change it in Settings), and when you come back to the window. New charges land in **To sort** with a guessed pot. One tap confirms or swaps it, and **Split** handles a mixed receipt like groceries plus a game.

## Ask your budget (chat)

In Settings > Chat model, add an Anthropic or OpenAI key (kept in the Keychain), or point it at a local model such as Ollama at `http://localhost:11434/v1`. With nothing set, "can I afford" questions still work offline.

## Use it from Claude (MCP)

Settings > Claude shows a config block with the right paths filled in. Paste it into Claude Desktop's config under `mcpServers`, then restart Claude. It's read-only: Claude can see your month, bills and goals but can't change anything.

## Siri

Settings > Siri shows the exact script. In the Shortcuts app:

1. New shortcut, add **Ask for Input** (Number), prompt "How much is it?".
2. Add **Run Shell Script**, set Pass Input to "as arguments", and paste the script from Settings.
3. Add **Show Result**, or **Speak Text**.
4. Name it something like "Can I afford it". Then "Hey Siri, can I afford it" works.

## Where things live

- Database: `~/Library/Application Support/local.hoard.app/hoard.db`
- Secrets: Keychain, under `local.hoard.app`
- Backups: Settings > Data exports JSON and CSV.

## For developers

- `npm test` runs the budget math tests, including the brief's December example.
- `src/core/` holds the money math, all in integer cents. `src-tauri/` is the Rust side: Keychain, Plaid, chat and the menu bar. `mcp/server.ts` is the Claude connector and Siri helper.
