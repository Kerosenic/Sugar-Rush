<script lang="ts">
	// Game: points balance, bought free time, what things are worth, and the latest points history
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { gameStore } from '#lib/game/game.svelte.ts';
	import { wallet } from '#lib/game/wallet.svelte.ts';
	import { fmtOne, type GameSettings, type LedgerEvent, type ResetTarget } from '#lib/game/client.ts';
	import BuyFreeTime from '#lib/game/BuyFreeTime.svelte';
	import HowItWorks from '#lib/game/HowItWorks.svelte';
	import Section from '#lib/Section.svelte';
	import { showPrefs } from '#lib/ui.svelte.ts';

	const s = $derived(gameStore.settings);
	const balance = $derived(wallet.shownBalance());
	const bank = $derived.by(() => {
		const sec = gameStore.bankSec;
		const h = Math.floor(sec / 3600);
		const m = Math.floor((sec % 3600) / 60);
		return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(sec % 60).padStart(2, '0')}`;
	});

	// Reload the history whenever the server ledger moves on (skipped while history is hidden in Settings)
	$effect(() => {
		void gameStore.snap?.seq;
		if (!showPrefs.history) return;
		void gameStore.loadEvents(20);
	});

	let err = $state('');

	/** Reset waiting for confirmation, and one in flight */
	let confirming = $state<ResetTarget | null>(null);
	let resetting = $state(false);
	let resetErr = $state('');
	async function reset(target: ResetTarget) {
		resetting = true;
		resetErr = await gameStore.resetBalance(target);
		resetting = false;
		confirming = null;
	}

	/** Parse a settings input: whole points 0..100000, or rates with up to three decimals; null if invalid */
	function parse(raw: string, max: number, decimals: boolean): number | null {
		if (!/^\d+(\.\d{1,3})?$/.test(raw.trim())) return null;
		const n = Number(raw);
		if (n > max || (!decimals && !Number.isInteger(n))) return null;
		return n;
	}

	function set(e: Event, key: 'default_points' | 'subtask_bonus' | 'work_rate' | 'price_per_min' | 'carry_cap') {
		const el = e.currentTarget as HTMLInputElement;
		const rate = key === 'work_rate' || key === 'price_per_min';
		const n = parse(el.value, key === 'work_rate' ? 1000 : 100000, rate);
		if (n === null) {
			err = rate ? 'Use a number with at most three decimals' : 'Use a whole number from 0 to 100000';
			el.value = String(s[key]);
			return;
		}
		err = '';
		if (n !== s[key]) gameStore.saveSettings({ [key]: n } as Partial<GameSettings>);
	}

	function setTier(e: Event, id: number) {
		const el = e.currentTarget as HTMLInputElement;
		const tiers = { ...s.tier_points };
		if (el.value.trim() === '') delete tiers[String(id)];
		else {
			const n = parse(el.value, 100000, false);
			if (n === null) {
				err = 'Use a whole number from 0 to 100000, or leave empty for the default';
				el.value = s.tier_points[String(id)] === undefined ? '' : String(s.tier_points[String(id)]);
				return;
			}
			tiers[String(id)] = n;
		}
		err = '';
		gameStore.saveSettings({ tier_points: tiers });
	}

	const named = (e: LedgerEvent) => (e.title ? `: ${e.title}` : '');
	function describe(e: LedgerEvent) {
		switch (e.kind) {
			case 'task': return 'Finished task' + named(e);
			case 'subtask': return 'Finished subtask' + named(e);
			case 'task_reverse': return 'Points taken back' + named(e);
			case 'task_adjust': return 'Points changed' + named(e);
			case 'work': return 'Focus / work time';
			case 'buy': return `Bought ${Math.round(e.bank_sec / 60)} min of free time`;
			case 'expire': return 'New day: points above the carry-over cap expired';
			case 'reset': return e.ref === 'time' ? 'Free time reset' : 'Points reset';
			case 'offline': return 'Day called offline, points held' + (named(e) || ': focus / work time');
			case 'online': return 'Day back online, points returned' + (named(e) || ': focus / work time');
			case 'spend': {
				const sec = -e.bank_sec;
				return `Used ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} of free time`;
			}
		}
	}
	const signed = (milli: number) => (milli > 0 ? '+' : '') + fmtOne(milli);
	const when = (e: LedgerEvent) => `${e.date.slice(5)} ${String(Math.floor(e.minute / 60)).padStart(2, '0')}:${String(e.minute % 60).padStart(2, '0')}`;
</script>

<svelte:head><title>Game · Sugar Rush</title></svelte:head>

<div class="stack page">
	<header><h1 class="h1">Game</h1></header>

	{#if !gameStore.enabled}
		<div class="notice" data-testid="game-off">Game mode is off, so nothing is earned or spent. <a class="link" href="/settings#game">Turn it on in Settings</a></div>
	{/if}

	{#if gameStore.failed.length}
		<div class="notice warn row" data-testid="game-failed">
			<span class="spacer">{gameStore.failed.length === 1 ? 'A purchase or use of free time' : `${gameStore.failed.length} purchases or uses of free time`} could not be saved.</span>
			<button class="btn ghost sm" onclick={() => gameStore.discardFailed()}>Discard</button>
		</div>
	{/if}

	<div class="card wallet">
		<div class="stats">
			<div class="cell"><b data-testid="game-balance" class:neg={balance < 0}>{fmtOne(balance)}</b><span>Points</span></div>
			<div class="cell"><b data-testid="game-bank">{bank}</b><span>Free time</span></div>
		</div>
		{#if gameStore.enabled}<BuyFreeTime/>{/if}
		{#if confirming}
			<div class="notice warn row" data-testid="game-reset-confirm">
				<span class="spacer">{confirming === 'points' ? 'Reset points to 0? Unchecking or deleting tasks finished before now will no longer take points away.' : 'Reset free time to 0?'}</span>
				<button class="btn pink sm" disabled={resetting} onclick={() => reset(confirming!)}>Reset</button>
				<button class="btn ghost sm" disabled={resetting} onclick={() => (confirming = null)}>Cancel</button>
			</div>
		{:else}
			<div class="resets">
				<button class="btn ghost sm" data-testid="game-reset-points" onclick={() => { resetErr = ''; confirming = 'points'; }}>Reset points</button>
				<button class="btn ghost sm" data-testid="game-reset-time" onclick={() => { resetErr = ''; confirming = 'time'; }}>Reset time</button>
			</div>
		{/if}
		{#if resetErr}<div class="notice warn">{resetErr}</div>{/if}
	</div>

	<HowItWorks/>

	<div class="card">
		<div class="h2">Points</div>
		<p class="label hint">What a finished task is worth when it has no points of its own. Changes apply to tasks finished from now on.</p>
		<div class="grid">
			{#each taxonomy.tiers as t (t.id)}
				<label class="pt"><span><i style:background={t.color}></i>{t.name}</span>
					<input type="number" inputmode="numeric" min="0" max="100000" step="1" placeholder={String(s.default_points)}
						value={s.tier_points[String(t.id)] ?? ''} onchange={(e) => setTier(e, t.id)}/>
				</label>
			{/each}
			<label class="pt"><span>Untiered</span>
				<input type="number" inputmode="numeric" min="0" max="100000" step="1" value={s.default_points} onchange={(e) => set(e, 'default_points')}/>
			</label>
			<label class="pt"><span>Each subtask</span>
				<input type="number" inputmode="numeric" min="0" max="100000" step="1" value={s.subtask_bonus} onchange={(e) => set(e, 'subtask_bonus')}/>
			</label>
			<label class="pt"><span>Per minute of work</span>
				<input type="number" inputmode="decimal" min="0" max="1000" step="0.1" value={s.work_rate} onchange={(e) => set(e, 'work_rate')}/>
			</label>
			<label class="pt"><span>Price per free minute</span>
				<input type="number" inputmode="decimal" min="0" max="100000" step="0.1" value={s.price_per_min} onchange={(e) => set(e, 'price_per_min')}/>
			</label>
			<label class="pt"><span>Max carried to next day</span>
				<input type="number" inputmode="numeric" min="0" max="100000" step="1" value={s.carry_cap} data-testid="carry-cap" onchange={(e) => set(e, 'carry_cap')}/>
			</label>
		</div>
		{#if err}<div class="notice warn">{err}</div>{/if}
		{#if gameStore.error}<div class="notice warn">{gameStore.error}</div>{/if}
	</div>

	{#if showPrefs.history}
	<Section id="game-history" title="History" hint={gameStore.events?.length ? `${gameStore.events.length} latest` : ''}>
		{#if gameStore.events?.length}
			<ul class="events" data-testid="game-events">
				{#each gameStore.events as e (e.id)}
					<li>
						<span class="time label">{when(e)}</span>
						<span class="what">{describe(e)}</span>
						{#if e.points_milli}<b class:neg={e.points_milli < 0}>{signed(e.points_milli)}</b>{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<div class="label">{gameStore.events ? 'Nothing yet. Finish a task to earn your first points.' : 'History loads when online.'}</div>
		{/if}
	</Section>
	{/if}
</div>

<style>
	.wallet { display: grid; gap: 16px; }
	.stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.cell { display: flex; flex-direction: column; align-items: center; gap: 1px; }
	.cell + .cell { border-left: 1px solid var(--line); }
	.cell b { font-size: 32px; font-weight: 400; font-variant-numeric: tabular-nums; line-height: 1.2; }
	.cell span { font-size: 12px; color: var(--muted); }
	.neg { color: var(--pink-ink); }
	.resets { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
	.hint { margin: -4px 0 12px; }
	.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px 16px; }
	.pt { display: flex; align-items: center; gap: 10px; font-size: 14px; }
	.pt span { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.pt i { width: 10px; height: 10px; clip-path: var(--notch1); flex: none; }
	.pt input { width: 88px; flex: none; min-height: 40px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--soft); background: var(--pxr); padding: 0 10px; font-size: 16px; text-align: right; outline: none; font-variant-numeric: tabular-nums; }
	.pt input:focus-visible { --frame: var(--ink); --fill: var(--input-focus); }
	.grid + .notice { margin-top: 12px; }
	.link { color: var(--pink-ink); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; }
	.notice.row { gap: 12px; }
	.events { list-style: none; margin: 0; padding: 0; }
	.events li { display: flex; align-items: center; gap: 12px; min-height: 40px; border-top: 1px solid var(--line); font-size: 14px; }
	.events li:first-child { border-top: 0; }
	.time { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; }
	.what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.events b { flex: none; font-weight: 500; font-variant-numeric: tabular-nums; }
</style>
