import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { tx } from '../db.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { TZ_APP } from '../config.ts';
import { bucketSchema, day, entryFields, id, parse, prefsSchema, tagSchema } from './model.ts';
import { categoryInput, createCategory, listCategories, removeCategory, updateCategory } from './categories.ts';
import { applySleep, asTag, createEntries, entries, entriesByTag, one, saveSettings, settings, splitEntry, tags, tagUsage, writeEntry } from './entries.ts';
import { summarize } from './stats.ts';
import { offlineSet } from '../offline.ts';
import { createBucket, listBuckets, removeBucket, updateBucket } from './buckets.ts';

async function body(c: Context) {
	return c.req.json().catch(() => { throw badRequest('Request body must be JSON'); });
}
function range(c: Context) {
	const date = c.req.query('date');
	const from = parse(day, date ?? c.req.query('from') ?? today());
	const to = parse(day, date ?? c.req.query('to') ?? from);
	const days = (Date.parse(to) - Date.parse(from))/86400000 + 1;
	if (days < 1 || days > 366) throw badRequest('Range must be between 1 and 366 days');
	return { from, to, days };
}

export function timeRoutes(db: DatabaseSync) {
	const r = new Hono();
	r.get('/config', (c) => c.json({ today: today(), time_zone: TZ_APP, categories: listCategories(db), buckets: listBuckets(db), settings: settings(db), tags: tags(db), tag_usage: tagUsage(db) }));
	r.put('/settings', async (c) => {
		const p = parse(prefsSchema, await body(c));
		saveSettings(db, p);
		return c.json(p);
	});
	r.post('/categories', async (c) => {
		const input = parse(categoryInput, await body(c));
		return c.json(tx(db, () => createCategory(db, input)), 201);
	});
	r.put('/categories/:id', async (c) => {
		const input = parse(categoryInput, await body(c));
		return c.json(tx(db, () => updateCategory(db, c.req.param('id'), input)));
	});
	r.delete('/categories/:id', (c) => c.json({ category: tx(db, () => removeCategory(db, c.req.param('id'))) }));
	const bucketInput = bucketSchema.pick({ name: true, color: true });
	r.post('/buckets', async (c) => {
		const { name, color } = parse(bucketInput, await body(c));
		return c.json(tx(db, () => createBucket(db, name, color)), 201);
	});
	r.put('/buckets/:id', async (c) => {
		const { name, color } = parse(bucketInput, await body(c));
		return c.json(tx(db, () => updateBucket(db, c.req.param('id'), name, color)));
	});
	r.delete('/buckets/:id', (c) => {
		tx(db, () => removeBucket(db, c.req.param('id')));
		return c.body(null, 204);
	});
	r.post('/tags', async (c) => {
		// `kind` is ignored: clients from before the tag merge may still send it from an offline queue
		const t = parse(tagSchema.omit({ id:true, archived:true }).extend({ create_only: z.boolean().optional(), kind: z.unknown().optional() }), await body(c));
		const result = db.prepare('INSERT INTO time_tag(id,name,description) VALUES(?,?,?) ON CONFLICT(name) DO NOTHING')
			.run(randomUUID(),t.name,t.description);
		const tag = asTag(db.prepare('SELECT * FROM time_tag WHERE name=?').get(t.name)!);
		if (tag.archived) throw conflict('TAG_ARCHIVED', 'A tag with this name is archived; restore it in Settings');
		if (!result.changes && t.create_only) throw conflict('TAG_EXISTS', 'A tag with this name already exists');
		return c.json(tag);
	});
	r.patch('/tags/:id', async (c) => {
		const t = parse(tagSchema.pick({ name:true, description:true }).extend({ archived: z.boolean().optional() }), await body(c));
		const id = c.req.param('id');
		if (!db.prepare('SELECT 1 FROM time_tag WHERE id=?').get(id)) throw notFound('Tag');
		if (db.prepare('SELECT 1 FROM time_tag WHERE name=? AND id<>?').get(t.name,id)) {
			throw conflict('TAG_EXISTS', 'A tag with this name already exists');
		}
		db.prepare('UPDATE time_tag SET name=?,description=?,archived=COALESCE(?,archived) WHERE id=?')
			.run(t.name,t.description,t.archived === undefined ? null : Number(t.archived),id);
		return c.body(null,204);
	});
	r.get('/entries', (c) => {
		const tag = c.req.query('tag');
		if (tag !== undefined) {
			const before = c.req.query('before');
			const limit = parse(z.coerce.number().int().min(1).max(100), c.req.query('limit') ?? 50);
			return c.json(entriesByTag(db, parse(id,tag), before === undefined ? null : parse(day,before), limit));
		}
		const { from,to } = range(c);
		return c.json(entries(db,from,to));
	});
	r.get('/suggestions', (c) => {
		const category_id = parse(entryFields.shape.category_id,c.req.query('category_id'));
		const rows = db.prepare(`SELECT json_extract(data,'$.title') AS title FROM time_entry
			WHERE json_extract(data,'$.category_id')=? GROUP BY title ORDER BY COUNT(*) DESC, MAX(date) DESC, MAX(start_min) DESC LIMIT 10`).all(category_id);
		return c.json(rows.map((r) => r.title));
	});
	r.post('/entries', async (c) => {
		const raw = await body(c);
		const inputs = parse(z.array(entryFields).min(1).max(500), Array.isArray(raw) ? raw : [raw]);
		return c.json(tx(db, () => inputs.flatMap((e) => createEntries(db,e))),201);
	});
	r.patch('/entries/:id', async (c) => {
		const raw = await body(c);
		const parsed = parse(entryFields.omit({source_ref:true}).partial(), raw);
		const patch = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(raw,key)));
		return c.json(tx(db, () => {
			const e = one(db,c.req.param('id'),c.req.header('If-Match'));
			return writeEntry(db,{ ...e, ...patch, updated_at: nowISO() },true);
		}));
	});
	r.post('/entries/:id/split', async (c) => {
		const { split_at_min } = parse(z.strictObject({ split_at_min:z.number().int() }), await body(c));
		return c.json(tx(db, () => splitEntry(db,one(db,c.req.param('id'),c.req.header('If-Match')),split_at_min)));
	});
	r.delete('/entries/:id', (c) => {
		tx(db, () => {
			const e = one(db,c.req.param('id'),c.req.header('If-Match'));
			db.prepare('DELETE FROM time_entry WHERE id=?').run(e.id);
		});
		return c.body(null,204);
	});
	r.post('/sleep/apply', (c) => c.json(tx(db, () => applySleep(db,parse(day,c.req.query('date'))))));
	r.get('/stats', (c) => {
		const { from,to,days } = range(c);
		// Offline days (switched off in the candy jar) are left out of review totals and insights
		const off = offlineSet(db);
		return c.json(summarize(entries(db,from,to).filter((e) => !off.has(e.date)),tags(db),{ from,to,days,off },listCategories(db),listBuckets(db)));
	});
	return r;
}
