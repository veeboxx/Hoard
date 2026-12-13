// Bridge to the Rust side. In a plain browser (dev), these fall back to safe stand-ins.
import { isTauri } from './store';

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** Secrets live in the macOS Keychain, never in the database or a file. */
export type SecretName = 'anthropic_api_key' | 'openai_api_key' | 'plaid_client_id' | 'plaid_secret' | 'plaid_secret_sandbox' | 'plaid_secret_production';

export async function setSecret(name: SecretName, value: string): Promise<void> {
  if (!isTauri) { sessionStorage.setItem(`secret:${name}`, value); return; }
  await invoke('secret_set', { name, value });
}
export async function hasSecret(name: SecretName): Promise<boolean> {
  if (!isTauri) return !!sessionStorage.getItem(`secret:${name}`);
  return invoke<boolean>('secret_has', { name });
}
export async function deleteSecret(name: SecretName): Promise<void> {
  if (!isTauri) { sessionStorage.removeItem(`secret:${name}`); return; }
  await invoke('secret_delete', { name });
}

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

/** Sends the conversation plus a numbers snapshot to the chosen model. The key is read from the Keychain in Rust. */
export async function chatSend(provider: string, model: string, baseUrl: string, system: string, messages: ChatTurn[]): Promise<string> {
  if (!isTauri) throw new Error('Chat runs inside the Mac app. In the browser preview there is no model connected.');
  return invoke<string>('ai_chat', { provider, model, baseUrl, system, messages });
}

// Plaid. The access tokens stay in the Keychain on the Rust side.
export interface PlaidAccount { account_id: string; name: string; mask?: string | null; subtype?: string | null; current?: number | null; available?: number | null; item_id: string; institution?: string | null }
export interface PlaidTxn { transaction_id: string; account_id: string; date: string; name: string; amount: number; pending: boolean; pending_transaction_id?: string | null; category?: string | null }
export interface PlaidCursor { item_id: string; cursor: string | null }
export interface PlaidSync { added: PlaidTxn[]; modified: PlaidTxn[]; removed: string[]; cursors: PlaidCursor[] }

export const plaid = {
  linkToken: (env: string) => invoke<string>('plaid_link_token', { env }),
  /** Opens Plaid's Hosted Link in the default browser, for banks that sign in on their own site. */
  hostedLink: (env: string) => invoke<{ link_token: string; url: string }>('plaid_hosted_link', { env }),
  hostedStatus: (env: string, linkToken: string) => invoke<{ state: 'waiting' | 'done' | 'exited'; public_tokens: string[]; institution: string | null }>('plaid_hosted_status', { env, linkToken }),
  exchange: (env: string, publicToken: string, institution: string | null) => invoke<PlaidAccount[]>('plaid_exchange', { env, publicToken, institution }),
  accounts: (env: string) => invoke<PlaidAccount[]>('plaid_accounts', { env }),
  sync: (env: string) => invoke<PlaidSync>('plaid_sync', { env }),
  /** Saves where the sync got to. Call only after the transactions are stored. */
  commit: (cursors: PlaidCursor[]) => invoke<void>('plaid_commit', { cursors }),
  resetCursor: (itemId: string) => invoke<void>('plaid_reset_cursor', { itemId }),
  unlink: (itemId: string) => invoke<void>('plaid_unlink', { itemId }),
  /** Every bank connection the app holds, matched to accounts or not. */
  items: () => invoke<{ item_id: string; env: string; institution: string | null }[]>('plaid_items'),
  /** Connections the old Hoard app left behind on this Mac. */
  hoardItems: () => invoke<{ item_id: string; env: string; institution: string | null }[]>('plaid_hoard_items'),
  hoardUnlink: (itemId: string) => invoke<void>('plaid_hoard_unlink', { itemId }),
};

export async function dbPath(): Promise<string> {
  if (!isTauri) return '(browser preview: stored in this browser only)';
  return invoke<string>('db_path');
}
export async function mcpServerPath(): Promise<string> {
  if (!isTauri) return '/Applications/Hoard.app/Contents/Resources/resources/hoard-mcp.mjs';
  return invoke<string>('mcp_server_path');
}

