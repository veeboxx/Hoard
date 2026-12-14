// Three sounds, no more: money coming in, an account refreshing, and a new stash tier.
// Each can be your own file, kept on this Mac only (in the app's local storage, never in the repo),
// and until you pick one, a short original stand-in made on the spot with Web Audio.

export type SoundKind = 'payday' | 'synced' | 'tier';

export const SOUND_KINDS: { id: SoundKind; label: string; hint: string; stand: string }[] = [
  { id: 'payday', label: 'Money comes in', hint: 'Plays with the green splash.', stand: 'cha-ching, built in' },
  { id: 'synced', label: 'Accounts updated', hint: 'Plays when you refresh your banks or set a balance yourself.', stand: 'soft blip, built in' },
  { id: 'tier', label: 'New tier reached', hint: 'Plays with the gold tier splash.', stand: 'rising chime, built in' },
];

const DB = 'clack-sounds';
const STORE = 'files';

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  });
}

/** Your file, kept as raw bytes: older saves kept a Blob, which still reads fine. */
export interface SoundFile { name: string; bytes?: ArrayBuffer; type?: string; blob?: Blob }
interface SoundPrefs { on: boolean; volume: number }

export const saveSound = async (kind: SoundKind, file: File) => {
  const bytes = await file.arrayBuffer();
  decoded.delete(kind);
  return tx('readwrite', (s) => s.put({ name: file.name, type: file.type, bytes } satisfies SoundFile, kind));
};
export const clearSound = (kind: SoundKind) => { decoded.delete(kind); return tx('readwrite', (s) => s.delete(kind)); };
export const loadSound = (kind: SoundKind) => tx<SoundFile | undefined>('readonly', (s) => s.get(kind)).catch(() => undefined);

// Your files play through Web Audio, the same way the built-in sounds do. They used to go
// through an <audio> element, which the Mac refused after the wait to read the file (the click
// no longer counted) and the app's security rules refused for blob: addresses, so every upload
// quietly fell back to the built-in sound.
const decoded = new Map<SoundKind, { key: string; buf: AudioBuffer }>();
let lastPlayed = 0;
/** When any of the three last started, so two don't pile up. */
export const msSinceSound = () => Date.now() - lastPlayed;

async function bufferFor(kind: SoundKind, f: SoundFile): Promise<AudioBuffer> {
  const bytes = f.bytes ?? (f.blob ? await f.blob.arrayBuffer() : null);
  if (!bytes) throw new Error('empty sound');
  const key = `${f.name}:${bytes.byteLength}`;
  const hit = decoded.get(kind);
  if (hit?.key === key) return hit.buf;
  // decodeAudioData takes the buffer over, so hand it a copy.
  const buf = await audio().decodeAudioData(bytes.slice(0));
  decoded.set(kind, { key, buf });
  return buf;
}

/** Plays one of the three at your volume, when sound is on (or always, for the Play buttons). */
export async function playSound(kind: SoundKind, sound: SoundPrefs | undefined, force = false) {
  if (!force && (!sound?.on || !sound.volume)) return;
  const volume = sound?.volume ?? 60;
  lastPlayed = Date.now();
  // Wake the audio before the first await, while a click still counts as you asking for sound.
  try { const ac = audio(); if (ac.state === 'suspended') ac.resume().catch(() => {}); } catch { /* no audio here */ }
  const f = await loadSound(kind);
  if (!f) { STAND_INS[kind](volume); return; }
  try {
    const buf = await bufferFor(kind, f);
    const ac = audio();
    if (ac.state === 'suspended') await ac.resume().catch(() => {});
    const src = ac.createBufferSource(); src.buffer = buf;
    const g = ac.createGain(); g.gain.value = Math.max(0, Math.min(1, volume / 100));
    src.connect(g); g.connect(ac.destination);
    src.onended = () => g.disconnect();
    src.start();
  } catch {
    // A file Web Audio can't read: say so with the built-in sound rather than silence.
    STAND_INS[kind](volume);
  }
}

/** Plays your file once and tells you whether it worked, for the Settings sheet. */
export async function canPlay(kind: SoundKind): Promise<boolean> {
  const f = await loadSound(kind);
  if (!f) return false;
  try { await bufferFor(kind, f); return true; } catch { return false; }
}

let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

/** Sets up a short burst of tones on a fresh master gain. */
function synth(volume: number, level: number, draw: (tone: Tone, noise: (at: number, len: number, freq: number, peak: number) => void) => void) {
  try {
    const ac = audio();
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const master = ac.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume / 100)) * level;
    master.connect(ac.destination);
    const t0 = ac.currentTime + 0.02;
    const tone: Tone = (f, at, len, type, peak, to) => {
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0 + at);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + at + len);
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(peak, t0 + at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g); g.connect(master); o.start(t0 + at); o.stop(t0 + at + len + 0.05);
    };
    const noise = (at: number, len: number, freq: number, peak: number) => {
      const n = Math.ceil(ac.sampleRate * len);
      const buf = ac.createBuffer(1, n, ac.sampleRate); const ch = buf.getChannelData(0);
      for (let k = 0; k < n; k++) ch[k] = (Math.random() * 2 - 1) * (1 - k / n) ** 2;
      const src = ac.createBufferSource(); src.buffer = buf;
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = freq;
      const g = ac.createGain(); g.gain.value = peak;
      src.connect(hp); hp.connect(g); g.connect(master); src.start(t0 + at);
    };
    draw(tone, noise);
    setTimeout(() => master.disconnect(), 3000);
  } catch { /* no audio here */ }
}
type Tone = (f: number, at: number, len: number, type: OscillatorType, peak: number, to?: number) => void;

const STAND_INS: Record<SoundKind, (volume: number) => void> = {
  // A drawer clunk, then two bright bells.
  payday: (v) => synth(v, 0.45, (tone, noise) => {
    tone(180, 0, 0.09, 'triangle', 0.5, 90);
    tone(1568, 0.1, 0.7, 'sine', 0.45); tone(2093, 0.1, 0.6, 'sine', 0.25);
    tone(2637, 0.22, 0.9, 'sine', 0.4); tone(3136, 0.22, 0.7, 'sine', 0.18);
    noise(0, 0.08, 2500, 0.35);
  }),
  // Two quick, soft notes, low then high, like a glass tap.
  synced: (v) => synth(v, 0.3, (tone) => {
    tone(880, 0, 0.16, 'sine', 0.5); tone(1320, 0.08, 0.24, 'sine', 0.45);
    tone(2640, 0.08, 0.12, 'sine', 0.08);
  }),
  // A rising four-note run that lands on a long shimmer.
  tier: (v) => synth(v, 0.4, (tone, noise) => {
    [523, 659, 784, 1047].forEach((f, k) => { tone(f, k * 0.09, 0.5, 'triangle', 0.4); tone(f * 2, k * 0.09, 0.3, 'sine', 0.12); });
    tone(1568, 0.36, 1.4, 'sine', 0.3); tone(2093, 0.4, 1.3, 'sine', 0.2);
    noise(0.36, 0.5, 6000, 0.12);
  }),
};

/** The accounts-updated sound, a beat after a balance changes, unless the money-in splash just played its own. */
export function playUpdated(settings: Parameters<typeof playSound>[1]) {
  setTimeout(() => { if (msSinceSound() > 1500) playSound('synced', settings); }, 400);
}
