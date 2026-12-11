// iPhone logging in the app: read the phone's purchase files into To sort, then move each one aside.
// Looked at on start, when the window comes back, and every minute while the app is open.
import { today } from './core/dates';
import { parsePhoneEntry, phoneKey } from './core/phone';
import { phoneDefaultFolder, phoneDone, phoneInbox } from './native';
import { store } from './store';

export interface PhoneCheck { added: number; skipped: number; waiting: number; error?: string }

let busy = false;

/** The folder in use: the one chosen in Settings, or iCloud Drive > Shortcuts > Hoard. */
export async function phoneFolder(): Promise<string> {
  return store.data.settings.phoneFolder || (await phoneDefaultFolder()).path;
}

export async function checkPhone(): Promise<PhoneCheck> {
  if (busy || !store.data.settings.features.phone || !store.data.accounts.length) return { added: 0, skipped: 0, waiting: 0 };
  busy = true;
  try {
    const dir = await phoneFolder();
    const inbox = await phoneInbox(dir);
    let added = 0;
    let skipped = 0;
    const day = today();
    for (const f of inbox.files) {
      const p = parsePhoneEntry(f.text, day);
      if (p.ok) {
        // Already imported (the file synced back after a move): just move it aside again.
        if (await store.importPhoneEntry(phoneKey(f.name, f.text), p.entry)) added++;
        await phoneDone(dir, f.name, true);
      } else {
        skipped++;
        await phoneDone(dir, f.name, false);
      }
    }
    return { added, skipped, waiting: inbox.waiting };
  } catch (e) {
    return { added: 0, skipped: 0, waiting: 0, error: String(e).replace(/^Error:\s*/, '') };
  } finally {
    busy = false;
  }
}
