// Converts an Obsidian TODO LIST.md into a Sugar Rush backup JSON:
//   node scripts/md-to-backup.ts "TODO LIST.md" [done-at.json] > backup.json
// The second argument is optional: { "<task path>": "<ISO time>" }, usually reconstructed from git history (see README).
// The input file is only read; afterwards use the Settings page "Choose backup file" to preview and then import
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const file = process.argv[2];
if (!file) {
	console.error('Usage: node scripts/md-to-backup.ts "TODO LIST.md" [done-at.json] > backup.json');
	process.exit(1);
}

/** Completion times reconstructed from git history: the key is a "parent > child" path, duplicates get a #2 suffix */
const doneAt: Record<string, string> = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : {};

const STATUS: Record<string, string> = { ' ': 'todo', '/': 'doing', x: 'done', X: 'done', '-': 'cancelled', '>': 'delayed' };
const now = new Date().toISOString();

interface Out {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: string;
	tier: number | null;
	flag: string | null;
	note: null;
	source: string;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	deleted_at: null;
}

const tasks: Out[] = [];
const stack: { depth: number; id: string; raw: string }[] = [];
const posOf = new Map<string, number>();
const pathCount = new Map<string, number>();
let section: 'todo' | 'delayed' | 'archive' | 'skip' = 'skip';
let archiveTier: number | null = null;

for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
	const h1 = /^# (.+)$/.exec(raw);
	if (h1) {
		const name = h1[1].trim().toLowerCase();
		section = name === 'to do' || name === 'todo' ? 'todo' : name === 'delayed' ? 'delayed' : name === 'archived' ? 'archive' : 'skip';
		stack.length = 0;
		continue;
	}
	const h2 = /^## T([1-4])/.exec(raw);
	if (h2 && section === 'archive') {
		archiveTier = Number(h2[1]);
		stack.length = 0;
		continue;
	}
	if (section === 'skip') continue;

	const m = /^(\t*)- \[(.)\] ?(.*)$/.exec(raw);
	if (!m) continue;
	const depth = m[1].length;
	const mark = m[2];
	const titleRaw = m[3].trim();
	if (!titleRaw) continue;
	let title = titleRaw;

	while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
	const parent = stack.length ? stack[stack.length - 1].id : null;

	// Path key matching the git-reconstruction script (uses the raw title before the tier prefix is stripped, duplicates get a number)
	const pathKey = [...stack.map((s) => s.raw), titleRaw].join(' > ');
	const n = (pathCount.get(pathKey) ?? 0) + 1;
	pathCount.set(pathKey, n);
	const histKey = n > 1 ? `${pathKey}#${n}` : pathKey;

	let tier: number | null = null;
	if (parent === null) {
		const t = /^[Tt]([1-4])\s+(.+)$/.exec(title);
		if (t) {
			tier = Number(t[1]);
			title = t[2].trim();
		} else if (section === 'archive') tier = archiveTier;
	}

	let status = STATUS[mark] ?? 'todo';
	if (section === 'delayed' && parent === null) status = 'delayed';
	if (section === 'archive' && parent === null && status !== 'cancelled') status = 'done';
	const flag = mark === '!' ? 'important' : mark === '*' ? 'star' : null;

	const key = parent ?? 'root:' + section;
	const pos = (posOf.get(key) ?? 0) + 1;
	posOf.set(key, pos);

	// Completion time: prefer the real time reconstructed from git history; otherwise fall back to the sentinel date (counted in totals only, not by date)
	const hist = doneAt[histKey];
	const completed_at = status === 'done' ? (hist ?? '1970-01-01T00:00:00.000Z') : null;

	const id = randomUUID();
	tasks.push({
		id,
		parent_id: parent,
		pos,
		title,
		status,
		tier,
		flag,
		note: null,
		source: 'import',
		source_ref: null,
		created_at: now,
		updated_at: now,
		completed_at,
		deleted_at: null
	});
	stack.push({ depth, id, raw: titleRaw });
}

const matched = tasks.filter((t) => t.completed_at && t.completed_at !== '1970-01-01T00:00:00.000Z').length;
const done = tasks.filter((t) => t.status === 'done').length;
console.error(`Parsed ${tasks.length} tasks (${tasks.filter((t) => !t.parent_id).length} top-level, ${done} completed, ${matched} of them with real completion times)`);
console.log(JSON.stringify({ version: 1, exported_at: now, tasks }, null, 2));
