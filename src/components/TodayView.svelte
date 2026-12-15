<script>
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { GripVertical, X, ChevronRight, Plus, Pin, Sun } from 'lucide-svelte';
	import { store } from '$stores/store.svelte.js';
	import { getGoalLabelFromIndex, indexToNomenclature, canonicalGoalIndex, isPseudoGoalIndex } from '$lib/todoUtils.js';
	import GoalPicker from './GoalPicker.svelte';
	import { searchTasksForToday } from '$lib/today.js';
	import { navDrop, trackNavDropTarget, clearNavDropTarget } from '$lib/navDrop.svelte.js';

	/** Text in the workspace search box. On Today it searches every task, not just Today's. */
	let { searchQuery = '' } = $props();

	const todos = $derived(store.harada_chart.todos ?? []);
	const grid = $derived(store.harada_chart.grid ?? []);
	const todayKey = $derived(store.todayKey);
	const todayList = $derived.by(() => {
		void todos;
		void todayKey;
		return store.getTodayList();
	});
	const leftovers = $derived.by(() => {
		void todos;
		void todayKey;
		return store.getLeftoverTodayList();
	});
	const todayIds = $derived(new Set(todayList.map((t) => t.id)));
	const doneCount = $derived(todayList.filter((t) => t.status === 'done').length);
	const todosById = $derived(new Map(todos.map((t) => [t.id, t])));

	const trimmedQuery = $derived((searchQuery ?? '').trim());
	const searchResults = $derived(searchTasksForToday(todos, trimmedQuery));
	let highlightIndex = $state(0);
	let lastQuery = '';
	$effect(() => {
		if (trimmedQuery === lastQuery) return;
		lastQuery = trimmedQuery;
		highlightIndex = 0;
	});

	let showLeftovers = $state(false);
	let newTitle = $state('');
	let newInput = $state(null);
	/** @type {Record<string, string>} title being edited, by task id */
	let editing = $state({});

	const heading = $derived.by(() => {
		const [y, m, d] = todayKey.split('-').map(Number);
		return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
			weekday: 'long',
			day: 'numeric',
			month: 'long'
		});
	});

	function dayLabel(dateKey) {
		const [y, m, d] = String(dateKey).split('-').map(Number);
		const date = new Date(y, m - 1, d);
		const [ty, tm, td] = todayKey.split('-').map(Number);
		const days = Math.round((new Date(ty, tm - 1, td) - date) / 86400000);
		if (days === 1) return 'Yesterday';
		if (days < 7) return date.toLocaleDateString('en-GB', { weekday: 'long' });
		return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
	}

	function contextLabel(todo) {
		const parent = todo.parentId ? todosById.get(todo.parentId) : null;
		if (parent?.title?.trim()) return `↳ ${parent.title.trim()}`;
		if (todo.listType === 'custom' && todo.listName) return todo.listName;
		if (typeof todo.goalIndex === 'number') return getGoalLabelFromIndex(todo.goalIndex, grid);
		return '';
	}

	// --- Goal ---

	/** Goals that have been named on the chart, for the goal picker. */
	const goalOptions = $derived.by(() => {
		const seen = new Set();
		const options = [];
		for (let i = 0; i < 81; i++) {
			const index = canonicalGoalIndex(i);
			if (seen.has(index)) continue;
			seen.add(index);
			const label = (grid[index]?.text ?? '').trim();
			if (label) options.push({ index, label });
		}
		return options.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true })
		);
	});

	/** The goal or list shown on a top-level row; null when it has neither. */
	function rowGoal(todo) {
		if (todo.listType === 'custom') return { index: null, label: todo.listName || 'List' };
		if (typeof todo.goalIndex !== 'number' || isPseudoGoalIndex(todo.goalIndex)) return null;
		const index = canonicalGoalIndex(todo.goalIndex);
		return { index, label: getGoalLabelFromIndex(index, grid) };
	}

	let goalPicker = $state(/** @type {{ id: string, rect: DOMRect } | null} */ (null));

	function openGoalPicker(event, todo) {
		goalPicker = { id: todo.id, rect: event.currentTarget.getBoundingClientRect() };
	}

	function taskHref(todo) {
		const q = new URLSearchParams({ task: todo.id }).toString();
		if (typeof todo.goalIndex === 'number' && todo.listType !== 'custom') {
			return `/todo/${indexToNomenclature(todo.goalIndex)}?${q}`;
		}
		return `/todo?${q}`;
	}

	async function focusNewInput() {
		await tick();
		newInput?.focus();
	}

	// --- Creating ---

	function createFromBlankRow() {
		const title = newTitle.trim();
		if (!title) return;
		store.createTodayTask(title);
		newTitle = '';
	}

	function handleNewKeydown(event) {
		if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			createFromBlankRow();
		} else if (event.key === 'Escape') {
			newTitle = '';
			newInput?.blur();
		}
	}

	// --- Editing ---

	function titleValue(todo) {
		return editing[todo.id] ?? todo.title ?? '';
	}

	function commitTitle(todo) {
		const next = editing[todo.id];
		if (next === undefined) return;
		const { [todo.id]: _, ...rest } = editing;
		editing = rest;
		const trimmed = next.trim();
		if (trimmed && trimmed !== todo.title) store.updateTodo(todo.id, { title: trimmed });
	}

	function handleTitleKeydown(event, todo, index) {
		if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			commitTitle(todo);
			void focusNewInput();
		} else if (event.key === 'Escape') {
			const { [todo.id]: _, ...rest } = editing;
			editing = rest;
			event.currentTarget.blur();
		} else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
			event.preventDefault();
			const target = event.key === 'ArrowUp' ? index - 1 : index + 1;
			if (target < 0 || target >= todayList.length) return;
			store.moveTaskInToday(todo.id, target);
			const input = event.currentTarget;
			void tick().then(() => input?.focus());
		}
	}

	// --- Search box (called by the page for keys typed in the workspace search) ---

	function addFromSearch(todo) {
		if (!todayIds.has(todo.id)) store.addTaskToToday(todo.id);
		store.todoWorkspaceQuery = '';
	}

	function createFromSearch() {
		if (!trimmedQuery) return;
		store.createTodayTask(trimmedQuery);
		store.todoWorkspaceQuery = '';
	}

	export function handleSearchKeydown(event) {
		if (!trimmedQuery) return;
		const optionCount = searchResults.length + 1;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			highlightIndex = (highlightIndex + 1) % optionCount;
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			highlightIndex = (highlightIndex - 1 + optionCount) % optionCount;
		} else if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			const match = searchResults[highlightIndex];
			if (match) addFromSearch(match);
			else createFromSearch();
		}
	}

	// --- Drag to reorder (pointer events, so it works with touch as well as a mouse) ---

	let listElement = $state(null);
	let drag = $state(null);

	function startDrag(event, todo, index) {
		if (event.button !== undefined && event.button !== 0) return;
		event.preventDefault();
		const rows = [...(listElement?.querySelectorAll('[data-today-row]') ?? [])];
		const rects = rows.map((row) => row.getBoundingClientRect());
		drag = {
			id: todo.id,
			fromIndex: index,
			startX: event.clientX,
			startY: event.clientY,
			dx: 0,
			dy: 0,
			overNav: false,
			rects,
			targetIndex: index
		};
		event.currentTarget.setPointerCapture?.(event.pointerId);
	}

	function moveDrag(event) {
		if (!drag) return;
		const dy = event.clientY - drag.startY;
		const dx = event.clientX - drag.startX;
		// Over a sidebar entry the row follows the pointer sideways and the sidebar shows where it will land.
		if (trackNavDropTarget(event.clientX, event.clientY)) {
			drag = { ...drag, dx, dy, overNav: true, targetIndex: drag.fromIndex };
			return;
		}
		// Count the other rows whose midpoint is above the pointer.
		let targetIndex = 0;
		drag.rects.forEach((rect, i) => {
			if (i === drag.fromIndex) return;
			if (event.clientY > rect.top + rect.height / 2) targetIndex++;
		});
		drag = { ...drag, dx, dy, overNav: false, targetIndex };
	}

	function endDrag() {
		if (!drag) return;
		const { id, fromIndex, targetIndex } = drag;
		drag = null;
		const navTarget = navDrop.target;
		clearNavDropTarget();
		if (navTarget) {
			// Dropping back on Today itself changes nothing.
			if (navTarget.kind !== 'today') store.dropTaskOnNav(id, navTarget);
			return;
		}
		if (targetIndex !== fromIndex) store.moveTaskInToday(id, targetIndex);
	}

	/** Drop marker sits above the row at this index (in the list without the dragged task). */
	function showMarkerBefore(index) {
		if (!drag || drag.targetIndex === drag.fromIndex) return false;
		const othersBefore = index > drag.fromIndex ? index - 1 : index;
		return index !== drag.fromIndex && othersBefore === drag.targetIndex;
	}

	const showMarkerAtEnd = $derived(
		Boolean(drag) &&
			drag.targetIndex !== drag.fromIndex &&
			drag.targetIndex === todayList.length - 1
	);