export async function saveTextFile(defaultName: string, contents: string): Promise<boolean> {
  if (!isTauri) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contents], { type: 'text/plain' }));
    a.download = defaultName;
    a.click();
    return true;
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({ defaultPath: defaultName });
  if (!path) return false;
  await invoke('write_text_file', { path, contents });
  return true;
}

export async function onMenu(handler: (id: string) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('menu', (e) => handler(e.payload));
}

// Receipts and the Obsidian export.
export interface ReceiptNote { name: string; text: string }

/** Receipt notes the Siri Shortcut saved, waiting to be imported. */
export async function receiptsInbox(): Promise<ReceiptNote[]> {
  if (!isTauri) return [];
  return invoke<ReceiptNote[]>('receipts_inbox');
}
export async function receiptDone(name: string): Promise<void> {
  if (!isTauri) return;
  await invoke('receipt_done', { name });
}
export async function receiptsFolder(): Promise<string> {
  if (!isTauri) return '~/Library/Application Support/local.hoard.app/receipts';
  return invoke<string>('receipts_folder');
}
/** Lets the person pick a .md or .txt note and returns its text. */
export async function pickTextNote(): Promise<string | null> {
  if (!isTauri) {
    return new Promise((resolve) => {
      const i = document.createElement('input');
      i.type = 'file';
      i.accept = '.md,.txt,text/plain,text/markdown';
      i.onchange = async () => resolve(i.files?.[0] ? await i.files[0].text() : null);
      i.click();
    });
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, directory: false, filters: [{ name: 'Notes', extensions: ['md', 'txt'] }] });
  if (!path || Array.isArray(path)) return null;
  return invoke<string>('read_text_file', { path });
}

/** Writes Markdown notes into a folder the person picks, such as their Obsidian vault. Returns the folder, or null if they cancelled. */
export async function exportMarkdown(files: { name: string; contents: string }[]): Promise<string | null> {
  if (!isTauri) {
    const all = files.map((f) => `<!-- ${f.name} -->\n${f.contents}`).join('\n\n');
    await saveTextFile('hoard-export.md', all);
    return 'your downloads';
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title: 'Choose a folder in your vault' });
  if (!dir || Array.isArray(dir)) return null;
  await invoke('write_markdown_files', { dir, files });
  return dir;
}

/** The number in the Mac menu bar. Pass null to take it away. */
export async function setMenuBarRoom(title: string | null, tooltip?: string): Promise<void> {
  if (!isTauri) return;
  await invoke('set_menu_bar_room', { title, tooltip: tooltip ?? null });
}

/** Opens a report page and the print sheet, where PDF > Save as PDF writes the file. Nothing leaves the Mac. */
export async function printReport(html: string, title: string): Promise<void> {
  if (isTauri) { await invoke('print_report', { html, title }); return; }
  // Browser preview: print from a hidden frame.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html;
  frame.onload = () => { frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000); };
  document.body.appendChild(frame);
}

// iPhone logging: purchase files the phone's Shortcut saved to a synced folder.
export interface PhoneFile { name: string; text: string }
export interface PhoneInbox { files: PhoneFile[]; waiting: number }

/** iCloud Drive > Shortcuts > Hoard, and whether iCloud Drive's Shortcuts folder is on this Mac. */
export async function phoneDefaultFolder(): Promise<{ path: string; icloud: boolean }> {
  if (!isTauri) return { path: '~/Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Hoard', icloud: false };
  return invoke('phone_default_folder');
}
export async function phoneInbox(dir: string): Promise<PhoneInbox> {
  if (!isTauri) return { files: [], waiting: 0 };
  return invoke<PhoneInbox>('phone_inbox', { dir });
}
/** Moves a read file into Processed, or into Couldn't read when ok is false. */
export async function phoneDone(dir: string, name: string, ok: boolean): Promise<void> {
  if (!isTauri) return;
  await invoke('phone_done', { dir, name, ok });
}
/** Lets the person pick a folder. Returns its path, or null if they cancelled. */
export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title });
  return !dir || Array.isArray(dir) ? null : dir;
}
