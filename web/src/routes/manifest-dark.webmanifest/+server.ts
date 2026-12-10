import { json } from '@sveltejs/kit';
import baseManifest from '../../../static/manifest.webmanifest?raw';

export const prerender = true;

export function GET() {
	return json(
		{ ...JSON.parse(baseManifest), theme_color: '#121315', background_color: '#121315' },
		{ headers: { 'content-type': 'application/manifest+json' } }
	);
}
