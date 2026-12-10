// Generates pixel-art "Sugar Rush" logo variants into static/brand/:
//   logo-<n>-<name>.svg / .png (transparent) / -preview.png (on dark bg)
// Run: node scripts/gen-logo.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const SCALE = 6; // PNG pixel size
const PAD = 3; // transparent pixels around the artwork

const RAINBOW = ['#ffb3cf', '#ffd2a8', '#fff1a6', '#bff2c8', '#a9dcff', '#d1bcff'];
const LIGHT = ['#ffe3ee', '#ffeedd', '#fffbe0', '#e6fbea', '#e2f3ff', '#efe6ff'];

const FONT = {
	S: ['.####', '##...', '##...', '.###.', '...##', '...##', '####.'],
	U: ['##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '.###.'],
	G: ['.####', '##...', '##...', '##.##', '##..#', '##..#', '.####'],
	A: ['.###.', '##.##', '##.##', '#####', '##.##', '##.##', '##.##'],
	R: ['####.', '##.##', '##.##', '####.', '##.##', '##.##', '##.##'],
	H: ['##.##', '##.##', '##.##', '#####', '##.##', '##.##', '##.##'],
	' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....']
};

// Rasterise a word into face pixels: key "x,y" -> { li, gy } (letter index, glyph row)
function glyphs(text, ox, oy, s, italic = true) {
	const face = new Map();
	[...text].forEach((ch, li) => {
		const g = FONT[ch];
		const lx = ox + li * 6 * s;
		for (let gy = 0; gy < 7; gy++)
			for (let gx = 0; gx < 5; gx++) {
				if (g[gy][gx] !== '#') continue;
				for (let py = 0; py < s; py++)
					for (let px = 0; px < s; px++) {
						const y = oy + gy * s + py;
						const shear = italic ? Math.floor((7 * s - (y - oy)) / 4) : 0;
						face.set(`${lx + gx * s + px + shear},${y}`, { li, gy });
					}
			}
	});
	return face;
}

// Build the coloured mask for one word: extrusion first, then the face on top
function word(style, text, ox, oy, s, depth, letterOffset = 0) {
	const face = glyphs(text, ox, oy, s, style.italic !== false);
	const m = new Map();
	for (const [key, { li }] of face) {
		const [x, y] = key.split(',').map(Number);
		for (let k = 1; k <= depth; k++) {
			const kk = `${x + Math.ceil(k / 2)},${y + k}`;
			if (!face.has(kk)) m.set(kk, style.extrude(li + letterOffset, k, depth));
		}
	}
	for (const [key, { li, gy }] of face) {
		const [x, y] = key.split(',').map(Number);
		m.set(key, style.face({ x, y, li: li + letterOffset, gy }));
	}
	return m;
}

function render(style) {
	const mask = new Map();
	for (const w of style.layout) for (const [k, c] of word(style, ...w)) mask.set(k, c);

	// Outline (and optional outer sticker ring) around the combined lettering
	const out = new Map();
	const ring = (r, colour) => {
		for (const key of mask.keys()) {
			const [x, y] = key.split(',').map(Number);
			for (let dy = -r; dy <= r; dy++)
				for (let dx = -r; dx <= r; dx++) {
					if (r > 1 && Math.abs(dx) === r && Math.abs(dy) === r) continue; // round corners
					const k = `${x + dx},${y + dy}`;
					if (!mask.has(k)) out.set(k, colour);
				}
		}
	};
	if (style.sticker) ring(2 + style.sticker.r, style.sticker.colour);
	ring(2, style.outline);
	for (const [k, c] of mask) out.set(k, c);

	// Crop to bounds
	const pts = [...out.keys()].map((k) => k.split(',').map(Number));
	const minX = Math.min(...pts.map((p) => p[0])) - PAD, minY = Math.min(...pts.map((p) => p[1])) - PAD;
	const W = Math.max(...pts.map((p) => p[0])) - minX + 1 + PAD;
	const H = Math.max(...pts.map((p) => p[1])) - minY + 1 + PAD;
	const get = (x, y) => out.get(`${x + minX},${y + minY}`) ?? null;
	return { W, H, get };
}

// --- Styles --------------------------------------------------------------------------------------
const stacked = (sz = 3) => [
	['SUGAR', 0, 0, 3, 3],
	['RUSH', 32, 28, sz === 3 ? 3 : 2, sz === 3 ? 3 : 2, 5]
];
const stackedCentered = [
	['SUGAR', 0, 0, 3, 3],
	['RUSH', 9, 26, 3, 3, 5]
];