</script>

<section class="today-view" aria-label="Today">
	<header class="mb-4 flex items-baseline justify-between gap-3">
		<div>
			<h1 class="flex items-center gap-2 text-xl font-semibold text-slate-900 dark:text-slate-100">
				<Sun class="h-5 w-5 text-amber-500" strokeWidth={2.25} />
				Today
			</h1>
			<p class="page-subtitle">{heading}</p>
		</div>
		{#if todayList.length > 0}
			<p class="text-sm text-slate-500 dark:text-slate-400">
				{doneCount} of {todayList.length} done
			</p>
		{/if}
	</header>

	{#if trimmedQuery}
		<div class="today-search" role="listbox" aria-label="Add a task to Today">
			<p class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
				Add to Today
			</p>
			{#each searchResults as todo, i (todo.id)}
				<button
					type="button"
					role="option"
					aria-selected={highlightIndex === i}
					class="today-search-option"
					class:is-highlighted={highlightIndex === i}
					onmouseenter={() => (highlightIndex = i)}
					onclick={() => addFromSearch(todo)}
				>
					<span class="min-w-0 flex-1 truncate">{todo.title}</span>
					{#if contextLabel(todo)}
						<span class="today-context max-w-[40%] truncate">{contextLabel(todo)}</span>
					{/if}
					{#if todayIds.has(todo.id)}
						<span class="shrink-0 text-xs text-amber-600 dark:text-amber-400">In Today</span>
					{:else}
						<Plus class="h-4 w-4 shrink-0 opacity-60" />
					{/if}
				</button>
			{/each}
			<button
				type="button"
				role="option"
				aria-selected={highlightIndex === searchResults.length}
				class="today-search-option"
				class:is-highlighted={highlightIndex === searchResults.length}
				onmouseenter={() => (highlightIndex = searchResults.length)}
				onclick={createFromSearch}
			>
				<Plus class="h-4 w-4 shrink-0 text-violet-500" />
				<span class="min-w-0 flex-1 truncate">
					Create “{trimmedQuery}” in Today
				</span>
			</button>
			<p class="mt-2 text-xs text-slate-400">
				↑ ↓ to choose, Enter to add. Searches all your tasks.
			</p>
		</div>
	{:else}
		{#if leftovers.length > 0}
			<div class="today-leftovers mb-3">
				<button
					type="button"
					class="flex w-full items-center gap-1.5 text-left text-sm text-slate-500 transition hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
					aria-expanded={showLeftovers}
					onclick={() => (showLeftovers = !showLeftovers)}
				>
					<ChevronRight
						class={`h-4 w-4 transition-transform ${showLeftovers ? 'rotate-90' : ''}`}
					/>
					{leftovers.length} left over from earlier
				</button>
				{#if showLeftovers}
					<ul class="mt-2 space-y-0.5 pl-5">
						{#each leftovers as todo (todo.id)}
							<li class="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-slate-500/10">
								<button
									type="button"
									onclick={() => store.cycleTodoStatus(todo.id)}
									class="todo-checkbox-todo flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border-2 transition"
									title="Mark as done"
									aria-label={`Mark “${todo.title || 'Untitled'}” as done`}
								></button>
								<span class="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">
									{todo.title || 'Untitled'}
								</span>
								<span class="shrink-0 text-xs text-slate-400">{dayLabel(todo.todayDate)}</span>
								<button
									type="button"
									class="today-chip"
									onclick={() => store.addTaskToToday(todo.id)}
								>
									Add
								</button>
							</li>
						{/each}
					</ul>
					<div class="mt-2 flex gap-2 pl-7">
						<button
							type="button"
							class="today-chip"
							onclick={() => store.addTasksToToday(leftovers.map((t) => t.id))}
						>
							Add all
						</button>
						<button
							type="button"
							class="today-chip today-chip-quiet"
							title="They stay in their lists"
							onclick={() => store.removeTasksFromToday(leftovers.map((t) => t.id))}
						>
							Dismiss all
						</button>
					</div>
				{/if}
			</div>
		{/if}

		<ul
			bind:this={listElement}
			class="today-list"
			onpointermove={moveDrag}
			onpointerup={endDrag}
			onpointercancel={endDrag}
		>
			{#each todayList as todo, index (todo.id)}
				{#if showMarkerBefore(index)}
					<li class="today-drop-marker" aria-hidden="true"></li>
				{/if}
				<li
					data-today-row
					data-todo-item-id={todo.id}
					class="today-row"
					class:is-done={todo.status === 'done'}
					class:is-dragging={drag?.id === todo.id}
					style={drag?.id === todo.id
						? `transform: translate(${drag.overNav ? drag.dx : 0}px, ${drag.dy}px)`
						: ''}
				>
					<button
						type="button"
						class="today-handle"
						aria-label="Drag to reorder"
						title="Drag to reorder (or Alt+↑/↓ while editing)"
						onpointerdown={(e) => startDrag(e, todo, index)}
					>
						<GripVertical class="h-4 w-4" />
					</button>
					<button
						type="button"
						onclick={() => store.cycleTodoStatus(todo.id)}
						class={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border-2 transition ${
							todo.status === 'done'
								? 'border-emerald-500 bg-emerald-500 text-white'
								: 'todo-checkbox-todo'
						}`}
						title={todo.status === 'done' ? 'Mark as to-do' : 'Mark as done'}
						aria-label={todo.status === 'done' ? 'Mark as to-do' : 'Mark as done'}
					>
						{#if todo.status === 'done'}
							<svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
							</svg>
						{/if}
					</button>
					<input
						type="text"
						class="today-title"
						value={titleValue(todo)}
						aria-label="Task title"
						oninput={(e) => (editing = { ...editing, [todo.id]: e.currentTarget.value })}
						onblur={() => commitTitle(todo)}
						onkeydown={(e) => handleTitleKeydown(e, todo, index)}
					/>
					{#if todo.pinned}
						<Pin
							class="h-3.5 w-3.5 shrink-0 text-violet-500"
							fill="currentColor"
							aria-label="Pinned: stays in Today until done"
						/>
					{/if}
					{#if todo.parentId}
						{#if contextLabel(todo)}
							<a
								href={taskHref(todo)}
								class="today-context max-w-[35%] truncate hover:text-violet-600 hover:underline dark:hover:text-violet-300"
								title="Subtasks follow their parent's goal. Open in its list"
								onclick={(e) => {
									e.preventDefault();
									goto(taskHref(todo));
								}}
							>
								{contextLabel(todo)}
							</a>
						{/if}
					{:else}
						{@const goal = rowGoal(todo)}
						<button
							type="button"
							class="today-goal"
							onclick={(e) => openGoalPicker(e, todo)}
							title={goal ? `Goal: ${goal.label} (change)` : 'Choose a goal'}
							aria-label={goal ? `Change goal from ${goal.label}` : 'Choose a goal'}
							aria-haspopup="dialog"
						>
							{#if goal}
								<span class="block max-w-[12rem] truncate">{goal.label}</span>
							{:else}
								<span class="today-goal-empty" aria-hidden="true"></span>
							{/if}
						</button>
					{/if}
					<button
						type="button"
						class="today-remove"
						aria-label="Remove from Today"
						title="Remove from Today (it stays in its list)"
						onclick={() => store.removeTaskFromToday(todo.id)}
					>
						<X class="h-4 w-4" />
					</button>
				</li>
			{/each}
			{#if showMarkerAtEnd}
				<li class="today-drop-marker" aria-hidden="true"></li>
			{/if}
			<li class="today-row today-row-new">
				<span class="today-handle-spacer" aria-hidden="true"></span>
				<span class="flex h-5 w-5 flex-shrink-0 rounded border-2 border-dashed border-slate-300 dark:border-slate-600" aria-hidden="true"></span>
				<input
					bind:this={newInput}
					bind:value={newTitle}
					type="text"
					class="today-title"
					placeholder={todayList.length === 0 ? 'What needs doing today?' : 'Add a task'}
					aria-label="New task for today"
					onkeydown={handleNewKeydown}
					onblur={createFromBlankRow}
				/>
			</li>
		</ul>
		{#if goalPicker}
			{@const pickerTodo = todosById.get(goalPicker.id)}
			{#if pickerTodo}
				<GoalPicker
					goals={goalOptions}
					currentGoalIndex={rowGoal(pickerTodo)?.index ?? null}
					allowClear={Boolean(rowGoal(pickerTodo))}
					anchorRect={goalPicker.rect}
					onSelect={(goalIndex) => store.setTaskPrimaryGoal(pickerTodo.id, goalIndex)}
					onClose={() => (goalPicker = null)}
				/>
			{/if}
		{/if}

		{#if todayList.length === 0}
			<p class="mt-4 text-sm text-slate-500 dark:text-slate-400">
				Type a task and press Enter to add the next one. To pull in an existing task, search for it
				above, or tap <Sun class="inline h-3.5 w-3.5 align-[-2px] text-amber-500" /> on any task.
			</p>
		{/if}
	{/if}
</section>

<style>
	.today-list {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}

	.today-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		border-radius: 0.5rem;
		padding: 0.375rem 0.5rem 0.375rem 0.125rem;
		transition: background-color 120ms ease;
	}

	.today-row:hover,
	.today-row:focus-within {
		background: rgb(100 116 139 / 0.08);
	}

	.today-row.is-dragging {
		position: relative;
		z-index: 10;
		background: rgb(139 92 246 / 0.12);
		box-shadow: 0 6px 18px rgb(15 23 42 / 0.18);
	}

	.today-row.is-done .today-title.today-title {
		text-decoration: line-through;
		opacity: 0.55;
	}

	/* Rows read as a list, not a form. The global `.light input` rules in layout.css set a
	   border and fill and outrank a component class, hence !important. */
	.today-row .today-title {
		min-width: 0;
		width: auto;
		flex: 1;
		border: 0 !important;
		border-radius: 0 !important;
		background: transparent !important;
		box-shadow: none !important;
		padding: 0.125rem 0 !important;
		font-size: 0.95rem;
		outline: none;
		color: inherit;
	}

	.today-row .today-title::placeholder {
		color: rgb(148 163 184);
	}

	.today-handle {
		display: inline-flex;
		flex-shrink: 0;
		cursor: grab;
		touch-action: none;
		color: rgb(148 163 184);
		opacity: 0.35;
		padding: 0.125rem;
	}

	.today-row:hover .today-handle,
	.today-row.is-dragging .today-handle {
		opacity: 1;
	}

	.today-row.is-dragging .today-handle {
		cursor: grabbing;
	}

	.today-handle-spacer {
		display: inline-block;
		width: 1.25rem;
		flex-shrink: 0;
	}

	.today-goal {
		flex-shrink: 0;
		border-radius: 0.25rem;
		padding: 0.125rem 0.25rem;
		font-size: 0.75rem;
		font-weight: 500;
		color: rgb(148 163 184);
		transition: background-color 120ms, color 120ms;
	}
	.today-goal:hover {
		background-color: rgb(100 116 139 / 0.1);
		color: rgb(124 58 237);
	}
	.today-goal-empty {
		display: block;
		margin: 0.25rem 0;
		height: 0.625rem;
		width: 2rem;
		border-radius: 9999px;
		border: 1px dashed rgb(148 163 184 / 0.7);
	}

	.today-context {
		flex-shrink: 0;
		font-size: 0.75rem;
		color: rgb(148 163 184);
	}

	.today-remove {
		flex-shrink: 0;
		border-radius: 0.25rem;
		padding: 0.125rem;
		color: rgb(148 163 184);
		opacity: 0;
		transition: opacity 120ms ease;
	}

	.today-row:hover .today-remove,
	.today-row:focus-within .today-remove {
		opacity: 1;
	}

	.today-remove:hover {
		color: rgb(239 68 68);
	}

	/* Touch screens have no hover, so keep the controls visible. */
	@media (hover: none) {
		.today-remove,
		.today-handle {
			opacity: 0.6;
		}
	}

	.today-drop-marker {
		height: 2px;
		margin: 0 0.5rem;
		border-radius: 1px;
		background: rgb(139 92 246);
	}

	.today-search-option {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.75rem;
		border-radius: 0.5rem;
		padding: 0.5rem 0.75rem;
		text-align: left;
		font-size: 0.9rem;
	}

	.today-search-option.is-highlighted {
		background: rgb(139 92 246 / 0.15);
	}

	.today-chip {
		flex-shrink: 0;
		border-radius: 9999px;
		border: 1px solid rgb(139 92 246 / 0.5);
		padding: 0.125rem 0.625rem;
		font-size: 0.75rem;
		font-weight: 600;
		color: rgb(124 58 237);
	}

	.today-chip:hover {
		background: rgb(139 92 246 / 0.12);
	}

	:global(.dark) .today-chip {
		color: rgb(196 181 253);
	}

	.today-chip-quiet {
		border-color: rgb(148 163 184 / 0.5);
		color: rgb(100 116 139);
	}

	:global(.dark) .today-chip-quiet {
		color: rgb(148 163 184);
	}
</style>
