// Regenerate the app icons from the pixel logo in src/lib/logo.ts: icon.svg plus the PNG favicon / touch / PWA icons.
// Run by hand after changing the logo (node scripts/gen-icons.mjs) and commit the outputs; it is not part of the build.
// No dependencies: a minimal PNG encoder on node:zlib, nearest-neighbour scaling so the pixels stay crisp.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { logoGrid, logoSvg, LOGO_PALETTE } from '../src/lib/logo.ts';

const out = (name) => new URL(`../static/${name}`, import.meta.url);

const CRC = new Uint32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buf) => {
	let c = 0xffffffff;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
};
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];

/** Draw a palette grid scaled by `scale`, offset by `pad` pixels, onto a size×size canvas filled with `bg` */
function png(rows, size, scale, pad = 0, bg = null) {
	const px = Buffer.alloc(size * size * 4);
	if (bg) for (let i = 0; i < size * size; i++) px.set(hex(bg), i * 4);
	rows.forEach((row, y) => {
		[...row].forEach((ch, x) => {
			if (ch === '.') return;
			const rgba = hex(LOGO_PALETTE[ch]);
			for (let dy = 0; dy < scale; dy++)
				for (let dx = 0; dx < scale; dx++) px.set(rgba, ((pad + y * scale + dy) * size + pad + x * scale + dx) * 4);
		});
	});
	const raw = Buffer.alloc(size * (size * 4 + 1));
	for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const big = logoGrid(32);
const small = logoGrid(16);
writeFileSync(out('icon.svg'), logoSvg(big) + '\n');
writeFileSync(out('icon-32.png'), png(small, 32, 2));
writeFileSync(out('icon-192.png'), png(big, 192, 6));
writeFileSync(out('icon-512.png'), png(big, 512, 16));
// Apple touch icon: opaque (iOS rounds the corners itself), the 32-grid at ×5 centred on the tile colour
writeFileSync(out('icon-180.png'), png(logoGrid(32, false), 180, 5, 10, LOGO_PALETTE.k));
console.log('[icons] wrote icon.svg, icon-32.png, icon-180.png, icon-192.png, icon-512.png');
