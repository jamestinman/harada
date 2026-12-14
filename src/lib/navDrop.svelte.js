// Dropping a dragged task onto an entry in the task sidebar (Today, Pinned, a goal,
// Completed). Task rows use pointer events rather than HTML drag and drop, so each
// drag source asks this module what is under the pointer, and the sidebar reads
// `navDrop.target` to highlight the entry that will receive the task.
//
// Sidebar entries opt in with data attributes:
//   data-nav-drop="today" | "pinned" | "goal" | "completed"
//   data-nav-drop-goal="<goal index>"   (goal entries only)

export const navDrop = $state({ target: null });

/** The sidebar entry under the pointer, as { kind, goalIndex }, or null. */
export function findNavDropTarget(clientX, clientY) {
	if (typeof document === 'undefined') return null;
	// Look through every layer, so a dragged row under the pointer does not hide the sidebar.
	let element = null;
	for (const layer of document.elementsFromPoint(clientX, clientY)) {
		element = layer.closest?.('[data-nav-drop]') ?? null;
		if (element) break;
	}
	if (!element) return null;
	const kind = element.getAttribute('data-nav-drop');
	if (kind === 'goal') {
		const goalIndex = Number(element.getAttribute('data-nav-drop-goal'));
		if (!Number.isInteger(goalIndex)) return null;
		return { kind, goalIndex };
	}
	if (kind === 'today' || kind === 'pinned' || kind === 'completed') {
		return { kind, goalIndex: null };
	}
	return null;
}

/** Update the highlighted entry for the current pointer position and return it. */
export function trackNavDropTarget(clientX, clientY) {
	const target = findNavDropTarget(clientX, clientY);
	const current = navDrop.target;
	const same =
		(current === null && target === null) ||
		(current && target && current.kind === target.kind && current.goalIndex === target.goalIndex);
	if (!same) navDrop.target = target;
	return target;
}

export function clearNavDropTarget() {
	if (navDrop.target !== null) navDrop.target = null;
}

export function isNavDropTarget(kind, goalIndex = null) {
	const target = navDrop.target;
	return Boolean(target && target.kind === kind && (kind !== 'goal' || target.goalIndex === goalIndex));
}
