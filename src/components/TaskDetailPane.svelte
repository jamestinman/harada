<script>
	// Right-hand pane with a task's details (title, goals, note), opened from a task row's
	// notes button on desktop. It replaces the editor that used to open inside the list.
	// Clicking another task while it is open switches the pane to that task. Changes save
	// as you go, so switching or closing never loses anything. Phones keep the bottom sheet.
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { Pin, Sun, X, Trash2 } from 'lucide-svelte';
	import { store } from '$stores/store.svelte.js';
	import { todoEditorStore } from '$stores/todoEditor.svelte.js';
	import {
		canonicalGoalIndex,
		filterDisplayGoalIndices,
		getGoalLabelFromIndex,
		getTaskGoalIndicesForTodo,
		indexToNomenclature
	} from '$lib/todoUtils.js';
	import NoteHybridMarkdownEditor from './NoteHybridMarkdownEditor.svelte';
	import GoalPicker from './GoalPicker.svelte';

	const NOTE_SAVE_DELAY_MS = 600;

	let isDesktop = $state(false);

	onMount(() => {
		const mq = window.matchMedia('(min-width: 768px)');
		const sync = () => (isDesktop = mq.matches);
		sync();
		mq.addEventListener('change', sync);
		return () => mq.removeEventListener('change', sync);
	});

	const taskId = $derived(todoEditorStore.expandedTaskId);
	const todo = $derived(
		taskId ? ((store.harada_chart.todos ?? []).find((t) => t.id === taskId) ?? null) : null
	);
	const open = $derived(isDesktop && Boolean(todo) && !todo.isDraft);
	const grid = $derived(store.harada_chart.grid ?? []);

	// On wide windows the pane takes room from the page rather than covering the list.
	$effect(() => {
		const root = document.getElementById('root-container');
		if (!root) return;
		root.classList.toggle('task-pane-open', open);
		return () => root.classList.remove('task-pane-open');
	});

	// A task that was deleted elsewhere closes the pane.
	$effect(() => {
		if (taskId && !todo) todoEditorStore.clear();
	});

	// --- Title ---

	let titleDraft = $state('');
	let titleTaskId = null;

	$effect(() => {
		if (!todo) return;
		if (titleTaskId !== todo.id) {
			titleTaskId = todo.id;
			titleDraft = todo.title ?? '';
		}
	});

	function commitTitle() {
		if (!todo) return;
		const title = titleDraft.trim();
		if (title && title !== todo.title) store.updateTodo(todo.id, { title });
		else if (!title) titleDraft = todo.title ?? '';
	}

	// --- Note (saved shortly after typing stops, and before switching task) ---

	let noteDraft = $state('');
	let noteTaskId = $state(null);
	let noteSavedContent = '';
	let noteTimer = null;

	function currentNoteContent(task) {
		return store.getPrimaryNoteForTask(task.id)?.content ?? task.markdown ?? '';
	}

	function flushNote() {
		if (noteTimer) {
			clearTimeout(noteTimer);
			noteTimer = null;
		}
		if (!noteTaskId || noteDraft === noteSavedContent) return;
		const task = (store.harada_chart.todos ?? []).find((t) => t.id === noteTaskId);
		if (!task) return;
		store.setPrimaryNoteForTask(task.id, { content: noteDraft, goalIndex: task.goalIndex ?? null });
		noteSavedContent = noteDraft;
	}

	$effect(() => {
		const id = todo?.id ?? null;
		if (id === noteTaskId) return;
		flushNote();
		noteTaskId = id;
		noteDraft = todo ? currentNoteContent(todo) : '';
		noteSavedContent = noteDraft;
	});

	function handleNoteChange() {
		if (noteTimer) clearTimeout(noteTimer);
		noteTimer = setTimeout(flushNote, NOTE_SAVE_DELAY_MS);
	}

	onMount(() => () => flushNote());

	// --- Goals ---

	const goalIndices = $derived(
		todo ? filterDisplayGoalIndices([...new Set(getTaskGoalIndicesForTodo(todo, store.taskGoalLinks))]) : []
	);

	const goalOptions = $derived.by(() => {
		const seen = new Set();
		const options = [];
		for (let i = 0; i < 81; i++) {
			const index = canonicalGoalIndex(i);
			if (seen.has(index)) continue;
			seen.add(index);
			const label = (grid[index]?.text ?? '').trim();
			if (label && !goalIndices.includes(index)) options.push({ index, label });
		}
		return options.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true })
		);
	});

	let goalPickerRect = $state(null);

	// --- Actions ---

	function close() {
		flushNote();
		commitTitle();
		todoEditorStore.clear();
	}

	function deleteTask() {
		if (!todo) return;
		const id = todo.id;
		noteTaskId = null;
		todoEditorStore.clear();
		store.deleteTodo(id);
	}

	const isInToday = $derived.by(() => {
		if (!todo) return false;
		void todo.todayDate;
		void todo.pinned;
		void todo.status;
		return store.isTaskInToday(todo.id);
	});

	function handleWindowKeydown(event) {
		if (!open || event.key !== 'Escape' || goalPickerRect) return;
		event.preventDefault();
		close();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open && todo}
	<aside
		class="task-pane"
		aria-label="Task details"
		transition:fly={{ x: 40, duration: 180, easing: cubicOut }}
	>
		<div class="task-pane-header">
			<button
				type="button"
				onclick={() => store.cycleTodoStatus(todo.id)}
				class={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border-2 transition ${
					todo.status === 'done' ? 'border-emerald-500 bg-emerald-500 text-white' : 'todo-checkbox-todo'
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
			<div class="flex-1"></div>
			<button
				type="button"
				class="task-pane-icon"
				class:is-on-today={isInToday}
				onclick={() => store.toggleTaskInToday(todo.id)}
				title={isInToday ? 'Remove from Today' : 'Add to Today'}
				aria-label={isInToday ? 'Remove from Today' : 'Add to Today'}
				aria-pressed={isInToday}
			>
				<Sun class="h-4 w-4" strokeWidth={2} fill={isInToday ? 'currentColor' : 'none'} />
			</button>
			<button
				type="button"
				class="task-pane-icon"
				class:is-on-pin={todo.pinned === true}
				onclick={() => (todo.pinned ? store.unpinTask(todo.id) : store.pinTask(todo.id))}
				title={todo.pinned ? 'Unpin' : 'Pin to top of Todo feed'}
				aria-pressed={todo.pinned === true}
			>
				<Pin class="h-4 w-4" strokeWidth={2} fill={todo.pinned ? 'currentColor' : 'none'} />
			</button>
			<button type="button" class="task-pane-icon" onclick={close} title="Close (Esc)" aria-label="Close">
				<X class="h-4 w-4" />
			</button>
		</div>

		<textarea
			class="task-pane-title"
			class:is-done={todo.status === 'done'}
			rows="1"
			bind:value={titleDraft}
			aria-label="Task title"
			placeholder="Task title"
			onblur={commitTitle}
			onkeydown={(e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					commitTitle();
					e.currentTarget.blur();
				}
			}}
		></textarea>

		{#if todo.url}
			<a
				href={todo.url}
				target="_blank"
				rel="noopener noreferrer"
				class="mb-3 block truncate text-xs text-violet-500 underline decoration-violet-500/40 underline-offset-2 hover:text-violet-400 dark:text-violet-300"
			>
				{todo.url}
			</a>
		{/if}

		<div class="task-pane-goals">
			{#each goalIndices as goalIndex (goalIndex)}
				<span class="task-link-chip">
					<a
						href={`/todo/${indexToNomenclature(goalIndex)}`}
						class="underline-offset-2 hover:text-violet-600 hover:underline dark:hover:text-violet-300"
					>
						{getGoalLabelFromIndex(goalIndex, grid)}
					</a>
					<button
						type="button"
						class="text-slate-400 hover:text-rose-500 dark:text-slate-500 dark:hover:text-rose-300"
						aria-label={`Remove from ${getGoalLabelFromIndex(goalIndex, grid)}`}
						onclick={() => store.unlinkTaskFromGoal(todo.id, goalIndex)}
					>
						×
					</button>
				</span>
			{/each}
			<button
				type="button"
				class="task-link-add-button"
				onclick={(e) => (goalPickerRect = e.currentTarget.getBoundingClientRect())}
			>
				+ goal
			</button>
		</div>

		{#key todo.id}
			<NoteHybridMarkdownEditor
				bind:value={noteDraft}
				onchange={handleNoteChange}
				placeholder="Add a note…"
				minHeight="12rem"
				class="task-pane-note"
			/>
		{/key}

		<div class="task-pane-footer">
			<button type="button" class="task-pane-delete" onclick={deleteTask}>
				<Trash2 class="h-3.5 w-3.5" />
				Delete task
			</button>
		</div>
	</aside>

	{#if goalPickerRect}
		<GoalPicker
			goals={goalOptions}
			anchorRect={goalPickerRect}
			onSelect={(goalIndex) => {
				if (typeof goalIndex === 'number') store.linkTaskToGoal(todo.id, goalIndex);
			}}
			onClose={() => (goalPickerRect = null)}
		/>
	{/if}
{/if}

<style>
	.task-pane {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 40;
		display: flex;
		width: 26rem;
		max-width: 45vw;
		flex-direction: column;
		overflow-y: auto;
		border-left: 1px solid rgb(226 232 240);
		background: white;
		padding: 1rem 1.25rem 1.5rem;
		box-shadow: -8px 0 24px -12px rgb(15 23 42 / 0.25);
	}

	@media (min-width: 1024px) {
		.task-pane {
			top: 3rem;
		}
	}

	:global(.dark) .task-pane {
		border-left-color: rgb(51 65 85 / 0.6);
		background: rgb(15 23 42);
	}

	/* Wide windows make room for the pane; narrower ones let it cover the right of the list. */
	@media (min-width: 1280px) {
		:global(#root-container.task-pane-open) {
			padding-right: 26rem;
		}
	}

	.task-pane :global(.task-pane-note .cm-content) {
		min-height: 12rem;
	}

	.task-pane-header {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		margin-bottom: 0.75rem;
	}

	.task-pane-icon {
		flex-shrink: 0;
		border-radius: 0.25rem;
		padding: 0.375rem;
		color: rgb(100 116 139);
		transition: background-color 120ms, color 120ms;
	}
	.task-pane-icon:hover {
		background-color: rgb(100 116 139 / 0.12);
	}
	.task-pane-icon.is-on-today {
		color: rgb(245 158 11);
	}
	.task-pane-icon.is-on-pin {
		color: rgb(139 92 246);
	}

	/* !important: the global input styles in layout.css give every text box a border. */
	.task-pane-title {
		width: 100%;
		resize: none;
		field-sizing: content;
		min-height: 0 !important;
		border: 0 !important;
		border-radius: 0 !important;
		background: transparent !important;
		box-shadow: none !important;
		padding: 0 !important;
		margin-bottom: 0.75rem;
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.4;
		outline: none;
	}
	.task-pane-title.is-done {
		text-decoration: line-through;
		opacity: 0.65;
	}

	.task-pane-goals {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem;
		margin-bottom: 1rem;
	}

	.task-pane-footer {
		margin-top: auto;
		padding-top: 1rem;
	}

	.task-pane-delete {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border-radius: 0.375rem;
		padding: 0.375rem 0.5rem;
		font-size: 0.8125rem;
		color: rgb(225 29 72);
		transition: background-color 120ms;
	}
	.task-pane-delete:hover {
		background-color: rgb(225 29 72 / 0.08);
	}
</style>
