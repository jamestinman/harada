/**
 * Today: a short, hand-picked list for the current day.
 *
 * A task is in Today when its `todayDate` is today's date. Nothing runs at midnight:
 * yesterday's tasks simply stop matching, which is what makes Today start empty
 * each morning on every device, online or offline.
 *
 * - Open tasks from earlier days are "left over". They are offered back, never
 *   carried forward automatically.
 * - Pinned tasks are the exception: a pinned task in Today stays there each day
 *   until it is completed or removed.
 * - `todayOrdering` is the task's place within Today, kept apart from its place
 *   in any goal or list.
 */

/** The day changes at 3am local time, so a late night does not empty the list mid-work. */
export const TODAY_ROLLOVER_HOUR = 3;
export const TODAY_ORDER_STEP = 1024;

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function pad(value) {
	return String(value).padStart(2, '0');
}

/** Local calendar day as YYYY-MM-DD, treating anything before 3am as the previous day. */
export function getTodayKey(now = new Date()) {
	const shifted = new Date(now.getTime() - TODAY_ROLLOVER_HOUR * 60 * 60 * 1000);
	return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`;
}

export function normalizeTodayDate(value) {
	if (typeof value !== 'string') return null;
	const key = value.slice(0, 10);
	return DATE_KEY_PATTERN.test(key) ? key : null;
}

export function normalizeTodayOrdering(value) {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isLiveTask(todo) {
	return Boolean(todo) && typeof todo.id === 'string' && !todo.isDraft;
}

export function isTodayTask(todo, todayKey) {
	if (!isLiveTask(todo)) return false;
	const date = normalizeTodayDate(todo.todayDate);
	if (!date) return false;
	if (date === todayKey) return true;
	// Pinned tasks carry over until they are done or taken out of Today.
	return todo.pinned === true && todo.status !== 'done' && date < todayKey;
}

export function isLeftoverTask(todo, todayKey) {
	if (!isLiveTask(todo) || todo.status === 'done' || todo.pinned === true) return false;
	const date = normalizeTodayDate(todo.todayDate);
	return Boolean(date) && date < todayKey;
}

function todayOrderingOf(todo) {
	const ordering = normalizeTodayOrdering(todo?.todayOrdering);
	if (ordering !== null) return ordering;
	return typeof todo?.createdAt === 'number' ? todo.createdAt : 0;
}

/** Today's tasks in their Today order. Completed tasks keep their place. */
export function buildTodayList(todos, todayKey) {
	return (todos ?? [])
		.filter((todo) => isTodayTask(todo, todayKey))
		.sort((a, b) => todayOrderingOf(a) - todayOrderingOf(b));
}

/** Open tasks planned for an earlier day, most recent day first. */
export function buildLeftoverList(todos, todayKey) {
	return (todos ?? [])
		.filter((todo) => isLeftoverTask(todo, todayKey))
		.sort((a, b) => {
			const byDate = String(b.todayDate).localeCompare(String(a.todayDate));
			if (byDate !== 0) return byDate;
			return todayOrderingOf(a) - todayOrderingOf(b);
		});
}

export function countOpenTodayTasks(todos, todayKey) {
	let count = 0;
	for (const todo of todos ?? []) {
		if (todo?.status !== 'done' && isTodayTask(todo, todayKey)) count++;
	}
	return count;
}

/** Ordering that places a task at the end of Today. */
export function getTodayOrderingAtEnd(todayList) {
	let max = null;
	for (const todo of todayList ?? []) {
		const ordering = todayOrderingOf(todo);
		if (max === null || ordering > max) max = ordering;
	}
	return max === null ? TODAY_ORDER_STEP : max + TODAY_ORDER_STEP;
}

/**
 * New orderings for every Today task after moving `taskId` to `targetIndex`
 * (its index in the list once moved). Returns a Map of id -> ordering for the
 * tasks whose ordering changes.
 */
export function reorderTodayList(todayList, taskId, targetIndex) {
	const list = [...(todayList ?? [])];
	const fromIndex = list.findIndex((todo) => todo.id === taskId);
	if (fromIndex === -1) return new Map();
	const [moved] = list.splice(fromIndex, 1);
	const clamped = Math.max(0, Math.min(targetIndex, list.length));
	list.splice(clamped, 0, moved);
	const updates = new Map();
	list.forEach((todo, index) => {
		const ordering = (index + 1) * TODAY_ORDER_STEP;
		if (normalizeTodayOrdering(todo.todayOrdering) !== ordering) updates.set(todo.id, ordering);
	});
	return updates;
}

/** Open tasks whose title matches the query, for the Today search box. */
export function searchTasksForToday(todos, query, { limit = 20 } = {}) {
	const needle = String(query ?? '').trim().toLowerCase();
	if (!needle) return [];
	const matches = [];
	for (const todo of todos ?? []) {
		if (!isLiveTask(todo) || todo.status === 'done') continue;
		const title = String(todo.title ?? '').toLowerCase();
		if (!title.includes(needle)) continue;
		matches.push({ todo, rank: title.startsWith(needle) ? 0 : 1 });
	}
	matches.sort((a, b) => {
		if (a.rank !== b.rank) return a.rank - b.rank;
		const ar = a.todo.activeAt ?? a.todo.updatedAt ?? 0;
		const br = b.todo.activeAt ?? b.todo.updatedAt ?? 0;
		return br - ar;
	});
	return matches.slice(0, limit).map((match) => match.todo);
}