const STYLES = [
	{
		name: 'pastel',
		outline: '#5b3fa8',
		layout: stacked(2),
		extrude: (li) => [...RAINBOW.slice(0, 5), RAINBOW[5], RAINBOW[0], RAINBOW[4], RAINBOW[3]][li],
		face: ({ x, y, li, gy }) => {
			const c = [...LIGHT.slice(0, 5), LIGHT[5], LIGHT[0], LIGHT[4], LIGHT[3]][li];
			return gy === 6 || (gy === 5 && (x + y) % 2 === 0) ? c : '#ffffff';
		}
	},
	{
		name: 'bubblegum',
		outline: '#7a2a5a',
		sticker: { r: 2, colour: '#ffffff' },
		layout: stacked(2),
		extrude: () => '#c9558a',
		face: ({ x, y, gy }) =>
			gy === 0 ? '#ffffff' : gy === 1 && (x + y) % 2 === 0 ? '#ffffff' : gy >= 5 ? '#ffb8d4' : '#ffd6e6'
	},
	{
		name: 'candy-stripe',
		outline: '#6b2550',
		layout: stacked(2),
		extrude: () => '#ff8fb8',
		face: ({ x, y }) => (Math.floor((x + y) / 3) % 2 === 0 ? '#ffffff' : '#ffc4da')
	},
	{
		name: 'one-line',
		outline: '#4b2f8f',
		layout: [['SUGAR RUSH', 0, 0, 3, 3]],
		extrude: () => '#8a6fd8',
		face: ({ x, y, gy }) => {
			// Pastel rainbow running top to bottom through every letter
			const i = Math.min(5, Math.floor((gy * 6) / 7));
			return gy === 0 ? '#ffffff' : RAINBOW[i];
		}
	},
	{
		name: 'mint',
		outline: '#2f6b74',
		sticker: { r: 2, colour: '#e6fbea' },
		layout: stackedCentered,
		extrude: (li, k) => (k === 1 ? '#bff2c8' : '#8fdcc0'),
		face: ({ x, y, gy }) => (gy === 6 || (gy === 5 && (x + y) % 2 === 0) ? '#d8f6ff' : '#ffffff')
	},
	{
		name: 'sticker',
		outline: '#5b3fa8',
		sticker: { r: 2, colour: '#ffffff' },
		layout: stackedCentered,
		extrude: (li) => [...RAINBOW.slice(0, 5), RAINBOW[5], RAINBOW[0], RAINBOW[4], RAINBOW[3]][li],
		face: ({ x, y, li, gy }) => {
			const c = [...LIGHT.slice(0, 5), LIGHT[5], LIGHT[0], LIGHT[4], LIGHT[3]][li];
			return gy === 6 || (gy === 5 && (x + y) % 2 === 0) ? c : '#ffffff';
		}
	}
];

// --- Export --------------------------------------------------------------------------------------
const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (b) => {
	let c = 0xffffffff;
	for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

function png({ W, H, get }, bg) {
	const w = W * SCALE, h = H * SCALE;
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const c = get(Math.floor(x / SCALE), Math.floor(y / SCALE)) ?? bg;
			if (!c) continue;
			const o = y * (w * 4 + 1) + 1 + x * 4;
			raw[o] = parseInt(c.slice(1, 3), 16);
			raw[o + 1] = parseInt(c.slice(3, 5), 16);
			raw[o + 2] = parseInt(c.slice(5, 7), 16);
			raw[o + 3] = 255;
		}
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(td));
		return Buffer.concat([len, td, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

function svg({ W, H, get }) {
	let rects = '';
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; ) {
			const c = get(x, y);
			if (!c) { x++; continue; }
			let x2 = x;
			while (x2 + 1 < W && get(x2 + 1, y) === c) x2++;
			rects += `<rect x="${x}" y="${y}" width="${x2 - x + 1}" height="1" fill="${c}"/>`;
			x = x2 + 1;
		}
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * SCALE}" height="${H * SCALE}" shape-rendering="crispEdges">${rects}</svg>\n`;
}

mkdirSync('static/brand', { recursive: true });
STYLES.forEach((style, i) => {
	const img = render(style);
	const base = `static/brand/logo-${i + 1}-${style.name}`;
	writeFileSync(`${base}.svg`, svg(img));
	writeFileSync(`${base}.png`, png(img, null));
	writeFileSync(`${base}-preview.png`, png(img, '#1a0f3a'));
	console.log(`wrote ${base}.{svg,png} + preview`);
});
