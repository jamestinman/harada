<script>
	// "Add a task" row for the top of a task list. Each task typed here appears just
	// above the row, so the row moves down beneath it and the next task can be typed
	// straight away. While you are typing, those tasks are held here rather than in the
	// list (the page hides them via `heldIds`), drawn as full task rows by the page's
	// `rows` snippet. When focus leaves the add row and those rows, they join the list.
	import { tick } from 'svelte';
	import { store } from '$stores/store.svelte.js';

	let {
		/** (title, afterTodoId) => created todo or null. afterTodoId is the previous task typed here. */
		onCreate,
		placeholder = 'Add a task',
		/** Ids of tasks shown here; the page hides them from the list below. */
		heldIds = $bindable(new Set()),
		/** Renders the held tasks as full task rows: (heldTodos) => TodoList. */
		rows = undefined
	} = $props();

	let held = $state(/** @type {string[]} */ ([]));
	let newTitle = $state('');
	let inputElement = $state(null);
	let containerElement = $state(null);

	const todosById = $derived(new Map((store.harada_chart.todos ?? []).map((t) => [t.id, t])));
	// Drop any that were deleted elsewhere.
	const heldTodos = $derived(held.map((id) => todosById.get(id)).filter(Boolean));

	$effect(() => {
		heldIds = new Set(held);
	});

	export function focus() {
		inputElement?.focus();
	}

	async function create() {
		const title = newTitle.trim();
		if (!title) return;
		const afterId = heldTodos.length > 0 ? heldTodos[heldTodos.length - 1].id : null;
		const created = onCreate?.(title, afterId);
		newTitle = '';
		if (created?.id) held = [...held, created.id];
		await tick();
		inputElement?.focus();
	}

	function release() {
		held = [];
	}

	function handleKeydown(event) {
		if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			void create();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			newTitle = '';
			release();
			inputElement?.blur();
		}
	}

	// Leaving the add row (and the tasks above it) lets those tasks join the list.
	function handleFocusOut(event) {
		const next = event.relatedTarget;
		if (next && containerElement?.contains(next)) return;
		if (newTitle.trim()) void create().then(release);
		else release();
	}

</script>

<div class="quick-entry" bind:this={containerElement} onfocusout={handleFocusOut}>
	{#if heldTodos.length > 0}
		<div class="quick-entry-held">
			{@render rows?.(heldTodos)}
		</div>
	{/if}
	<div class="quick-entry-row">
		<span
			class="flex h-5 w-5 flex-shrink-0 rounded border-2 border-dashed border-slate-300 dark:border-slate-600"
			aria-hidden="true"
		></span>
		<input
			bind:this={inputElement}
			bind:value={newTitle}
			type="text"
			class="quick-entry-input"
			{placeholder}
			aria-label="New task"
			onkeydown={handleKeydown}
		/>
	</div>
</div>

<style>
	.quick-entry {
		margin-bottom: 0.5rem;
	}

	/* Lines up with the checkbox and title of the task rows above and below. */
	.quick-entry-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.625rem 0.75rem;
	}

	.quick-entry-held {
		margin-bottom: 0.5rem;
	}

	/* !important: the global input styles in layout.css give every text input a box. */
	.quick-entry-input {
		flex: 1;
		min-width: 0;
		border: 0 !important;
		border-radius: 0 !important;
		background: transparent !important;
		box-shadow: none !important;
		padding: 0 !important;
		font-size: 0.875rem;
		outline: none;
	}

	.quick-entry-input::placeholder {
		color: rgb(148 163 184);
	}
</style>
