// Propagating deletions (and old completions) from the server to a device.
//
// The snapshot download only returns live rows, and the merge keeps any local
// item the download doesn't mention (it may simply not be uploaded yet). On its
// own that means a task deleted or completed on another device while this one
// was closed lingers here forever as an open task. These helpers take a light
// index of every server row (id, status, updated_at, deleted_at) and work out
// which local items the server has since removed.
//
// Two signals:
//  1. Tombstones - rows the server still holds but that are soft-deleted (or
//     completed outside the retention window). Last-write-wins: the local copy
//     goes only if the tombstone is at least as new, so an edit made here after
//     the deletion survives.
//  2. Hard deletes (emptied trash, permanent delete) leave no row at all. An
//     id the server is missing is only treated as deleted if this device has
//     seen it on the server before ("seen" ids are persisted per owner) and
//     the local copy has no pending upload. An id never seen on the server may
//     just not be uploaded yet, so it is always kept.

export function toMs(value) {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value === 'string' && value) {
		const ms = new Date(value).getTime();
		return Number.isFinite(ms) ? ms : 0;
	}
	return 0;
}

/**
 * Build a tombstone map: key -> newest tombstone time (ms). Keys that are also
 * live on the server are dropped, so a duplicate deleted row can never remove
 * an item the server still holds.
 */
export function buildTombstoneMap(rows, { getKey, isTombstone, liveKeys = null }) {
	const map = new Map();
	for (const row of rows ?? []) {
		if (!row || !isTombstone(row)) continue;
		const key = getKey(row);
		if (!key || (liveKeys && liveKeys.has(key))) continue;
		const ms = Math.max(toMs(row.deleted_at), toMs(row.updated_at));
		if (!map.has(key) || ms > map.get(key)) map.set(key, ms);
	}
	return map;
}

/**
 * Remove local items the server has deleted.
 * @returns {{ kept: any[], removedKeys: Set<string> }}
 */
export function applyRemoteRemovals(
	localItems,
	{
		getKey,
		getUpdatedAt = (item) => item?.updatedAt,
		tombstones = new Map(),
		presentKeys = null,
		seenKeys = null,
		isDirty = () => false
	}
) {
	const kept = [];
	const removedKeys = new Set();
	for (const item of localItems ?? []) {
		const key = item ? getKey(item) : null;
		if (!key) {
			kept.push(item);
			continue;
		}
		if (tombstones.has(key) && tombstones.get(key) >= toMs(getUpdatedAt(item))) {
			removedKeys.add(key);
			continue;
		}
		if (
			presentKeys &&
			seenKeys &&
			seenKeys.has(key) &&
			!presentKeys.has(key) &&
			!isDirty(key, item)
		) {
			removedKeys.add(key);
			continue;
		}
		kept.push(item);
	}
	return { kept, removedKeys };
}
