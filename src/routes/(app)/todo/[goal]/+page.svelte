<script>
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { browser } from '$app/environment';
	import { store } from '$stores/store.svelte.js';
	import { authStore } from '$stores/auth.svelte.js';
	import {
		nomenclatureToIndex,
		indexToNomenclature,
		getNoteTitle,
		defaultTodo,
		canonicalGoalIndex,
		getLinkedGoalIndex,
		getBlockCellIndices,
		getParentGoalIndex,
		getSubGoalIndices,
		normalizeTodoListMeta,
		buildGoalListMeta,
		buildCustomListMeta,
		updateGoalTimestamp,
		buildTaskNoteIndexMaps,
		buildAllTasksFeed,
		resolveTopOrderingForNewTodo,
		getTopOrderingForGoalView,
		getOrderingAfterInGoalView,
		getEffectiveTodoParentId,
		organizeTodosWithHierarchy,
		executeTodoMove,
		getGoalViewIndentLevel,
		getGoalLabelFromIndex,
		PINNED_GOAL_INDEX,
		NO_GOAL_PSEUDO_INDEX,
		isPinnedGoalIndex,
		isNoGoalPseudoIndex,
		taskHasRealGoalMembership,
		todoBelongsToGoalView
	} from '$lib/todoUtils.js';
	import { enqueueTodoUrlEnrichment, isTodoBookmark, parseStandaloneUrl } from '$lib/urlUtils.js';
	import TodoList from '$components/TodoList.svelte';
	import TodoSidebarNav from '$components/TodoSidebarNav.svelte';
	import TaskQuickEntry from '$components/TaskQuickEntry.svelte';
	import MissedSearchHint from '$components/MissedSearchHint.svelte';
	import WorkspaceToolbar from '$components/WorkspaceToolbar.svelte';
	import { navComposerHandlers } from '$stores/navComposerHandlers.svelte.js';
	import {
		persistTodoMobileSidebar,
		readTodoMobileSidebarOpen,
		isWorkspaceNarrowLayout
	} from '$lib/workspaceNavResume.js';
	import { Trash2 } from 'lucide-svelte';

	// Use store.harada_chart directly - it's reactive
	const grid = $derived(store.harada_chart.grid);
	const todos = $derived(store.harada_chart.todos);
	const notes = $derived(store.notes);
	const noteTaskLinks = $derived(store.noteTaskLinks);
	const noteGoalLinks = $derived(store.noteGoalLinks);
	const taskGoalLinks = $derived(store.taskGoalLinks);
	const taskNoteIndexMaps = $derived.by(() =>
		buildTaskNoteIndexMaps(notes, noteTaskLinks, taskGoalLinks, todos)
	);
	const taskGoalKeySet = $derived.by(() => {
		const keys = new Set();
		for (const link of taskGoalLinks) keys.add(`${link.taskId}:${link.goalIndex}`);
		return keys;
	});
	const linkedTaskIdSet = $derived.by(() => {
		const ids = new Set();
		for (const link of taskGoalLinks) ids.add(link.taskId);
		return ids;
	});
	const dataLoaded = $derived(!store.isBootstrapping);
	const targetTodoId = $derived(page.url.searchParams.get('task') || null);
	const targetGoalTab = $derived(page.url.searchParams.get('tab') || null);
	let activeGoalTab = $state(/** @type {'tasks' | 'notes' | 'bookmarks'} */ ('tasks'));
	const goalComposeTabDefault = $derived(
		activeGoalTab === 'notes' ? 'note' : activeGoalTab === 'bookmarks' ? 'url' : 'task'
	);
	let activeTodoId = $state(null);
	let focusTodoId = $state(null);
	let skipTaskScroll = false;
	let showRecentlyCompleted = $state(false);
	const ordering = $derived(store.todoListOrdering);
	/** Avoid re-enabling "Show recently completed" on unrelated todo updates when `?task=` is stale. */
	let deepLinkCompletedHandledFor = $state(null);

	function requestTaskFocus(id) {
		if (!id) return;
		focusTodoId = id;
	}

	function handleFocusTitleHandled() {
		focusTodoId = null;
	}

	function clearHighlight() {
		activeTodoId = null;
		if (targetTodoId) goto(page.url.pathname, { replaceState: true, keepFocus: true, noScroll: true });
	}

	function setHighlightedTaskId(id) {
		if (!id) return;
		activeTodoId = id;
	}
	// Goal editing state (declared early so it can be used in derived values)
	let isEditingGoal = $state(false);
	let editedGoalTitle = $state('');
	let editedGoalDescription = $state('');
	let goalTitleInputElement = $state(null);
	let goalDescriptionTextareaElement = $state(null);
	let selectedColor = $state('default');
	/** URL param of the last goal this page considered "navigated to" (avoids auto-edit on grid flicker from sync). */
	let lastAutoEditGoalParam = $state(/** @type {string | null} */ (null));

	// Get goal param reactively
	const goalParam = $derived(page.params.goal);

	// Compute goal indices (only depends on grid structure, not grid content)
	const goalIndices = $derived.by(() => {
		return Array.from({ length: 81 }, (_, i) => i);
	});

	// Compute goal index from param
	const goalIndex = $derived.by(() => {
		if (!goalParam) return null;
		const parsed = nomenclatureToIndex(goalParam, goalIndices);
		if (parsed === null) return null;
		if (isPinnedGoalIndex(parsed)) return PINNED_GOAL_INDEX;
		return canonicalGoalIndex(parsed);
	});

	const isPinnedGoalView = $derived(goalIndex === PINNED_GOAL_INDEX);
	const pinnedTaskCount = $derived(store.getPinnedTaskCount());

	// Compute parent goal index
	const parentGoalIndex = $derived.by(() => {
		if (!goalParam || isPinnedGoalView) return null;
		const parsed = nomenclatureToIndex(goalParam, goalIndices);
		if (parsed === null) return null;
		const canonical = canonicalGoalIndex(parsed);
		return getParentGoalIndex(canonical);
	});

	// Handle invalid goal param and update store's currentGoalIndex
	$effect(() => {
		if (!browser || !dataLoaded) return;
		if (goalIndex === null && goalParam) {
			goto('/todo', { replaceState: true });
			return;
		}
		// Update store's currentGoalIndex for SquareMap highlighting
		if (goalIndex !== null) {
			store.currentGoalIndex = isPinnedGoalIndex(goalIndex) ? null : goalIndex;
		}
	});

	// Compute goal label - use edited title while editing to prevent reactivity issues
	const goalLabel = $derived.by(() => {
		if (goalIndex === null) return '';
		if (isPinnedGoalView) return 'Pinned';
		if (isEditingGoal) {
			return editedGoalTitle.trim() || indexToNomenclature(goalIndex);
		}
		return getGoalLabelFromIndex(goalIndex, grid);
	});

	// Compute parent goal label
	const parentGoalLabel = $derived.by(() => {
		if (parentGoalIndex === null) return null;
		return getGoalLabelFromIndex(parentGoalIndex, grid);
	});

	const ORDER_STEP = 1024;
	const GOAL_GROUP_ORDER_STEP = 1024;
	const HARADA_OUTER_GOAL_INDICES = [10, 13, 16, 37, 43, 64, 67, 70];
	const haradaGoalRankByIndex = new Map([[40, 0]]);
	for (let blockOrder = 0; blockOrder < HARADA_OUTER_GOAL_INDICES.length; blockOrder++) {
		const blockCenter = HARADA_OUTER_GOAL_INDICES[blockOrder];
		const base = 1 + blockOrder * 9;
		haradaGoalRankByIndex.set(blockCenter, base);
		const rest = getBlockCellIndices(blockCenter)
			.filter((idx) => idx !== blockCenter)
			.sort((a, b) => a - b);
		rest.forEach((idx, offset) => {
			if (!haradaGoalRankByIndex.has(idx)) {
				haradaGoalRankByIndex.set(idx, base + 1 + offset);
			}
		});
	}

	function getHaradaGoalRank(goalIdx) {
		if (typeof goalIdx !== 'number') return Number.POSITIVE_INFINITY;
		return haradaGoalRankByIndex.get(goalIdx) ?? Number.POSITIVE_INFINITY;
	}

	function getTodoOrdering(todo) {
		if (typeof todo?.ordering === 'number' && Number.isFinite(todo.ordering)) return todo.ordering;
		if (typeof todo?.createdAt === 'number' && Number.isFinite(todo.createdAt)) return todo.createdAt;
		return 0;
	}

	function getGoalGroupOrdering(goalIdx) {
		const cell = grid[goalIdx];
		if (typeof cell?.todo_group_ordering === 'number' && Number.isFinite(cell.todo_group_ordering)) {
			return cell.todo_group_ordering;
		}
		return (goalIdx + 1) * GOAL_GROUP_ORDER_STEP;
	}

	function getSiblingTodos(listId, parentId, excludeId = null) {
		return todos
			.filter((t) => t.listId === listId && (t.parentId ?? null) === (parentId ?? null) && t.id !== excludeId)
			.sort((a, b) => getTodoOrdering(a) - getTodoOrdering(b));
	}

	function getTopOrdering(listId, parentId) {
		const siblings = getSiblingTodos(listId, parentId);
		if (siblings.length === 0) return ORDER_STEP;
		return getTodoOrdering(siblings[0]) - ORDER_STEP;
	}

	function normalizeSiblingOrderings(listId, parentId) {
		const siblings = getSiblingTodos(listId, parentId);
		const updates = new Map(siblings.map((todo, index) => [todo.id, (index + 1) * ORDER_STEP]));
		const ts = Date.now();
		store.harada_chart.todos = store.harada_chart.todos.map((todo) =>
			updates.has(todo.id)
				? { ...todo, ordering: updates.get(todo.id), updatedAt: ts }
				: todo
		);
	}

	function getOrderingAfter(listId, parentId, currentTodoId) {
		let siblings = getSiblingTodos(listId, parentId);
		let currentIndex = siblings.findIndex((t) => t.id === currentTodoId);
		if (currentIndex === -1) return getTopOrdering(listId, parentId);

		let currentOrdering = getTodoOrdering(siblings[currentIndex]);
		let nextSibling = siblings[currentIndex + 1];
		if (!nextSibling) return currentOrdering + ORDER_STEP;

		let nextOrdering = getTodoOrdering(nextSibling);
		if (nextOrdering - currentOrdering <= 1) {
			normalizeSiblingOrderings(listId, parentId);
			siblings = getSiblingTodos(listId, parentId);
			currentIndex = siblings.findIndex((t) => t.id === currentTodoId);
			currentOrdering = getTodoOrdering(siblings[currentIndex]);
			nextSibling = siblings[currentIndex + 1];
			if (!nextSibling) return currentOrdering + ORDER_STEP;
			nextOrdering = getTodoOrdering(nextSibling);
		}

		return currentOrdering + (nextOrdering - currentOrdering) / 2;
	}

	function moveTodo(todoId, destination) {
		executeTodoMove({
			store,
			todoId,
			destination,
			todos,
			taskGoalKeySet,
			taskGoalLinks,
			getListOrderingAfter: getOrderingAfter,
			getListTopOrdering: getTopOrdering
		});
	}

	// Get goal markdown/readme - use edited description while editing
	const goalMarkdown = $derived.by(() => {
		if (goalIndex === null) return '';
		// If editing, use the edited description to prevent reactivity issues
		if (isEditingGoal) {
			return editedGoalDescription.trim();
		}
		const cell = grid[goalIndex];
		return (cell?.readme ?? '').trim();
	});

	// Keep editor draft state aligned with the currently viewed goal whenever
	// we're not actively editing. This prevents stale/blank drafts from carrying
	// over during route changes or initial page hydration.
	$effect(() => {
		if (goalIndex === null || isEditingGoal) return;
		const cell = grid[goalIndex];
		editedGoalTitle = (cell?.text ?? '').trim();
		editedGoalDescription = (cell?.readme ?? '').trim();
		selectedColor = cell?.color || 'default';
	});

	// Update selectedColor when goal changes (but not while editing to prevent reactivity issues)
	$effect(() => {
		if (isEditingGoal) return; // Don't update while editing
		const currentGoalIndex = goalIndex;
		const currentGrid = grid;
		if (currentGoalIndex !== null && currentGrid[currentGoalIndex]) {
			selectedColor = currentGrid[currentGoalIndex].color || 'default';
		}
	});

	// Check if goal has no custom title (just the default nomenclature)
	const hasNoCustomTitle = $derived.by(() => {
		if (goalIndex === null) return false;
		const cell = grid[goalIndex];
		const text = (cell?.text ?? '').trim();
		return !text || text === indexToNomenclature(goalIndex);
	});

	// Auto-start editing goal title only when landing on this goal via navigation.
	// Background refresh (tab focus / visibility) can temporarily change merged grid
	// cells and make hasNoCustomTitle true; re-running startEditingGoal(true) then
	// clears editedGoalTitle and looks like the title "disappeared".
	$effect(() => {
		if (!dataLoaded || goalIndex === null || isEditingGoal) return;
		if (store.isRefreshing) return;
		const param = goalParam ?? null;
		if (param === null) return;
		const justNavigatedHere = param !== lastAutoEditGoalParam;
		if (justNavigatedHere) lastAutoEditGoalParam = param;
		if (!justNavigatedHere || !hasNoCustomTitle) return;
		startEditingGoal(true);
	});

	// Get all goals for dropdown
	const allGoals = $derived.by(() => {
		const uniqueCanonical = [...new Set(goalIndices.map((idx) => canonicalGoalIndex(idx)))];
		return uniqueCanonical.map((idx) => {
			const cell = grid[idx];
			const text = (cell?.text ?? '').trim();
			return {
				index: idx,
				code: indexToNomenclature(idx),
				label: text || indexToNomenclature(idx),
				isMainGoal: Math.floor(idx / 9) === 4 && idx % 9 === 4,
				updated_at: cell?.updated_at || null
			};
		}).sort((a, b) => {
			// Main goal always first
			if (a.isMainGoal) return -1;
			if (b.isMainGoal) return 1;
			
			// Sort by updated_at descending (most recently updated first)
			const aTime = a.updated_at ? new Date(a.updated_at).getTime() : 0;
			const bTime = b.updated_at ? new Date(b.updated_at).getTime() : 0;
			if (aTime !== bTime) {
				return bTime - aTime; // Descending order
			}
			
			// Fallback to index order if timestamps are equal or both null
			return a.index - b.index;
		});
	});

	// Helper function to calculate indent level based on parent relationships
	function getIndentLevel(todoId, todosList) {
		let level = 0;
		let currentId = todoId;
		const visited = new Set();
		
		while (currentId) {
			if (visited.has(currentId)) break; // Prevent infinite loops
			visited.add(currentId);
			
			const todo = todosList.find(t => t.id === currentId);
			if (!todo || !todo.parentId) break;
			
			level++;
			currentId = todo.parentId;
		}
		
		return level;
	}

	function getVisibleGoalTodos(targetGoalIndex, { bookmarksOnly = false } = {}) {
		const filtered = todos.filter((t) => {
			if (bookmarksOnly ? !isTodoBookmark(t) : isTodoBookmark(t)) return false;
			const matchesGoal =
				(t.listType === 'goal' || !t.listType) &&
				todoBelongsToGoalView(t, targetGoalIndex, taskGoalKeySet);
			const isCompleted = t.status === 'done';
			return matchesGoal && ((isPinnedGoalIndex(targetGoalIndex) ? false : showRecentlyCompleted) || !isCompleted);
		});
		return organizeTodosWithHierarchy(filtered, getTodoOrdering, {
			goalIndex: targetGoalIndex,
			taskGoalLinks
		});
	}

	function getGoalScopeIndices() {
		if (goalIndex === null) return [];
		if (isPinnedGoalIndex(goalIndex)) return [PINNED_GOAL_INDEX];

		// Outer block centers (B2, E2, etc.) should show their full local 3x3 child grid.
		if (goalIndex !== 40) {
			const row = Math.floor(goalIndex / 9);
			const col = goalIndex % 9;
			const isOuterBlockCenter = row % 3 === 1 && col % 3 === 1;
			if (isOuterBlockCenter) {
				const childIndices = [];
				for (let r = row - 1; r <= row + 1; r++) {
					for (let c = col - 1; c <= col + 1; c++) {
						if (r < 0 || r > 8 || c < 0 || c > 8) continue;
						childIndices.push(r * 9 + c);
					}
				}
				// Keep current goal first, then show the rest of the child groups.
				return [goalIndex, ...childIndices.filter((idx) => idx !== goalIndex)];
			}
		}

		const subGoalIndices = getSubGoalIndices(goalIndex).map((idx) => canonicalGoalIndex(idx));
		// Dedupe so central pairs (e.g. B2 + D4, E2 + E4) appear only once.
		const canonicalSet = new Set([goalIndex, ...subGoalIndices]);
		return [...canonicalSet];
	}

	const goalGroups = $derived.by(() => {
		if (isPinnedGoalView) {
			const pinnedTodos = getVisibleGoalTodos(PINNED_GOAL_INDEX);
			if (pinnedTodos.length === 0) return [];

			return [
				{
					id: 'goal-pinned',
					groupType: 'goal',
					goalIndex: PINNED_GOAL_INDEX,
					label: 'Pinned',
					href: '/todo/Z1',
					addTitle: 'Add pinned task',
					todos: pinnedTodos
				}
			];
		}

		const indices = getGoalScopeIndices();

		// Default behavior: one group per goal
		return indices
			.map((idx) => ({
				id: `goal-${idx}`,
				goalIndex: idx,
				label: getGoalLabelFromIndex(idx, grid),
				href: `/todo/${indexToNomenclature(idx)}`,
				addTitle: idx === goalIndex ? 'Add todo to this goal' : 'Add todo to this sub-goal',
				todos: getVisibleGoalTodos(idx)
			}))
			.filter((group) => group.todos.length > 0);
	});

	const goalTasksCount = $derived.by(() =>
		goalGroups.reduce((sum, g) => sum + (g.todos?.filter((t) => !t.isDraft).length ?? 0), 0)
	);

	const goalBookmarkGroups = $derived.by(() => {
		if (isPinnedGoalView) {
			const pinnedBookmarks = getVisibleGoalTodos(PINNED_GOAL_INDEX, { bookmarksOnly: true });
			if (pinnedBookmarks.length === 0) return [];
			return [
				{
					id: 'goal-pinned-bookmarks',
					groupType: 'goal',
					goalIndex: PINNED_GOAL_INDEX,
					label: 'Pinned',
					href: '/todo/Z1',
					addTitle: 'Add bookmark',
					todos: pinnedBookmarks
				}
			];
		}

		const indices = getGoalScopeIndices();
		return indices
			.map((idx) => ({
				id: `goal-bookmarks-${idx}`,
				goalIndex: idx,
				label: getGoalLabelFromIndex(idx, grid),
				href: `/todo/${indexToNomenclature(idx)}`,
				addTitle: 'Add bookmark',
				todos: getVisibleGoalTodos(idx, { bookmarksOnly: true })
			}))
			.filter((group) => group.todos.length > 0);
	});

	const goalBookmarksCount = $derived.by(() =>
		goalBookmarkGroups.reduce((sum, g) => sum + (g.todos?.filter((t) => !t.isDraft).length ?? 0), 0)
	);

	function getVisibleGoalGroupsByOrdering() {
		const uniqueCanonical = [...new Set(goalIndices.map((idx) => canonicalGoalIndex(idx)))];
		return uniqueCanonical
			.map((idx) => ({
				id: `goal-${idx}`,
				goalIndex: idx,
				label: getGoalLabelFromIndex(idx, grid),
				href: `/todo/${indexToNomenclature(idx)}`,
				todos: getVisibleGoalTodos(idx),
				goalOrdering: getGoalGroupOrdering(idx)
			}))
			.filter((group) => group.todos.length > 0)
			.sort((a, b) => {
				if (a.goalOrdering !== b.goalOrdering) {
					return a.goalOrdering - b.goalOrdering;
				}
				return a.goalIndex - b.goalIndex;
			});
	}

	const goalMenuItems = $derived.by(() => {
		const visible = getVisibleGoalGroupsByOrdering();
		const byCanonical = new Map();
		for (const group of visible) {
			const canonical = canonicalGoalIndex(group.goalIndex);
			byCanonical.set(canonical, {
				id: `goal-${canonical}`,
				goalIndex: canonical,
				label: group.label,
				href: `/todo/${indexToNomenclature(canonical)}`,
				count: group.todos.length
			});
		}

		// Include all titled goals, even if they currently have no tasks.
		for (let i = 0; i < grid.length; i++) {
			const text = (grid[i]?.text ?? '').trim();
			if (!text) continue;
			const canonical = canonicalGoalIndex(i);
			if (byCanonical.has(canonical)) {
				byCanonical.get(canonical).label = text;
				continue;
			}
			byCanonical.set(canonical, {
				id: `goal-${canonical}`,
				goalIndex: canonical,
				label: text,
				href: `/todo/${indexToNomenclature(canonical)}`,
				count: 0
			});
		}

		const items = [...byCanonical.values()];
		if (ordering === 'recent') {
			items.sort((a, b) => {
				const aTime = grid[a.goalIndex]?.updated_at
					? new Date(grid[a.goalIndex].updated_at).getTime()
					: 0;
				const bTime = grid[b.goalIndex]?.updated_at
					? new Date(grid[b.goalIndex].updated_at).getTime()
					: 0;
				if (aTime !== bTime) return bTime - aTime;
				return a.goalIndex - b.goalIndex;
			});
			return items;
		}
		if (ordering === 'alpha') {
			items.sort((a, b) =>
				(a.label ?? '').localeCompare(b.label ?? '', undefined, {
					sensitivity: 'base',
					numeric: true
				})
			);
			return items;
		}
		items.sort((a, b) => {
			const ra = getHaradaGoalRank(a.goalIndex);
			const rb = getHaradaGoalRank(b.goalIndex);
			if (ra !== rb) return ra - rb;
			return a.goalIndex - b.goalIndex;
		});
		return items;
	});

	const allTasksFeed = $derived.by(() =>
		buildAllTasksFeed({
			todos,
			grid,
			taskGoalKeySet,
			linkedTaskIdSet,
			taskGoalLinks,
			getTodoOrdering
		})
	);
	const allTasksTodoGroups = $derived(allTasksFeed.todoGroups);
	const allTasksGroupsByTodoId = $derived(allTasksFeed.groupsByTodoId);

	const associatedGoalNotes = $derived.by(() => {
		if (typeof goalIndex !== 'number') return [];
		const goalTaskIds = new Set(
			todos
				.filter(
					(todo) =>
						(todo.listType === 'goal' || !todo.listType) &&
						todoBelongsToGoalView(todo, goalIndex, taskGoalKeySet)
				)
				.map((todo) => todo.id)
		);
		const linkedIds = new Set(
			noteGoalLinks
				.filter((link) => link.goalIndex === goalIndex)
				.map((link) => link.noteId)
		);
		for (const link of noteTaskLinks) {
			if (goalTaskIds.has(link.taskId)) linkedIds.add(link.noteId);
		}
		return notes
			.filter((note) => linkedIds.has(note.id) && !store.isPrimaryTaskNote(note.id))
			.sort((a, b) => b.updatedAt - a.updatedAt);
	});

	let mobileMenuOpen = $state(false);
	let mobileSidebarHydrated = $state(false);
	let prevTodoWorkspaceQuery = $state('');

	/** Tailwind `md` (768px): only one of desktop vs mobile goal/todo trees mounts - duplicate inputs + TodoList caused goal title / focus bugs. */
	let todoDesktopLayout = $state(
		browser ? window.matchMedia('(min-width: 768px)').matches : false
	);

	const mobileTodoSearchActive = $derived(
		!todoDesktopLayout && store.todoWorkspaceQuery.trim().length > 0
	);

	const mobileSearchUsesAllTasks = $derived(
		mobileTodoSearchActive && store.todoMobileSearchScope === 'all'
	);

	const desktopGlobalSearchActive = $derived(
		todoDesktopLayout && store.todoWorkspaceQuery.trim().length > 0
	);

	/** Open tasks matching the search, as the task list matches them (title or note). */
	const searchMatchCount = $derived.by(() => {
		const query = store.todoWorkspaceQuery.trim().toLowerCase();
		if (!query) return 0;
		let count = 0;
		for (const todo of todos) {
			if (todo.isDraft || todo.status === 'done') continue;
			const title = (todo.title ?? '').toLowerCase();
			const md = (todo.markdown ?? '').toLowerCase();
			if (title.includes(query) || md.includes(query)) count++;
		}
		return count;
	});

	function handleWorkspaceSearchKeydown(event) {
		if (event.key !== 'Enter' || event.isComposing) return;
		if (!store.todoWorkspaceQuery.trim() || searchMatchCount > 0) return;
		event.preventDefault();
		createTaskFromMissedSearch();
	}

	/** A search that found nothing becomes a new task in this goal. */
	function createTaskFromMissedSearch() {
		const title = store.todoWorkspaceQuery.trim();
		if (!title) return;
		store.todoWorkspaceQuery = '';
		createTodoFromComposer({ title, shouldNavigate: false });
	}

	// Tasks typed into the add row at the top, held there until focus leaves it.
	let quickEntryHeldIds = $state(new Set());

	function createQuickTask(title, afterTodoId) {
		const created = afterTodoId ? createNextTodo(afterTodoId, goalIndex) : addTodo(goalIndex);
		if (!created) return null;
		store.updateTodo(created.id, { title });
		enqueueTodoUrlEnrichment(store, created.id, title);
		// The add row keeps the cursor; the list must not take focus for this task.
		focusTodoId = null;
		activeTodoId = null;
		return created;
	}

	onMount(() => {
		const mq = window.matchMedia('(min-width: 768px)');
		const syncTodoLayout = () => {
			todoDesktopLayout = mq.matches;
		};
		syncTodoLayout();
		mq.addEventListener('change', syncTodoLayout);

		if (isWorkspaceNarrowLayout() && readTodoMobileSidebarOpen()) {
			mobileMenuOpen = true;
		}
		mobileSidebarHydrated = true;

		return () => mq.removeEventListener('change', syncTodoLayout);
	});

	$effect(() => {
		if (!browser || !mobileSidebarHydrated) return;
		if (!page.url.pathname.startsWith('/todo')) return;
		if (!isWorkspaceNarrowLayout()) return;
		persistTodoMobileSidebar(mobileMenuOpen);
	});

	$effect(() => {
		if (!browser) return;
		if (todoDesktopLayout) {
			store.todoMobileShowsGoalList = false;
			return;
		}
		store.todoMobileShowsGoalList = mobileMenuOpen;
	});

	$effect(() => {
		if (!browser || todoDesktopLayout) return;
		const q = store.todoWorkspaceQuery;
		const trimmed = q.trim();
		const started = !prevTodoWorkspaceQuery.trim() && trimmed;
		prevTodoWorkspaceQuery = q;
		if (!started) return;
		store.latchTodoMobileSearchScope(mobileMenuOpen, false);
		activeGoalTab = 'tasks';
		mobileMenuOpen = false;
	});

	/** Re-opened goal list while a query is active → search across all tasks again */
	$effect(() => {
		if (!browser || todoDesktopLayout) return;
		if (!store.todoWorkspaceQuery.trim() || !mobileMenuOpen) return;
		store.latchTodoMobileSearchScope(true, false);
	});

	$effect(() => {
		if (!browser || !dataLoaded || !targetTodoId) return;
		mobileMenuOpen = false;
		activeTodoId = targetTodoId;
		if (deepLinkCompletedHandledFor === targetTodoId) return;
		const todo = todos.find((t) => t.id === targetTodoId);
		if (!todo) return;
		deepLinkCompletedHandledFor = targetTodoId;
		activeGoalTab = isTodoBookmark(todo) ? 'bookmarks' : 'tasks';
		if (todo.status === 'done') {
			showRecentlyCompleted = true;
		}
	});

	$effect(() => {
		if (!browser || !dataLoaded || !targetGoalTab || targetTodoId) return;
		if (targetGoalTab === 'notes') {
			activeGoalTab = 'notes';
		} else if (targetGoalTab === 'bookmarks') {
			activeGoalTab = 'bookmarks';
		} else {
			return;
		}
		mobileMenuOpen = false;
		const params = new URLSearchParams(page.url.search);
		params.delete('tab');
		const qs = params.toString();
		const nextUrl = `${page.url.pathname}${qs ? `?${qs}` : ''}`;
		const currentUrl = `${page.url.pathname}${page.url.search}`;
		if (nextUrl !== currentUrl) {
			goto(nextUrl, { replaceState: true, keepFocus: true, noScroll: true });
		}
	});

	afterNavigate(() => {
		if (!browser) return;
		if (!todoDesktopLayout && store.todoWorkspaceQuery.trim()) {
			store.focusTodoMobileSearchOnGoal();
			mobileMenuOpen = false;
		}
		if (!dataLoaded) return;
		const task = page.url.searchParams.get('task');
		if (!task) return;
		activeTodoId = task;
		if (skipTaskScroll) {
			skipTaskScroll = false;
			return;
		}
		void tick().then(() => scrollToLinkedTask(task));
	});

	function scrollToLinkedTask(todoId, attempt = 0) {
		if (!browser || !todoId) return;
		const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(todoId) : todoId;
		const el = document.querySelector(`[data-todo-item-id="${escaped}"]`);
		if (!el) {
			if (attempt < 8) {
				setTimeout(() => scrollToLinkedTask(todoId, attempt + 1), 50);
			}
			return;
		}
		el.scrollIntoView({ behavior: attempt === 0 ? 'smooth' : 'auto', block: 'nearest' });
	}

	// Todo management functions
	function addTodo(targetGoalIndex = goalIndex, { draft = false } = {}) {
		if (targetGoalIndex === null) return;
		if (isPinnedGoalIndex(targetGoalIndex)) {
			const listMeta = buildGoalListMeta(null);
			const ordering = getTopOrderingForGoalView(todos, PINNED_GOAL_INDEX, {
				taskGoalKeySet,
				taskGoalLinks
			});
			const todo = {
				...defaultTodo(),
				...listMeta,
				pinned: true,
				isDraft: draft,
				parentId: null,
				ordering
			};
			store.harada_chart.todos = [...store.harada_chart.todos, todo];
			store.ensureTaskGoalLink(todo.id, PINNED_GOAL_INDEX, { ordering, parentId: null });
			activeTodoId = todo.id;
			if (!draft) store.registerTodoMutation(todo.id, { immediate: true });
			return todo;
		}
		const listMeta = buildGoalListMeta(targetGoalIndex);
		const todo = {
			...defaultTodo(),
			...listMeta,
			isDraft: draft,
			parentId: null,
			ordering: resolveTopOrderingForNewTodo(todos, listMeta, { taskGoalKeySet, taskGoalLinks })
		};
		store.harada_chart.todos = [...store.harada_chart.todos, todo];

		if (!draft && typeof targetGoalIndex === 'number') {
			store.bumpGoalAfterTodoActivity(targetGoalIndex);
		}

		// Set active todo ID so it gets focused
		activeTodoId = todo.id;
		if (!draft) store.registerTodoMutation(todo.id, { immediate: true });
		return todo;
	}

	function navigateToNewTask(todo) {
		if (!todo?.id) return;
		const meta = normalizeTodoListMeta(todo);
		const q = new URLSearchParams({ task: todo.id }).toString();
		if (meta.listType === 'custom') {
			goto(`/todo?${q}`);
			return;
		}
		if (typeof meta.goalIndex === 'number') {
			goto(`/todo/${indexToNomenclature(meta.goalIndex)}?${q}`);
			return;
		}
		goto(`/todo?${q}`);
	}

	function createTodoFromComposer({ title, markdown, goalIndex: selectedGoalIndex, listType, listName, shouldNavigate = true } = {}) {
		const switchToBookmarks = !!parseStandaloneUrl(title);
		// Handle case when called without parameters (from "+ New Task" button)
		// Add to current goal when on a goal page
		if (!title && !markdown && selectedGoalIndex === undefined && !listType && !listName) {
			if (goalIndex !== null) {
				if (isPinnedGoalIndex(goalIndex)) {
					addTodo(PINNED_GOAL_INDEX, { draft: true });
					return;
				}
				const listMeta = buildGoalListMeta(goalIndex);
				const todo = {
					...defaultTodo(),
					...listMeta,
					parentId: null,
					ordering: resolveTopOrderingForNewTodo(todos, listMeta, { taskGoalKeySet, taskGoalLinks })
				};
				store.harada_chart.todos = [...store.harada_chart.todos, todo];
				store.bumpGoalAfterTodoActivity(goalIndex);
				activeTodoId = todo.id;
				store.registerTodoMutation(todo.id, { immediate: true });
				if (shouldNavigate) navigateToNewTask(todo);
			}
			return;
		}
		
		if (listType === 'custom' || (listName && listName.trim())) {
			const customMeta = buildCustomListMeta(listName);
			const todo = {
				...defaultTodo(),
				title: title || '',
				markdown: '',
				...customMeta,
				parentId: null,
				ordering: resolveTopOrderingForNewTodo(todos, customMeta, { taskGoalKeySet, taskGoalLinks })
			};
			store.harada_chart.todos = [...store.harada_chart.todos, todo];
			if (markdown?.trim()) {
				store.setPrimaryNoteForTask(todo.id, { content: markdown.trim() });
			}
			enqueueTodoUrlEnrichment(store, todo.id, title);
			store.registerTodoMutation(todo.id, { immediate: true });
			if (switchToBookmarks) activeGoalTab = 'bookmarks';
			if (shouldNavigate) navigateToNewTask(todo);
			return;
		}
		const targetGoalIndex =
			typeof selectedGoalIndex === 'number'
				? isPinnedGoalIndex(selectedGoalIndex)
					? PINNED_GOAL_INDEX
					: canonicalGoalIndex(selectedGoalIndex)
				: goalIndex;
		if (targetGoalIndex === null) return;
		if (isPinnedGoalIndex(targetGoalIndex)) {
			const ordering = getTopOrderingForGoalView(todos, PINNED_GOAL_INDEX, {
				taskGoalKeySet,
				taskGoalLinks
			});
			const listMeta = buildGoalListMeta(null);
			const todo = {
				...defaultTodo(),
				title: title || '',
				markdown: '',
				...listMeta,
				pinned: true,
				parentId: null,
				ordering
			};
			store.harada_chart.todos = [...store.harada_chart.todos, todo];
			store.ensureTaskGoalLink(todo.id, PINNED_GOAL_INDEX, { ordering, parentId: null });
			if (markdown?.trim()) {
				store.setPrimaryNoteForTask(todo.id, { content: markdown.trim() });
			}
			activeTodoId = todo.id;
			enqueueTodoUrlEnrichment(store, todo.id, title);
			store.registerTodoMutation(todo.id, { immediate: true });
			if (switchToBookmarks) activeGoalTab = 'bookmarks';
			if (shouldNavigate) navigateToNewTask(todo);
			return;
		}
		const listMeta = buildGoalListMeta(targetGoalIndex);
		const todo = {
			...defaultTodo(),
			title: title || '',
			markdown: '',
			...listMeta,
			parentId: null,
			ordering: resolveTopOrderingForNewTodo(todos, listMeta, { taskGoalKeySet, taskGoalLinks })
		};
		store.harada_chart.todos = [...store.harada_chart.todos, todo];
		if (markdown?.trim()) {
			store.setPrimaryNoteForTask(todo.id, { content: markdown.trim(), goalIndex: targetGoalIndex });
		}

		enqueueTodoUrlEnrichment(store, todo.id, title);

		if (typeof targetGoalIndex === 'number') {
			store.bumpGoalAfterTodoActivity(targetGoalIndex);
		}

		activeTodoId = todo.id;
		store.registerTodoMutation(todo.id, { immediate: true });
		if (switchToBookmarks) activeGoalTab = 'bookmarks';
		if (shouldNavigate) navigateToNewTask(todo);
	}

	function createNoteFromComposer(content = '') {
		if (goalIndex === null) {
			const note = store.createNote({ content });
			store.pendingSelectNoteId = note.id;
			goto('/notes');
			return;
		}
		const note = store.createNote({ content });
		store.pendingSelectNoteId = note.id;
		store.linkNoteToGoal(note.id, goalIndex);
		goto(`/notes/${indexToNomenclature(goalIndex)}`);
	}

	$effect(() => {
		navComposerHandlers.onCreateTodo = createTodoFromComposer;
		navComposerHandlers.onCreateNote = createNoteFromComposer;
		return () => navComposerHandlers.clear();
	});

	function updateTodo(id, patch) {
		store.updateTodo(id, patch);
	}

	function getLinkedNotesForTodo(todoId) {
		return taskNoteIndexMaps.freeNotesByTaskId.get(todoId) ?? [];
	}

	function getPrimaryNoteForTodo(todoId) {
		return taskNoteIndexMaps.primaryNoteByTaskId.get(todoId) ?? null;
	}

	function getLinkedGoalIndicesForTodo(todoId) {
		return taskNoteIndexMaps.goalIndicesByTaskId.get(todoId) ?? [];
	}

	function upsertPrimaryNoteForTodo(todoId, content, group) {
		if (content?.trim()) {
			store.updateTodo(todoId, { isDraft: false });
		}
		const maybeGoalIndex = group?.groupType === 'goal' ? group.goalIndex : goalIndex;
		store.setPrimaryNoteForTask(todoId, { content, goalIndex: maybeGoalIndex });
	}

	function isUnassignedNoGoalTodo(t) {
		return (
			(t.listType === 'goal' || !t.listType) &&
			t.goalIndex == null &&
			!taskHasRealGoalMembership(t, taskGoalLinks)
		);
	}

	function noGoalGroupMeta() {
		const noGoal = allTasksTodoGroups.find((g) => g.id === 'no-goal');
		return (
			noGoal ?? {
				id: 'no-goal',
				groupType: 'no-goal',
				goalIndex: NO_GOAL_PSEUDO_INDEX,
				label: '',
				href: null,
				addTitle: 'Add todo without goal',
				todos: []
			}
		);
	}

	function deleteTodo(id) {
		store.deleteTodo(id);
	}

	function cycleTodoStatus(id) {
		store.cycleTodoStatus(id);
	}

	function createNextTodo(currentTodoId, targetGoalIndex = goalIndex, instanceContext = null) {
		if (targetGoalIndex === null) return null;
		const currentTodo = store.harada_chart.todos.find((t) => t.id === currentTodoId);
		if (!currentTodo) return null;

		if (isPinnedGoalIndex(targetGoalIndex)) {
			const parentId = getEffectiveTodoParentId(
				currentTodoId,
				PINNED_GOAL_INDEX,
				taskGoalLinks,
				currentTodo.parentId ?? null
			);
			const ordering = getOrderingAfterInGoalView(
				todos,
				PINNED_GOAL_INDEX,
				parentId,
				currentTodoId,
				{ taskGoalKeySet, taskGoalLinks }
			);
			const listMeta = buildGoalListMeta(null);
			const newTodo = {
				...defaultTodo(),
				...listMeta,
				pinned: true,
				parentId,
				ordering
			};
			store.harada_chart.todos = [...store.harada_chart.todos, newTodo];
			store.ensureTaskGoalLink(newTodo.id, PINNED_GOAL_INDEX, { ordering, parentId });
			activeTodoId = newTodo.id;
			requestTaskFocus(newTodo.id);
			store.registerTodoMutation(newTodo.id, { immediate: true });
			return newTodo;
		}

		if (isNoGoalPseudoIndex(targetGoalIndex)) {
			const parentId = getEffectiveTodoParentId(
				currentTodoId,
				NO_GOAL_PSEUDO_INDEX,
				taskGoalLinks,
				currentTodo.parentId ?? null
			);
			const ordering = getOrderingAfterInGoalView(
				todos,
				NO_GOAL_PSEUDO_INDEX,
				parentId,
				currentTodoId,
				{ taskGoalKeySet, taskGoalLinks }
			);
			const listMeta = buildGoalListMeta(null);
			const newTodo = {
				...defaultTodo(),
				...listMeta,
				parentId,
				ordering
			};
			store.harada_chart.todos = [...store.harada_chart.todos, newTodo];
			store.ensureNoGoalTaskLink(newTodo.id, { ordering, parentId });
			activeTodoId = newTodo.id;
			requestTaskFocus(newTodo.id);
			store.registerTodoMutation(newTodo.id, { immediate: true });
			return newTodo;
		}

		const normalizedCurrentTodo = normalizeTodoListMeta(currentTodo);
		const targetMeta = {
			listType: normalizedCurrentTodo.listType,
			listId: normalizedCurrentTodo.listId,
			listName: normalizedCurrentTodo.listName || null,
			goalIndex: normalizedCurrentTodo.goalIndex
		};
		const targetListId = targetMeta.listId;
		const targetParentId = normalizedCurrentTodo.parentId ?? null;
		const newOrdering = getOrderingAfter(targetListId, targetParentId, currentTodoId);

		const newTodo = {
			...defaultTodo(),
			goalIndex: targetMeta.goalIndex,
			listType: targetMeta.listType,
			listId: targetMeta.listId,
			listName: targetMeta.listName,
			parentId: targetParentId,
			ordering: newOrdering
		};
		store.harada_chart.todos = [...store.harada_chart.todos, newTodo];
		activeTodoId = newTodo.id;
		requestTaskFocus(newTodo.id);

		if (typeof targetGoalIndex === 'number') {
			store.bumpGoalAfterTodoActivity(targetGoalIndex);
		}

		store.registerTodoMutation(newTodo.id, { immediate: true });
		return newTodo;
	}

	function makeSubtask(currentTodoId, targetGoalIndex = goalIndex) {
		const goalTodosList = getVisibleGoalTodos(targetGoalIndex);
		// Find current todo's index in the organized list
		const currentIndex = goalTodosList.findIndex((t) => t.id === currentTodoId);
		if (currentIndex <= 0) return; // Can't make first todo a subtask
		
		const currentTodo = store.harada_chart.todos.find((t) => t.id === currentTodoId);
		if (!currentTodo) return;
		
		// Find the previous todo (potential parent)
		const previousTodo = goalTodosList[currentIndex - 1];
		if (!previousTodo) return;
		
		// Check if already a child of the previous todo
		if (currentTodo.parentId === previousTodo.id) return;
		
		// Make this todo a direct child of the todo directly above it.
		updateTodo(currentTodoId, { parentId: previousTodo.id });
	}

	function outdentTodo(currentTodoId) {
		const currentTodo = store.harada_chart.todos.find((t) => t.id === currentTodoId);
		if (!currentTodo || !currentTodo.parentId) return; // Can't outdent if no parent
		
		// Find the parent todo
		const parentTodo = store.harada_chart.todos.find(t => t.id === currentTodo.parentId);
		if (!parentTodo) return;
		
		// Make the current todo a sibling of its parent (child of parent's parent)
		updateTodo(currentTodoId, { parentId: parentTodo.parentId || null });
	}

	function canIndentTodo(todoId, targetGoalIndex = goalIndex) {
		const goalTodosList = getVisibleGoalTodos(targetGoalIndex);
		const currentIndex = goalTodosList.findIndex((t) => t.id === todoId);
		if (currentIndex <= 0) return false; // Can't indent first todo
		
		const currentTodo = store.harada_chart.todos.find((t) => t.id === todoId);
		if (!currentTodo) return false;
		
		const previousTodo = goalTodosList[currentIndex - 1];
		if (!previousTodo) return false;
		
		// Can indent if not already a child of the previous todo
		return currentTodo.parentId !== previousTodo.id;
	}

	function canOutdentTodo(todoId) {
		const currentTodo = store.harada_chart.todos.find((t) => t.id === todoId);
		if (!currentTodo) return false;
		
		// Can outdent if has a parent
		return currentTodo.parentId !== null;
	}

	function deleteAndFocusPrevious(currentTodoId, targetGoalIndex = goalIndex) {
		const goalTodosList = getVisibleGoalTodos(targetGoalIndex);
		const currentIndex = goalTodosList.findIndex((t) => t.id === currentTodoId);
		
		// Delete the current todo
		deleteTodo(currentTodoId);
		
		if (currentIndex > 0) {
			const previousTodo = goalTodosList[currentIndex - 1];
			if (previousTodo) requestTaskFocus(previousTodo.id);
		}
	}

	// saveTodos removed - persistence now happens on explicit save points.

	// Available colors for goals
	const goalColors = [
		{ value: 'default', label: 'Default', classes: '' },
		{ value: 'bg-rose-600 border-rose-400 text-white', label: 'Rose', preview: 'bg-rose-600' },
		{ value: 'bg-amber-600 border-amber-400 text-white', label: 'Amber', preview: 'bg-amber-600' },
		{ value: 'bg-lime-600 border-lime-400 text-white', label: 'Lime', preview: 'bg-lime-600' },
	];

	// Initialize edited content when entering edit mode
	function startEditingGoal(blankIfNoTitle = false) {
		if (goalIndex === null) return;
		const cell = grid[goalIndex];
		const title = (cell?.text ?? '').trim();
		const description = (cell?.readme ?? '').trim();
		
		// If blankIfNoTitle is true and there's no custom title, start with blank title
		if (blankIfNoTitle && (!title || title === indexToNomenclature(goalIndex))) {
			editedGoalTitle = '';
			editedGoalDescription = description || '';
		} else {
			editedGoalTitle = title || '';
			editedGoalDescription = description || '';
		}
		
		selectedColor = cell?.color || 'default';
		isEditingGoal = true;
		// Focus the title input after it renders
		setTimeout(() => {
			if (goalTitleInputElement) {
				goalTitleInputElement.focus();
				goalTitleInputElement.select();
			}
		}, 0);
	}

	// Update color for the goal
	function updateGoalColor(color) {
		if (goalIndex === null) return;
		
		if (!store.harada_chart.grid[goalIndex]) {
			store.harada_chart.grid[goalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
		}
		store.harada_chart.grid[goalIndex].color = color;
		selectedColor = color;

		const linkedGoalIndex = getLinkedGoalIndex(goalIndex);
		if (linkedGoalIndex !== null) {
			if (!store.harada_chart.grid[linkedGoalIndex]) {
				store.harada_chart.grid[linkedGoalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
			}
			store.harada_chart.grid[linkedGoalIndex].color = color;
		}

		// Stamp updated_at so the cloud merge can win conflicts cleanly and
		// doesn't wipe the cell on a tab-return refresh.
		updateGoalTimestamp(store.harada_chart.grid, goalIndex);

		// Force reactivity by reassigning
		store.harada_chart.grid = [...store.harada_chart.grid];
		store.registerGridMutation({ immediate: true });
	}

	function getGoalDescriptionPreview(content = '') {
		return content
			.replace(/\s+/g, ' ')
			.replace(/^#+\s*/gm, '')
			.trim();
	}

	function flushGoalEditIfNeeded() {
		if (isEditingGoal) saveGoalEdit();
	}

	beforeNavigate(() => {
		flushGoalEditIfNeeded();
	});

	// Save edited goal content
	function saveGoalEdit() {
		if (goalIndex === null || !isEditingGoal) return;
		
		const title = editedGoalTitle.trim();
		const description = editedGoalDescription.trim();
		const existingTitle = (store.harada_chart.grid[goalIndex]?.text ?? '').trim();
		// Prevent accidental blank saves from wiping an existing custom title.
		// Use the explicit clear action when users want to remove title + description.
		const finalTitle = title === '' && existingTitle ? existingTitle : title;
		
		// Update grid
		if (!store.harada_chart.grid[goalIndex]) {
			store.harada_chart.grid[goalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
		}
		store.harada_chart.grid[goalIndex].text = finalTitle;
		store.harada_chart.grid[goalIndex].readme = description;
		store.harada_chart.grid[goalIndex].color = selectedColor;
		updateGoalTimestamp(store.harada_chart.grid, goalIndex);

		const linkedGoalIndex = getLinkedGoalIndex(goalIndex);
		if (linkedGoalIndex !== null) {
			if (!store.harada_chart.grid[linkedGoalIndex]) {
				store.harada_chart.grid[linkedGoalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
			}
			store.harada_chart.grid[linkedGoalIndex].text = finalTitle;
			store.harada_chart.grid[linkedGoalIndex].readme = description;
			store.harada_chart.grid[linkedGoalIndex].status = store.harada_chart.grid[goalIndex].status;
			store.harada_chart.grid[linkedGoalIndex].color = selectedColor;
		}
		
		// Force reactivity by reassigning
		store.harada_chart.grid = [...store.harada_chart.grid];
		
		isEditingGoal = false;

		store.registerGridMutation({ immediate: true });
	}

	// Clear the goal's name and description; unlink tasks/notes (Z2 if no other goals remain)
	function clearGoal() {
		if (goalIndex === null) return;

		// The store clears the grid cells too, and records a chart event so
		// other devices replay the clear instead of resurrecting the goal.
		store.clearGoalBlock(goalIndex);

		editedGoalTitle = '';
		editedGoalDescription = '';
		selectedColor = 'default';
		isEditingGoal = false;

		goto('/todo', { replaceState: true });
	}

	// Cancel editing
	function cancelGoalEdit() {
		isEditingGoal = false;
		editedGoalTitle = '';
		editedGoalDescription = '';
	}

	// Navigate up one level in the goal hierarchy
	function moveUpALevel() {
		if (parentGoalIndex !== null) {
			const parentCode = indexToNomenclature(parentGoalIndex);
			goto(`/todo/${parentCode}`);
		} else {
			goto('/todo');
		}
	}
</script>

<svelte:head>
	<title>{goalLabel} - Todos - Haradato</title>
</svelte:head>

<div class="p-4 pb-24 md:p-8 md:pb-8">
	{#snippet quickEntryRows(heldTodos)}
		<TodoList
			groups={[{ id: 'quick-entry', groupType: 'goal', goalIndex, label: '', href: null, todos: heldTodos }]}
			pinnedGoalView={isPinnedGoalView}
			{allGoals}
			onUpdate={updateTodo}
			onDelete={deleteTodo}
			onToggleStatus={cycleTodoStatus}
			onCreateNext={(todoId, group, instanceContext) => createNextTodo(todoId, group.goalIndex, instanceContext)}
			onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
			onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
			onOutdent={(todoId) => outdentTodo(todoId)}
			onTitleFocus={setHighlightedTaskId}
			getIndentLevel={(todoId, group) => getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
			canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
			canOutdent={(todoId) => canOutdentTodo(todoId)}
			disableAutoFocus={true}
			onCreateTodo={createTodoFromComposer}
			onMoveTodo={moveTodo}
			useGoalViewOrdering={true}
			{taskGoalLinks}
			{taskGoalKeySet}
			allowCrossListMove={false}
			enableGroupDrag={false}
			{targetTodoId}
			{activeTodoId}
			{getPrimaryNoteForTodo}
			{getLinkedNotesForTodo}
			{getLinkedGoalIndicesForTodo}
			onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
			onClearHighlight={clearHighlight}
		/>
	{/snippet}

	<div class="mx-auto max-w-7xl">
		<div class="mb-3 md:hidden">
			<WorkspaceToolbar
				mode="mobile"
				inputMode="search"
				bind:searchText={store.todoWorkspaceQuery}
				onSearchKeydown={handleWorkspaceSearchKeydown}
				showSidebarToggle={!mobileMenuOpen && !mobileTodoSearchActive}
				onSidebarToggle={() => (mobileMenuOpen = true)}
				showHamburger={false}
				composeTabDefault={goalComposeTabDefault}
				onNew={activeGoalTab === 'notes' ? createNoteFromComposer : null}
			/>
		</div>

		<div class="hidden gap-8 md:grid md:grid-cols-[18rem_minmax(0,1fr)]">
		<aside class="h-[calc(100vh-5.5rem)] overflow-y-auto px-2 pt-2 pb-3">
			<div class="mb-2 flex items-center justify-between gap-3 px-1">
				<h2 class="text-xs font-semibold uppercase tracking-wide text-slate-400">TASKS</h2>
				<select
					value={ordering}
					onchange={(event) => store.setTodoListOrdering(event.currentTarget.value)}
					aria-label="Task ordering"
					class="h-8 min-w-[7.25rem] rounded-md border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 shadow-sm outline-none focus:ring-2 focus:ring-violet-500/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
				>
					<option value="recent">Recent</option>
					<option value="alpha">Alpha</option>
					<option value="harada">Harada</option>
				</select>
			</div>
			<TodoSidebarNav
				{goalMenuItems}
				allTasksCount={todos.filter((t) => !t.isDraft && t.status !== 'done').length}
				pinnedCount={pinnedTaskCount}
				activeGoalIndex={goalIndex}
				onGoalClick={() => store.clearLastOpenedNote?.()}
			/>
			</aside>

			<div class="min-w-0">
				{#if !dataLoaded}
					<div class="flex items-center justify-center py-12">
						<div class="goal-loading-message">Loading...</div>
					</div>
				{:else if goalIndex === null}
					<div class="flex items-center justify-center py-12">
						<div class="goal-loading-message">Invalid goal. Redirecting...</div>
					</div>
				{:else}
					{#if todoDesktopLayout}
					<div class="mb-6 hidden md:block">
						<WorkspaceToolbar
							mode="desktop"
							inputMode="search"
							bind:searchText={store.todoWorkspaceQuery}
							onSearchKeydown={handleWorkspaceSearchKeydown}
							composeTabDefault={goalComposeTabDefault}
							onNew={activeGoalTab === 'notes' ? createNoteFromComposer : null}
						/>
						<MissedSearchHint query={store.todoWorkspaceQuery} matchCount={searchMatchCount} onCreate={createTaskFromMissedSearch} />
					</div>
					{#if desktopGlobalSearchActive}
						<TodoList
							groups={allTasksTodoGroups}
							isMainTodoFeed={true}
							{allGoals}
							onUpdate={updateTodo}
							onDelete={deleteTodo}
							onToggleStatus={cycleTodoStatus}
							onCreateNext={(todoId, group, instanceContext) =>
								createNextTodo(todoId, group?.goalIndex ?? null, instanceContext)}
							onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group?.goalIndex ?? null)}
							onMakeSubtask={(todoId, group) => makeSubtask(todoId, group?.goalIndex ?? null)}
							onOutdent={(todoId) => outdentTodo(todoId)}
							onTitleFocus={setHighlightedTaskId}
							getIndentLevel={(todoId, group) =>
								getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
							canIndent={(todoId, group) => canIndentTodo(todoId, group?.goalIndex ?? null)}
							canOutdent={(todoId) => canOutdentTodo(todoId)}
							onCreateTodo={createTodoFromComposer}
							onMoveTodo={moveTodo}
							useGoalViewOrdering={true}
							{taskGoalLinks}
							{taskGoalKeySet}
							allowCrossListMove={true}
							enableGroupDrag={false}
							searchText={store.todoWorkspaceQuery}
							{targetTodoId}
							activeTodoId={activeTodoId}
							{focusTodoId}
							onFocusTitleHandled={handleFocusTitleHandled}
							{getPrimaryNoteForTodo}
							{getLinkedNotesForTodo}
							{getLinkedGoalIndicesForTodo}
							onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
							onClearHighlight={clearHighlight}
						/>
					{:else}
					<!-- Header -->
					<div class="mb-6">
						<div class="mb-4 flex items-start justify-between gap-4">
							<div class="flex-1">
								{#if isPinnedGoalView}
									<h1 class="goal-header-title">Pinned</h1>
								{:else if isEditingGoal}
									<div class="space-y-3">
										<input
											type="text"
											bind:this={goalTitleInputElement}
											bind:value={editedGoalTitle}
											class="!text-2xl font-bold"
											placeholder="Goal title"
											onkeydown={(e) => {
												if (e.key === 'Enter') {
													e.preventDefault();
													saveGoalEdit();
												} else if (e.key === 'Escape') {
													e.preventDefault();
													cancelGoalEdit();
												} else if (e.key === 'Tab' && !e.shiftKey && !editedGoalDescription) {
													e.preventDefault();
													setTimeout(() => {
														if (goalDescriptionTextareaElement) goalDescriptionTextareaElement.focus();
													}, 0);
												}
											}}
										/>
										<textarea
											bind:this={goalDescriptionTextareaElement}
											bind:value={editedGoalDescription}
											class="!min-h-[6rem] resize-none"
											placeholder="Add description (supports markdown)..."
											onkeydown={(e) => {
												if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
													e.preventDefault();
													saveGoalEdit();
												} else if (e.key === 'Escape') {
													e.preventDefault();
													cancelGoalEdit();
												}
											}}
										></textarea>
									</div>
								{:else}
									<button
										type="button"
										onclick={startEditingGoal}
										class="text-left w-full cursor-pointer group"
									>
										<h1 class="goal-header-title">
											{goalLabel || indexToNomenclature(goalIndex)}
										</h1>
										{#if goalMarkdown}
											<p class="goal-header-description mt-2 line-clamp-3 text-sm leading-relaxed">
												{getGoalDescriptionPreview(goalMarkdown)}
											</p>
										{:else}
											<div class="goal-header-placeholder">
												Click to add description...
											</div>
										{/if}
									</button>
								{/if}
							</div>
							{#if !isPinnedGoalView}
							<div class="flex shrink-0 flex-col items-end gap-2">
								<div class="flex gap-1">
									{#each goalColors as color (color.value)}
										<button
											type="button"
											class="goal-color-button {selectedColor === color.value
												? 'goal-color-selected'
												: 'goal-color-unselected'} {color.preview || 'goal-color-default-bg'}"
											title={color.label}
											onclick={() => updateGoalColor(color.value)}
										></button>
									{/each}
								</div>
								<label class="flex cursor-pointer select-none items-center gap-1.5 text-sm text-slate-800 dark:text-slate-200">
									<input
										type="checkbox"
										bind:checked={showRecentlyCompleted}
										class="h-3.5 w-3.5 rounded border text-violet-600 focus:ring-2 focus:ring-violet-500/50"
									/>
									<span>Show recently completed</span>
								</label>
							</div>
							{/if}
						</div>

					<div class="mb-4 flex flex-wrap items-center gap-2">
						<div class="ml-auto flex items-center gap-2">
							{#if isEditingGoal && !isPinnedGoalView}
								<button
									type="button"
									onclick={clearGoal}
									class="rounded-md border px-2 py-1.5 text-sm font-semibold shadow-sm transition hover:border-rose-500 hover:bg-rose-900/40 hover:text-rose-200"
									title="Clear goal and unlink its tasks and notes"
								>
									<Trash2 class="w-4 h-4" />
								</button>
								<button
									type="button"
									onclick={saveGoalEdit}
									class="rounded-md border border-violet-600/70 bg-violet-600/90 px-4 py-1.5 text-sm font-semibold text-black shadow-sm transition hover:bg-violet-500"
								>
									Save
								</button>
								<button
									type="button"
									onclick={cancelGoalEdit}
									class="todo-desktop-cancel"
								>
									Cancel
								</button>
							{/if}
						</div>
					</div>
					<div class="mb-4 flex items-center gap-6 border-b border-slate-300/70 dark:border-slate-700/60">
						<button
							type="button"
							onclick={() => (activeGoalTab = 'tasks')}
							class={`goal-tab ${activeGoalTab === 'tasks' ? 'goal-tab-active' : ''}`}
						>
							<span>Tasks</span>
							<span class="goal-tab-count">{goalTasksCount}</span>
						</button>
						<button
							type="button"
							onclick={() => (activeGoalTab = 'notes')}
							class={`goal-tab ${activeGoalTab === 'notes' ? 'goal-tab-active' : ''}`}
						>
							<span>Notes</span>
							<span class="goal-tab-count">{associatedGoalNotes.length}</span>
						</button>
						<button
							type="button"
							onclick={() => (activeGoalTab = 'bookmarks')}
							class={`goal-tab ${activeGoalTab === 'bookmarks' ? 'goal-tab-active' : ''}`}
						>
							<span>Bookmarks</span>
							<span class="goal-tab-count">{goalBookmarksCount}</span>
						</button>
					</div>
				</div>
					{#if activeGoalTab === 'tasks'}
						<TaskQuickEntry onCreate={createQuickTask} bind:heldIds={quickEntryHeldIds} rows={quickEntryRows} />
						<TodoList
							hiddenTodoIds={quickEntryHeldIds}
							groups={goalGroups}
							pinnedGoalView={isPinnedGoalView}
							{allGoals}
							onAddToGroup={(group) => addTodo(group.goalIndex)}
							onUpdate={updateTodo}
							onDelete={deleteTodo}
							onToggleStatus={cycleTodoStatus}
							onCreateNext={(todoId, group, instanceContext) =>
								createNextTodo(todoId, group.goalIndex, instanceContext)}
							onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
							onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
							onOutdent={(todoId) => outdentTodo(todoId)}
							onTitleFocus={setHighlightedTaskId}
							getIndentLevel={(todoId, group) =>
								getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
							canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
							canOutdent={(todoId) => canOutdentTodo(todoId)}
							disableAutoFocus={hasNoCustomTitle || isEditingGoal}
							onCreateTodo={createTodoFromComposer}
							onMoveTodo={moveTodo}
							useGoalViewOrdering={true}
							{taskGoalLinks}
							{taskGoalKeySet}
							allowCrossListMove={false}
							enableGroupDrag={false}
						{targetTodoId}
						activeTodoId={activeTodoId}
						{focusTodoId}
						onFocusTitleHandled={handleFocusTitleHandled}
						{getPrimaryNoteForTodo}
						{getLinkedNotesForTodo}
						{getLinkedGoalIndicesForTodo}
						onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
						onClearHighlight={clearHighlight}
					/>
				{:else if activeGoalTab === 'bookmarks'}
					{#if goalBookmarkGroups.length === 0}
						<div class="todo-empty-section-card">
							<p class="todo-empty-section-text">No bookmarks linked to this goal yet.</p>
						</div>
						<div class="mt-4 hidden lg:block">
							<button
								type="button"
								onclick={() => store.openComposerPanel('url')}
								class="rounded-btn"
							>
								+ New bookmark
							</button>
						</div>
					{:else}
						<div class="mb-6 hidden lg:block">
							<button
								type="button"
								onclick={() => store.openComposerPanel('url')}
								class="rounded-btn"
							>
								+ New bookmark
							</button>
						</div>
						<TodoList
							groups={goalBookmarkGroups}
							pinnedGoalView={isPinnedGoalView}
							{allGoals}
							onUpdate={updateTodo}
							onDelete={deleteTodo}
							onToggleStatus={cycleTodoStatus}
							onCreateNext={(todoId, group, instanceContext) =>
								createNextTodo(todoId, group.goalIndex, instanceContext)}
							onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
							onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
							onOutdent={(todoId) => outdentTodo(todoId)}
							onTitleFocus={setHighlightedTaskId}
							getIndentLevel={(todoId, group) =>
								getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
							canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
							canOutdent={(todoId) => canOutdentTodo(todoId)}
							disableAutoFocus={true}
							onCreateTodo={createTodoFromComposer}
							onMoveTodo={moveTodo}
							useGoalViewOrdering={true}
							{taskGoalLinks}
							{taskGoalKeySet}
							allowCrossListMove={false}
							enableGroupDrag={false}
							{targetTodoId}
							activeTodoId={activeTodoId}
							{focusTodoId}
							onFocusTitleHandled={handleFocusTitleHandled}
							{getPrimaryNoteForTodo}
							{getLinkedNotesForTodo}
							{getLinkedGoalIndicesForTodo}
							onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
							onClearHighlight={clearHighlight}
						/>
					{/if}
				{:else}
					<div class="space-y-3">
						<div class="mb-6 hidden lg:block">
								<button
									type="button"
									onclick={() => createNoteFromComposer()}
									class="rounded-btn"
								>
									+ New note
								</button>
							</div>
							{#if associatedGoalNotes.length === 0}
								<div class="todo-empty-section-card">
									<p class="todo-empty-section-text">No notes linked to this goal yet.</p>
								</div>
							{:else}
								{#each associatedGoalNotes as note (note.id)}
									<a
										href={`/notes/${indexToNomenclature(goalIndex)}`}
										onclick={() => (store.pendingSelectNoteId = note.id)}
										class="block rounded-md border border-slate-700/70 p-3 transition hover:border-violet-500/50 hover:bg-violet-500/10"
									>
										<div class="text-sm font-semibold">{getNoteTitle(note.content)}</div>
										<div class="mt-1 line-clamp-2 text-xs text-slate-400">{note.content}</div>
									</a>
								{/each}
							{/if}
						</div>
					{/if}
					{/if}
					{/if}
				{/if}
			</div>
		</div>

		{#if mobileTodoSearchActive}
			<MissedSearchHint query={store.todoWorkspaceQuery} matchCount={searchMatchCount} onCreate={createTaskFromMissedSearch} />
			{#if dataLoaded && goalIndex !== null}
				{#if mobileSearchUsesAllTasks}
					<TodoList
						groups={allTasksTodoGroups}
						isMainTodoFeed={true}
						{allGoals}
						onUpdate={updateTodo}
						onDelete={deleteTodo}
						onToggleStatus={cycleTodoStatus}
						onCreateNext={(todoId, group, instanceContext) =>
							createNextTodo(todoId, group?.goalIndex ?? null, instanceContext)}
						onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group?.goalIndex ?? null)}
						onMakeSubtask={(todoId, group) => makeSubtask(todoId, group?.goalIndex ?? null)}
						onOutdent={(todoId) => outdentTodo(todoId)}
						onTitleFocus={setHighlightedTaskId}
						getIndentLevel={(todoId, group) =>
							getGoalViewIndentLevel(
								todoId,
								group?.goalIndex ?? goalIndex,
								group.todos,
								taskGoalLinks
							)}
						canIndent={(todoId, group) => canIndentTodo(todoId, group?.goalIndex ?? null)}
						canOutdent={(todoId) => canOutdentTodo(todoId)}
						onCreateTodo={createTodoFromComposer}
						onMoveTodo={moveTodo}
						useGoalViewOrdering={true}
						{taskGoalLinks}
						{taskGoalKeySet}
						allowCrossListMove={true}
						enableGroupDrag={false}
						searchText={store.todoWorkspaceQuery}
						{targetTodoId}
						activeTodoId={activeTodoId}
						{focusTodoId}
						onFocusTitleHandled={handleFocusTitleHandled}
						{getPrimaryNoteForTodo}
						{getLinkedNotesForTodo}
						{getLinkedGoalIndicesForTodo}
						onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
						onClearHighlight={clearHighlight}
					/>
				{:else}
					<TodoList
						groups={goalGroups}
						pinnedGoalView={isPinnedGoalView}
						{allGoals}
						onAddToGroup={(group) => addTodo(group.goalIndex)}
						onUpdate={updateTodo}
						onDelete={deleteTodo}
						onToggleStatus={cycleTodoStatus}
						onCreateNext={(todoId, group, instanceContext) =>
							createNextTodo(todoId, group.goalIndex, instanceContext)}
						onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
						onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
						onOutdent={(todoId) => outdentTodo(todoId)}
						onTitleFocus={setHighlightedTaskId}
						getIndentLevel={(todoId, group) =>
							getGoalViewIndentLevel(
								todoId,
								group?.goalIndex ?? goalIndex,
								group.todos,
								taskGoalLinks
							)}
						canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
						canOutdent={(todoId) => canOutdentTodo(todoId)}
						disableAutoFocus={hasNoCustomTitle || isEditingGoal}
						onCreateTodo={createTodoFromComposer}
						onMoveTodo={moveTodo}
						useGoalViewOrdering={true}
						{taskGoalLinks}
						{taskGoalKeySet}
						allowCrossListMove={false}
						enableGroupDrag={false}
						searchText={store.todoWorkspaceQuery}
						{targetTodoId}
						activeTodoId={activeTodoId}
						{focusTodoId}
						onFocusTitleHandled={handleFocusTitleHandled}
						{getPrimaryNoteForTodo}
						{getLinkedNotesForTodo}
						{getLinkedGoalIndicesForTodo}
						onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
						onClearHighlight={clearHighlight}
					/>
				{/if}
			{/if}
		{:else}
		<div class={`md:hidden overflow-hidden ${mobileMenuOpen ? 'max-h-[calc(100vh-8rem)]' : ''}`}>
			<div
				class="flex w-[200%] transition-transform duration-300 ease-out"
				style={`transform: translateX(${mobileMenuOpen ? '0%' : '-50%'});`}
			>
				<div class="w-1/2 pr-4">
				<div class="h-[calc(100vh-8rem)] overflow-y-auto px-2 pt-2 pb-3">
					<div class="mb-2 flex items-center justify-between gap-3 px-1">
						<h2 class="text-xs font-semibold uppercase tracking-wide text-slate-400">TASKS</h2>
						<select
							value={ordering}
							onchange={(event) => store.setTodoListOrdering(event.currentTarget.value)}
							aria-label="Task ordering"
							class="h-8 min-w-[7.25rem] rounded-md border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 shadow-sm outline-none focus:ring-2 focus:ring-violet-500/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
						>
							<option value="recent">Recent</option>
							<option value="alpha">Alpha</option>
							<option value="harada">Harada</option>
						</select>
					</div>
					<div class="mb-3 px-1">
						<WorkspaceToolbar
							mode="desktop"
							inputMode="search"
							bind:searchText={store.todoWorkspaceQuery}
							showPrimaryAction={false}
						/>
					</div>
					<TodoSidebarNav
						{goalMenuItems}
						allTasksCount={todos.filter((t) => !t.isDraft && t.status !== 'done').length}
						pinnedCount={pinnedTaskCount}
						activeGoalIndex={goalIndex}
						onGoalClick={() => (mobileMenuOpen = false)}
					/>
				</div>
				</div>

				<div class="w-1/2 pl-2">
					{#if !dataLoaded}
						<div class="flex items-center justify-center py-12">
							<div class="goal-loading-message">Loading...</div>
						</div>
					{:else if goalIndex === null}
						<div class="flex items-center justify-center py-12">
							<div class="goal-loading-message">Invalid goal. Redirecting...</div>
						</div>
					{:else}
						{#if !todoDesktopLayout}
						<div class="mb-6">
							<div class="mb-4 flex items-start justify-between gap-4">
								<div class="flex-1">
									{#if isPinnedGoalView}
										<h1 class="goal-header-title">Pinned</h1>
									{:else if isEditingGoal}
										<div class="space-y-3">
											<input
												type="text"
												bind:this={goalTitleInputElement}
												bind:value={editedGoalTitle}
												class="!text-2xl font-bold"
												placeholder="Goal title"
												onkeydown={(e) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														saveGoalEdit();
													} else if (e.key === 'Escape') {
														e.preventDefault();
														cancelGoalEdit();
													} else if (e.key === 'Tab' && !e.shiftKey && !editedGoalDescription) {
														e.preventDefault();
														setTimeout(() => {
															if (goalDescriptionTextareaElement) goalDescriptionTextareaElement.focus();
														}, 0);
													}
												}}
											/>
											<textarea
												bind:this={goalDescriptionTextareaElement}
												bind:value={editedGoalDescription}
												class="!min-h-[6rem] resize-none"
												placeholder="Add description (supports markdown)..."
												onkeydown={(e) => {
													if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
														e.preventDefault();
														saveGoalEdit();
													} else if (e.key === 'Escape') {
														e.preventDefault();
														cancelGoalEdit();
													}
												}}
											></textarea>
										</div>
									{:else}
										<button
											type="button"
											onclick={startEditingGoal}
											class="text-left w-full cursor-pointer group"
										>
											<h1 class="goal-header-title">
												{goalLabel || indexToNomenclature(goalIndex)}
											</h1>
											{#if goalMarkdown}
												<p class="goal-header-description mt-2 line-clamp-3 text-sm leading-relaxed">
													{getGoalDescriptionPreview(goalMarkdown)}
												</p>
											{:else}
												<div class="goal-header-placeholder">
													Click to add description...
												</div>
											{/if}
										</button>
									{/if}
								</div>
								{#if !isPinnedGoalView}
								<div class="flex shrink-0 flex-col items-end gap-2">
									<div class="flex gap-1">
										{#each goalColors as color (color.value)}
											<button
												type="button"
												class="goal-color-button {selectedColor === color.value
													? 'goal-color-selected'
													: 'goal-color-unselected'} {color.preview || 'goal-color-default-bg'}"
												title={color.label}
												onclick={() => updateGoalColor(color.value)}
											></button>
										{/each}
									</div>
									<label class="flex cursor-pointer select-none items-center gap-1.5 text-sm text-slate-300">
										<input
											type="checkbox"
											bind:checked={showRecentlyCompleted}
											class="h-3.5 w-3.5 rounded border text-violet-600 focus:ring-2 focus:ring-violet-500/50"
										/>
										<span>Show recently completed</span>
									</label>
								</div>
								{/if}
							</div>
						<div class="mb-4 flex flex-wrap items-center gap-2">
							<div class="ml-auto flex items-center gap-2">
								{#if isEditingGoal && !isPinnedGoalView}
									<button
										type="button"
										onclick={clearGoal}
										class="rounded-md border px-2 py-1.5 text-sm font-semibold shadow-sm transition hover:border-rose-500 hover:bg-rose-900/40 hover:text-rose-200"
										title="Clear goal and unlink its tasks and notes"
									>
										<Trash2 class="w-4 h-4" />
									</button>
									<button
										type="button"
										onclick={saveGoalEdit}
										class="rounded-md border border-violet-600/70 bg-violet-600/90 px-4 py-1.5 text-sm font-semibold text-black shadow-sm transition hover:bg-violet-500"
									>
										Save
									</button>
									<button
										type="button"
										onclick={cancelGoalEdit}
										class="todo-desktop-cancel"
									>
										Cancel
									</button>
								{/if}
							</div>
						</div>
						<div class="mb-4 flex items-center gap-6 border-b border-slate-300/70 dark:border-slate-700/60">
							<button
								type="button"
								onclick={() => (activeGoalTab = 'tasks')}
								class={`goal-tab ${activeGoalTab === 'tasks' ? 'goal-tab-active' : ''}`}
							>
								<span>Tasks</span>
								<span class="goal-tab-count">{goalTasksCount}</span>
							</button>
							<button
								type="button"
								onclick={() => (activeGoalTab = 'notes')}
								class={`goal-tab ${activeGoalTab === 'notes' ? 'goal-tab-active' : ''}`}
							>
								<span>Notes</span>
								<span class="goal-tab-count">{associatedGoalNotes.length}</span>
							</button>
							<button
								type="button"
								onclick={() => (activeGoalTab = 'bookmarks')}
								class={`goal-tab ${activeGoalTab === 'bookmarks' ? 'goal-tab-active' : ''}`}
							>
								<span>Bookmarks</span>
								<span class="goal-tab-count">{goalBookmarksCount}</span>
							</button>
						</div>
					</div>
						{#if activeGoalTab === 'tasks'}
							<TaskQuickEntry onCreate={createQuickTask} bind:heldIds={quickEntryHeldIds} rows={quickEntryRows} />
							<TodoList
								hiddenTodoIds={quickEntryHeldIds}
								groups={goalGroups}
							pinnedGoalView={isPinnedGoalView}
								{allGoals}
								onAddToGroup={(group) => addTodo(group.goalIndex)}
								onUpdate={updateTodo}
								onDelete={deleteTodo}
								onToggleStatus={cycleTodoStatus}
								onCreateNext={(todoId, group, instanceContext) =>
									createNextTodo(todoId, group.goalIndex, instanceContext)}
								onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
								onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
								onOutdent={(todoId) => outdentTodo(todoId)}
								onTitleFocus={setHighlightedTaskId}
								getIndentLevel={(todoId, group) =>
								getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
								canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
								canOutdent={(todoId) => canOutdentTodo(todoId)}
								disableAutoFocus={hasNoCustomTitle || isEditingGoal}
								onCreateTodo={createTodoFromComposer}
								onMoveTodo={moveTodo}
								useGoalViewOrdering={true}
								{taskGoalLinks}
								{taskGoalKeySet}
								allowCrossListMove={false}
								enableGroupDrag={false}
								searchText={store.todoWorkspaceQuery}
							{targetTodoId}
							activeTodoId={activeTodoId}
							{focusTodoId}
							onFocusTitleHandled={handleFocusTitleHandled}
							{getPrimaryNoteForTodo}
							{getLinkedNotesForTodo}
							{getLinkedGoalIndicesForTodo}
							onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
							onClearHighlight={clearHighlight}
						/>
					{:else if activeGoalTab === 'bookmarks'}
						{#if goalBookmarkGroups.length === 0}
							<div class="todo-empty-section-card">
								<p class="todo-empty-section-text">No bookmarks linked to this goal yet.</p>
							</div>
							<div class="mt-4">
								<button
									type="button"
									onclick={() => store.openComposerPanel('url')}
									class="rounded-btn w-full"
								>
									+ New bookmark
								</button>
							</div>
						{:else}
							<div class="mb-4">
								<button
									type="button"
									onclick={() => store.openComposerPanel('url')}
									class="rounded-btn w-full"
								>
									+ New bookmark
								</button>
							</div>
							<TodoList
								groups={goalBookmarkGroups}
								pinnedGoalView={isPinnedGoalView}
								{allGoals}
								onUpdate={updateTodo}
								onDelete={deleteTodo}
								onToggleStatus={cycleTodoStatus}
								onCreateNext={(todoId, group, instanceContext) =>
									createNextTodo(todoId, group.goalIndex, instanceContext)}
								onDeletePrevious={(todoId, group) => deleteAndFocusPrevious(todoId, group.goalIndex)}
								onMakeSubtask={(todoId, group) => makeSubtask(todoId, group.goalIndex)}
								onOutdent={(todoId) => outdentTodo(todoId)}
								onTitleFocus={setHighlightedTaskId}
								getIndentLevel={(todoId, group) =>
									getGoalViewIndentLevel(todoId, group.goalIndex, group.todos, taskGoalLinks)}
								canIndent={(todoId, group) => canIndentTodo(todoId, group.goalIndex)}
								canOutdent={(todoId) => canOutdentTodo(todoId)}
								disableAutoFocus={true}
								onCreateTodo={createTodoFromComposer}
								onMoveTodo={moveTodo}
								useGoalViewOrdering={true}
								{taskGoalLinks}
								{taskGoalKeySet}
								allowCrossListMove={false}
								enableGroupDrag={false}
								searchText={store.todoWorkspaceQuery}
								{targetTodoId}
								activeTodoId={activeTodoId}
								{focusTodoId}
								onFocusTitleHandled={handleFocusTitleHandled}
								{getPrimaryNoteForTodo}
								{getLinkedNotesForTodo}
								{getLinkedGoalIndicesForTodo}
								onUpsertPrimaryNote={upsertPrimaryNoteForTodo}
								onClearHighlight={clearHighlight}
							/>
						{/if}
					{:else}
						<div class="space-y-3">
							<div class="mb-4">
									<button
										type="button"
										onclick={() => createNoteFromComposer()}
										class="rounded-btn w-full"
									>
										+ New note
									</button>
								</div>
								{#if associatedGoalNotes.length === 0}
									<div class="todo-empty-section-card">
										<p class="todo-empty-section-text">No notes linked to this goal yet.</p>
									</div>
								{:else}
									{#each associatedGoalNotes as note (note.id)}
										<a
											href={`/notes/${indexToNomenclature(goalIndex)}`}
											onclick={() => (store.pendingSelectNoteId = note.id)}
											class="block rounded-md border border-slate-700/70 p-3 transition hover:border-violet-500/50 hover:bg-violet-500/10"
										>
											<div class="text-sm font-semibold">{getNoteTitle(note.content)}</div>
											<div class="mt-1 line-clamp-2 text-xs text-slate-400">{note.content}</div>
										</a>
									{/each}
								{/if}
							</div>
						{/if}
						{/if}
					{/if}
				</div>
			</div>
		</div>
		{/if}
	</div>
</div>
