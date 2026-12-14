<script>
	// Shown under the search box when nothing matches: Enter (or a click) adds the
	// search text as a new task.
	let { query = '', matchCount = 0, onCreate } = $props();
	const text = $derived((query ?? '').trim());
</script>

{#if text && matchCount === 0}
	<button type="button" class="missed-search-hint" onclick={() => onCreate?.()}>
		No tasks match. Press Enter to add “{text}” as a task
	</button>
{/if}

<style>
	.missed-search-hint {
		display: block;
		width: 100%;
		margin-top: 0.5rem;
		border-radius: 0.375rem;
		padding: 0.375rem 0.75rem;
		text-align: left;
		font-size: 0.8125rem;
		color: rgb(100 116 139);
		transition: background-color 120ms, color 120ms;
	}
	.missed-search-hint:hover {
		background-color: rgb(139 92 246 / 0.1);
		color: rgb(109 40 217);
	}
</style>
