<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { onMount, untrack } from 'svelte';
	import { afterNavigate, goto, pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { ApiError, errorText } from '#lib/api.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import { watchJournal } from '#lib/time/cache.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import { calendarDate, Journal, MAX_RANGE_DAYS, type JournalMode, type JournalSpan } from '#lib/time/journal.svelte.ts';
	import { time, timeline, shiftDay, nextGap, clock, duration, entryColor, skipped, isStolen, compareTagNames, weekday, SKIPPED, WEEKDAY_NAMES, type Entry, type Slot, type Tag } from '#lib/time/client.ts';
	import Capture from '#lib/time/Capture.svelte';
	import Review from '#lib/time/Review.svelte';
	import Insights from '#lib/time/Insights.svelte';
	import Sheet from '#lib/Sheet.svelte';
	import DayOverview from '#lib/time/DayOverview.svelte';

	const journal = new Journal();
	const slots = $derived(timeline(journal.rows ?? []));
	const cursor = $derived(nextGap(slots));
	const review = $derived(journal.mode === 'review');
	let busy = $state(false);
	let sheetBusy = $state(false), sheetDirty = $state(false);
	let sheet = $state<ReturnType<typeof Sheet>>();
	let mounted = false;
	let overlay = $state.raw<{ descriptor: NonNullable<App.PageState['journalDialog']>; slot: Slot } | null>(null);
	const hasPendingCapture = $derived(outbox.rows.some(entry => entry.date === journal.date));
	const canWrite = $derived(!journal.offline && !busy && journal.rows !== null && !hasPendingCapture);
	const canCapture = $derived(!busy && !!journal.config && !!journal.date && (journal.rows !== null || journal.offline));

	// Tag filter: a cross-date list of the tag's entries, newest first, loaded a page of whole days at a time
	let tagFilter = $state<string | null>(null);
	let tagged = $state.raw<Entry[]>([]);
	let taggedNext = $state<string | null>(null);
	let taggedLoading = $state(false), taggedError = $state('');
	let taggedRequest = 0;
	const filterTag = $derived(tagFilter ? journal.config?.tags.find(t => t.id === tagFilter) : undefined);
	const tagOptions = $derived((journal.config?.tags ?? []).filter(t => !t.archived || t.id === tagFilter).sort(compareTagNames));
	const taggedDays = $derived(tagged.reduce<{ date: string; entries: Entry[] }[]>((days, e) => {
		const last = days.at(-1);
		if (last?.date === e.date) last.entries.push(e); else days.push({ date: e.date, entries: [e] });
		return days;
	}, []));
	const tagParam = (url: URL) => {
		const value = url.searchParams.get('tag');
		return value && /^[\w-]{1,64}$/.test(value) ? value : null;
	};

	async function loadTagged(more = false) {
		const tag = tagFilter;
		if (!tag) return;
		const request = ++taggedRequest;
		taggedLoading = true;
		taggedError = '';
		try {
			const result = await time.byTag(tag, more ? taggedNext : null);
			if (request !== taggedRequest || !mounted) return;
			tagged = more ? [...tagged, ...result.entries] : result.entries;
			taggedNext = result.next_before;
		} catch (e) {
			if (request === taggedRequest && mounted) taggedError = errorText(e);
		} finally {
			if (request === taggedRequest) taggedLoading = false;
		}
	}

	function setTag(tag: string | null, updateUrl = true) {
		taggedRequest++;
		tagFilter = tag;
		tagged = [];
		taggedNext = null;
		taggedError = '';
		taggedLoading = false;
		if (updateUrl) void replaceState(viewUrl(), page.state);
		if (tag) void loadTagged();
	}

	function openTagged(e: Entry) {
		setTag(null);
		navigate(e.date);
	}

	function viewUrl() {
		const url = new URL(page.url.href);
		if (journal.date) url.searchParams.set('date', journal.date);
		if (review) url.searchParams.set('view', 'review'); else url.searchParams.delete('view');
		if (review && journal.span !== 'day') url.searchParams.set('span', journal.span); else url.searchParams.delete('span');
		if (review && journal.span === 'custom') url.searchParams.set('from', journal.from); else url.searchParams.delete('from');
		if (tagFilter) url.searchParams.set('tag', tagFilter); else url.searchParams.delete('tag');
		return url;
	}

	const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

	/**
	 * Selects `date` as the log day (and the last day of the review range). A custom range keeps
	 * its length when only the day moves (arrows, Today), unless an explicit `from` is given.
	 */
	function navigate(date: string, mode = journal.mode, span = journal.span, from?: string) {
		if (!calendarDate(date) || busy) return;
		const previousRange = journal.from;
		const previousDate = journal.date;
		if (span === 'custom') {
			// Entering Custom starts from the range on screen (e.g. the last 7 days)
			const start = journal.span === 'custom' && journal.customFrom ? journal.customFrom : journal.from;
			from = from ?? shiftDay(date, 1 - dayCount(start, journal.date));
			if (from > date) from = date;
			if (dayCount(from, date) > MAX_RANGE_DAYS) from = shiftDay(date, 1 - MAX_RANGE_DAYS);
			if (journal.span !== 'custom') single = from === date;
		}
		journal.select(date);
		journal.mode = mode;
		journal.span = span;
		journal.customFrom = span === 'custom' ? from! : '';
		void replaceState(viewUrl(), page.state);
		if (previousDate !== date || previousRange !== journal.from || !journal.rows) void journal.refresh();
	}

	const spans: { id: JournalSpan; short: string; long: string }[] = [
		{ id: 'day', short: 'Day', long: 'Day summary' }, { id: 'week', short: '7 days', long: 'Last 7 days' },
		{ id: 'month', short: '30 days', long: 'Last 30 days' }, { id: 'custom', short: 'Custom', long: 'Custom' }];
	// Custom range: one day or an interval; both end on the selected date
	let single = $state(true);
	const rangeFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	function setFrom(value: string) {
		if (calendarDate(value)) navigate(value > journal.date ? value : journal.date, 'review', 'custom', value);
	}
	function setTo(value: string) {
		if (!calendarDate(value)) return;
		const from = value < journal.from ? value : dayCount(journal.from, value) > MAX_RANGE_DAYS ? shiftDay(value, 1 - MAX_RANGE_DAYS) : journal.from;
		navigate(value, 'review', 'custom', from);
	}
	function setSingle(value: boolean) {
		single = value;
		if (value) navigate(journal.date, 'review', 'custom', journal.date);
	}

	function show(kind: 'capture' | 'gap' | 'review', slot?: Slot) {
		if (!slot || busy || (kind !== 'review' && !canCapture)) return;
		const descriptor = { kind, date: journal.date, start: slot.start, id: slot.entry?.id };
		const navigate = page.state.journalDialog ? replaceState : pushState;
		void navigate(viewUrl(), { ...page.state, journalDialog: descriptor });
	}

	/** From the review summary: open a day's review, and one of its entries when given */
	function openDay(date: string, entry?: { id: string; start_min: number }) {
		if (busy) return;
		const slot = entry && journal.date === date && journal.from === date ? slots.find(s => s.entry?.id === entry.id) : undefined;
		if (slot) return show('review', slot);
		navigate(date, 'review', 'day');
		window.scrollTo({ top: 0 });
		// The dialog effect resolves the entry once the day's rows load
		if (entry) void pushState(viewUrl(), { ...page.state, journalDialog: { kind: 'review', date, start: entry.start_min, id: entry.id } });
	}

	// Day review progress (skipped stretches need no review)
	const reviewable = $derived(slots.filter(s => s.entry && !skipped(s.entry)));
	const reviewedCount = $derived(reviewable.filter(s => s.entry!.reviewed_at).length);
	const nextUnreviewed = $derived(reviewable.find(s => !s.entry!.reviewed_at));
	const dayReview = $derived(review && journal.from === journal.date);

	function close() {
		if (page.state.journalDialog) history.back();
	}
	// Programmatic closes (after a successful save etc.) also play the sheet's exit animation
	const finish = () => (sheet ? sheet.dismiss(true) : close());

	// Shallow history lets Back close the sheet and Forward reopen the same block.
	// Keep the entry snapshot for an open editor, including its concurrency token.
	$effect(() => {
		const next = page.state.journalDialog;
		if (!next) {
			if (overlay) {
				overlay = null;
				untrack(() => {
					if (mounted && page.url.pathname === '/logs' && page.url.href !== viewUrl().href) void replaceState(viewUrl(), page.state);
				});
			}
			return;
		}
		const current = overlay?.descriptor;
		if (current && current.kind === next.kind && current.date === next.date && current.start === next.start && current.id === next.id) return;
		if ((!journal.rows && !journal.offline) || journal.date !== next.date) return;
		const slot = slots.find(s => next.id ? s.entry?.id === next.id : !s.entry && s.start === next.start);
		if (slot) overlay = { descriptor: next, slot };
		else close();
	});

	// In-page links (e.g. a tag row in Review) change the query without remounting the page
	afterNavigate(({ type, to }) => {
		if (type === 'enter' || !mounted || !to || to.url.pathname !== '/logs') return;
		journal.view(to.url);
		single = journal.from === journal.date;
		const tag = tagParam(to.url);
		if (tag !== tagFilter) setTag(tag, false);
		void replaceState(viewUrl(), page.state);
		void journal.refresh();
	});

	onMount(() => {
		mounted = true;
		journal.start(new URL(page.url.href));
		single = journal.from === journal.date;
		setTag(tagParam(new URL(page.url.href)), false);
		const resume = () => { if (!document.hidden) void journal.reload(); };
		const offline = () => { journal.offline = true; };
		const unsubscribe = watchJournal(change => {
			if (tagFilter && change.type !== 'logout') void loadTagged();
			if (change.type === 'logout') {
				journal.clear();
				overlay = null;
			} else if (change.type === 'reset') {
				if (overlay) close();
				journal.clear();
				void journal.reload();
			} else if (change.type === 'confirmed') {
				journal.accept(change.entries);
			} else if (change.type === 'config' || (change.type === 'dates' && change.tagUsage)) {
				void journal.reload();
			} else if (change.type === 'dates' && change.dates.some(d => d >= journal.from && d <= journal.date)) {
				void journal.refresh();
			}
		});
		window.addEventListener('online', resume);
		window.addEventListener('offline', offline);
		document.addEventListener('visibilitychange', resume);
		const timer = window.setInterval(() => {
			if (!document.hidden && navigator.onLine && !overlay && !busy && !journal.refreshing) void journal.reload();
		}, 30_000);
		return () => {
			mounted = false;
			journal.stop();
			unsubscribe();
			clearInterval(timer);
			window.removeEventListener('online', resume);
			window.removeEventListener('offline', offline);
			document.removeEventListener('visibilitychange', resume);
		};
	});

	function shortcut(e: KeyboardEvent) {
		if (overlay || e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.isComposing || review) return;
		if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input,select,textarea'))) return;
		if (e.key.toLowerCase() === 'n' && canCapture) { e.preventDefault(); show('capture', cursor); }
	}

	function logged(added: Entry[]) {
		const last = added.at(-1)!;
		if (!mounted || !overlay || !page.state.journalDialog) return;
		if (journal.date !== last.date) {
			journal.select(last.date);
			void journal.refresh();
		}
		toast.show('Logged "' + last.title + '"', null, 2400);
		const next = slots.find(s => !s.entry && s.start >= last.start_min + last.duration_min);
		if (next) show('capture', next); else close();
	}

	async function mutate(action: () => Promise<unknown>, message: string) {
		if (!canWrite) return;
		busy = true;
		if (overlay) finish();
		try {
			// An action returning false did nothing: skip the success toast
			const done = await action();
			if (mounted) { if (done !== false) toast.show(message, null, 2400); await journal.refresh(); }
		} catch (e) {
			if (mounted) {
				if (e instanceof ApiError && !e.status) journal.offline = true;
				journal.error = errorText(e);
			}
		} finally { busy = false; }
	}

	function fill(slot: Slot, title: string) {
		if (!canCapture) return;
		try {
			outbox.add({ date: journal.date, start_min: slot.start, duration_min: slot.end - slot.start,
				title, category_id: title === 'Skipped' ? SKIPPED : 'maintenance' });
			finish();
			toast.show(title === 'Skipped' ? 'Skipped; this stretch is not counted' : 'Gap filled', null, 2400);
		} catch (e) { toast.show(errorText(e)); }
	}

	function skip(slot: Slot) { fill(slot, 'Skipped'); }

	/** Weekday (Monday = 0) whose missing sleep times blocked "Fill in sleep"; shows the popup */
	let noSleepDay = $state<number | null>(null);
	function fillSleep() {
		const date = journal.date;
		const day = weekday(date);
		if (!journal.config?.settings.sleep?.[day]) { noSleepDay = day; return; }
		void mutate(async () => {
			try { await time.sleep(date); }
			catch (e) {
				// Settings changed elsewhere since the config loaded
				if (e instanceof ApiError && e.code === 'NO_SLEEP_SET') { noSleepDay = day; void journal.reload(); return false; }
				throw e;
			}
		}, 'Sleep filled in');
	}

	function merge(slot: Slot, previous: Entry) {
		void mutate(() => time.patch(previous, { duration_min: slot.end - previous.start_min }), 'Merged into the previous entry');
	}

	function reviewed() {
		finish();
		toast.show('Timeline updated', null, 2400);
		void journal.refresh();
	}
	function tagCreated(tag: Tag) {
		if (journal.config && !journal.config.tags.some(t => t.id === tag.id)) journal.config = { ...journal.config, tags: [...journal.config.tags, tag] };
	}
</script>

<svelte:head><title>Logs · Sugar Rush</title></svelte:head>
<svelte:window onkeydown={shortcut}/>
<div class="stack page journal">
	<header class="page-head">
		<h1 class="h1">Logs</h1><span class="spacer"></span>
		<div class="seg" role="group" aria-label="Time view">
			{#each [{ id: 'capture', label: 'Log' }, { id: 'review', label: 'Review' }] as m}
				<button aria-pressed={journal.mode === m.id} disabled={!journal.config || busy}
					onclick={() => navigate(journal.date, m.id as JournalMode)}>{m.label}</button>
			{/each}
		</div>
	</header>

	{#if journal.config && journal.date}
		<DayOverview date={journal.date} today={journal.config.today} slots={journal.rows ? slots : null}
			categories={journal.config.categories} {review} change={(d) => navigate(d)} />
	{/if}
	{#if journal.offline}
		<div class="notice state-note feedback" role="status">
			<span>{journal.rows ? 'Offline · showing the cached time log' : 'Offline · nothing cached for this day'}</span>
			<button disabled={journal.refreshing} onclick={() => journal.reload()}>Retry</button>
		</div>
	{/if}
	{#if journal.error}
		<div class="notice warn feedback" role="alert"><span>{journal.error}</span><button onclick={() => journal.reload()}>Reload</button></div>
	{/if}
	{#each outbox.failures as item (item.key)}
		<div class="notice warn feedback failure" role="alert">
			<span>"{item.input.title}" failed to upload and is saved on this device. {item.input.date} {clock(item.input.start_min)} · {duration(item.input.duration_min)} · {item.error}</span>
			<button onclick={() => outbox.retry(item)}>Retry upload</button>
			<button onclick={() => { if (confirm('Remove this unsent local entry?')) outbox.discard(item); }}>Remove local entry</button>
		</div>
	{/each}

	{#if journal.config && (journal.rows || journal.offline)}
		{#if review}
			<div class="range">
				<div class="seg" role="group" aria-label="Stats range">
					{#each spans as s (s.id)}
						<button aria-pressed={journal.span === s.id} aria-label={s.long} disabled={busy} onclick={() => navigate(journal.date, 'review', s.id)}>
							<span class="long">{s.long}</span><span class="short" aria-hidden="true">{s.short}</span>
						</button>
					{/each}
				</div>
				{#if journal.span === 'custom'}
					<div class="custom">
						<div class="seg" role="group" aria-label="Custom range type">
							<button aria-pressed={single} disabled={busy} onclick={() => setSingle(true)}>Day</button>
							<button aria-pressed={!single} disabled={busy} onclick={() => setSingle(false)}>Interval</button>
						</div>
						{#if single}
							<label>Day<input type="date" value={journal.date} disabled={busy} onchange={e => navigate(e.currentTarget.value, 'review', 'custom', e.currentTarget.value)}/></label>
						{:else}
							<label>From<input type="date" value={journal.from} max={journal.date} disabled={busy} onchange={e => setFrom(e.currentTarget.value)}/></label>
							<label>To<input type="date" value={journal.date} min={journal.from} disabled={busy} onchange={e => setTo(e.currentTarget.value)}/></label>
						{/if}
					</div>
				{/if}
				{#if journal.from !== journal.date}
					<p class="label span-note">{rangeFormat.formatRange(new Date(journal.from), new Date(journal.date))} · {dayCount(journal.from, journal.date)} days</p>
				{/if}
			</div>
			{#if journal.summary}<Insights stats={journal.summary} categories={journal.config.categories} open={openDay}/>
			{:else}<div class="notice" role="status">{journal.offline ? 'Nothing cached for this range' : 'Loading summary…'}</div>{/if}
		{:else}
			<div class="actions">
				<button class="btn pink sm" title="Log a stretch (shortcut N)" aria-keyshortcuts="N" disabled={!canCapture || !cursor} onclick={() => show('capture', cursor)}>
					<PixelIcon name="plus" />Log a stretch
				</button>
				<button class="btn ghost sm" title="Fill empty slots using this weekday's bedtime and wake time from settings" disabled={!canWrite || !cursor} onclick={fillSleep}>Fill in sleep</button>
				<a class="icon-btn prefs" href="/settings" title="Time settings" aria-label="Time settings">
					<PixelIcon name="sliders" />
				</a>
			</div>
		{/if}

		{#snippet tagPicker()}
			<select class="tag-filter" aria-label="Filter by tag" value={tagFilter ?? ''} onchange={e => setTag(e.currentTarget.value || null)}>
				<option value="">All tags</option>
				{#each tagOptions as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
			</select>
		{/snippet}
		{#if tagFilter}
		{@const config = journal.config}
		<section class="card timeline" aria-label="Tagged entries">
			<div class="list-head">
				<h2 class="h2">Tagged</h2>{@render tagPicker()}
				<button class="icon-btn clear" aria-label="Clear tag filter" title="Clear tag filter" onclick={() => setTag(null)}>×</button>
			</div>
			{#if !filterTag}<p class="label">This tag no longer exists.</p>{/if}
			{#each taggedDays as group (group.date)}
				<h3 class="day-head">{group.date}</h3>
				{#each group.entries as e (e.id)}
					{@const cat = config.categories.find(c => c.id === e.category_id)}
					<button class="slot" onclick={() => openTagged(e)}>
						<time>{clock(e.start_min)}<small>{clock(e.start_min + e.duration_min)}</small></time>
						<i style:background-color={entryColor(e, config.categories)}></i>
						<span class="event"><strong>{e.title}</strong><small>{cat?.name ?? 'Unknown category'} · {duration(e.duration_min)}</small></span>
						{#if e.happiness !== null}<span class="pill score" aria-label={'Happiness ' + e.happiness + ' out of 10'}>{e.happiness}/10</span>{/if}
					</button>
				{/each}
			{/each}
			{#if taggedError}<div class="notice warn feedback" role="alert"><span>{taggedError}</span><button onclick={() => loadTagged(tagged.length > 0)}>Retry</button></div>
			{:else if taggedLoading}<p class="label" role="status">Loading tagged entries…</p>
			{:else if !tagged.length}<p class="label">No entries with this tag yet.</p>{/if}
			{#if taggedNext && !taggedLoading && !taggedError}<button class="btn ghost sm more" onclick={() => loadTagged(true)}>Load more</button>{/if}
		</section>
		{:else if !review || dayReview}
		<section class="card timeline" aria-label={review ? 'Entry-by-entry review' : 'Timeline'}>
			<div class="list-head"><h2 class="h2">{review ? 'Entry-by-entry review' : 'Timeline'}</h2>
				{#if review}<span class="pill">{reviewedCount} of {reviewable.length} reviewed</span>
				{:else}<span class="pill">{journal.rows?.length ?? 0} entries</span>{/if}
				{#if tagOptions.length}{@render tagPicker()}{/if}</div>
			{#if review && nextUnreviewed}
				<button class="btn ghost sm next" onclick={() => show('review', nextUnreviewed)}>Next unreviewed</button>
			{/if}
			{#each slots as s (s.entry?.id ?? 'gap-' + s.start)}
				{#if s.entry && skipped(s.entry)}
					{#if !review}
					<button class="slot empty passed" disabled={outbox.rows.some(row => row.id === s.entry?.id)} onclick={() => show('review', s)}>
							<time>{clock(s.start)}<small>{clock(s.end)}</small></time><i></i>
							<span class="event">Skipped<small>{duration(s.end - s.start)} · not counted</small></span>
						</button>
					{/if}
				{:else if s.entry}
					{@const e = s.entry}
						{@const cat = journal.config.categories.find(c => c.id === e.category_id)}
					<button class="slot" disabled={outbox.rows.some(row => row.id === e.id)} onclick={() => show('review', s)}>
						<time>{clock(s.start)}<small>{clock(s.end)}</small></time>
							<i class:warning={isStolen(e)} style:background-color={entryColor(e, journal.config.categories)}></i>
							<span class="event"><strong>{e.title}</strong><small>{cat?.name ?? 'Category pending sync'} · {duration(e.duration_min)}{outbox.rows.some(row => row.id === e.id) ? ' · pending sync' : e.reviewed_at ? ' · reviewed' : ''}</small></span>
						{#if e.happiness !== null}<span class="pill score" aria-label={'Happiness ' + e.happiness + ' out of 10'}>{e.happiness}/10</span>{/if}
						{#if review && !e.reviewed_at && !outbox.rows.some(row => row.id === e.id)}<b class="unreviewed" aria-hidden="true" title="Not reviewed yet"></b>{/if}
					</button>
				{:else if !review}
					<button class="slot empty" disabled={!canCapture} onclick={() => show(s.end-s.start <= 30 ? 'gap' : 'capture', s)}>
						<time>{clock(s.start)}<small>{clock(s.end)}</small></time><i></i>
						<span class="event">Unfilled slot<small>{duration(s.end - s.start)}</small></span><b aria-hidden="true">＋</b>
					</button>
				{/if}
			{/each}
			{#if review && !journal.rows?.length}<p class="label">No entries for this day yet.</p>{/if}
			{#if !review && journal.summary?.total_min}
				{@const sum = journal.summary}
				<div class="totals" aria-label="Time per bucket">{#each sum.buckets.filter((b) => b.minutes) as b (b.id)}<span>{b.name} {duration(b.minutes)}</span>{/each}{#if sum.unbucketed_min}<span>No bucket {duration(sum.unbucketed_min)}</span>{/if}</div>
			{/if}
		</section>
		{/if}
	{:else if !journal.offline && !journal.error}
		<div class="card pending" role="status">Loading the time log…</div>
	{/if}
</div>

{#if noSleepDay !== null}
	<Sheet title="No sleep times set" close={() => (noSleepDay = null)}>
		<div class="gap-sheet">
			<p class="label">Set sleep times for {WEEKDAY_NAMES[noSleepDay]}s in Settings first.</p>
			<a class="btn sm block" href="/settings" onclick={() => (noSleepDay = null)}>Edit settings</a>
		</div>
	</Sheet>
{/if}

{#if overlay && journal.config}
	{@const slot = overlay.slot}
	{@const kind = overlay.descriptor.kind}
	<Sheet bind:this={sheet} title={kind === 'capture' ? 'Log a stretch' : kind === 'review' ? (skipped(slot.entry) ? 'Skipped ' + clock(slot.start) + ' – ' + clock(slot.end) : 'Review time block') : 'Fill in ' + clock(slot.start) + ' – ' + clock(slot.end)}
		{close} locked={sheetBusy || busy} dirty={kind === 'review' && sheetDirty} wide={kind === 'review'}>
		{#key overlay}
			{#if kind === 'capture'}
				<Capture config={journal.config} date={journal.date} {slot} saved={logged} offline={journal.offline} bind:busy={sheetBusy}
					skip={(start, end) => skip({ start, end })} created={tagCreated}/>
			{:else if kind === 'review' && slot.entry && skipped(slot.entry)}
				{@const entry = slot.entry}
				<div class="gap-sheet">
					<p class="label">This {duration(slot.end - slot.start)} is skipped and not counted. To log it anyway, first restore it to empty.</p>
					<button class="btn sm block" disabled={!canWrite} onclick={() => mutate(() => time.remove(entry), 'Restored to unfilled')}>Restore to unfilled</button>
				</div>
			{:else if kind === 'review' && slot.entry}
				{@const entry = slot.entry}
				{#if journal.config.categories.some(c => c.id === entry.category_id)}
				<Review entry={slot.entry} config={journal.config} done={reviewed} offline={journal.offline} bind:busy={sheetBusy} bind:dirty={sheetDirty}
					created={tagCreated}/>
				{:else}
					<p class="notice">This entry's category has not synced yet. <button onclick={() => journal.reload()}>Reload</button></p>
				{/if}
			{:else}
				{@const previous = journal.rows?.find(e => e.start_min + e.duration_min === slot.start)}
				<div class="gap-sheet">
					<p class="label">What is happening during this {duration(slot.end - slot.start)}?</p>
					<div class="gap-actions">
						{#each ['Commute','Break / Transition'] as name}<button class="btn ghost sm" disabled={!canCapture} onclick={() => fill(slot, name)}>{name}</button>{/each}
						{#if previous && !skipped(previous)}<button class="btn ghost sm" disabled={!canWrite} onclick={() => merge(slot, previous)}>Merge into "{previous.title}"</button>{/if}
						<button class="btn ghost sm" disabled={!canCapture} onclick={() => skip(slot)}>Skip</button>
					</div>
					<button class="btn sm block" disabled={!canCapture} onclick={() => show('capture', slot)}>Fill it in myself…</button>
				</div>
			{/if}
		{/key}
	</Sheet>
{/if}

<style>
	.page-head, .actions, .list-head, .feedback, .totals { display: flex; align-items: center; gap: 8px; }
	.page-head { padding: 2px 2px 0; }
	.actions > *, .feedback button { min-height: 44px; }
	.actions { flex-wrap: wrap; } .prefs { margin-left: auto; }
	.actions :global(svg) { width: 19px; height: 19px; }
	.gap-sheet { display: grid; gap: 12px; } .gap-sheet p { margin: 0; }
	.gap-actions { display: flex; flex-wrap: wrap; gap: 8px; }
	.gap-actions button { max-width: 100%; height: auto; min-height: 44px; overflow-wrap: anywhere; }
	.range { display: grid; justify-items: start; gap: 8px; }
	.range .short { display: none; }
	.custom { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
	.custom label { display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
	.custom input { min-height: 40px; padding: 4px 8px; font-size: 16px; color: var(--ink); --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	.custom input:focus-visible { --frame: var(--ink); --fill: var(--card); outline: 1px solid var(--ink); }
	.span-note { margin: 0; font-variant-numeric: tabular-nums; }
	@media(max-width: 520px) { .range .long { display: none; } .range .short { display: inline; } }
	.list-head { padding-bottom: 8px; } .list-head h2 { margin: 0; }
	.tag-filter { margin-left: auto; min-width: 0; max-width: 45%; min-height: 36px; padding: 4px 8px; font: inherit; font-size: 14px; color: var(--ink); --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	.clear { flex: none; font-size: 20px; line-height: 1; }
	.day-head { margin: 12px 2px 4px; font-size: 13px; font-weight: 500; color: var(--muted); font-variant-numeric: tabular-nums; }
	.more { margin-top: 10px; }
	.slot { width: 100%; display: grid; grid-template-columns: 45px 5px minmax(0,1fr) auto auto; align-items: center; gap: 12px; padding: 9px 2px; min-height: 56px; text-align: left; border-top: 1px solid var(--line); }
	.slot i { align-self: stretch; border-radius: 0; }
	.slot time, .score, .totals { font-variant-numeric: tabular-nums; }
	.slot time { font-size: 13px; } .event { min-width: 0; overflow-wrap: anywhere; font-size: 15px; }
	.slot strong { font-weight: 550; } .slot small { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; }
	.empty .event, .empty b { color: var(--muted); } .empty i { border: 1px dashed var(--faint); }
	.passed .event { color: var(--faint); } .passed i { border-style: solid; border-color: var(--line); background: repeating-linear-gradient(135deg,transparent 0 3px,var(--hatch) 3px 4px); }
	.unreviewed { grid-column: 5; width: 8px; height: 8px; background: var(--pink-ink); clip-path: var(--notch1); }
	.next { width: 100%; justify-content: flex-start; min-height: 44px; margin-bottom: 8px; overflow-wrap: anywhere; text-align: left; }
	.empty b { width: 30px; text-align: center; font-weight: 400; }
	.warning { background-image: repeating-linear-gradient(135deg,transparent 0 4px,var(--stripe) 4px 6px); }
	.totals { border-top: 1px solid var(--line); padding-top: 10px; flex-wrap: wrap; justify-content: space-between; font-size: 12px; color: var(--muted); }
	.pending, .state-note { color: var(--muted); } .pending { min-height: 96px; }
	.feedback { justify-content: space-between; flex-wrap: wrap; } .feedback button { text-decoration: underline; }
	.failure { justify-content: flex-start; } .failure span { width: 100%; overflow-wrap: anywhere; }
	.slot { transition: background-color var(--dur-fast); border-radius: 0; }
	.slot:not(:disabled):active { background: var(--soft); }
	@media(hover: hover) { .slot:not(:disabled):hover { background: var(--soft); } }
	@media(max-width: 380px) { .slot { gap: 8px; } }
</style>
