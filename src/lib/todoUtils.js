// Utility functions for todo management
import { marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import createDOMPurify from 'dompurify';
import { normalizeTodayDate, normalizeTodayOrdering } from './today.js';

/**
 * marked does not sanitize, and note content can be written by third parties
 * through the agent API, so every string we hand to {@html} goes through here.
 * KaTeX output (MathML + annotated spans) must survive intact.
 */
const SANITIZE_CONFIG = {
	USE_PROFILES: { html: true, mathMl: true, svg: true },
	// KaTeX wraps its MathML in <semantics>/<annotation>; DOMPurify's mathMl
	// profile drops both, which would leak the raw TeX into the rendered output.
	ADD_TAGS: ['semantics', 'annotation'],
	ADD_ATTR: ['target', 'rel', 'align', 'colspan', 'rowspan', 'encoding'],
	FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'],
	FORBID_ATTR: ['formaction', 'srcdoc', 'ping']
};

/**
 * DOMPurify needs a real DOM. Built lazily and only in the browser: pulling in a
 * server-side DOM (jsdom) would break the Vercel build, because jsdom's
 * html-encoding-sniffer require()s an ESM-only module that its runtime rejects.
 * Retries until a DOM exists rather than caching a negative result.
 */
let purifier = null;
function getPurifier() {
	if (purifier) return purifier;
	if (typeof window === 'undefined' || !window.document) return null;
	purifier = createDOMPurify(window);
	return purifier;
}

export function sanitizeHtml(html) {
	if (typeof html !== 'string' || html.length === 0) return '';
	const dompurify = getPurifier();
	// No DOM means we're rendering on the server, where note content is never
	// available anyway. Drop the HTML rather than emit it unsanitized.
	if (!dompurify) return '';
	return dompurify.sanitize(html, SANITIZE_CONFIG);
}

export function createTodoId() {
	return `todo_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

export function defaultTodo() {
	const now = Date.now();
	return {
		id: createTodoId(),
		goalIndex: null,
		listType: 'goal',
		listId: 'goal:none',
		listName: null,
		title: '',
		markdown: '',
		url: '',
		status: 'todo',
		parentId: null,
		pinned: false,
		todayDate: null,
		todayOrdering: null,
		createdAt: now,
		updatedAt: now,
		ordering: now
	};
}

export function createNoteId() {
	return `note_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

export function defaultNote({ content = '' } = {}) {
	const now = Date.now();
	return {
		id: createNoteId(),
		content: typeof content === 'string' ? content : '',
		createdAt: now,
		updatedAt: now
	};
}

/** Keep completed tasks in the hot path for this long (status=done, by updatedAt). */
export const RECENTLY_COMPLETED_MS = 7 * 24 * 60 * 60 * 1000;

export function getRecentlyCompletedCutoffMs(now = Date.now()) {
	return now - RECENTLY_COMPLETED_MS;
}

export function getRecentlyCompletedCutoffIso(now = Date.now()) {
	return new Date(getRecentlyCompletedCutoffMs(now)).toISOString();
}

export function isRecentlyCompletedTodo(todo, now = Date.now()) {
	if (!todo || todo.status !== 'done') return false;
	const updatedAt =
		typeof todo.updatedAt === 'number' && Number.isFinite(todo.updatedAt) ? todo.updatedAt : 0;
	return updatedAt >= getRecentlyCompletedCutoffMs(now);
}

/** Active todos plus done tasks completed within the retention window. */
export function shouldRetainTodoInStore(todo, now = Date.now()) {
	if (!todo) return false;
	if (todo.status !== 'done') return true;
	return isRecentlyCompletedTodo(todo, now);
}

/** Toast text after completing a task: 'Completed "Buy milk"'. */
export function completionUndoLabel(title, maxTitleLength = 32) {
	const trimmed = typeof title === 'string' ? title.trim() : '';
	if (!trimmed) return 'Task completed';
	const short =
		trimmed.length > maxTitleLength ? `${trimmed.slice(0, maxTitleLength - 1)}…` : trimmed;
	return `Completed “${short}”`;
}

/**
 * Recovery-view time windows. The default is a week: the archive holds every
 * completion and deletion ever made, so an unfiltered list is unusable on a
 * long-lived account and buries the thing you just lost.
 */
export const ARCHIVE_RANGES = Object.freeze([
	{ id: 'week', label: 'Past week', days: 7, emptyScope: 'in the past week' },
	{ id: 'month', label: 'Past 30 days', days: 30, emptyScope: 'in the past 30 days' },
	{ id: 'all', label: 'Everything', days: null, emptyScope: 'yet' }
]);

export const DEFAULT_ARCHIVE_RANGE_ID = 'week';

export function archiveRangeById(id) {
	return ARCHIVE_RANGES.find((range) => range.id === id) ?? ARCHIVE_RANGES[0];
}

/** Cutoff ms for an archive range id; null means no lower bound. */
export function archiveRangeSinceMs(id, now = Date.now()) {
	const range = archiveRangeById(id);
	if (!range.days) return null;
	return now - range.days * 24 * 60 * 60 * 1000;
}

export function filterRetainedTodos(todos, now = Date.now()) {
	return (todos ?? []).filter((todo) => shouldRetainTodoInStore(todo, now));
}

export function shouldRetainTaskRow(row, now = Date.now()) {
	if (!row || row.deleted_at) return false;
	if (row.status !== 'done') return true;
	const updatedAt = row.updated_at ? new Date(row.updated_at).getTime() : 0;
	return updatedAt >= getRecentlyCompletedCutoffMs(now);
}

export function filterRetainedTaskRows(rows, now = Date.now()) {
	return (rows ?? []).filter((row) => shouldRetainTaskRow(row, now));
}

export function filterLinksForRetainedTasks(links, retainedTaskIds) {
	const ids = retainedTaskIds instanceof Set ? retainedTaskIds : new Set(retainedTaskIds);
	return (links ?? []).filter((link) => link?.taskId && ids.has(link.taskId));
}

function slugifyListName(name) {
	return String(name || '')
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

export const NEW_LIST_OPTION_VALUE = '__new_list__';

export function buildGoalListMeta(goalIndex) {
	const canonicalGoal =
		typeof goalIndex === 'number' && !Number.isNaN(goalIndex)
			? canonicalGoalIndex(goalIndex)
			: null;
	return {
		goalIndex: canonicalGoal,
		listType: 'goal',
		listId: canonicalGoal === null ? 'goal:none' : `goal:${canonicalGoal}`,
		listName: null
	};
}

export function buildCustomListMeta(listName) {
	const safeName =
		typeof listName === 'string' && listName.trim() ? listName.trim() : 'New list';
	return {
		goalIndex: null,
		listType: 'custom',
		listId: `custom:${slugifyListName(safeName) || 'new-list'}`,
		listName: safeName
	};
}

export function parseListSelection(value, newListName = '') {
	if (value === NEW_LIST_OPTION_VALUE) {
		const trimmedName = String(newListName || '').trim();
		if (!trimmedName) return null;
		return buildCustomListMeta(trimmedName);
	}
	if (value === '' || value === null || typeof value === 'undefined') {
		return buildGoalListMeta(null);
	}
	const parsedGoal = Number(value);
	if (Number.isNaN(parsedGoal)) return buildGoalListMeta(null);
	return buildGoalListMeta(parsedGoal);
}

export function normalizeTodoListMeta(todo) {
	const normalizedOrdering =
		typeof todo?.ordering === 'number' && Number.isFinite(todo.ordering)
			? todo.ordering
			: typeof todo?.createdAt === 'number' && Number.isFinite(todo.createdAt)
				? todo.createdAt
				: Date.now();

	const isCustom =
		todo?.listType === 'custom' ||
		(typeof todo?.listId === 'string' && todo.listId.startsWith('custom:'));

	if (isCustom) {
		const safeName =
			typeof todo?.listName === 'string' && todo.listName.trim()
				? todo.listName.trim()
				: 'New list';
		const safeId =
			typeof todo?.listId === 'string' && todo.listId.startsWith('custom:')
				? todo.listId
				: `custom:${slugifyListName(safeName) || 'new-list'}`;
		return {
			...todo,
			goalIndex: null,
			listType: 'custom',
			listId: safeId,
			listName: safeName,
			ordering: normalizedOrdering,
			pinned: todo?.pinned === true,
			todayDate: normalizeTodayDate(todo?.todayDate),
			todayOrdering: normalizeTodayOrdering(todo?.todayOrdering)
		};
	}

	return {
		...todo,
		...buildGoalListMeta(todo?.goalIndex),
		ordering: normalizedOrdering,
		pinned: todo?.pinned === true,
		todayDate: normalizeTodayDate(todo?.todayDate),
		todayOrdering: normalizeTodayOrdering(todo?.todayOrdering)
	};
}

export function normalizeNote(note) {
	if (!note || typeof note !== 'object') return defaultNote();
	const createdAt =
		typeof note.createdAt === 'number' && Number.isFinite(note.createdAt)
			? note.createdAt
			: Date.now();
	const updatedAt =
		typeof note.updatedAt === 'number' && Number.isFinite(note.updatedAt)
			? note.updatedAt
			: createdAt;
	return {
		id: typeof note.id === 'string' && note.id ? note.id : createNoteId(),
		content: typeof note.content === 'string' ? note.content : '',
		createdAt,
		updatedAt
	};
}

export function mergeNoteLists(localNotes, remoteNotes) {
	const safeLocal = Array.isArray(localNotes) ? localNotes.map((note) => normalizeNote(note)) : [];
	const safeRemote = Array.isArray(remoteNotes) ? remoteNotes.map((note) => normalizeNote(note)) : [];
	const byId = new Map();

	for (const note of [...safeLocal, ...safeRemote]) {
		const existing = byId.get(note.id);
		if (!existing || note.updatedAt > existing.updatedAt) {
			byId.set(note.id, note);
		}
	}

	return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

// Merge two todo arrays by id, preferring the todo with the newer updatedAt timestamp
function mergeTodoUrl(localUrl, remoteUrl) {
	const local = typeof localUrl === 'string' ? localUrl.trim() : '';
	const remote = typeof remoteUrl === 'string' ? remoteUrl.trim() : '';
	return local || remote || '';
}

function mergeTodoRecord(localTodo, remoteTodo) {
	const localUpdated =
		typeof localTodo.updatedAt === 'number' && Number.isFinite(localTodo.updatedAt)
			? localTodo.updatedAt
			: 0;
	const remoteUpdated =
		typeof remoteTodo.updatedAt === 'number' && Number.isFinite(remoteTodo.updatedAt)
			? remoteTodo.updatedAt
			: 0;
	const winner = remoteUpdated > localUpdated ? remoteTodo : localTodo;
	const loser = winner === localTodo ? remoteTodo : localTodo;
	const url = mergeTodoUrl(winner.url, loser.url);
	return url === winner.url ? winner : { ...winner, url };
}

export function mergeTodoLists(localTodos, remoteTodos) {
	const safeLocal = Array.isArray(localTodos) ? localTodos : [];
	const safeRemote = Array.isArray(remoteTodos) ? remoteTodos : [];

	const byIdLocal = new Map();
	const byIdRemote = new Map();

	for (const todo of safeLocal) {
		if (todo && typeof todo.id === 'string') {
			byIdLocal.set(todo.id, todo);
		}
	}

	for (const todo of safeRemote) {
		if (todo && typeof todo.id === 'string') {
			byIdRemote.set(todo.id, todo);
		}
	}

	const merged = [];
	const allIds = new Set([...byIdLocal.keys(), ...byIdRemote.keys()]);

	for (const id of allIds) {
		const localTodo = byIdLocal.get(id);
		const remoteTodo = byIdRemote.get(id);

		if (localTodo && remoteTodo) {
			merged.push(mergeTodoRecord(localTodo, remoteTodo));
		} else if (localTodo) {
			merged.push(localTodo);
		} else if (remoteTodo) {
			merged.push(remoteTodo);
		}
	}

	// Preserve a stable ordering using the ordering field when available
	return merged.sort((a, b) => {
		const aOrder =
			typeof a?.ordering === 'number' && Number.isFinite(a.ordering)
				? a.ordering
				: typeof a?.createdAt === 'number' && Number.isFinite(a.createdAt)
					? a.createdAt
					: 0;
		const bOrder =
			typeof b?.ordering === 'number' && Number.isFinite(b.ordering)
				? b.ordering
				: typeof b?.createdAt === 'number' && Number.isFinite(b.createdAt)
					? b.createdAt
					: 0;
		return aOrder - bOrder;
	});
}

export function escapeHtml(str) {
	if (!str) return '';
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function normalizeNoteLinkHref(href) {
	if (typeof href !== 'string') return '';
	const trimmed = href.trim();
	if (!trimmed) return '';
	if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
	if (trimmed.startsWith('https://')) return trimmed;
	if (trimmed.startsWith('http://')) return `https://${trimmed.slice('http://'.length)}`;
	if (/^(mailto:|tel:)/i.test(trimmed)) return trimmed;
	return `https://${trimmed}`;
}

function rewriteRenderedAnchors(html) {
	if (typeof html !== 'string' || html.length === 0) return html;
	return html.replace(/<a\b([^>]*?)\bhref=(["'])(.*?)\2([^>]*)>/gi, (_m, before, _q, rawHref, after) => {
		const normalizedHref = escapeHtml(normalizeNoteLinkHref(rawHref));
		if (!normalizedHref) return `<a${before}${after}>`;
		let attrs = `${before}${after}`;
		attrs = attrs.replace(/\s*\btarget=(["']).*?\1/gi, '');
		attrs = attrs.replace(/\s*\brel=(["']).*?\1/gi, '');
		return `<a${attrs} href="${normalizedHref}" target="_blank" rel="noopener noreferrer">`;
	});
}

// Configure marked with custom renderers for Tailwind styling
class CustomRenderer extends marked.Renderer {
	heading(token) {
		const level = token.depth;
		const text = this.parser.parseInline(token.tokens);
		const classes = {
			1: 'text-sm font-semibold mb-2',
			2: 'text-xs font-semibold mb-1',
			3: 'text-xs font-semibold mb-1'
		};
		return `<h${level} class="${classes[level] || 'text-xs font-semibold mb-1'}">${text}</h${level}>`;
	}

	code(token) {
		return `<code class="rounded bg-slate-800 px-1 py-0.5 text-[10px]">${token.text}</code>`;
	}

	codespan(token) {
		return `<code class="rounded bg-slate-800 px-1 py-0.5 text-[10px]">${token.text}</code>`;
	}

	list(token) {
		const tag = token.ordered ? 'ol' : 'ul';
		const classes = token.ordered ? 'mb-1 list-decimal ml-4' : 'mb-1 list-disc ml-4';
		const body = this.parser.parse(token.items);
		return `<${tag} class="${classes}">${body}</${tag}>`;
	}

	listitem(token) {
		const text = this.parser.parse(token.tokens);
		return `<li class="mb-1">${text}</li>`;
	}

	paragraph(token) {
		const text = this.parser.parseInline(token.tokens);
		return `<p class="mb-1">${text}</p>`;
	}

	link(token) {
		const text = this.parser.parseInline(token.tokens);
		const href = escapeHtml(normalizeNoteLinkHref(token.href || ''));
		if (!href) return text;
		const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';
		return `<a href="${href}" target="_blank" rel="noopener noreferrer"${titleAttr}>${text}</a>`;
	}
}

marked.use(
	markedKatex({
		throwOnError: false
	})
);

marked.use({
	gfm: true,
	breaks: true,
	renderer: new CustomRenderer()
});

export function renderMarkdown(md) {
	if (!md) return '';
	return sanitizeHtml(rewriteRenderedAnchors(marked.parse(md)));
}

function nextOrderedMarker(marker) {
	const match = marker.match(/^(\d+)([.)])$/);
	if (!match) return marker;
	const next = Number(match[1]) + 1;
	return `${next}${match[2]}`;
}

/**
 * Continue markdown list markers on Enter in a textarea.
 * Returns true when custom handling occurred.
 */
export function continueMarkdownListOnEnter(event) {
	if (!event || event.key !== 'Enter') return false;
	if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
	const el = event.target;
	if (!(el instanceof HTMLTextAreaElement)) return false;

	const start = el.selectionStart;
	const end = el.selectionEnd;
	if (typeof start !== 'number' || typeof end !== 'number' || start !== end) return false;

	const value = el.value ?? '';
	const lineStart = value.lastIndexOf('\n', start - 1) + 1;
	const lineEnd = value.indexOf('\n', start);
	const safeLineEnd = lineEnd === -1 ? value.length : lineEnd;

	const line = value.slice(lineStart, safeLineEnd);
	const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
	if (!match) return false;

	const [, indent, marker, content] = match;
	event.preventDefault();

	// If current list item is empty, pressing Enter exits the list.
	if (content.trim() === '') {
		const newValue = `${value.slice(0, lineStart)}${value.slice(safeLineEnd)}`;
		el.value = newValue;
		el.selectionStart = lineStart;
		el.selectionEnd = lineStart;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		return true;
	}

	const nextMarker = /^\d+[.)]$/.test(marker) ? nextOrderedMarker(marker) : marker;
	const insertion = `\n${indent}${nextMarker} `;
	const newCursor = start + insertion.length;
	const newValue = `${value.slice(0, start)}${insertion}${value.slice(start)}`;

	el.value = newValue;
	el.selectionStart = newCursor;
	el.selectionEnd = newCursor;
	el.dispatchEvent(new Event('input', { bubbles: true }));
	return true;
}

function getCurrentLineBounds(value, cursor) {
	const lineStart = value.lastIndexOf('\n', cursor - 1) + 1;
	const lineEnd = value.indexOf('\n', cursor);
	return {
		lineStart,
		lineEnd: lineEnd === -1 ? value.length : lineEnd
	};
}

function listLineParts(line) {
	return line.match(/^(\s*)([-*+]|\d+[.)])(\s+.*)?$/);
}

/**
 * Handle markdown editor keyboard behavior for lists:
 * - Enter: continue/exit list
 * - Tab / Shift+Tab: indent/outdent list item
 */
export function handleMarkdownEditorKeydown(event) {
	if (continueMarkdownListOnEnter(event)) return true;
	if (!event) return false;

	const el = event.target;
	if (!(el instanceof HTMLTextAreaElement)) return false;
	const start = el.selectionStart;
	const end = el.selectionEnd;
	if (typeof start !== 'number' || typeof end !== 'number') return false;

	const value = el.value ?? '';
	const { lineStart, lineEnd } = getCurrentLineBounds(value, start);
	const line = value.slice(lineStart, lineEnd);
	const parts = listLineParts(line);
	if (!parts) return false;

	const [, indent, marker] = parts;
	const shouldIndent = event.key === 'Tab' && !event.shiftKey;
	const shouldOutdent = event.key === 'Tab' && event.shiftKey;
	if (!shouldIndent && !shouldOutdent) return false;

	event.preventDefault();
	const indentStep = '  ';
	let nextIndent = indent;
	if (shouldIndent) {
		nextIndent = `${indent}${indentStep}`;
	} else if (shouldOutdent) {
		nextIndent = indent.startsWith(indentStep)
			? indent.slice(indentStep.length)
			: indent.startsWith(' ')
				? indent.slice(1)
				: indent;
	}
	if (nextIndent === indent) return true;

	const contentStart = lineStart + indent.length;
	const newLine = `${nextIndent}${marker}${line.slice(indent.length + marker.length)}`;
	const newValue = `${value.slice(0, lineStart)}${newLine}${value.slice(lineEnd)}`;
	const delta = nextIndent.length - indent.length;

	el.value = newValue;
	el.selectionStart = Math.max(lineStart, start + delta);
	el.selectionEnd = Math.max(lineStart, end + delta);
	if (start > contentStart && end > contentStart && delta !== 0) {
		el.selectionStart = start + delta;
		el.selectionEnd = end + delta;
	}
	el.dispatchEvent(new Event('input', { bubbles: true }));
	return true;
}

export function getNoteTitle(markdown, fallback = 'Untitled') {
	if (typeof markdown !== 'string') return fallback;
	const firstLine = markdown.split(/\r?\n/, 1)[0]?.trim() || '';
	if (!firstLine) return fallback;
	const withoutHashes = firstLine.replace(/^#+\s*/, '').trim();
	return withoutHashes || fallback;
}

export function renderNoteMarkdown(markdown) {
	if (typeof markdown !== 'string' || markdown.trim() === '') return '';
	const lines = markdown.split(/\r?\n/);
	const firstLine = (lines[0] || '').trim();
	if (!firstLine || firstLine.startsWith('#')) {
		return renderMarkdown(markdown);
	}
	const rest = lines.slice(1).join('\n').trim();
	const withHeading = rest ? `# ${firstLine}\n\n${rest}` : `# ${firstLine}`;
	return renderMarkdown(withHeading);
}

/** Everything after the first line (first line is the note title for list/detail chrome). */
export function getNoteBodyMarkdown(markdown) {
	if (typeof markdown !== 'string') return '';
	const lines = markdown.split(/\r?\n/);
	return lines.slice(1).join('\n').trim();
}

export function renderNoteBodyMarkdown(markdown) {
	const body = getNoteBodyMarkdown(markdown);
	if (!body) return '';
	return renderMarkdown(body);
}

// Convert grid index to chess-like nomenclature (e.g., 40 -> "E5")
export const PINNED_GOAL_INDEX = -1;
export const PINNED_GOAL_NOMENCLATURE = 'Z1';
export const NO_GOAL_PSEUDO_INDEX = -2;
export const NO_GOAL_PSEUDO_NOMENCLATURE = 'Z2';

export function isPinnedGoalIndex(index) {
	return index === PINNED_GOAL_INDEX;
}

export function isNoGoalPseudoIndex(index) {
	return index === NO_GOAL_PSEUDO_INDEX;
}

export function isPseudoGoalIndex(index) {
	return isPinnedGoalIndex(index) || isNoGoalPseudoIndex(index);
}

export function isPinnedGoalNomenclature(nomenclature) {
	return String(nomenclature || '').toUpperCase() === PINNED_GOAL_NOMENCLATURE;
}

export function isNoGoalPseudoNomenclature(nomenclature) {
	return String(nomenclature || '').toUpperCase() === NO_GOAL_PSEUDO_NOMENCLATURE;
}

export function isPinnedGoalParam(param) {
	return isPinnedGoalNomenclature(param);
}

/** Goal indices shown in link chips / pickers (excludes Z1, Z2). */
export function filterDisplayGoalIndices(indices) {
	return (indices ?? []).filter(
		(idx) => typeof idx === 'number' && !Number.isNaN(idx) && !isPseudoGoalIndex(idx)
	);
}

export function taskHasRealGoalMembership(todo, taskGoalLinks = []) {
	if (!todo) return false;
	if (typeof todo.goalIndex === 'number') return true;
	return (taskGoalLinks ?? []).some(
		(link) => link.taskId === todo.id && !isPseudoGoalIndex(link.goalIndex)
	);
}

export function normalizeViewGoalIndex(goalIndex) {
	if (isPseudoGoalIndex(goalIndex)) return goalIndex;
	if (goalIndex === null) return NO_GOAL_PSEUDO_INDEX;
	return canonicalGoalIndex(goalIndex);
}

export function getGoalLabelFromIndex(index, grid = []) {
	if (isPinnedGoalIndex(index)) return 'Pinned';
	if (isNoGoalPseudoIndex(index)) return '';
	if (index === null || index < 0 || index > 80) return 'Unknown';
	const cell = grid[index];
	const text = (cell?.text ?? '').trim();
	return text || indexToNomenclature(index);
}

export function indexToNomenclature(index) {
	if (isPinnedGoalIndex(index)) return PINNED_GOAL_NOMENCLATURE;
	if (isNoGoalPseudoIndex(index)) return NO_GOAL_PSEUDO_NOMENCLATURE;
	const row = Math.floor(index / 9) + 1; // 1-9
	const col = (index % 9) + 1; // 1-9
	const colLetter = String.fromCharCode(64 + col); // A-I
	return `${colLetter}${row}`;
}

// Convert nomenclature to grid index.
// Primary format: "E5". Legacy fallback: "5E".
export function nomenclatureToIndex(nomenclature, goalIndices = []) {
	if (!nomenclature) return null;

	if (isPinnedGoalNomenclature(nomenclature)) {
		return PINNED_GOAL_INDEX;
	}

	if (isNoGoalPseudoNomenclature(nomenclature)) {
		return NO_GOAL_PSEUDO_INDEX;
	}

	// Primary: column-letter + row-number (e.g. "E5")
	if (nomenclature.length >= 2) {
		const match = nomenclature.match(/^([A-I])(\d)$/i);
		if (match) {
			const col = match[1].toUpperCase().charCodeAt(0) - 64; // A=1, B=2, etc.
			const row = parseInt(match[2], 10) - 1; // 0-8
			if (row >= 0 && row <= 8 && col >= 1 && col <= 9) {
				const index = row * 9 + (col - 1);
				if (goalIndices.length === 0 || goalIndices.includes(index)) {
					return index;
				}
			}
		}
	}

	// Legacy fallback: row-number + column-letter (e.g. "5E")
	if (nomenclature.length >= 2) {
		const legacyMatch = nomenclature.match(/^(\d)([A-I])$/i);
		if (legacyMatch) {
			const row = parseInt(legacyMatch[1], 10) - 1; // 0-8
			const col = legacyMatch[2].toUpperCase().charCodeAt(0) - 64; // A=1, B=2, etc.
			if (row >= 0 && row <= 8 && col >= 1 && col <= 9) {
				const index = row * 9 + (col - 1);
				if (goalIndices.length === 0 || goalIndices.includes(index)) {
					return index;
				}
			}
		}
	}

	// Fallback: plain numeric key (e.g. "40")
	if (/^\d+$/.test(nomenclature)) {
		const numericIndex = parseInt(nomenclature, 10);
		if (!Number.isNaN(numericIndex) && numericIndex >= 0 && numericIndex <= 80) {
			if (goalIndices.length === 0 || goalIndices.includes(numericIndex)) {
				return numericIndex;
			}
		}
	}

	return null;
}

function isMainGoalIndex(index) {
	return index === 40;
}

function isCenterSubGoalIndex(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return false;
	const row = Math.floor(index / 9);
	const col = index % 9;
	return row >= 3 && row <= 5 && col >= 3 && col <= 5 && !isMainGoalIndex(index);
}

function isOuterBlockCenterIndex(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return false;
	if (isMainGoalIndex(index)) return false;
	const row = Math.floor(index / 9);
	const col = index % 9;
	return row % 3 === 1 && col % 3 === 1;
}

// Linked goal for the "shadow" pairs:
// D4 <-> B2, E4 <-> E2, ..., F6 <-> H8.
export function getLinkedGoalIndex(index) {
	if (isCenterSubGoalIndex(index)) {
		const row = Math.floor(index / 9);
		const col = index % 9;
		const localRow = row - 3;
		const localCol = col - 3;
		const outerRow = localRow * 3 + 1;
		const outerCol = localCol * 3 + 1;
		return outerRow * 9 + outerCol;
	}

	if (isOuterBlockCenterIndex(index)) {
		const row = Math.floor(index / 9);
		const col = index % 9;
		const blockRow = Math.floor(row / 3);
		const blockCol = Math.floor(col / 3);
		const centerRow = 3 + blockRow;
		const centerCol = 3 + blockCol;
		return centerRow * 9 + centerCol;
	}

	return null;
}

/** All 9 cell indices in the 3×3 outer block whose center is blockCenterIndex. */
export function getBlockCellIndices(blockCenterIndex) {
	const row = Math.floor(blockCenterIndex / 9);
	const col = blockCenterIndex % 9;
	const startRow = Math.floor(row / 3) * 3;
	const startCol = Math.floor(col / 3) * 3;
	const cells = [];
	for (let r = startRow; r < startRow + 3; r++) {
		for (let c = startCol; c < startCol + 3; c++) {
			cells.push(r * 9 + c);
		}
	}
	return cells;
}

/** Pairwise index map for swapping two goal blocks (outer 3×3 + linked center cells). */
export function buildGoalBlockSwapMap(sourceCanonical, targetCanonical) {
	const swapMap = new Map();
	const addSwapPair = (a, b) => {
		if (a !== b) {
			swapMap.set(a, b);
			swapMap.set(b, a);
		}
	};
	const sourceCells = getBlockCellIndices(sourceCanonical);
	const targetCells = getBlockCellIndices(targetCanonical);
	for (let i = 0; i < sourceCells.length; i++) {
		addSwapPair(sourceCells[i], targetCells[i]);
	}
	const sourceLinked = getLinkedGoalIndex(sourceCanonical);
	const targetLinked = getLinkedGoalIndex(targetCanonical);
	if (sourceLinked !== null && targetLinked !== null) {
		addSwapPair(sourceLinked, targetLinked);
	}
	return swapMap;
}

/** Index map for swapping two individual Harada chart cells (task squares). */
export function buildPairSwapMap(sourceIndex, targetIndex) {
	const swapMap = new Map();
	if (sourceIndex !== targetIndex) {
		swapMap.set(sourceIndex, targetIndex);
		swapMap.set(targetIndex, sourceIndex);
	}
	return swapMap;
}

/**
 * Map a pointer cell to the goal index used for goal-block drag/drop.
 * Task squares in an outer block resolve to that block's center; center sub-goals stay as-is.
 */
export function resolveGoalDropTargetIndex(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return null;
	if (index === 40) return null;
	if (isCenterSubGoalIndex(index) || isOuterBlockCenterIndex(index)) return index;
	const row = Math.floor(index / 9);
	const col = index % 9;
	if (row >= 3 && row <= 5 && col >= 3 && col <= 5) return null;
	return (Math.floor(row / 3) * 3 + 1) * 9 + (Math.floor(col / 3) * 3 + 1);
}

/** Move onto a vacant slot; otherwise offer merge. */
export function shouldMoveGoalToVacantSlot(sourceOccupied, targetOccupied) {
	return sourceOccupied && !targetOccupied;
}

/** One-way index map: relocate a goal block onto another (merge / move onto empty). */
export function buildGoalBlockRelocateMap(sourceCanonical, targetCanonical) {
	const relocateMap = new Map();
	const sourceCells = getBlockCellIndices(sourceCanonical);
	const targetCells = getBlockCellIndices(targetCanonical);
	for (let i = 0; i < sourceCells.length; i++) {
		relocateMap.set(sourceCells[i], targetCells[i]);
	}
	const sourceLinked = getLinkedGoalIndex(sourceCanonical);
	const targetLinked = getLinkedGoalIndex(targetCanonical);
	if (sourceLinked !== null && targetLinked !== null) {
		relocateMap.set(sourceLinked, targetLinked);
	}
	return relocateMap;
}

/** All grid indices belonging to a goal block (outer 3×3 + linked center cell). */
export function getGoalBlockIndexSet(blockCenterIndex) {
	const indices = new Set(getBlockCellIndices(blockCenterIndex));
	const linked = getLinkedGoalIndex(blockCenterIndex);
	if (linked !== null) indices.add(linked);
	return indices;
}

/** True when a stored goal index refers to the same canonical goal (not sibling block cells). */
export function goalIndexMatchesCanonical(goalIndex, canonical) {
	if (typeof goalIndex !== 'number' || typeof canonical !== 'number') return false;
	return canonicalGoalIndex(goalIndex) === canonicalGoalIndex(canonical);
}

export function appendGoalReadmes(targetReadme, sourceReadme) {
	const target = (targetReadme ?? '').trim();
	const source = (sourceReadme ?? '').trim();
	if (!target) return source;
	if (!source) return target;
	return `${target}\n\n${source}`;
}

export function defaultMergedGoalTitle(sourceTitle, targetTitle) {
	const a = (sourceTitle ?? '').trim();
	const b = (targetTitle ?? '').trim();
  if (a == b) return a;
	if (!a) return b;
	if (!b) return a;
	return `${a} + ${b}`;
}

/** True when the goal block has a title, description, or any linked tasks/notes. */
export function goalBlockHasContent({
	grid = [],
	canonical,
	todos = [],
	noteGoalLinks = [],
	taskGoalLinks = []
}) {
	if (typeof canonical !== 'number') return false;
	const blockIndices = getGoalBlockIndexSet(canonical);
	const centerCell = grid[canonical];
	if ((centerCell?.text ?? '').trim()) return true;
	if ((centerCell?.readme ?? '').trim()) return true;
	for (const index of blockIndices) {
		if ((grid[index]?.text ?? '').trim()) return true;
	}
	for (const todo of todos) {
		if (typeof todo?.goalIndex === 'number' && blockIndices.has(todo.goalIndex)) return true;
	}
	for (const link of noteGoalLinks) {
		if (blockIndices.has(link.goalIndex)) return true;
	}
	for (const link of taskGoalLinks) {
		if (blockIndices.has(link.goalIndex)) return true;
	}
	return false;
}

/** Pairs of items whose goal_index should move when a chart swap map is applied. */
export function collectGoalIndexRemaps(items, swapMap, getGoalIndex) {
	const remaps = [];
	for (const item of items ?? []) {
		const goalIndex = getGoalIndex(item);
		if (typeof goalIndex !== 'number') continue;
		const mapped = swapMap.get(goalIndex);
		if (mapped !== undefined) {
			remaps.push({ item, from: goalIndex, to: mapped });
		}
	}
	return remaps;
}

// Canonical todo target: outer block center is the source of truth.
export function canonicalGoalIndex(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return index;
	if (isCenterSubGoalIndex(index)) {
		return getLinkedGoalIndex(index) ?? index;
	}
	return index;
}

// Get the parent goal index in the hierarchy:
// - Outer block centers (like B2) → main goal (E5, index 40)
// - Center sub-goals (like D4) → their linked outer block center → main goal (E5, index 40)
// - Main goal (E5, index 40) → null (no parent)
export function getParentGoalIndex(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return null;
	
	// Main goal has no parent
	if (isMainGoalIndex(index)) {
		return null;
	}
	
	// Center sub-goals: get their linked outer block center, then its parent
	if (isCenterSubGoalIndex(index)) {
		const linkedOuter = getLinkedGoalIndex(index);
		if (linkedOuter !== null) {
			// The outer block center's parent is the main goal
			return 40;
		}
		return null;
	}
	
	// Outer block centers: parent is the main goal
	if (isOuterBlockCenterIndex(index)) {
		return 40;
	}
	
	// Other cells have no parent
	return null;
}

// Get all sub-goal indices for a given goal index:
// - Main goal (40) → all outer block centers + their linked center sub-goals
// - Outer block centers → their linked center sub-goal
// - Center sub-goals → empty array (no sub-goals)
// - Other cells → empty array (no sub-goals)
export function getSubGoalIndices(index) {
	if (typeof index !== 'number' || index < 0 || index > 80) return [];
	
	const canonical = canonicalGoalIndex(index);
	const subGoals = [];
	
	// Main goal: get all outer block centers and their linked center sub-goals
	if (isMainGoalIndex(canonical)) {
		// Outer block centers are at positions where row % 3 === 1 && col % 3 === 1 (excluding main goal)
		for (let i = 0; i < 81; i++) {
			if (isOuterBlockCenterIndex(i)) {
				subGoals.push(i);
				// Also add the linked center sub-goal
				const linkedCenter = getLinkedGoalIndex(i);
				if (linkedCenter !== null) {
					subGoals.push(linkedCenter);
				}
			}
		}
		return subGoals;
	}
	
	// Outer block centers: get their linked center sub-goal
	if (isOuterBlockCenterIndex(canonical)) {
		const linkedCenter = getLinkedGoalIndex(canonical);
		if (linkedCenter !== null) {
			subGoals.push(linkedCenter);
		}
		return subGoals;
	}
	
	// Center sub-goals and other cells have no sub-goals
	return [];
}

// Update the updated_at timestamp for a goal (and its linked goal if applicable)
export function updateGoalTimestamp(grid, goalIndex) {
	if (!grid || typeof goalIndex !== 'number' || goalIndex < 0 || goalIndex > 80) return grid;
	
	const timestamp = new Date().toISOString();
	const canonicalIndex = canonicalGoalIndex(goalIndex);
	
	// Update the canonical goal
	if (!grid[canonicalIndex]) {
		grid[canonicalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
	}
	grid[canonicalIndex] = {
		...grid[canonicalIndex],
		updated_at: timestamp
	};
	
	// Also update the linked goal if it exists
	const linkedGoalIndex = getLinkedGoalIndex(goalIndex);
	if (linkedGoalIndex !== null && linkedGoalIndex !== canonicalIndex) {
		if (!grid[linkedGoalIndex]) {
			grid[linkedGoalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
		}
		grid[linkedGoalIndex] = {
			...grid[linkedGoalIndex],
			updated_at: timestamp
		};
	}
	
	// If editing a center sub-goal directly, also update it
	if (goalIndex !== canonicalIndex && goalIndex !== linkedGoalIndex) {
		if (!grid[goalIndex]) {
			grid[goalIndex] = { text: '', status: 'todo', readme: '', color: 'default', updated_at: null };
		}
		grid[goalIndex] = {
			...grid[goalIndex],
			updated_at: timestamp
		};
	}
	
	return grid;
}

export const TODO_ORDER_STEP = 1024;

export function getTodoOrderingValue(todo) {
	if (typeof todo?.ordering === 'number' && Number.isFinite(todo.ordering)) return todo.ordering;
	if (typeof todo?.createdAt === 'number' && Number.isFinite(todo.createdAt)) return todo.createdAt;
	return 0;
}

export function todoBelongsToGoalView(todo, goalIndex, taskGoalKeySet = new Set()) {
	if (isNoGoalPseudoIndex(goalIndex)) {
		if ((todo.listType !== 'goal' && todo.listType) || todo.goalIndex != null) return false;
		if (taskGoalKeySet.has(`${todo.id}:${NO_GOAL_PSEUDO_INDEX}`)) return true;
		for (const key of taskGoalKeySet) {
			if (!key.startsWith(`${todo.id}:`)) continue;
			const idx = Number(key.slice(key.lastIndexOf(':') + 1));
			if (!Number.isNaN(idx) && !isPseudoGoalIndex(idx)) return false;
		}
		return true;
	}
	if (goalIndex === null) {
		return (todo.listType === 'goal' || !todo.listType) && todo.goalIndex == null;
	}
	if (isPinnedGoalIndex(goalIndex)) {
		return (
			(todo.listType === 'goal' || !todo.listType) &&
			(taskGoalKeySet.has(`${todo.id}:${PINNED_GOAL_INDEX}`) || todo.pinned === true)
		);
	}
	const canonical =
		typeof goalIndex === 'number' && !Number.isNaN(goalIndex) ? canonicalGoalIndex(goalIndex) : goalIndex;
	return (
		(todo.listType === 'goal' || !todo.listType) &&
		(todo.goalIndex === canonical || taskGoalKeySet.has(`${todo.id}:${canonical}`))
	);
}

export function isTaskPrimaryOnGoal(todo, goalIndex) {
	if (isPinnedGoalIndex(goalIndex)) return false;
	if (isNoGoalPseudoIndex(goalIndex)) {
		return (todo?.listType === 'goal' || !todo?.listType) && todo?.goalIndex == null;
	}
	if (goalIndex === null) return todo?.goalIndex == null;
	if (typeof todo?.goalIndex !== 'number') return false;
	return canonicalGoalIndex(todo.goalIndex) === canonicalGoalIndex(goalIndex);
}

export function getTaskGoalLink(taskGoalLinks, taskId, goalIndex) {
	if (goalIndex === null || !taskId) return null;
	const canonical = normalizeViewGoalIndex(goalIndex);
	return (taskGoalLinks ?? []).find(
		(link) => link.taskId === taskId && link.goalIndex === canonical
	);
}

/** Descendant task ids under rootTaskId via tasks.parentId (does not include root). */
export function collectDescendantTaskIds(rootTaskId, todos = []) {
	if (!rootTaskId) return [];
	const childrenByParent = new Map();
	for (const candidate of todos) {
		const parentId = candidate?.parentId;
		if (!parentId) continue;
		if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
		childrenByParent.get(parentId).push(candidate.id);
	}
	const descendants = [];
	const queue = [rootTaskId];
	const seen = new Set([rootTaskId]);
	while (queue.length > 0) {
		const currentId = queue.shift();
		for (const childId of childrenByParent.get(currentId) || []) {
			if (seen.has(childId)) continue;
			seen.add(childId);
			descendants.push(childId);
			queue.push(childId);
		}
	}
	return descendants;
}

/** All goal indices a task appears in (primary + secondary links). */
export function getTaskGoalIndicesForTodo(todo, taskGoalLinks = []) {
	const goals = new Set();
	if (todo && typeof todo.goalIndex === 'number') {
		const canonical = canonicalGoalIndex(todo.goalIndex);
		if (!isPseudoGoalIndex(canonical)) goals.add(canonical);
	}
	for (const link of taskGoalLinks ?? []) {
		if (link.taskId === todo?.id && typeof link.goalIndex === 'number') {
			goals.add(normalizeViewGoalIndex(link.goalIndex));
		}
	}
	return filterDisplayGoalIndices([...goals]).sort((a, b) => a - b);
}

/**
 * Parent for hierarchy within a specific goal view.
 * Primary-on-goal tasks use tasks.parentId; linked appearances use task_goal_links.parentId.
 */
export function getEffectiveTodoParentId(todo, goalIndex, taskGoalLinks = []) {
	if (!todo) return null;
	if (goalIndex === null) return todo.parentId ?? null;
	const canonical = normalizeViewGoalIndex(goalIndex);
	if (isTaskPrimaryOnGoal(todo, canonical)) return todo.parentId ?? null;
	const link = getTaskGoalLink(taskGoalLinks, todo.id, canonical);
	if (link?.parentId && link.parentId !== todo.id) return link.parentId;
	if (isPinnedGoalIndex(canonical)) {
		if (todo.parentId && todo.parentId !== todo.id) return todo.parentId;
		const linkedParent = (taskGoalLinks ?? []).find(
			(candidate) =>
				candidate?.taskId === todo.id &&
				candidate.parentId &&
				candidate.parentId !== todo.id &&
				!isPseudoGoalIndex(candidate.goalIndex)
		);
		return linkedParent?.parentId ?? null;
	}
	if (link) return null;
	return null;
}

export function getGoalViewIndentLevel(todoId, goalIndex, todosList, taskGoalLinks = []) {
	let level = 0;
	let currentId = todoId;
	const byId = new Map((todosList ?? []).map((todo) => [todo.id, todo]));
	const visited = new Set();
	while (currentId) {
		if (visited.has(currentId)) break;
		visited.add(currentId);
		const current = byId.get(currentId);
		if (!current) break;
		const parentId = getEffectiveTodoParentId(current, goalIndex, taskGoalLinks);
		if (!parentId) break;
		if (!byId.has(parentId)) break;
		level++;
		currentId = parentId;
	}
	return level;
}

/** Sort position of a task within a specific goal's list view. */
export function getEffectiveTodoOrdering(todo, goalIndex, taskGoalLinks = []) {
	if (goalIndex !== null && isTaskPrimaryOnGoal(todo, goalIndex)) {
		return getTodoOrderingValue(todo);
	}
	const link = getTaskGoalLink(taskGoalLinks, todo?.id, goalIndex);
	if (link && typeof link.ordering === 'number' && Number.isFinite(link.ordering)) {
		return link.ordering;
	}
	return getTodoOrderingValue(todo);
}

export function makeGoalViewOrderingFn(goalIndex, taskGoalLinks = []) {
	return (todo) => getEffectiveTodoOrdering(todo, goalIndex, taskGoalLinks);
}

function orderingBeforeMin(siblings, getOrder, orderStep = TODO_ORDER_STEP) {
	if (siblings.length === 0) return orderStep;
	const minOrdering = getOrder(siblings[0]);
	let next = minOrdering - orderStep;
	if (next >= minOrdering) next = minOrdering - 1;
	return next;
}

function getSortedSiblingTodos(todos, predicate, getOrder, excludeId = null) {
	return (todos ?? [])
		.filter((todo) => {
			if (excludeId && todo.id === excludeId) return false;
			return predicate(todo);
		})
		.sort((a, b) => getOrder(a) - getOrder(b));
}

/** Top ordering among todos sharing a listId (custom lists). */
export function getTopOrderingForList(
	todos,
	listId,
	{ parentId = null, excludeId = null, orderStep = TODO_ORDER_STEP } = {}
) {
	const getOrder = getTodoOrderingValue;
	const siblings = getSortedSiblingTodos(
		todos,
		(todo) =>
			todo.listId === listId && (todo.parentId ?? null) === (parentId ?? null),
		getOrder,
		excludeId
	);
	return orderingBeforeMin(siblings, getOrder, orderStep);
}

export function getGoalViewSiblings(
	todos,
	goalIndex,
	{
		parentId = null,
		excludeId = null,
		taskGoalKeySet = new Set(),
		linkedTaskIdSet = null,
		taskGoalLinks = []
	} = {}
) {
	const getOrder = makeGoalViewOrderingFn(goalIndex, taskGoalLinks);
	return getSortedSiblingTodos(
		todos,
		(todo) => {
			const effectiveParent = getEffectiveTodoParentId(todo, goalIndex, taskGoalLinks);
			if ((effectiveParent ?? null) !== (parentId ?? null)) return false;
			if (goalIndex === null && linkedTaskIdSet?.has(todo.id)) return false;
			return todoBelongsToGoalView(todo, goalIndex, taskGoalKeySet);
		},
		getOrder,
		excludeId
	);
}

export function getTopOrderingForGoalView(
	todos,
	goalIndex,
	{
		parentId = null,
		excludeId = null,
		taskGoalKeySet = new Set(),
		linkedTaskIdSet = null,
		taskGoalLinks = [],
		orderStep = TODO_ORDER_STEP
	} = {}
) {
	const getOrder = makeGoalViewOrderingFn(goalIndex, taskGoalLinks);
	const siblings = getGoalViewSiblings(todos, goalIndex, {
		parentId,
		excludeId,
		taskGoalKeySet,
		linkedTaskIdSet,
		taskGoalLinks
	});
	return orderingBeforeMin(siblings, getOrder, orderStep);
}

export function getOrderingAfterInGoalView(
	todos,
	goalIndex,
	parentId,
	afterTodoId,
	{
		taskGoalKeySet = new Set(),
		linkedTaskIdSet = null,
		taskGoalLinks = [],
		orderStep = TODO_ORDER_STEP,
		normalize = null
	} = {}
) {
	const getOrder = makeGoalViewOrderingFn(goalIndex, taskGoalLinks);
	let siblings = getGoalViewSiblings(todos, goalIndex, {
		parentId,
		taskGoalKeySet,
		linkedTaskIdSet,
		taskGoalLinks
	});
	let currentIndex = siblings.findIndex((todo) => todo.id === afterTodoId);
	if (currentIndex === -1) {
		return getTopOrderingForGoalView(todos, goalIndex, {
			parentId,
			taskGoalKeySet,
			linkedTaskIdSet,
			taskGoalLinks,
			orderStep
		});
	}

	let currentOrdering = getOrder(siblings[currentIndex]);
	let nextSibling = siblings[currentIndex + 1];
	if (!nextSibling) return currentOrdering + orderStep;

	let nextOrdering = getOrder(nextSibling);
	if (nextOrdering - currentOrdering <= 1) {
		normalize?.(goalIndex, parentId);
		siblings = getGoalViewSiblings(todos, goalIndex, {
			parentId,
			taskGoalKeySet,
			linkedTaskIdSet,
			taskGoalLinks
		});
		currentIndex = siblings.findIndex((todo) => todo.id === afterTodoId);
		if (currentIndex === -1) {
			return getTopOrderingForGoalView(todos, goalIndex, {
				parentId,
				taskGoalKeySet,
				linkedTaskIdSet,
				taskGoalLinks,
				orderStep
			});
		}
		currentOrdering = getOrder(siblings[currentIndex]);
		nextSibling = siblings[currentIndex + 1];
		if (!nextSibling) return currentOrdering + orderStep;
		nextOrdering = getOrder(nextSibling);
	}

	return currentOrdering + (nextOrdering - currentOrdering) / 2;
}

export function resolveTopOrderingForNewTodo(
	todos,
	listMeta,
	{ taskGoalKeySet = new Set(), linkedTaskIdSet = null, taskGoalLinks = [], parentId = null } = {}
) {
	if (listMeta?.listType === 'custom') {
		return getTopOrderingForList(todos, listMeta.listId, { parentId });
	}
	return getTopOrderingForGoalView(todos, listMeta?.goalIndex ?? NO_GOAL_PSEUDO_INDEX, {
		parentId,
		taskGoalKeySet,
		linkedTaskIdSet,
		taskGoalLinks
	});
}

/**
 * Apply a drag-drop destination to a task, including multi-goal linking and per-goal parentId.
 */
export function executeTodoMove({
	store,
	todoId,
	destination,
	todos,
	taskGoalKeySet,
	taskGoalLinks,
	getListOrderingAfter,
	getListTopOrdering
}) {
	const todo = todos.find((t) => t.id === todoId);
	if (!todo || !destination) return;

	const viewGoalIndex =
		typeof destination.viewGoalIndex === 'number' ? destination.viewGoalIndex : null;
	const sourceTodo = destination.adoptGoalsFromTaskId
		? todos.find((t) => t.id === destination.adoptGoalsFromTaskId)
		: null;

	if (sourceTodo) {
		store.adoptTaskGoalsFrom(todoId, sourceTodo, { viewGoalIndex });
	} else if (viewGoalIndex !== null) {
		store.ensureTaskGoalLink(todoId, viewGoalIndex);
	}

	const targetParentId = destination.parentId ?? null;
	const afterTodoId = destination.afterTodoId ?? null;
	const shouldPin = destination.pinned === true;

	let ordering;
	if (viewGoalIndex !== null) {
		ordering = afterTodoId
			? getOrderingAfterInGoalView(todos, viewGoalIndex, targetParentId, afterTodoId, {
					taskGoalKeySet,
					taskGoalLinks,
					normalize: (goalIdx, parentId) => store.normalizeGoalViewOrderings(goalIdx, parentId)
				})
			: getTopOrderingForGoalView(todos, viewGoalIndex, {
					taskGoalKeySet,
					taskGoalLinks,
					parentId: targetParentId
				});
	} else {
		const targetListId = destination.listId ?? todo.listId;
		ordering = afterTodoId
			? getListOrderingAfter(targetListId, targetParentId, afterTodoId)
			: getListTopOrdering(targetListId, targetParentId);
	}

	if (viewGoalIndex !== null) {
		if (isTaskPrimaryOnGoal(todo, viewGoalIndex)) {
			store.updateTodo(todoId, {
				listType: destination.listType ?? todo.listType,
				listId: destination.listId ?? todo.listId,
				listName:
					destination.listType === 'custom'
						? destination.listName || todo.listName || 'New list'
						: null,
				goalIndex:
					destination.listType === 'goal'
						? (destination.goalIndex ?? todo.goalIndex ?? null)
						: null,
				parentId: targetParentId,
				pinned: shouldPin ? true : todo.pinned,
				ordering
			});
		} else {
			store.ensureTaskGoalLink(todoId, viewGoalIndex, {
				parentId: targetParentId,
				ordering
			});
			if (shouldPin && todo.pinned !== true) {
				store.pinTask(todoId);
			}
		}
		return;
	}

	if (shouldPin && todo.pinned !== true) {
		store.pinTask(todoId);
	}

	store.updateTodo(todoId, {
		listType: destination.listType ?? todo.listType,
		listId: destination.listId ?? todo.listId,
		listName:
			destination.listType === 'custom'
				? destination.listName || todo.listName || 'New list'
				: null,
		goalIndex:
			destination.listType === 'goal' ? (destination.goalIndex ?? null) : null,
		pinned: shouldPin ? true : todo.pinned,
		parentId: targetParentId,
		ordering
	});
}

function buildPinnedGoalViewLinks(pinnedTodos, taskGoalLinks) {
	const pinnedIds = new Set((pinnedTodos ?? []).map((todo) => todo.id).filter(Boolean));
	const inferredParentByTaskId = new Map();

	for (const todo of pinnedTodos ?? []) {
		if (todo?.parentId && pinnedIds.has(todo.parentId) && todo.parentId !== todo.id) {
			inferredParentByTaskId.set(todo.id, todo.parentId);
		}
	}

	for (const link of taskGoalLinks ?? []) {
		if (!link?.taskId || !link.parentId) continue;
		if (!pinnedIds.has(link.taskId) || !pinnedIds.has(link.parentId)) continue;
		if (link.parentId === link.taskId) continue;
		if (isPseudoGoalIndex(link.goalIndex)) continue;
		if (!inferredParentByTaskId.has(link.taskId)) {
			inferredParentByTaskId.set(link.taskId, link.parentId);
		}
	}

	const nonPinnedLinks = [];
	const pinnedLinksByTaskId = new Map();

	for (const link of taskGoalLinks ?? []) {
		if (link?.goalIndex !== PINNED_GOAL_INDEX || !pinnedIds.has(link.taskId)) {
			nonPinnedLinks.push(link);
			continue;
		}

		const inferredParent = inferredParentByTaskId.get(link.taskId) ?? null;
		const linkedParent =
			link.parentId && pinnedIds.has(link.parentId) && link.parentId !== link.taskId
				? link.parentId
				: null;
		pinnedLinksByTaskId.set(link.taskId, {
			...link,
			parentId: linkedParent ?? inferredParent
		});
	}

	for (const todo of pinnedTodos ?? []) {
		if (pinnedLinksByTaskId.has(todo.id)) continue;
		pinnedLinksByTaskId.set(todo.id, {
			taskId: todo.id,
			goalIndex: PINNED_GOAL_INDEX,
			parentId: inferredParentByTaskId.get(todo.id) ?? null,
			ordering: getTodoOrderingValue(todo)
		});
	}

	return [...nonPinnedLinks, ...pinnedLinksByTaskId.values()];
}

/**
 * Rows for the All Tasks pinned strip: Z1 goal-view hierarchy (task_goal_links goal_index=-1).
 */
export function buildFeedPinnedRows(
	todos,
	getTodoOrdering = getTodoOrderingValue,
	{ taskGoalKeySet = new Set(), taskGoalLinks = [] } = {}
) {
	const active = (todos ?? []).filter((t) => !t?.isDraft && t.status !== 'done');
	const pinnedTodos = active.filter((t) =>
		todoBelongsToGoalView(t, PINNED_GOAL_INDEX, taskGoalKeySet)
	);
	if (pinnedTodos.length === 0) return [];

	const pinnedGoalViewLinks = buildPinnedGoalViewLinks(pinnedTodos, taskGoalLinks);
	const organized = organizeTodosWithHierarchy(pinnedTodos, getTodoOrdering, {
		goalIndex: PINNED_GOAL_INDEX,
		taskGoalLinks: pinnedGoalViewLinks
	});

	return organized.map((todo) => ({
		todo,
		indentLevel: getGoalViewIndentLevel(todo.id, PINNED_GOAL_INDEX, organized, pinnedGoalViewLinks)
	}));
}

/** Keep ancestor context when search matches a pinned subtree member. */
export function filterFeedPinnedRowsBySearch(rows, matchesSearch) {
	if (!rows.length) return [];
	if (!matchesSearch) return rows;

	const rowById = new Map(rows.map((row) => [row.todo.id, row]));
	const includeIds = new Set();

	function includeAncestors(todoId) {
		let parentId = rowById.get(todoId)?.todo?.parentId;
		const visited = new Set();
		while (parentId) {
			if (visited.has(parentId)) break;
			visited.add(parentId);
			const parentRow = rowById.get(parentId);
			if (!parentRow) break;
			includeIds.add(parentId);
			parentId = parentRow.todo.parentId ?? null;
		}
	}

	function includeDescendants(fromIndex) {
		const rootDepth = rows[fromIndex].indentLevel;
		for (let i = fromIndex + 1; i < rows.length; i++) {
			if (rows[i].indentLevel <= rootDepth) break;
			includeIds.add(rows[i].todo.id);
		}
	}

	for (let i = 0; i < rows.length; i++) {
		const row = rows[i];
		if (!matchesSearch(row.todo)) continue;
		includeIds.add(row.todo.id);
		includeAncestors(row.todo.id);
		includeDescendants(i);
	}

	return rows.filter((row) => includeIds.has(row.todo.id));
}

export function organizeTodosWithHierarchy(
	todosList,
	getTodoOrdering = getTodoOrderingValue,
	goalView = null
) {
	const byParent = new Map();
	const ids = new Set(todosList.map((todo) => todo.id));
	const goalViewLinks = goalView?.taskGoalLinks ?? [];
	const goalViewIndex =
		goalView && typeof goalView.goalIndex !== 'undefined' ? goalView.goalIndex : null;
	for (const todo of todosList) {
		const parentId =
			goalViewIndex !== null
				? getEffectiveTodoParentId(todo, goalViewIndex, goalViewLinks)
				: todo.parentId;
		const parentKey = parentId && ids.has(parentId) ? parentId : '__root__';
		if (!byParent.has(parentKey)) byParent.set(parentKey, []);
		byParent.get(parentKey).push(todo);
	}

	const rootGoalOrder =
		goalView && typeof goalView.goalIndex !== 'undefined'
			? makeGoalViewOrderingFn(goalView.goalIndex, goalView.taskGoalLinks ?? [])
			: null;

	for (const [parentKey, siblingList] of byParent.entries()) {
		const orderFn =
			parentKey === '__root__' && rootGoalOrder ? rootGoalOrder : getTodoOrdering;
		siblingList.sort((a, b) => orderFn(a) - orderFn(b));
	}

	const ordered = [];
	function walk(parentId = null) {
		const key = parentId ?? '__root__';
		const siblings = byParent.get(key) || [];
		for (const todo of siblings) {
			ordered.push(todo);
			walk(todo.id);
		}
	}

	walk(null);
	return ordered;
}

/**
 * Build task→note and task→goal lookup maps in a single pass for O(1) row rendering.
 */
export function buildTaskNoteIndexMaps(notes, noteTaskLinks, taskGoalLinks, todos) {
	const notesById = new Map((notes ?? []).map((note) => [note.id, note]));
	const primaryNoteByTaskId = new Map();
	const freeNotesByTaskId = new Map();
	const linksByTaskId = new Map();

	for (const link of noteTaskLinks ?? []) {
		if (!notesById.has(link.noteId)) continue;
		if (!linksByTaskId.has(link.taskId)) linksByTaskId.set(link.taskId, []);
		linksByTaskId.get(link.taskId).push(link);
	}

	for (const [taskId, links] of linksByTaskId) {
		const sorted = [...links].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
		const explicitPrimary =
			links
				.filter((link) => link.isPrimary === true)
				.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
		const primaryLink = explicitPrimary ?? sorted[0];
		const primaryNote = notesById.get(primaryLink.noteId);
		if (primaryNote) primaryNoteByTaskId.set(taskId, primaryNote);

		const freeNotes = links
			.filter((link) => link !== primaryLink)
			.map((link) => notesById.get(link.noteId))
			.filter(Boolean)
			.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
		if (freeNotes.length > 0) freeNotesByTaskId.set(taskId, freeNotes);
	}

	const goalIndicesByTaskId = new Map();
	for (const link of taskGoalLinks ?? []) {
		if (!goalIndicesByTaskId.has(link.taskId)) goalIndicesByTaskId.set(link.taskId, []);
		const indices = goalIndicesByTaskId.get(link.taskId);
		if (!indices.includes(link.goalIndex)) indices.push(link.goalIndex);
	}
	for (const todo of todos ?? []) {
		if (typeof todo?.goalIndex !== 'number' || !todo.id) continue;
		const canonical = canonicalGoalIndex(todo.goalIndex);
		if (!goalIndicesByTaskId.has(todo.id)) goalIndicesByTaskId.set(todo.id, []);
		const indices = goalIndicesByTaskId.get(todo.id);
		if (!indices.includes(canonical)) indices.push(canonical);
	}
	for (const [taskId, indices] of goalIndicesByTaskId) {
		goalIndicesByTaskId.set(
			taskId,
			[...indices].sort((a, b) => a - b)
		);
	}

	return { primaryNoteByTaskId, freeNotesByTaskId, goalIndicesByTaskId };
}

const GOAL_GROUP_ORDER_STEP = 1024;

/**
 * The All Tasks feed renders its own Pinned block above the groups, so a pinned task
 * with no goal would otherwise be listed twice. Drop those from the no-goal group, but
 * keep any pinned task that still has an unpinned descendant so the child stays nested.
 */
function dropRedundantPinnedNoGoalTodos(noGoalTodos, taskGoalKeySet) {
	const pinnedIds = new Set(
		noGoalTodos
			.filter((todo) => todoBelongsToGoalView(todo, PINNED_GOAL_INDEX, taskGoalKeySet))
			.map((todo) => todo.id)
	);
	if (pinnedIds.size === 0) return noGoalTodos;

	const parentById = new Map(noGoalTodos.map((todo) => [todo.id, todo.parentId ?? null]));
	const keepIds = new Set();
	for (const todo of noGoalTodos) {
		if (pinnedIds.has(todo.id)) continue;
		let currentId = todo.id;
		while (currentId && !keepIds.has(currentId)) {
			keepIds.add(currentId);
			currentId = parentById.get(currentId) ?? null;
		}
	}

	return noGoalTodos.filter((todo) => !pinnedIds.has(todo.id) || keepIds.has(todo.id));
}

/**
 * Single O(n) pass to build All Tasks feed groups, sidebar menu items, and counts.
 */
export function buildAllTasksFeed({
	todos = [],
	grid = [],
	taskGoalKeySet = new Set(),
	linkedTaskIdSet = new Set(),
	taskGoalLinks = [],
	getTodoOrdering = getTodoOrderingValue,
	goalGroupOrderStep = GOAL_GROUP_ORDER_STEP,
	suppressPinnedNoGoal = false
} = {}) {
	const active = (todos ?? []).filter((t) => !t?.isDraft && t.status !== 'done');

	function isUnassignedNoGoalTodo(t) {
		return (
			(t.listType === 'goal' || !t.listType) &&
			t.goalIndex == null &&
			!taskHasRealGoalMembership(t, taskGoalLinks)
		);
	}

	const noGoalTodos = [];
	const goalBuckets = new Map();
	const customBuckets = new Map();

	for (const t of active) {
		if (t.listType === 'custom') {
			if (!customBuckets.has(t.listId)) {
				customBuckets.set(t.listId, { listName: t.listName || 'New list', todos: [] });
			}
			customBuckets.get(t.listId).todos.push(t);
			continue;
		}

		if (t.listType !== 'goal' && t.listType) continue;

		if (isUnassignedNoGoalTodo(t)) {
			noGoalTodos.push(t);
			continue;
		}

		if (typeof t.goalIndex === 'number') {
			const idx = canonicalGoalIndex(t.goalIndex);
			if (!goalBuckets.has(idx)) goalBuckets.set(idx, new Map());
			goalBuckets.get(idx).set(t.id, t);
		}

		for (const key of taskGoalKeySet) {
			const sep = key.lastIndexOf(':');
			if (sep === -1) continue;
			const taskId = key.slice(0, sep);
			const goalIdx = Number(key.slice(sep + 1));
			if (taskId !== t.id || Number.isNaN(goalIdx)) continue;
			if (isPseudoGoalIndex(goalIdx)) continue;
			if (!goalBuckets.has(goalIdx)) goalBuckets.set(goalIdx, new Map());
			goalBuckets.get(goalIdx).set(t.id, t);
		}
	}

	const goalGroups = [];
	for (const [goalIndex, bucketMap] of goalBuckets) {
		const bucketTodos = [...bucketMap.values()];
		const organized = organizeTodosWithHierarchy(bucketTodos, getTodoOrdering, {
			goalIndex,
			taskGoalLinks
		});
		if (organized.length === 0) continue;
		const cell = grid[goalIndex];
		const text = (cell?.text ?? '').trim();
		goalGroups.push({
			id: `goal-${goalIndex}`,
			groupType: 'goal',
			goalIndex,
			label: text || indexToNomenclature(goalIndex),
			href: `/todo/${indexToNomenclature(goalIndex)}`,
			addTitle: 'Add todo to this goal',
			todos: organized,
			goalOrdering:
				typeof cell?.todo_group_ordering === 'number' && Number.isFinite(cell.todo_group_ordering)
					? cell.todo_group_ordering
					: (goalIndex + 1) * goalGroupOrderStep,
			updated_at: cell?.updated_at || null
		});
	}

	goalGroups.sort((a, b) => {
		if (a.goalOrdering !== b.goalOrdering) return a.goalOrdering - b.goalOrdering;
		return a.goalIndex - b.goalIndex;
	});

	const groups = [...goalGroups];
	const feedNoGoalTodos = suppressPinnedNoGoal
		? dropRedundantPinnedNoGoalTodos(noGoalTodos, taskGoalKeySet)
		: noGoalTodos;
	const organizedNoGoal = organizeTodosWithHierarchy(feedNoGoalTodos, getTodoOrdering, {
		goalIndex: NO_GOAL_PSEUDO_INDEX,
		taskGoalLinks
	});
	if (organizedNoGoal.length > 0) {
		groups.unshift({
			id: 'no-goal',
			groupType: 'no-goal',
			goalIndex: NO_GOAL_PSEUDO_INDEX,
			label: '',
			href: null,
			addTitle: 'Add todo without goal',
			todos: organizedNoGoal
		});
	}

	const customGroups = [];
	for (const [listId, { listName, todos: customTodos }] of customBuckets) {
		customGroups.push({
			id: listId,
			groupType: 'custom',
			goalIndex: null,
			listId,
			label: listName,
			href: null,
			addTitle: `Add todo to ${listName}`,
			todos: organizeTodosWithHierarchy(customTodos, getTodoOrdering)
		});
	}

	const todoGroups = [...groups, ...customGroups];
	const goalGroupByIndex = new Map(goalGroups.map((group) => [group.goalIndex, group]));
	const chartGoalEntries = [];
	for (let goalIndex = 0; goalIndex < grid.length; goalIndex++) {
		const cell = grid[goalIndex];
		const text = (cell?.text ?? '').trim();
		if (!text) continue;
		chartGoalEntries.push({
			goalIndex,
			label: text,
			goalOrdering:
				typeof cell?.todo_group_ordering === 'number' && Number.isFinite(cell.todo_group_ordering)
					? cell.todo_group_ordering
					: (goalIndex + 1) * goalGroupOrderStep
		});
	}

	const menuGoalEntries = new Map();
	for (const entry of chartGoalEntries) {
		menuGoalEntries.set(entry.goalIndex, entry);
	}
	for (const group of goalGroups) {
		if (!menuGoalEntries.has(group.goalIndex)) {
			menuGoalEntries.set(group.goalIndex, {
				goalIndex: group.goalIndex,
				label: group.label,
				goalOrdering: group.goalOrdering
			});
		}
	}

	const goalMenuItems = [...menuGoalEntries.values()]
		.sort((a, b) => {
			if (a.goalOrdering !== b.goalOrdering) return a.goalOrdering - b.goalOrdering;
			return a.goalIndex - b.goalIndex;
		})
		.map((entry) => {
			const group = goalGroupByIndex.get(entry.goalIndex);
			return {
				id: `goal-${entry.goalIndex}`,
				goalIndex: entry.goalIndex,
				goalOrdering: entry.goalOrdering,
				label: entry.label,
				href: `/todo/${indexToNomenclature(entry.goalIndex)}`,
				count: group ? group.todos.length : 0
			};
		});
	const allTodos = [...active].sort((a, b) => getTodoOrdering(a) - getTodoOrdering(b));

	const groupsByTodoId = new Map();
	for (const group of todoGroups) {
		for (const todo of group.todos) {
			groupsByTodoId.set(todo.id, group);
		}
	}

	return { todoGroups, goalMenuItems, allTodos, groupsByTodoId, goalGroups };
}

/**
 * When a task was last used. `activeAt` records the last real edit; goal changes leave it alone,
 * so a task keeps its place in All Tasks when it is filed. Older tasks fall back to `updatedAt`.
 */
export function getTodoRecency(todo) {
	if (typeof todo?.activeAt === 'number' && Number.isFinite(todo.activeAt)) return todo.activeAt;
	if (typeof todo?.updatedAt === 'number' && Number.isFinite(todo.updatedAt)) return todo.updatedAt;
	if (typeof todo?.createdAt === 'number' && Number.isFinite(todo.createdAt)) return todo.createdAt;
	return 0;
}

/**
 * All Tasks as one list, most recently used first, regardless of goal.
 * A parent ranks by its most recent descendant so subtasks stay under it.
 * Pinned tasks are left to the pinned block unless an unpinned child needs them as context.
 */
export function buildRecentTasksList(todos = [], { taskGoalKeySet = new Set() } = {}) {
	const active = (todos ?? []).filter((t) => !t?.isDraft && t.status !== 'done');
	const visible = dropRedundantPinnedNoGoalTodos(active, taskGoalKeySet);
	const byId = new Map(visible.map((todo) => [todo.id, todo]));
	const recencyById = new Map();
	for (const todo of visible) {
		const recency = getTodoRecency(todo);
		const seen = new Set();
		let current = todo;
		while (current && !seen.has(current.id)) {
			seen.add(current.id);
			if ((recencyById.get(current.id) ?? -Infinity) < recency) recencyById.set(current.id, recency);
			current = current.parentId ? byId.get(current.parentId) : null;
		}
	}
	return organizeTodosWithHierarchy(visible, (todo) => -(recencyById.get(todo.id) ?? 0));
}
