import test from 'node:test';
import assert from 'node:assert/strict';
import {
	getTodayKey,
	isTodayTask,
	isLeftoverTask,
	buildTodayList,
	buildLeftoverList,
	countOpenTodayTasks,
	getTodayOrderingAtEnd,
	reorderTodayList,
	searchTasksForToday,
	normalizeTodayDate
} from './today.js';

const TODAY = '2026-12-13';
const task = (overrides) => ({ id: 't', title: 'Task', status: 'todo', pinned: false, ...overrides });

test('the day changes at 3am, not midnight', () => {
	assert.equal(getTodayKey(new Date(2026, 11, 13, 2, 59)), '2026-12-12');
	assert.equal(getTodayKey(new Date(2026, 11, 13, 3, 0)), '2026-12-13');
	assert.equal(getTodayKey(new Date(2026, 0, 1, 1, 0)), '2025-12-31');
});

test('normalizeTodayDate accepts dates and timestamps, rejects junk', () => {
	assert.equal(normalizeTodayDate('2026-12-13'), '2026-12-13');
	assert.equal(normalizeTodayDate('2026-12-13T00:00:00Z'), '2026-12-13');
	assert.equal(normalizeTodayDate(''), null);
	assert.equal(normalizeTodayDate(null), null);
	assert.equal(normalizeTodayDate('yesterday'), null);
});

test('a task planned for today is in Today, open or done', () => {
	assert.ok(isTodayTask(task({ todayDate: TODAY }), TODAY));
	assert.ok(isTodayTask(task({ todayDate: TODAY, status: 'done' }), TODAY));
	assert.ok(!isTodayTask(task({ todayDate: null }), TODAY));
	assert.ok(!isTodayTask(task({ todayDate: TODAY, isDraft: true }), TODAY));
});

test('an unpinned task from yesterday is left over, not in Today', () => {
	const t = task({ todayDate: '2026-12-12' });
	assert.ok(!isTodayTask(t, TODAY));
	assert.ok(isLeftoverTask(t, TODAY));
});

test('a completed task from yesterday is neither in Today nor left over', () => {
	const t = task({ todayDate: '2026-12-12', status: 'done' });
	assert.ok(!isTodayTask(t, TODAY));
	assert.ok(!isLeftoverTask(t, TODAY));
});

test('a pinned task stays in Today until it is done', () => {
	const open = task({ todayDate: '2026-12-01', pinned: true });
	assert.ok(isTodayTask(open, TODAY));
	assert.ok(!isLeftoverTask(open, TODAY));
	const done = task({ todayDate: '2026-12-01', pinned: true, status: 'done' });
	assert.ok(!isTodayTask(done, TODAY));
});

test('buildTodayList orders by todayOrdering and keeps completed tasks in place', () => {
	const todos = [
		task({ id: 'c', todayDate: TODAY, todayOrdering: 3072 }),
		task({ id: 'a', todayDate: TODAY, todayOrdering: 1024 }),
		task({ id: 'b', todayDate: TODAY, todayOrdering: 2048, status: 'done' }),
		task({ id: 'x', todayDate: '2026-12-12', todayOrdering: 1 })
	];
	assert.deepEqual(
		buildTodayList(todos, TODAY).map((t) => t.id),
		['a', 'b', 'c']
	);
	assert.equal(countOpenTodayTasks(todos, TODAY), 2);
});

test('buildLeftoverList shows the most recent day first', () => {
	const todos = [
		task({ id: 'old', todayDate: '2026-12-01' }),
		task({ id: 'new', todayDate: '2026-12-12' })
	];
	assert.deepEqual(
		buildLeftoverList(todos, TODAY).map((t) => t.id),
		['new', 'old']
	);
});

test('getTodayOrderingAtEnd places a task after the last one', () => {
	assert.equal(getTodayOrderingAtEnd([]), 1024);
	assert.equal(getTodayOrderingAtEnd([task({ todayOrdering: 5000 })]), 6024);
});

test('reorderTodayList moves a task and renumbers only what changed', () => {
	const list = [
		task({ id: 'a', todayOrdering: 1024 }),
		task({ id: 'b', todayOrdering: 2048 }),
		task({ id: 'c', todayOrdering: 3072 })
	];
	const updates = reorderTodayList(list, 'c', 0);
	assert.deepEqual(Object.fromEntries(updates), { c: 1024, a: 2048, b: 3072 });
	assert.equal(reorderTodayList(list, 'a', 0).size, 0);
	assert.equal(reorderTodayList(list, 'missing', 0).size, 0);
});

test('searchTasksForToday searches every open task, prefix matches first', () => {
	const todos = [
		task({ id: 'mid', title: 'Email Bob', activeAt: 3 }),
		task({ id: 'pre', title: 'Bob invoice', activeAt: 1 }),
		task({ id: 'done', title: 'Bob done', status: 'done' }),
		task({ id: 'other', title: 'Shopping' })
	];
	assert.deepEqual(
		searchTasksForToday(todos, 'bob').map((t) => t.id),
		['pre', 'mid']
	);
	assert.deepEqual(searchTasksForToday(todos, '  '), []);
});
