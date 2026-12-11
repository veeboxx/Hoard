// Receipt notes waiting in Hoard's receipts folder (from the Siri Shortcut). Looked at on start and whenever the window comes back.
import { useSyncExternalStore } from 'react';
import { type ReceiptNote, receiptDone, receiptsInbox } from './native';

let notes: ReceiptNote[] = [];
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export async function refreshReceipts() {
  try {
    const next = await receiptsInbox();
    if (JSON.stringify(next) !== JSON.stringify(notes)) { notes = next; emit(); }
  } catch {
    // The folder isn't readable right now; try again next time.
  }
}
export async function finishReceipt(name: string) {
  await receiptDone(name);
  notes = notes.filter((n) => n.name !== name);
  emit();
}
export function useReceiptNotes(): ReceiptNote[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => notes);
}
