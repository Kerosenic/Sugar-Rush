// Time buckets: user-editable groups; each entry picks one or none, and stats total time per bucket. Five are seeded by the v7 migration; they can be renamed and deleted like any added later.
// Each bucket stores its chart color (v9). Deleting a bucket clears it from the entries that used it.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { BUCKET_COLORS, type Bucket, type BucketInput } from './model.ts';

const MAX_BUCKETS = 20;

export function listBuckets(db: DatabaseSync): Bucket[] {
	return db.prepare('SELECT id, name, color FROM time_bucket ORDER BY pos, rowid').all()
		.map((r) => ({ id: String(r.id), name: String(r.name), color: String(r.color) }));
}

/** The first palette color no bucket uses yet; once all are taken, cycle by position */
function nextColor(used: string[], index: number) {
	const taken = new Set(used.map((c) => c.toLowerCase()));
	return BUCKET_COLORS.find((c) => !taken.has(c.toLowerCase())) ?? BUCKET_COLORS[index % BUCKET_COLORS.length];
}

function sameName(db: DatabaseSync, name: string, id: string | null) {
	if (db.prepare('SELECT 1 FROM time_bucket WHERE name=? AND id IS NOT ?').get(name, id)) throw conflict('BUCKET_EXISTS', 'A bucket with this name already exists');
}

export function createBucket(db: DatabaseSync, name: string, color?: string): Bucket {
	const list = listBuckets(db);
	if (list.length >= MAX_BUCKETS) throw badRequest(`At most ${MAX_BUCKETS} time buckets`);
	sameName(db, name, null);
	const id = 'b-' + randomUUID().slice(0, 8);
	const value = color ?? nextColor(list.map((b) => b.color), list.length);
	db.prepare('INSERT INTO time_bucket(id,name,color,pos) VALUES(?,?,?,(SELECT COALESCE(MAX(pos),-1)+1 FROM time_bucket))').run(id, name, value);
	return { id, name, color: value };
}

/** Renames a bucket and, when given, recolors it */
export function updateBucket(db: DatabaseSync, id: string, name: string, color?: string): Bucket {
	const row = db.prepare('SELECT color FROM time_bucket WHERE id=?').get(id);
	if (!row) throw notFound('Bucket');
	sameName(db, name, id);
	const value = color ?? String(row.color);
	db.prepare('UPDATE time_bucket SET name=?, color=? WHERE id=?').run(name, value, id);
	return { id, name, color: value };
}

/** Entries in the bucket keep everything else; their bucket becomes none */
export function removeBucket(db: DatabaseSync, id: string) {
	if (!db.prepare('SELECT 1 FROM time_bucket WHERE id=?').get(id)) throw notFound('Bucket');
	db.prepare("UPDATE time_entry SET data=json_set(data,'$.bucket',json('null')) WHERE json_extract(data,'$.bucket')=?").run(id);
	db.prepare('DELETE FROM time_bucket WHERE id=?').run(id);
}

export function hasBucket(db: DatabaseSync, id: string) {
	return Boolean(db.prepare('SELECT 1 FROM time_bucket WHERE id=?').get(id));
}

export function restoreBuckets(db: DatabaseSync, list: BucketInput[]) {
	if (list.length > MAX_BUCKETS) throw badRequest(`At most ${MAX_BUCKETS} time buckets`);
	if (new Set(list.map((b) => b.id)).size !== list.length) throw badRequest('Duplicate bucket IDs in the backup');
	if (new Set(list.map((b) => b.name.toLowerCase())).size !== list.length) throw badRequest('Duplicate bucket names in the backup');
	db.exec('DELETE FROM time_bucket');
	const insert = db.prepare('INSERT INTO time_bucket(id,name,color,pos) VALUES(?,?,?,?)');
	// Backups from before v9 carry no colors: give them the colors they were drawn in (by position)
	list.forEach((b, i) => insert.run(b.id, b.name, b.color ?? BUCKET_COLORS[i % BUCKET_COLORS.length], i));
}
