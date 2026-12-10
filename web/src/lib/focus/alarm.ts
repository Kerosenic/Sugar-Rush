// Timer alarm: a synthesized default chime (WebAudio, no asset) or a device-local custom mp3 cropped to a short segment.
// The custom sound lives in IndexedDB; the choice and volume live in localStorage. Nothing here is synced to the server.

export interface CustomAlarm { blob: Blob; name: string; startSec: number; endSec: number; volume: number }
export interface AlarmPrefs { kind: 'default' | 'custom'; volume: number }

export const MAX_SEGMENT_SEC = 30;
const PREFS_KEY = 'candy-focus-alarm';
const DB_NAME = 'candy-focus';
const STORE = 'alarm';
const KEY = 'custom';

let ctx: AudioContext | null = null;
let decoded: { blob: Blob; buffer: AudioBuffer } | null = null;
let playing: AudioScheduledSourceNode[] = [];

/** Create/resume the audio context; call from a user gesture (Start) so later alarms may sound */
export function audio(): AudioContext | null {
	if (typeof AudioContext === 'undefined') return null;
	ctx ??= new AudioContext();
	if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
	return ctx;
}

export function prefs(): AlarmPrefs {
	try {
		const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
		if (v && (v.kind === 'default' || v.kind === 'custom') && typeof v.volume === 'number') return { kind: v.kind, volume: Math.min(1, Math.max(0, v.volume)) };
	} catch { /* Fall through to defaults */ }
	return { kind: 'default', volume: 0.8 };
}
export function savePrefs(p: AlarmPrefs) {
	try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* Session-only if storage is unavailable */ }
}

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(DB_NAME, 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const tx = db.transaction(STORE, mode);
			const r = run(tx.objectStore(STORE));
			tx.oncomplete = () => { db.close(); resolve(r.result as T); };
			tx.onerror = () => { db.close(); reject(tx.error); };
		};
	});
}
export const loadCustom = () => idb<CustomAlarm | undefined>('readonly', (s) => s.get(KEY)).catch(() => undefined);
export const saveCustom = (a: CustomAlarm) => idb<void>('readwrite', (s) => s.put(a, KEY));
export const removeCustom = () => idb<void>('readwrite', (s) => s.delete(KEY));

export async function decode(blob: Blob): Promise<AudioBuffer> {
	if (decoded?.blob === blob) return decoded.buffer;
	const c = audio();
	if (!c) throw new Error('Audio is not supported in this browser');
	const buffer = await c.decodeAudioData(await blob.arrayBuffer());
	decoded = { blob, buffer };
	return buffer;
}

export function stop() {
	for (const s of playing) { try { s.stop(); } catch { /* Already ended */ } }
	playing = [];
}

/** Play a decoded buffer between start and end seconds */
export function playSegment(buffer: AudioBuffer, startSec: number, endSec: number, volume: number) {
	const c = audio();
	if (!c) return;
	stop();
	const src = c.createBufferSource();
	const gain = c.createGain();
	src.buffer = buffer;
	gain.gain.value = volume;
	src.connect(gain).connect(c.destination);
	const len = Math.max(0.05, Math.min(MAX_SEGMENT_SEC, endSec - startSec));
	// Short fade-out so a hard crop does not click
	gain.gain.setValueAtTime(volume, c.currentTime + Math.max(0, len - 0.08));
	gain.gain.linearRampToValueAtTime(0, c.currentTime + len);
	src.start(0, startSec, len);
	playing = [src];
}

/** Default chime: three soft bell tones */
export function chime(volume: number) {
	const c = audio();
	if (!c) return;
	stop();
	const t0 = c.currentTime + 0.02;
	[[880, 0], [1174.66, 0.18], [1318.51, 0.36]].forEach(([freq, at]) => {
		for (const [mult, amp] of [[1, 1], [2, 0.25]]) {
			const osc = c.createOscillator();
			const gain = c.createGain();
			osc.type = 'sine';
			osc.frequency.value = freq * mult;
			gain.gain.setValueAtTime(0.0001, t0 + at);
			gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.35 * amp * volume), t0 + at + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.4);
			osc.connect(gain).connect(c.destination);
			osc.start(t0 + at);
			osc.stop(t0 + at + 1.5);
			playing.push(osc);
		}
	});
}

/** Play the configured alarm (custom falls back to the chime if missing or undecodable) */
export async function ring() {
	const p = prefs();
	if (p.kind === 'custom') {
		const a = await loadCustom();
		if (a) {
			try { return playSegment(await decode(a.blob), a.startSec, a.endSec, p.volume); } catch { /* Fall back to the chime */ }
		}
	}
	chime(p.volume);
}

/** Ask for notification permission once (on the first Start); a denial is simply ignored */
export function askNotify() {
	if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
	try { void Notification.requestPermission().catch(() => {}); } catch { /* Old callback-style API */ }
}
export function notify(title: string, body: string) {
	if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
	try { new Notification(title, { body, tag: 'candy-focus' }); } catch { /* Mobile browsers require a service worker; the chime still plays */ }
}
