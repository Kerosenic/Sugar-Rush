// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			journalDialog?: { kind: 'capture' | 'gap' | 'review'; date: string; start: number; id?: string };
			taskSheet?: string;
		}
		// interface Platform {}
	}
}

export {};
