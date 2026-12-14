<script>
	import { page } from '$app/state';
	import { Archive, Sun } from 'lucide-svelte';
	import { store } from '$stores/store.svelte.js';
	import { isNavDropTarget } from '$lib/navDrop.svelte.js';

	let {
		goalMenuItems = [],
		allTasksCount = 0,
		pinnedCount = 0,
		activeGoalIndex = null,
		showAllTasksActive = false,
		onAllTasksClick = null,
		onGoalClick = null
	} = $props();

	const pinnedHref = '/todo/Z1';
	const isPinnedActive = $derived(activeGoalIndex === -1);
	const isArchiveActive = $derived(page.url.pathname.startsWith('/trash'));
	const isTodayActive = $derived(page.url.pathname.replace(/\/+$/, '') === '/todo/today');
	const todayCount = $derived(store.getTodayOpenCount());

	// Ring shown on the entry a dragged task will land on.
	const DROP_RING = 'nav-drop-hover';

	function isMainGoalIndex(goalIndex) {
		if (typeof goalIndex !== 'number' || goalIndex < 0 || goalIndex > 80) return false;
		const row = Math.floor(goalIndex / 9);
		const col = goalIndex % 9;
		return row % 3 === 1 && col % 3 === 1;
	}
</script>

<div class="relative ml-2 border-l border-slate-200/50 pl-2 dark:border-slate-700/40 space-y-0.5">
	<a
		href="/todo/today"
		onclick={() => onGoalClick?.()}
		data-nav-drop="today"
		class={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold transition ${isNavDropTarget('today') ? DROP_RING : ''} ${
			isTodayActive
				? 'bg-violet-500/20 text-violet-800 dark:bg-violet-500/25 dark:text-violet-200'
				: 'text-slate-700 hover:bg-slate-500/10 dark:text-slate-200 dark:hover:bg-white/5'
		}`}
		aria-current={isTodayActive ? 'page' : undefined}
	>
		<span class="flex items-center gap-1.5">
			<Sun class="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={2.25} />
			Today
		</span>
		<span class="text-xs opacity-50">{todayCount}</span>
	</a>

	{#if onAllTasksClick}
		<button
			type="button"
			onclick={onAllTasksClick}
			class={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm font-semibold transition ${
				showAllTasksActive
					? 'bg-violet-500/20 text-violet-800 dark:bg-violet-500/25 dark:text-violet-200'
					: 'text-slate-700 hover:bg-slate-500/10 dark:text-slate-200 dark:hover:bg-white/5'
			}`}
			aria-pressed={showAllTasksActive}
		>
			<span>All Tasks</span>
			<span class="text-xs opacity-50">{allTasksCount}</span>
		</button>
	{:else}
		<a
			href="/todo"
			class="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold transition hover:bg-slate-500/10 dark:hover:bg-white/5 text-slate-700 dark:text-slate-200"
		>
			<span>All Tasks</span>
			<span class="text-xs opacity-50">{allTasksCount}</span>
		</a>
	{/if}

	<a
		href={pinnedHref}
		onclick={() => onGoalClick?.()}
		data-nav-drop="pinned"
		class={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold transition ${isNavDropTarget('pinned') ? DROP_RING : ''} ${
			isPinnedActive
				? 'bg-violet-500/20 text-violet-800 dark:bg-violet-500/25 dark:text-violet-200'
				: 'text-slate-700 hover:bg-slate-500/10 dark:text-slate-200 dark:hover:bg-white/5'
		}`}
		aria-current={isPinnedActive ? 'page' : undefined}
	>
		<span>Pinned</span>
		<span class="text-xs opacity-50">{pinnedCount}</span>
	</a>

	{#each goalMenuItems as item (item.id)}
		<a
			href={item.href}
			onclick={() => onGoalClick?.()}
			data-nav-drop={item.goalIndex >= 0 ? 'goal' : undefined}
			data-nav-drop-goal={item.goalIndex >= 0 ? item.goalIndex : undefined}
			class={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition ${isNavDropTarget('goal', item.goalIndex) ? DROP_RING : ''} ${
				item.goalIndex === activeGoalIndex
					? 'bg-violet-500/20 text-violet-800 dark:bg-violet-500/25 dark:text-violet-200'
					: `text-slate-700 hover:bg-slate-500/10 dark:text-slate-200 dark:hover:bg-white/5 ${
							item.count === 0 ? 'opacity-50 hover:opacity-100' : ''
						}`
			}`}
			aria-current={item.goalIndex === activeGoalIndex ? 'page' : undefined}
		>
			<span class={`truncate pr-3 ${isMainGoalIndex(item.goalIndex) ? 'font-bold' : ''}`}>{item.label}</span>
			<span class="text-xs opacity-50">{item.count}</span>
		</a>
	{/each}
	<!-- Recovery view for an accidental tick: completed tasks are not gone, they
	     move here. Kept in the goal list so it is one tap away, not in settings. -->
	<a
		href="/trash/completed"
		onclick={() => onGoalClick?.()}
		data-nav-drop="completed"
		class={`mt-1 flex items-center gap-2 rounded-lg border-t border-slate-200/60 px-2.5 pb-1.5 pt-2.5 text-sm transition dark:border-slate-700/50 ${isNavDropTarget('completed') ? DROP_RING : ''} ${
			isArchiveActive
				? 'text-violet-800 dark:text-violet-200'
				: 'text-slate-500 hover:bg-slate-500/10 dark:text-slate-400 dark:hover:bg-white/5'
		}`}
		aria-current={isArchiveActive ? 'page' : undefined}
	>
		<Archive class="h-3.5 w-3.5 shrink-0" />
		<span>Completed &amp; deleted</span>
	</a>
</div>

<style>
	/* The entry a dragged task will land on. */
	.nav-drop-hover {
		background-color: rgb(139 92 246 / 0.22) !important;
		box-shadow: inset 0 0 0 2px rgb(139 92 246 / 0.75);
		color: rgb(76 29 149);
	}
	:global(.dark) .nav-drop-hover {
		color: rgb(221 214 254);
	}
</style>
