import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRemoteRemovals, buildTombstoneMap } from './syncRemovals.js';

const T = (iso) => new Date(iso).getTime();
const byId = (item) => item.id;

test('tombstone newer than the local copy removes it', () => {
	const tombstones = buildTombstoneMap(
		[{ id: 'a', updated_at: '2026-11-20T10:00:00Z', deleted_at: '2026-11-20T10:00:00Z' }],
		{ getKey: byId, isTombstone: (row) => !!row.deleted_at }
	);
	const { kept, removedKeys } = applyRemoteRemovals(
		[
			{ id: 'a', updatedAt: T('2026-11-01T00:00:00Z') },
			{ id: 'b', updatedAt: T('2026-11-01T00:00:00Z') }
		],
		{ getKey: byId, tombstones }
	);
	assert.deepEqual(kept.map(byId), ['b']);
	assert.deepEqual([...removedKeys], ['a']);
});

test('local edit made after the deletion survives', () => {
	const tombstones = new Map([['a', T('2026-11-20T10:00:00Z')]]);
	const { kept } = applyRemoteRemovals([{ id: 'a', updatedAt: T('2026-11-21T00:00:00Z') }], {
		getKey: byId,
		tombstones
	});
	assert.deepEqual(kept.map(byId), ['a']);
});

test('tombstones for keys that are still live are ignored', () => {
	const tombstones = buildTombstoneMap(
		[{ note_id: 'n', task_id: 't', updated_at: '2026-11-25T00:00:00Z', deleted_at: '2026-11-25T00:00:00Z' }],
		{
			getKey: (row) => `${row.note_id}:${row.task_id}`,
			isTombstone: (row) => !!row.deleted_at,
			liveKeys: new Set(['n:t'])
		}
	);
	assert.equal(tombstones.size, 0);
});

test('hard delete: removed only if seen before, missing now, and not dirty', () => {
	const local = [
		{ id: 'seen-gone', updatedAt: 1 },
		{ id: 'seen-gone-dirty', updatedAt: 1 },
		{ id: 'never-uploaded', updatedAt: 1 },
		{ id: 'present', updatedAt: 1 }
	];
	const { kept, removedKeys } = applyRemoteRemovals(local, {
		getKey: byId,
		presentKeys: new Set(['present']),
		seenKeys: new Set(['seen-gone', 'seen-gone-dirty', 'present']),
		isDirty: (id) => id === 'seen-gone-dirty'
	});
	assert.deepEqual(kept.map(byId), ['seen-gone-dirty', 'never-uploaded', 'present']);
	assert.deepEqual([...removedKeys], ['seen-gone']);
});

test('no seen set yet (first run) never treats missing ids as deleted', () => {
	const { kept } = applyRemoteRemovals([{ id: 'x', updatedAt: 1 }], {
		getKey: byId,
		presentKeys: new Set(),
		seenKeys: null
	});
	assert.deepEqual(kept.map(byId), ['x']);
});

test('items without a key (drafts) are always kept', () => {
	const { kept } = applyRemoteRemovals([{ id: 'd', isDraft: true }], {
		getKey: (item) => (item.isDraft ? null : item.id),
		tombstones: new Map([['d', Infinity]])
	});
	assert.equal(kept.length, 1);
});
