// Sugar Rush pixel logo: a pastel wrapped candy (the same sprite style as the jar candies), optionally on a dark app tile.
// Built from rules rather than typed out, so the 32×32 mark, the 16×16 favicon and the PNG icons stay identical in style.
// Used by scripts/gen-icons.mjs (icon.svg and the PNG app icons).

export const LOGO_PALETTE = {
	k: '#1d1f22', // app tile (the old icon's dark background)
	p: '#ffb3d9', // candy (--pink)
	d: '#f6a2cd', // soft shade, bottom right
	o: '#e48bb8', // outline: a deeper pastel pink, never black
	w: '#fff2f8', // shine (--pink-soft)
	P: '#ffd6eb', // wrapper, paler than the candy
	q: '#ffe9f4' // wrapper highlight
} as const;
export type LogoColor = keyof typeof LOGO_PALETTE;

/** Rows of palette keys ('.' = transparent). size 32 for the mark, 16 for the favicon */
export function logoGrid(size: 16 | 32, tile = true): string[] {
	const N = size;
	const s = N / 32;
	const g: string[][] = Array.from({ length: N }, () => Array<string>(N).fill('.'));
	const set = (x: number, y: number, c: LogoColor) => { if (x >= 0 && y >= 0 && x < N && y < N) g[y][x] = c; };

	// Dark tile with stepped (pixel-circle) corners
	if (tile) {
		const rt = Math.round(6 * s);
		for (let y = 0; y < N; y++) {
			const k = y < rt ? rt - y - 0.5 : y >= N - rt ? y - (N - rt) + 0.5 : -1;
			const inset = k < 0 ? 0 : rt - Math.round(Math.sqrt(rt * rt - k * k));
			for (let x = inset; x < N - inset; x++) set(x, y, 'k');
		}
	}

	const R = 8 * s;
	const c = N / 2;
	const inside = (i: number, j: number) => (i + 0.5 - c) ** 2 + (j + 0.5 - c) ** 2 <= R * R;

	// Wrapper ends: pinched against the candy, fanning out to an outlined tip
	const wing = Math.max(2, Math.round(5 * s));
	const left = Math.round(c - R);
	const right = Math.round(c + R) - 1;
	for (let k = 0; k < wing; k++) {
		const half = Math.max(1, Math.round((1 + k) * Math.max(s, 0.75)));
		const top = c - half;
		for (const x of [left - 1 - k, right + 1 + k]) {
			for (let y = top; y < c + half; y++) set(x, y, y === top + 1 && k > 0 && k < wing - 1 ? 'q' : 'P');
			set(x, top, 'o');
			set(x, c + half - 1, 'o');
			if (k === wing - 1) for (let y = top; y < c + half; y++) set(x, y, 'o');
		}
	}

	// The candy: outline, fill, soft shade bottom right, shine top left, plus a pastel swirl stripe on the big mark
	for (let j = 0; j < N; j++) {
		for (let i = 0; i < N; i++) {
			if (!inside(i, j)) continue;
			const edge = !inside(i - 1, j) || !inside(i + 1, j) || !inside(i, j - 1) || !inside(i, j + 1);
			if (edge) { set(i, j, 'o'); continue; }
			const nx = (i + 0.5 - c) / R;
			const ny = (j + 0.5 - c) / R;
			const light = -(nx + ny) / Math.SQRT2;
			let col: LogoColor = 'p';
			if (light < -0.35) col = 'd';
			if (size === 32) {
				// Diagonal swirl bands, like a striped hard candy
				const band = (i - j + 64) % 6;
				if (band === 0 && nx * nx + ny * ny < 0.72) col = col === 'd' ? 'p' : 'P';
			}
			if (light > 0.5 && nx * nx + ny * ny < 0.62) col = 'w';
			set(i, j, col);
		}
	}
	if (size === 16) set(Math.floor(c - R / 2), Math.floor(c - R / 2), 'w');
	return g.map((r) => r.join(''));
}

/** SVG markup for a logo grid: one path per colour, made of horizontal runs, with crisp edges */
export function logoSvg(rows: string[], attrs = ''): string {
	const n = rows.length;
	const paths = new Map<string, string>();
	rows.forEach((row, y) => {
		for (let x = 0; x < row.length; ) {
			const ch = row[x];
			if (ch === '.') { x++; continue; }
			let w = 1;
			while (row[x + w] === ch) w++;
			paths.set(ch, (paths.get(ch) ?? '') + `M${x} ${y}h${w}v1h${-w}z`);
			x += w;
		}
	});
	const body = [...paths].map(([ch, d]) => `<path fill="${LOGO_PALETTE[ch as LogoColor]}" d="${d}"/>`).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"${attrs ? ' ' + attrs : ''}>${body}</svg>`;
}
