/**
 * Kommando palette. Loaded lazily by the boot bundle on first use.
 */
import { groupSvg, iconSvg } from './icons'
import { getLanguage, translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import {
	appApi,
	autocomplete,
	copyToClipboard,
	createNote,
	createTextFile,
	deleteFile,
	deleteNote,
	getJson,
	ocs,
	writeTargets,
	dav,
	davRoot,
	davUrl,
	getUid,
} from './api'
import {
	GROUP_TITLES,
	aboutItems,
	appItems,
	catalogItems,
	commandPool,
	groupItems,
	eventItems,
	highlightTitle,
	itemFromAction,
	knownCommandEntries,
	liveItems,
	localMatches,
	mergePeople,
	naturalLanguageItems,
	noteSearchItems,
	orbitActionItem,
	peopleItems,
	phpCommandItems,
	quickItems,
	resolveStepItem,
	talkRoomItems,
	utilityItems,
} from './commands'
import { detectContext } from './context'
import {
	availableExamples,
	isEnabled,
	isForbiddenCommand,
	loadDismissedExamples,
	loadLocalMacros,
	macroAlias,
	matchMacros,
	parseStepsText,
	sanitizeMacros,
	saveDismissedExamples,
	saveLocalMacros,
	serializeMacroArgs,
	serializeStepsText,
	validateMacro,
} from './macros'
import { escapeHtml, forget, frecency, remember } from './ranking'
import { parseAbout } from './parser'
import { restoreTimers } from './timers'
import type { ActionResult, DoorsView, FitView, AppContext, BootInfo, Item, Macro, MacroStep, OrbitPerson, OrbitView, ParamSpec, PreviewLine, TidyView, UnpackView } from './types'

type RegisterableCommand = import('./global').KommandoCommand

interface MacroEditorState {
	mode: 'list' | 'form'
	selected: number
	armedDelete: number
	editingAlias: string | null
	draftName: string
	draftEnabled: boolean
	draftSteps: MacroStep[]
	error: string
}

interface State {
	open: boolean
	query: string
	items: Item[]
	filtered: Item[]
	selected: number
	form: { item: Item; values: Record<string, string>; specs: ParamSpec[] } | null
	confirm: Item | null
	loading: boolean
	previewToken: number
	editor: MacroEditorState | null
	/** Open Orbit view and the query to return to. */
	orbit: { view: OrbitView; back: string } | null
	unpack: UnpackView | null
	tidy: TidyView | null
	fit: FitView | null
	doors: DoorsView | null
}

const MAX_ITEMS = 40
const state: State = {
	open: false,
	query: '',
	items: [],
	filtered: [],
	selected: 0,
	form: null,
	confirm: null,
	loading: false,
	previewToken: 0,
	editor: null,
	orbit: null,
	unpack: null,
	tidy: null,
	fit: null,
	doors: null,
}

let boot: BootInfo | null = null
let ctx: AppContext = { app: '' }
let root: HTMLElement | null = null
let input: HTMLInputElement | null = null
let list: HTMLElement | null = null
let preview: HTMLElement | null = null
let prefixLabel: HTMLElement | null = null
let registered: RegisterableCommand[] = []
let macros: Macro[] = []
let searchTimer: number | null = null
let lastFocused: HTMLElement | null = null
let eventsAdded = false

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function ensureBoot(): Promise<BootInfo> {
	if (boot) return boot
	restoreTimers()
	const { getBoot } = await import('./api')
	boot = await getBoot()
	const stored = boot.settings?.personal?.macros
	macros = Array.isArray(stored) ? sanitizeMacros(stored) : loadLocalMacros()
	return boot
}

function build(): void {
	if (root) return
	root = document.createElement('div')
	root.id = 'kommando-root'
	root.className = 'kommando'
	root.hidden = true
	root.innerHTML = `
		<div class="kommando__backdrop" data-close></div>
		<div class="kommando__dialog" role="dialog" aria-modal="true" aria-labelledby="kommando-title">
			<div class="kommando__aura" aria-hidden="true"></div>
			<h2 id="kommando-title" class="kommando__sr-only">${escapeHtml(t('kommando', 'Command palette'))}</h2>
			<div class="kommando__search">
				<span class="kommando__prefix" id="kommando-prefix" aria-hidden="true">⌘</span>
				<input id="kommando-input" class="kommando__input" type="text" role="combobox"
					aria-autocomplete="list" aria-controls="kommando-listbox" aria-expanded="true"
					aria-activedescendant="" autocomplete="off" autocorrect="off" spellcheck="false"
					placeholder="${escapeHtml(t('kommando', 'Search or type a command…'))}">
				<kbd class="kommando__esc">esc</kbd>
			</div>
			<div class="kommando__orbit" id="kommando-orbit"></div>
			<div class="kommando__unpack" id="kommando-unpack"></div>
			<div class="kommando__tidy" id="kommando-tidy"></div>
			<div class="kommando__fit" id="kommando-fit"></div>
			<div class="kommando__doors" id="kommando-doors"></div>
			<div class="kommando__body">
				<div class="kommando__list" id="kommando-listbox" role="listbox" aria-label="${escapeHtml(t('kommando', 'Results'))}"></div>
				<aside class="kommando__preview" id="kommando-preview"></aside>
			</div>
			<footer class="kommando__footer">
				<span><kbd>↑</kbd><kbd>↓</kbd> ${escapeHtml(t('kommando', 'move'))}</span>
				<span><kbd>↵</kbd> ${escapeHtml(t('kommando', 'run'))}</span>
				<span><kbd>esc</kbd> ${escapeHtml(t('kommando', 'close'))}</span>
				<span class="kommando__prefix-hint">${escapeHtml(t('kommando', 'Prefixes'))}: <kbd>&gt;</kbd> <kbd>@</kbd> <kbd>#</kbd> <kbd>/</kbd> <kbd>=</kbd> <kbd>!</kbd></span>
			</footer>
		</div>`
	document.body.appendChild(root)
	input = root.querySelector<HTMLInputElement>('#kommando-input')
	list = root.querySelector<HTMLElement>('#kommando-listbox')
	preview = root.querySelector<HTMLElement>('#kommando-preview')
	prefixLabel = root.querySelector<HTMLElement>('#kommando-prefix')

	root.querySelector('[data-close]')?.addEventListener('click', () => close())
	input?.addEventListener('input', () => {
		state.query = input?.value ?? ''
		onQueryChanged()
	})
	input?.addEventListener('keydown', onKeydown)
	// A pasted block of several lines is a text to unpack, not a search term.
	input?.addEventListener('paste', (event) => {
		const text = event.clipboardData?.getData('text/plain') ?? ''
		if (state.form || state.confirm || state.editor || state.orbit || input?.value.trim()) return
		if (text.trim().length < 40 || text.split('\n').filter((line) => line.trim()).length < 2) return
		event.preventDefault()
		void openUnpack(text)
	})
	list?.addEventListener('keydown', (event) => {
		if (state.editor && event.key === 'Escape') {
			event.preventDefault()
			event.stopPropagation()
			closeEditorStep()
		} else if (event.key === 'Escape' && (state.form || state.confirm)) {
			// The focus is on a field or button of the form, not in the search box.
			// Stop here: redrawing removes the field, and the page would see Escape again.
			event.stopPropagation()
			onKeydown(event)
			input?.focus()
		}
	})
	document.addEventListener('keydown', onGlobalKeydown)
	root.addEventListener('keydown', onTrapTab)
	root.addEventListener('click', onListClick)
	root.addEventListener('mousemove', onHover)
}

/* ------------------------------------------------------------------ */
/* Open / close                                                        */
/* ------------------------------------------------------------------ */

async function open(): Promise<void> {
	if (state.open) return
	build()
	lastFocused = document.activeElement as HTMLElement | null
	state.open = true
	state.query = ''
	state.form = null
	state.confirm = null
	state.editor = null
	endOrbit()
	endUnpack()
	endTidy()
	endFit()
	endDoors()
	state.selected = 0
	state.items = []
	if (input) input.value = ''
	if (root) {
		root.hidden = false
		requestAnimationFrame(() => root?.classList.add('is-open'))
	}
	document.body.classList.add('kommando-open')
	ctx = detectContext()
	if (prefixLabel) prefixLabel.textContent = isMac() ? '⌘' : '⌘'
	renderList([{ id: 'kommando:loading', group: 'action', title: t('kommando', 'Loading…'), icon: '⏳' }])
	renderPreview([])
	input?.focus()
	try {
		const info = await ensureBoot()
		state.items = quickItems(info, ctx)
		state.filtered = state.items
		// The user may have typed while the boot context was loading: never
		// clobber that query with the empty-state list.
		if (state.query.trim()) {
			void runSearch(state.query)
		} else {
			render()
		}
		void addEventsLater()
		void addPhpLater()
	} catch (error) {
		renderList([
			{
				id: 'kommando:error',
				group: 'action',
				title: t('kommando', 'Kommando is not available'),
				subtitle: String(error),
				icon: '⚠️',
			},
		])
	}
}

function close(): void {
	if (!state.open) return
	state.open = false
	root?.classList.remove('is-open')
	window.setTimeout(() => {
		if (state.open) return
		if (root) root.hidden = true
		endOrbit()
		endUnpack()
		endTidy()
		endFit()
		endDoors()
	}, 160)
	document.body.classList.remove('kommando-open')
	lastFocused?.focus?.()
	lastFocused = null
}

function isMac(): boolean {
	return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

async function addEventsLater(): Promise<void> {
	if (eventsAdded || !boot?.apps.calendar) return
	eventsAdded = true
	try {
		const items = await eventItems(boot)
		if (!state.open || state.query !== '' || state.form || state.orbit || state.unpack || state.tidy || state.fit || state.doors || state.doors) return
		state.items = [...state.items, ...items.slice(0, 6)]
		state.filtered = state.items
		render(false)
	} catch {
		/* ignore */
	}
}

let phpLoaded = false

async function addPhpLater(): Promise<void> {
	if (phpLoaded) return
	phpLoaded = true
	try {
		const items = await phpCommandItems()
		if (!items.length) return
		registered.push(
			...items.map((item) => ({
				id: item.id,
				title: item.title,
				description: item.subtitle,
				icon: item.icon,
				group: 'app',
			})),
		)
		if (state.open && !state.form && !state.orbit && !state.unpack && !state.tidy && !state.fit && !state.doors && state.query === '') {
			state.items = [...catalogItems(boot as BootInfo), ...appItems(boot as BootInfo), ...items]
			state.filtered = state.items
			render(false)
		}
	} catch {
		/* ignore */
	}
}

/* ------------------------------------------------------------------ */
/* Query handling                                                      */
/* ------------------------------------------------------------------ */

function onQueryChanged(): void {
	const query = state.query
	if (state.orbit && !state.form && !state.confirm) {
		state.orbit.view.filter(query)
		return
	}
	endOrbit()
	state.form = null
	state.confirm = null
	state.editor = null
	state.selected = 0
	if (prefixLabel) prefixLabel.textContent = prefixFor(query)
	if (query.trim() === '') {
		state.items = quickItems(boot as BootInfo, ctx)
		state.filtered = state.items
		render()
		return
	}
	if (searchTimer !== null) window.clearTimeout(searchTimer)
	// Render the synchronous results immediately so the list never shows
	// stale entries while the user is typing; the network search follows.
	if (boot) {
		const instant = instantItems(query, boot)
		if (instant.length) {
			state.items = instant.slice(0, MAX_ITEMS)
			state.filtered = state.items
			state.loading = false
			render()
		} else {
			state.loading = true
			state.filtered = []
			render()
		}
	} else {
		state.loading = true
		state.filtered = []
		render()
	}
	searchTimer = window.setTimeout(() => {
		void runSearch(query)
	}, query.startsWith('>') || query.startsWith('=') ? 30 : 140)
}

/** Synchronous results: natural language, local matches, utilities. */
function instantItems(q: string, info: BootInfo): Item[] {
	const natural = naturalLanguageItems(q, info, ctx)
	const hasShare = natural.some((i) => i.id === 'action:share')
	const local = localMatches(q, info, ctx).filter((i) => !(hasShare && i.id === 'action:share'))
	const utils = utilityItems(q)
	const own = macroItems(q)
	return groupItems(dedupe([...own, ...natural, ...local, ...utils]), own[0]?.group ?? natural[0]?.group)
}

async function runSearch(query: string): Promise<void> {
	if (!boot) return
	const q = query.trim()
	let items: Item[] = []
	try {
		if (q.startsWith('@')) {
			items = await peopleItems(q.slice(1))
		} else if (q.startsWith('#')) {
			if (boot.apps.spreed) items = await talkRoomItems(q.slice(1))
		} else if (q.startsWith('/')) {
			const term = q.slice(1)
			items = (await liveItems(term, boot, ctx)).filter((i) => i.group === 'file' || i.group === 'note')
			if (!items.length) items = await noteSearchItems(term)
		} else if (q.startsWith('=')) {
			items = utilityItems(q)
		} else if (q.startsWith('!')) {
			items = await aiItems(q.slice(1))
		} else if (q.startsWith('>')) {
			items = groupItems([...macroItems(q), ...localMatches(q, boot, ctx)])
		} else {
			const instant = instantItems(q, boot)
			// Show the local, instant results first: the unified search can take
			// a few hundred milliseconds and the palette must never feel stuck.
			if (instant.length && state.query === query) {
				state.items = instant.slice(0, MAX_ITEMS)
				state.filtered = state.items
				state.loading = false
				state.selected = 0
				render()
			}
			const about = parseAbout(q)
			const [live, people] = await Promise.all([
				liveItems(q, boot, ctx),
				about ? aboutItems(about, boot, ctx) : q.length >= 2 && q.length <= 60 ? peopleItems(q, 4) : [],
			])
			items = about
				? groupItems(dedupe([...people, ...instant, ...live]), people.length ? 'person' : instant[0]?.group)
				: groupItems(dedupe([...instant, ...mergePeople(people, live)]), instant[0]?.group)
		}
	} catch {
		items = []
	}
	if (state.orbit || state.unpack || state.tidy || state.fit || state.doors || (state.query !== query && state.query.trim() !== q)) return
	state.items = items.slice(0, MAX_ITEMS)
	state.filtered = state.items
	state.loading = false
	state.selected = 0
	render()
}

async function aiItems(text: string): Promise<Item[]> {
	if (!boot?.settings.ai) return []
	const prompt = text.trim()
	if (prompt.length < 3) return []
	const { aiParse } = await import('./api')
	const commands = catalogItems(boot).map((c) => ({ id: c.id, title: c.title, description: c.subtitle ?? '' }))
	const result = await aiParse(prompt, commands)
	if (!result.ok || !result.parsed) {
		return [
			{
				id: 'ai:none',
				group: 'ai',
				title: t('kommando', 'AI could not find a command'),
				subtitle: result.error ? String(result.error) : t('kommando', 'Try rephrasing, or press Enter to search normally'),
				icon: '✨',
			},
		]
	}
	const parsed = result.parsed
	const item = parsed.command ? await itemFromAction(parsed.command, parsed.params ?? {}, boot, ctx) : null
	if (!item) return []
	return [
		{
			...item,
			id: 'ai:' + item.id,
			group: 'ai',
			subtitle: parsed.summary || item.subtitle,
			badge: 'AI',
			weight: 200,
		},
	]
}

function dedupe(items: Item[]): Item[] {
	const seen = new Set<string>()
	const out: Item[] = []
	for (const item of items) {
		const key = item.id + '|' + item.title
		if (seen.has(key)) continue
		seen.add(key)
		out.push(item)
	}
	return out
}

function prefixFor(query: string): string {
	if (query.startsWith('>')) return '>'
	if (query.startsWith('@')) return '@'
	if (query.startsWith('#')) return '#'
	if (query.startsWith('/')) return '/'
	if (query.startsWith('=')) return '='
	if (query.startsWith('!')) return '!'
	return isMac() ? '⌘' : '⌘'
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render(scroll = true): void {
	if (state.unpack || state.tidy || state.fit || state.doors || state.doors) return
	// A command started from Orbit uses the normal form and confirmation; afterwards Orbit is back.
	const orbit = state.orbit !== null && !state.editor && !state.form && !state.confirm
	if (root && orbit !== root.classList.contains('is-orbit')) {
		root.classList.toggle('is-orbit', orbit)
		if (orbit) {
			state.orbit?.view.refresh()
			input?.focus()
		}
	}
	if (state.editor) {
		renderEditor()
		return
	}
	if (state.form) {
		renderForm()
		return
	}
	if (state.confirm) {
		renderConfirm()
		return
	}
	if (state.orbit) return
	if (!state.filtered.length) {
		renderList(
			state.loading
				? [{ id: 'kommando:loading', group: 'action', title: t('kommando', 'Searching…'), icon: '⏳' }]
				: [
						{
							id: 'kommando:empty',
							group: 'action',
							title: t('kommando', 'No results'),
							subtitle: t('kommando', 'Try a prefix: > commands, @ people, # Talk, / files, = calculator, ! AI'),
							icon: '🔎',
						},
					],
		)
		renderPreview([])
		return
	}
	renderList(state.filtered)
	updateSelection(state.selected, scroll)
	void renderPreviewFor(state.filtered[state.selected])
	if (root && input && !root.contains(document.activeElement)) {
		input.focus({ preventScroll: true })
	}
}

function renderList(items: Item[], query = state.query): void {
	if (!list) return
	const cleaned = query.replace(/^[>@#/!=]/, '').trim()
	let html = ''
	let lastGroup = ''
	items.forEach((item, index) => {
		if (item.group !== lastGroup) {
			html += `<div class="kommando__group" data-group="${item.group}" role="presentation">${escapeHtml(groupTitle(item.group))}</div>`
			lastGroup = item.group
		}
		const selected = index === state.selected
		html += `<div class="kommando__item${selected ? ' is-selected' : ''}" role="option"
			id="kommando-item-${index}" data-index="${index}" aria-selected="${selected ? 'true' : 'false'}" data-group="${item.group}"
			${selected ? '' : 'tabindex="-1"'}>
			<span class="kommando__icon" aria-hidden="true">${iconHtml(item)}</span>
			<span class="kommando__text">
				<span class="kommando__title">${cleaned && item.group !== 'ai' ? highlightTitle(item, cleaned) : escapeHtml(item.title)}</span>
				${item.subtitle ? `<span class="kommando__subtitle">${escapeHtml(item.subtitle)}</span>` : ''}
			</span>
			${item.badge ? `<span class="kommando__badge">${escapeHtml(item.badge)}</span>` : ''}
			${item.confirm ? '<span class="kommando__danger" title="Asks for confirmation">↵</span>' : ''}
		</div>`
	})
	list.innerHTML = html
}

function iconHtml(item: { icon?: string; group: string }): string {
	return iconSvg(item.group, item.icon) ?? escapeHtml(item.icon ?? '•')
}

function groupTitle(group: string): string {
	const key = GROUP_TITLES[group] ?? 'Actions'
	return t('kommando', key)
}

function onHover(event: MouseEvent): void {
	const target = (event.target as HTMLElement).closest<HTMLElement>('.kommando__item')
	if (!target) return
	const index = Number(target.dataset.index)
	if (Number.isNaN(index) || index === state.selected) return
	updateSelection(index, false)
	void renderPreviewFor(state.filtered[index])
}

function onListClick(event: MouseEvent): void {
	const target = (event.target as HTMLElement).closest<HTMLElement>('.kommando__item')
	if (target && target.dataset.index) {
		const index = Number(target.dataset.index)
		updateSelection(index, false)
		void activate()
		return
	}
	const action = (event.target as HTMLElement).closest<HTMLElement>('[data-action]')
	if (action?.dataset.action?.startsWith('macro-')) {
		void onMacroAction(action)
		return
	}
	if (action?.dataset.action === 'run') void runConfirm()
	if (action?.dataset.action === 'cancel') cancelConfirm()
	if (action?.dataset.action === 'back') {
		state.form = null
		state.confirm = null
		render()
		input?.focus()
	}
	if (action?.dataset.action === 'undo') {
		void doUndo(action.dataset.value ?? '')
	}
	if (action?.dataset.action === 'fill') {
		const field = action.dataset.field ?? ''
		const value = action.dataset.value ?? ''
		const fieldInput = document.getElementById('kommando-field-' + field) as HTMLInputElement | null
		if (fieldInput) {
			fieldInput.value = value
			state.form!.values[field] = value
			fieldInput.focus()
		}
	}
}

function updateSelection(index: number, scroll: boolean): void {
	if (!list) return
	const previous = list.querySelector('.kommando__item.is-selected')
	previous?.classList.remove('is-selected')
	previous?.setAttribute('aria-selected', 'false')
	state.selected = index
	const node = list.querySelector<HTMLElement>(`#kommando-item-${index}`)
	if (node) {
		node.classList.add('is-selected')
		node.setAttribute('aria-selected', 'true')
		input?.setAttribute('aria-activedescendant', node.id)
		if (scroll) node.scrollIntoView({ block: 'nearest' })
	}
}

/* ------------------------------------------------------------------ */
/* Preview                                                             */
/* ------------------------------------------------------------------ */

async function renderPreviewFor(item: Item | undefined): Promise<void> {
	if (!preview) return
	if (!item) {
		renderPreview([])
		return
	}
	const token = ++state.previewToken
	const lines: PreviewLine[] = typeof item.preview === 'function' ? await item.preview() : item.preview ?? []
	if (token !== state.previewToken) return
	renderPreview(lines, item)
}

function renderPreview(lines: PreviewLine[], item?: Item): void {
	if (!preview) return
	if (!item || (!lines.length && !item.run && !item.href)) {
		preview.innerHTML = `<div class="kommando__preview-empty">
			<span class="kommando__preview-empty-mark" aria-hidden="true">⌘</span>
			<p>${escapeHtml(t('kommando', 'Select a result to see the details'))}</p>
		</div>`
		preview.classList.remove('has-content')
		preview.classList.add('is-empty')
		return
	}
	preview.classList.remove('is-empty')
	preview.classList.add('has-content')
	const title = escapeHtml(item.title)
	const rows = lines
		.map(
			(line) => `<div class="kommando__preview-row">
				<span class="kommando__preview-label">${escapeHtml(line.label ?? '')}</span>
				<span class="kommando__preview-value${line.tone === 'strong' ? ' is-strong' : ''}${line.tone === 'danger' ? ' is-danger' : ''}">${escapeHtml(line.value)}</span>
			</div>`,
		)
		.join('')
	const hint = item.orbit
		? `<div class="kommando__preview-note">${escapeHtml(t('kommando', 'Press Enter to open Orbit'))}</div>`
		: item.confirm
		? `<div class="kommando__preview-note">${escapeHtml(t('kommando', 'Press Enter, then Enter again to confirm'))}</div>`
		: item.params?.length
			? `<div class="kommando__preview-note">${escapeHtml(t('kommando', 'Press Enter to configure'))}</div>`
			: `<div class="kommando__preview-note">${escapeHtml(t('kommando', 'Press Enter to run'))}</div>`
	preview.innerHTML = `
		<div class="kommando__preview-head">
			<span class="kommando__preview-icon" data-group="${item.group}" aria-hidden="true">${iconHtml(item)}</span>
			<h3 class="kommando__preview-title">${title}</h3>
			${item.badge ? `<span class="kommando__badge">${escapeHtml(item.badge)}</span>` : ''}
		</div>
		${rows}
		${hint}`
}

/* ------------------------------------------------------------------ */
/* Keyboard                                                            */
/* ------------------------------------------------------------------ */

/**
 * If focus drifted outside the palette (host apps like the first-run wizard
 * steal it), route the keys back to the palette so shortcuts keep working.
 */
function onGlobalKeydown(event: KeyboardEvent): void {
	if (!state.open) return
	const target = event.target as HTMLElement | null
	if (target?.closest('#kommando-root')) return
	if (state.unpack) {
		if (event.key === 'Escape') {
			event.preventDefault()
			leaveUnpack()
		}
		return
	}
	if (state.tidy) {
		if (event.key === 'Escape') {
			event.preventDefault()
			state.tidy.escape()
		}
		return
	}
	if (state.fit) {
		if (event.key === 'Escape') {
			event.preventDefault()
			state.fit.escape()
		}
		return
	}
	if (state.doors) {
		if (event.key === 'Escape') {
			event.preventDefault()
			state.doors.escape()
		}
		return
	}
	if (state.form) {
		if (event.key === 'Enter' || event.key === 'Escape') {
			event.preventDefault()
			onKeydown(event)
		}
		return
	}
	if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
		event.preventDefault()
		input?.focus({ preventScroll: true })
		onKeydown(event)
		return
	}
	if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
		input?.focus({ preventScroll: true })
	}
}

function onKeydown(event: KeyboardEvent): void {
	if (event.key === 'Escape') {
		event.preventDefault()
		if (state.editor) {
			closeEditorStep()
			return
		}
		if (state.form) {
			state.form = null
			render()
			return
		}
		if (state.confirm) {
			cancelConfirm()
			return
		}
		if (state.orbit) {
			state.orbit.view.key(event)
			return
		}
		close()
		return
	}
	if (state.editor) return
	if (state.orbit && !state.form && !state.confirm) {
		state.orbit.view.key(event)
		return
	}
	if (state.form) {
		if (event.key === 'Enter') {
			event.preventDefault()
			void submitForm()
		}
		return
	}
	if (state.confirm) {
		if (event.key === 'Enter') {
			event.preventDefault()
			void runConfirm()
		}
		return
	}
	if (event.key === 'ArrowDown' || (event.key === 'n' && event.ctrlKey)) {
		event.preventDefault()
		move(1)
		return
	}
	if (event.key === 'ArrowUp' || (event.key === 'p' && event.ctrlKey)) {
		event.preventDefault()
		move(-1)
		return
	}
	if (event.key === 'Tab') {
		event.preventDefault()
		move(event.shiftKey ? -1 : 1)
		return
	}
	if (event.key === 'Enter') {
		event.preventDefault()
		void activate()
	}
}

function onTrapTab(event: KeyboardEvent): void {
	if (event.key !== 'Tab' || !state.open) return
	const focusables = Array.from(
		root?.querySelectorAll<HTMLElement>('input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])') ?? [],
	).filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null)
	if (focusables.length === 0) return
	const first = focusables[0]
	const last = focusables[focusables.length - 1]
	if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault()
		first.focus()
	}
	if (event.shiftKey && document.activeElement === first) {
		event.preventDefault()
		last.focus()
	}
}

function move(delta: number): void {
	if (!state.filtered.length) return
	const next = (state.selected + delta + state.filtered.length) % state.filtered.length
	updateSelection(next, true)
	void renderPreviewFor(state.filtered[next])
}

/* ------------------------------------------------------------------ */
/* Activation                                                          */
/* ------------------------------------------------------------------ */

async function activate(): Promise<void> {
	const item = state.filtered[state.selected]
	if (!item) return
	if (item.id === 'action:macros') {
		openEditor()
		return
	}
	if (item.id === 'action:unpack') {
		await openUnpack(item.args?.text ?? unpackDraft)
		return
	}
	if (item.id === 'action:tidy' || item.id.startsWith('action:tidy:')) {
		await openTidy(item.args?.folder ?? '')
		return
	}
	if (item.id === 'action:doors') {
		await openDoors(item.args?.filter ?? '')
		return
	}
	if (item.id === 'action:fit') {
		await openFit()
		return
	}
	if (item.id === 'action:orbit' && input) {
		// Enter can be faster than the people search: keep the name, open the one match directly.
		const name = parseAbout(state.query) ?? ''
		if (name && boot) {
			const query = state.query
			const people = (await aboutItems(name, boot, ctx).catch(() => [])).filter((found) => found.orbit)
			if (!state.open || state.orbit || state.query !== query) return
			if (people.length === 1 && people[0].orbit) {
				await openOrbit(people[0].orbit)
				return
			}
		}
		input.value = '@' + name
		state.query = input.value
		onQueryChanged()
		return
	}
	if (item.orbit) {
		await openOrbit(item.orbit)
		return
	}
	await beginItem(item)
}

/** Form first, then build, then confirmation or run. */
async function beginItem(item: Item): Promise<void> {
	if (item.params && item.params.length > 0) {
		state.form = { item, values: { ...(item.args ?? {}) }, specs: item.params }
		render()
		return
	}
	if (item.build) {
		try {
			const built = await item.build(item.args ?? {})
			await startItem(built)
		} catch (error) {
			toast(String(error), true)
		}
		return
	}
	await startItem(item)
}

/** Local usage ranking. Commands started from Orbit name a person and are never written down. */
function note(id: string): void {
	if (!state.orbit) remember(id)
}

async function startItem(item: Item): Promise<void> {
	if (item.build) {
		try {
			item = await item.build(item.args ?? {})
		} catch (error) {
			toast(String(error), true)
			return
		}
	}
	if (item.params && item.params.length > 0) {
		state.form = { item, values: { ...(item.args ?? {}) }, specs: item.params }
		render()
		return
	}
	if (item.href && !item.run) {
		note(item.id)
		window.location.href = item.href
		if (!item.newTab) close()
		return
	}
	if (item.confirm) {
		state.confirm = item
		render()
		return
	}
	if (item.run) {
		await execute(item)
		return
	}
	if (item.href) {
		note(item.id)
		window.location.href = item.href
	}
}

async function execute(item: Item): Promise<void> {
	try {
		const result = await item.run?.({ ...(item.args ?? {}) })
		note(item.id)
		close()
		if (result) {
			toast(result.message, false, result.undo)
			if (result.href && result.href !== window.location.href) {
				window.setTimeout(() => {
					window.location.href = (result as { href: string }).href
				}, 900)
			}
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		toast(t('kommando', 'Could not run the command') + ': ' + message, true)
		if (state.open) render()
	}
}

/* ------------------------------------------------------------------ */
/* Orbit                                                               */
/* ------------------------------------------------------------------ */

let orbitBundle: Promise<void> | null = null

/** Loads the Orbit script and its styles the first time they are needed. */
function loadOrbit(): Promise<void> {
	orbitBundle ??= loadExtra('orbit').catch((error) => {
		orbitBundle = null
		throw error
	})
	return orbitBundle
}

/** One of the on-demand bundles: its script and its style sheet. */
function loadExtra(name: 'orbit' | 'unpack' | 'tidy' | 'fit' | 'doors'): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const self = (document.getElementById('kommando-palette-script') as HTMLScriptElement | null)?.src ?? ''
		const base = self ? self.replace(/kommando-palette\.js.*$/, '') : generateUrl('/apps/kommando/js/')
		const version = self.match(/\?.*$/)?.[0] ?? ''
		const style = document.createElement('link')
		style.rel = 'stylesheet'
		style.href = base + '../css/kommando-' + name + '.css' + version
		const script = document.createElement('script')
		script.src = base + 'kommando-' + name + '.js' + version
		script.async = true
		const nonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content
		if (nonce) script.setAttribute('nonce', nonce)
		const styled = new Promise<void>((done) => {
			style.addEventListener('load', () => done())
			style.addEventListener('error', () => done())
		})
		script.addEventListener('load', () => void styled.then(resolve))
		script.addEventListener('error', () => reject(new Error(name + ' script failed')))
		document.head.append(style, script)
	})
}

async function openOrbit(person: OrbitPerson): Promise<void> {
	const mount = root?.querySelector<HTMLElement>('#kommando-orbit')
	if (!mount || !input || !boot) return
	const back = state.query
	try {
		await loadOrbit()
	} catch {
		toast(t('kommando', 'Orbit could not be loaded'), true)
		return
	}
	const create = window.__kommandoOrbit
	if (!create || !state.open || state.query !== back) return
	const info = boot
	const plain = { escape: false, sanitize: false } as { escape?: boolean }
	const text = (key: string, vars: Record<string, string | number> = {}) => t('kommando', key, vars, undefined, plain)
	input.value = ''
	state.query = ''
	input.placeholder = text('Filter what connects you and {name}…', { name: person.label })
	// Visible before it is built, so the first drawing already knows its size.
	root?.classList.add('is-orbit')
	const view = create({
		person,
		boot: info,
		mount,
		input,
		locale: getLanguage().replace(/_/g, '-'),
		t: text,
		icon: (name) => groupSvg(name) ?? '',
		url: (path) => generateUrl(path),
		ocs: (path, params) => ocs(path, params),
		api: (path, params) => appApi(path, params),
		get: (path) => getJson(path),
		act: (action, context) => void beginItem(orbitActionItem(action, context, info)),
		navigate: (href) => {
			window.location.href = href
			close()
		},
		leave: () => {
			endOrbit()
			state.query = back
			if (input) input.value = back
			render()
			input?.focus()
		},
	})
	state.orbit = { view, back }
}

function endOrbit(): void {
	if (!state.orbit) return
	state.orbit.view.destroy()
	state.orbit = null
	root?.classList.remove('is-orbit')
	input?.setAttribute('aria-controls', 'kommando-listbox')
	if (input) input.placeholder = t('kommando', 'Search or type a command…')
}

/* ------------------------------------------------------------------ */
/* Unpack                                                              */
/* ------------------------------------------------------------------ */

let unpackBundle: Promise<void> | null = null
/** The last pasted text, kept only while this page is open. */
let unpackDraft = ''

async function openUnpack(text: string): Promise<void> {
	const mount = root?.querySelector<HTMLElement>('#kommando-unpack')
	if (!mount || !input || !boot || state.unpack) return
	const back = state.query
	try {
		unpackBundle ??= loadExtra('unpack').catch((error) => {
			unpackBundle = null
			throw error
		})
		await unpackBundle
	} catch {
		toast(t('kommando', 'Unpack could not be loaded'), true)
		return
	}
	const create = window.__kommandoUnpack
	if (!create || !state.open || state.unpack || state.query !== back) return
	if (searchTimer !== null) window.clearTimeout(searchTimer)
	const plain = { escape: false, sanitize: false } as { escape?: boolean }
	root?.classList.add('is-unpack')
	state.unpack = create({
		mount,
		text,
		boot,
		locale: getLanguage().replace(/_/g, '-'),
		t: (key, vars = {}) => t('kommando', key, vars, undefined, plain),
		icon: (name) => groupSvg(name) ?? '',
		url: (path) => generateUrl(path),
		targets: writeTargets,
		saveNote: async (title, content) => {
			if (boot?.apps.notes) {
				const note = await createNote(title, content)
				return { href: generateUrl('/apps/notes/note/' + note.id), undo: () => deleteNote(note.id) }
			}
			// The time of day keeps an older file with the same title untouched.
			const name = title.replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Note'
			const path = `/${name} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.md`
			await createTextFile(path, content)
			return { href: generateUrl('/apps/files/'), undo: () => deleteFile(path) }
		},
		api: (path, params) => appApi(path, params),
		people: (term) => autocomplete(term, 5),
		keep: (value) => {
			unpackDraft = value
		},
		leave: leaveUnpack,
		close,
	})
	state.unpack.focus()
}

function endUnpack(): void {
	if (!state.unpack) return
	state.unpack.destroy()
	state.unpack = null
	root?.classList.remove('is-unpack')
}

function leaveUnpack(): void {
	endUnpack()
	state.query = ''
	if (input) input.value = ''
	onQueryChanged()
	input?.focus()
}

/* ------------------------------------------------------------------ */
/* Tidy                                                                */
/* ------------------------------------------------------------------ */

let tidyBundle: Promise<void> | null = null

async function openTidy(folder: string): Promise<void> {
	const mount = root?.querySelector<HTMLElement>('#kommando-tidy')
	if (!mount || !input || state.tidy) return
	const back = state.query
	try {
		tidyBundle ??= loadExtra('tidy').catch((error) => {
			tidyBundle = null
			throw error
		})
		await tidyBundle
	} catch {
		toast(t('kommando', 'Tidy up could not be loaded'), true)
		return
	}
	const create = window.__kommandoTidy
	if (!create || !state.open || state.tidy || state.query !== back) return
	if (searchTimer !== null) window.clearTimeout(searchTimer)
	const plain = { escape: false, sanitize: false } as { escape?: boolean }
	root?.classList.add('is-tidy')
	state.tidy = create({
		mount,
		folder,
		uid: getUid(),
		locale: getLanguage().replace(/_/g, '-'),
		t: (key, vars = {}) => t('kommando', key, vars, undefined, plain),
		icon: (name) => groupSvg(name) ?? '',
		url: (path) => generateUrl(path),
		dav,
		davUrl,
		leave: leaveTidy,
		close,
	})
	state.tidy.focus()
}

function endTidy(): void {
	if (!state.tidy) return
	state.tidy.destroy()
	state.tidy = null
	root?.classList.remove('is-tidy')
}

function leaveTidy(): void {
	endTidy()
	state.query = ''
	if (input) input.value = ''
	onQueryChanged()
	input?.focus()
}

/* ------------------------------------------------------------------ */
/* Open doors                                                          */
/* ------------------------------------------------------------------ */

let doorsBundle: Promise<void> | null = null

async function openDoors(filter: string): Promise<void> {
	const mount = root?.querySelector<HTMLElement>('#kommando-doors')
	if (!mount || !input || state.doors) return
	const back = state.query
	try {
		doorsBundle ??= loadExtra('doors').catch((error) => {
			doorsBundle = null
			throw error
		})
		await doorsBundle
	} catch {
		toast(t('kommando', 'Open doors could not be loaded'), true)
		return
	}
	const create = window.__kommandoDoors
	if (!create || !state.open || state.doors || state.query !== back) return
	if (searchTimer !== null) window.clearTimeout(searchTimer)
	const plain = { escape: false, sanitize: false } as { escape?: boolean }
	root?.classList.add('is-doors')
	state.doors = create({
		mount,
		filter,
		locale: getLanguage().replace(/_/g, '-'),
		t: (key, vars = {}) => t('kommando', key, vars, undefined, plain),
		icon: (name) => groupSvg(name) ?? '',
		url: (path) => generateUrl(path),
		ocs: (path, method = 'GET', data) => ocs(path, {}, method, data),
		leave: leaveDoors,
	})
	state.doors.focus()
}

function endDoors(): void {
	if (!state.doors) return
	state.doors.destroy()
	state.doors = null
	root?.classList.remove('is-doors')
}

function leaveDoors(): void {
	endDoors()
	state.query = ''
	if (input) input.value = ''
	onQueryChanged()
	input?.focus()
}

/* ------------------------------------------------------------------ */
/* Fit                                                                 */
/* ------------------------------------------------------------------ */

let fitBundle: Promise<void> | null = null

async function openFit(): Promise<void> {
	const mount = root?.querySelector<HTMLElement>('#kommando-fit')
	if (!mount || !input || !boot || state.fit) return
	const back = state.query
	try {
		fitBundle ??= loadExtra('fit').catch((error) => {
			fitBundle = null
			throw error
		})
		await fitBundle
	} catch {
		toast(t('kommando', 'Fit could not be loaded'), true)
		return
	}
	const create = window.__kommandoFit
	if (!create || !state.open || state.fit || state.query !== back) return
	if (searchTimer !== null) window.clearTimeout(searchTimer)
	const plain = { escape: false, sanitize: false } as { escape?: boolean }
	root?.classList.add('is-fit')
	state.fit = create({
		mount,
		uid: getUid(),
		email: boot.user.email ?? '',
		tasksApp: !!boot.apps.tasks,
		locale: getLanguage().replace(/_/g, '-'),
		t: (key, vars = {}) => t('kommando', key, vars, undefined, plain),
		icon: (name) => groupSvg(name) ?? '',
		url: (path) => generateUrl(path),
		dav: davRoot,
		leave: leaveFit,
	})
	state.fit.focus()
}

function endFit(): void {
	if (!state.fit) return
	state.fit.destroy()
	state.fit = null
	root?.classList.remove('is-fit')
}

function leaveFit(): void {
	endFit()
	state.query = ''
	if (input) input.value = ''
	onQueryChanged()
	input?.focus()
}

/* ------------------------------------------------------------------ */
/* Confirmation                                                        */
/* ------------------------------------------------------------------ */

function renderConfirm(): void {
	const item = state.confirm
	if (!item || !list) return
	const lines: PreviewLine[] =
		typeof item.preview === 'function' ? [] : (item.preview as PreviewLine[] | undefined) ?? []
	const rows = lines
		.map(
			(line) => `<div class="kommando__preview-row">
				<span class="kommando__preview-label">${escapeHtml(line.label ?? '')}</span>
				<span class="kommando__preview-value${line.tone === 'strong' ? ' is-strong' : ''}${line.tone === 'danger' ? ' is-danger' : ''}">${escapeHtml(line.value)}</span>
			</div>`,
		)
		.join('')
	list.innerHTML = `
		<div class="kommando__confirm">
			<div class="kommando__confirm-head">
				<span class="kommando__preview-icon" data-group="${item.group}" aria-hidden="true">${iconHtml(item)}</span>
				<h3>${escapeHtml(item.title)}</h3>
			</div>
			${rows}
			<div class="kommando__confirm-actions">
				<button type="button" class="kommando__btn kommando__btn--primary" data-action="run">
					${escapeHtml(item.confirmLabel ?? t('kommando', 'Confirm and run'))}
				</button>
				<button type="button" class="kommando__btn" data-action="cancel">${escapeHtml(t('kommando', 'Cancel'))}</button>
			</div>
		</div>`
	const focused = list.querySelector<HTMLElement>('[data-action="run"]')
	focused?.focus()
	list.scrollTop = 0
	renderPreview(
		[
			{ label: t('kommando', 'Command'), value: item.title, tone: 'strong' },
			{ label: t('kommando', 'Needs confirmation'), value: t('kommando', 'Enter runs it, Esc cancels') },
		],
		item,
	)
}

function cancelConfirm(): void {
	state.confirm = null
	render()
	input?.focus()
}

async function runConfirm(): Promise<void> {
	const item = state.confirm
	if (!item) return
	state.confirm = null
	await execute(item)
}

/* ------------------------------------------------------------------ */
/* Forms (step parameters)                                             */
/* ------------------------------------------------------------------ */

function renderForm(): void {
	const form = state.form
	if (!form || !list) return
	const fields = form.specs
		.map((spec) => {
			const value = form.values[spec.key] ?? ''
			const id = 'kommando-field-' + spec.key
			if (spec.type === 'choice') {
				const choices = spec.choices ?? []
				const options = choices
					.map((choice) => `<option value="${escapeHtml(choice.value)}" ${choice.value === value ? 'selected' : ''}>${escapeHtml(choice.label)}</option>`)
					.join('')
				return `<label class="kommando__field" for="${id}">
					<span class="kommando__field-label">${escapeHtml(spec.label)}</span>
					<select id="${id}" class="kommando__control" data-field="${escapeHtml(spec.key)}">${options}</select>
				</label>`
			}
			return `<label class="kommando__field" for="${id}">
				<span class="kommando__field-label">${escapeHtml(spec.label)}</span>
				<input id="${id}" class="kommando__control" type="text" data-field="${escapeHtml(spec.key)}"
					value="${escapeHtml(value)}" placeholder="${escapeHtml(spec.placeholder ?? '')}"
					autocomplete="off" ${spec.load ? 'data-load="1"' : ''}>
				<span class="kommando__suggestions" id="${id}-suggestions"></span>
			</label>`
		})
		.join('')
	void renderPreviewFor(form.item)
	list.innerHTML = `<form class="kommando__form" id="kommando-form">
		<h3 class="kommando__form-title">${escapeHtml(form.item.title)}</h3>
		${fields}
		<div class="kommando__confirm-actions">
			<button type="submit" class="kommando__btn kommando__btn--primary">${escapeHtml(t('kommando', 'Continue'))}</button>
			<button type="button" class="kommando__btn" data-action="back">${escapeHtml(t('kommando', 'Back'))}</button>
		</div>
	</form>`
	const element = list.querySelector<HTMLFormElement>('#kommando-form')
	element?.addEventListener('submit', (event) => {
		event.preventDefault()
		void submitForm()
	})
	element?.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) {
			event.preventDefault()
			void submitForm()
		}
	})
	element?.addEventListener('input', (event) => {
		const target = event.target as HTMLInputElement | HTMLSelectElement
		const key = target.dataset.field
		if (!key) return
		form.values[key] = target.value
		if ((target as HTMLInputElement).dataset.load) void loadSuggestions(target as HTMLInputElement, key)
	})
	element?.addEventListener('change', (event) => {
		const target = event.target as HTMLSelectElement
		const key = target.dataset.field
		if (!key) return
		form.values[key] = target.value
		void refreshDependentChoices(key)
	})
	const first = list.querySelector<HTMLElement>('input, select')
	first?.focus()
	renderPreview(
		[
			{ label: t('kommando', 'Step'), value: t('kommando', 'Fill the fields, then press Enter') },
			{ label: t('kommando', 'Escape'), value: t('kommando', 'Go back') },
		],
		form.item,
	)
	void loadInitialChoices()
}

async function loadInitialChoices(): Promise<void> {
	const form = state.form
	if (!form || !list) return
	for (const spec of form.specs) {
		if (spec.type === 'choice' && spec.load) {
			const select = list.querySelector<HTMLSelectElement>(`select[data-field="${spec.key}"]`)
			if (!select) continue
			const options = await spec.load(form.values)
			const current = form.values[spec.key] ?? options[0]?.value ?? ''
			select.innerHTML = options
				.map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === current ? 'selected' : ''}>${escapeHtml(option.label)}</option>`)
				.join('')
			form.values[spec.key] = current
		}
	}
}

async function refreshDependentChoices(changedKey: string): Promise<void> {
	const form = state.form
	if (!form || !list) return
	for (const spec of form.specs) {
		if (spec.type !== 'choice' || !spec.load || spec.key === changedKey) continue
		const select = list.querySelector<HTMLSelectElement>(`select[data-field="${spec.key}"]`)
		if (!select) continue
		const options = await spec.load(form.values)
		select.innerHTML = options
			.map((option, index) => `<option value="${escapeHtml(option.value)}" ${index === 0 ? 'selected' : ''}>${escapeHtml(option.label)}</option>`)
			.join('')
		form.values[spec.key] = options[0]?.value ?? ''
	}
}

let suggestionTimer: number | null = null

async function loadSuggestions(target: HTMLInputElement, key: string): Promise<void> {
	const form = state.form
	if (!form || !list) return
	const spec = form.specs.find((s) => s.key === key)
	if (!spec?.load) return
	if (suggestionTimer !== null) window.clearTimeout(suggestionTimer)
	suggestionTimer = window.setTimeout(async () => {
		const container = list?.querySelector<HTMLElement>(`#kommando-field-${key}-suggestions`)
		if (!container) return
		const values = { ...form.values, [key]: target.value }
		const options = (await spec.load!(values)).slice(0, 6)
		container.innerHTML = options
			.map(
				(option) =>
					`<button type="button" class="kommando__suggestion" data-action="fill" data-field="${escapeHtml(key)}" data-value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</button>`,
			)
			.join('')
	}, 220)
}

async function submitForm(): Promise<void> {
	const form = state.form
	if (!form) return
	state.form = null
	try {
		const built = form.item.build ? await form.item.build(form.values) : { ...form.item, args: form.values }
		await startItem(built)
	} catch (error) {
		// The form is still on screen: keep it usable instead of leaving a dead one.
		state.form = form
		toast(error instanceof Error ? error.message : String(error), true)
	}
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

let toastTimer: number | null = null

function toast(message: string, error = false, undo?: () => Promise<void>): void {
	document.querySelector('.kommando__toast')?.remove()
	const element = document.createElement('div')
	element.className = 'kommando__toast' + (error ? ' is-error' : '')
	element.setAttribute('role', 'status')
	element.innerHTML = `<span class="kommando__toast-text">${escapeHtml(message)}</span>`
	if (undo) {
		const button = document.createElement('button')
		button.type = 'button'
		button.className = 'kommando__toast-undo'
		button.textContent = t('kommando', 'Undo')
		const id = 'undo-' + Date.now()
		undoRegistry.set(id, undo)
		button.addEventListener('click', () => {
			element.remove()
			void doUndo(id)
		})
		element.appendChild(button)
	}
	document.body.appendChild(element)
	if (toastTimer !== null) window.clearTimeout(toastTimer)
	toastTimer = window.setTimeout(() => element.remove(), undo ? 8000 : 4500)
}

const undoRegistry = new Map<string, () => Promise<void>>()

async function doUndo(id: string): Promise<void> {
	const fn = undoRegistry.get(id)
	if (!fn) return
	undoRegistry.delete(id)
	try {
		await fn()
		toast(t('kommando', 'Undone'))
	} catch {
		toast(t('kommando', 'Could not undo'), true)
	}
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

function registerCommand(command: RegisterableCommand): void {
	if (!command?.id || !command?.title) return
	registered = [...registered.filter((c) => c.id !== command.id), command]
	if (boot && state.open) {
		state.items = [...state.items, registerableItem(command)]
		state.filtered = state.items
		render(false)
	}
}

function registerableItem(command: RegisterableCommand): Item {
	return {
		id: 'ext:' + command.id,
		group: (command.group as Item['group']) ?? 'app',
		title: command.title,
		subtitle: command.description,
		icon: command.icon ?? '🧩',
		keywords: command.keywords ?? [],
		confirm: command.confirm === true,
		params: command.params,
		preview: [
			{ label: t('kommando', 'Command'), value: command.title, tone: 'strong' },
			{ label: t('kommando', 'Registered by'), value: 'app' },
		],
		run: async (args) => {
			if (command.run) {
				const result = await command.run(args)
				return { message: result?.message ?? t('kommando', 'Command executed') }
			}
			if (command.endpoint) {
				const { default: axios } = await import('@nextcloud/axios')
				await axios.request({
					url: command.endpoint,
					method: (command.method as 'GET' | 'POST' | 'PUT' | 'DELETE') ?? 'POST',
					headers: { 'OCS-APIRequest': 'true' },
				})
				return { message: command.successMessage ?? t('kommando', 'Command executed') }
			}
			return { message: t('kommando', 'Nothing to run') }
		},
	}
}

function registerFromApps(): void {
	const api = window.OCA?.Kommando
	if (!api) return
	for (const command of registered) {
		// Commands registered before the palette loaded are already in the list.
		if (!command.id) continue
	}
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

function expose(): void {
	const api = {
		open: () => void open(),
		close,
		registerCommand,
		refresh: () => {
			boot = null
			close()
		},
	}
	window.OCA = window.OCA ?? {}
	window.OCA.Kommando = api
	registerFromApps()
}

expose()

// Accept commands registered before this bundle finished loading.
const pending = (window as unknown as { __kommandoPending?: RegisterableCommand[] }).__kommandoPending
if (Array.isArray(pending)) {
	for (const command of pending) registerCommand(command)
}


/* ------------------------------------------------------------------ */
/* Macros                                                              */
/* ------------------------------------------------------------------ */

function commandTitles(): Map<string, string> {
	const map = new Map<string, string>()
	if (boot) for (const entry of knownCommandEntries(boot, ctx, registered.map(registerableItem))) map.set(entry.id, entry.title)
	return map
}

function stepLabel(step: MacroStep, titles: Map<string, string>): string {
	const title = titles.get(step.command) ?? step.command
	const args = serializeMacroArgs(step.args)
	return args ? `${title} (${args})` : title
}

function macroItems(query: string): Item[] {
	if (!macros.length) return []
	return matchMacros(query, macros)
		.slice(0, 3)
		.map(({ macro, exact }) => macroItem(macro, exact))
}

function macroItem(macro: Macro, exact: boolean): Item {
	const titles = commandTitles()
	return {
		id: 'macro:' + macroAlias(macro.name),
		group: 'macro',
		title: macro.name,
		subtitle: macro.steps.map((step) => titles.get(step.command) ?? step.command).join(' → '),
		icon: '⛓',
		badge: t('kommando', 'Macro'),
		weight: exact ? 2000 : 1500,
		confirm: true,
		confirmLabel: t('kommando', 'Run {n} steps', { n: macro.steps.length }),
		preview: macro.steps.map((step, index) => ({
			label: t('kommando', 'Step {n}', { n: index + 1 }),
			value: stepLabel(step, titles),
			tone: isForbiddenCommand(step.command) ? ('danger' as const) : undefined,
		})),
		run: () => runMacro(macro),
	}
}

async function runMacro(macro: Macro): Promise<ActionResult> {
	const info = boot as BootInfo
	let extras: Item[] = registered.map(registerableItem)
	try {
		extras = [...extras, ...(await phpCommandItems())]
	} catch {
		/* PHP commands are optional */
	}
	const titles = commandTitles()
	let navigateTo: string | null = null
	let done = 0
	for (const [index, step] of macro.steps.entries()) {
		const label = `${t('kommando', 'Step {n}', { n: index + 1 })} – ${titles.get(step.command) ?? step.command}`
		if (isForbiddenCommand(step.command) || step.command.startsWith('macro:') || step.command === 'action:macros') {
			throw new Error(`${label}: ${t('kommando', 'this command cannot run inside a macro')}`)
		}
		let resolved: Item | null = null
		try {
			resolved = await resolveStepItem(step.command, step.args ?? {}, info, ctx, extras)
		} catch (error) {
			throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`)
		}
		if (!resolved) throw new Error(`${label}: ${t('kommando', 'unknown command')}`)
		const missing = (resolved.params ?? []).filter((spec) => spec.required !== false && !(resolved?.args?.[spec.key] ?? step.args?.[spec.key]))
		if (missing.length) {
			throw new Error(`${label}: ${t('kommando', 'missing argument')} ${missing.map((spec) => spec.key).join(', ')}`)
		}
		try {
			if (resolved.run) {
				await resolved.run({ ...(resolved.args ?? {}) })
			} else if (resolved.href) {
				navigateTo = resolved.href
			}
		} catch (error) {
			throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`)
		}
		remember(resolved.id)
		done += 1
	}
	return {
		message: t('kommando', 'Macro “{name}”: {n} steps done', { name: macro.name, n: done }),
		...(navigateTo ? { href: navigateTo } : {}),
	}
}

async function persistMacros(next: Macro[]): Promise<void> {
	const clean = sanitizeMacros(next)
	macros = clean
	saveLocalMacros(clean)
	if (boot?.settings?.personal) boot.settings.personal.macros = clean
	try {
		const { appApi } = await import('./api')
		await appApi('/api/settings/personal', {}, 'POST', { macros: clean })
	} catch {
		/* kept locally; older servers ignore the field */
	}
}

function openEditor(): void {
	state.form = null
	state.confirm = null
	state.editor = { mode: 'list', selected: 0, armedDelete: -1, editingAlias: null, draftName: '', draftEnabled: true, draftSteps: [], error: '' }
	if (input) input.value = ''
	state.query = ''
	render()
}

function closeEditorStep(): void {
	const editor = state.editor
	if (!editor) return
	if (editor.mode === 'form') {
		editor.mode = 'list'
		editor.error = ''
		render()
		return
	}
	state.editor = null
	state.items = quickItems(boot as BootInfo, ctx)
	state.filtered = state.items
	render()
	input?.focus()
}

function renderEditor(): void {
	const editor = state.editor
	if (!editor || !list) return
	const titles = commandTitles()
	renderPreview([
		{ label: t('kommando', 'Macros'), value: t('kommando', 'Type a word, run a sequence'), tone: 'strong' },
		{ label: t('kommando', 'Safety'), value: t('kommando', 'Admin commands are never allowed; every run asks for confirmation first') },
	])
	if (editor.mode === 'form') {
		const known = [...titles.entries()]
			.filter(([id]) => !isForbiddenCommand(id) && !id.startsWith('macro:') && id !== 'action:macros')
			.map(([id, title]) => `<option value="${escapeHtml(id)}">${escapeHtml(title)}</option>`)
			.join('')
		list.innerHTML = `<div class="kommando__form kommando__macro-form">
			<h3 class="kommando__form-title">${escapeHtml(editor.editingAlias ? t('kommando', 'Edit macro') : t('kommando', 'New macro'))}</h3>
			<label class="kommando__field"><span class="kommando__field-label">${escapeHtml(t('kommando', 'Name (the word you type)'))}</span>
				<input id="kommando-macro-name" class="kommando__control" type="text" maxlength="32" value="${escapeHtml(editor.draftName)}" placeholder="standup"></label>
			<label class="kommando__field"><span class="kommando__field-label">${escapeHtml(t('kommando', 'Steps: one command per line, e.g. action:status text=Focus time'))}</span>
				<textarea id="kommando-macro-steps" class="kommando__control kommando__macro-steps" rows="6" spellcheck="false">${escapeHtml(serializeStepsText({ name: '', steps: editor.draftSteps }))}</textarea></label>
			<label class="kommando__field"><span class="kommando__field-label">${escapeHtml(t('kommando', 'Add a command'))}</span>
				<select id="kommando-macro-pick" class="kommando__control"><option value="">—</option>${known}</select></label>
			<label class="kommando__check"><input id="kommando-macro-enabled" type="checkbox" ${editor.draftEnabled ? 'checked' : ''}> ${escapeHtml(t('kommando', 'Enabled'))}</label>
			${editor.error ? `<div class="kommando__macro-error" role="alert">${escapeHtml(editor.error)}</div>` : ''}
			<div class="kommando__confirm-actions">
				<button type="button" class="kommando__btn kommando__btn--primary" data-action="macro-save">${escapeHtml(t('kommando', 'Save'))}</button>
				<button type="button" class="kommando__btn" data-action="macro-back">${escapeHtml(t('kommando', 'Back'))}</button>
			</div></div>`
		const pick = list.querySelector<HTMLSelectElement>('#kommando-macro-pick')
		const area = list.querySelector<HTMLTextAreaElement>('#kommando-macro-steps')
		pick?.addEventListener('change', () => {
			if (!pick.value || !area) return
			area.value = (area.value.trim() ? area.value.replace(/\s*$/, '\n') : '') + pick.value
			pick.value = ''
			area.focus()
		})
		list.querySelector<HTMLInputElement>('#kommando-macro-name')?.focus()
		return
	}
	const rows = macros
		.map((macro, index) => {
			const armed = editor.armedDelete === index
			return `<div class="kommando__macro-row${isEnabled(macro) ? '' : ' is-off'}">
				<div class="kommando__macro-main"><b>${escapeHtml(macro.name)}</b>
					<span>${escapeHtml(macro.steps.map((step) => titles.get(step.command) ?? step.command).join(' → '))}</span></div>
				<div class="kommando__macro-btns">
					<button type="button" class="kommando__btn" data-action="macro-toggle" data-index="${index}">${escapeHtml(isEnabled(macro) ? t('kommando', 'On') : t('kommando', 'Off'))}</button>
					<button type="button" class="kommando__btn" data-action="macro-edit" data-index="${index}">${escapeHtml(t('kommando', 'Edit'))}</button>
					<button type="button" class="kommando__btn${armed ? ' kommando__btn--primary' : ''}" data-action="macro-delete" data-index="${index}">${escapeHtml(armed ? t('kommando', 'Really delete?') : t('kommando', 'Delete'))}</button>
				</div></div>`
		})
		.join('')
	const examples = availableExamples(macros, loadDismissedExamples())
		.map(
			(example) => `<div class="kommando__macro-row is-example"><div class="kommando__macro-main"><b>${escapeHtml(example.name)}</b>
				<span>${escapeHtml(example.steps.map((step) => titles.get(step.command) ?? step.command).join(' → '))}</span></div>
				<div class="kommando__macro-btns"><button type="button" class="kommando__btn" data-action="macro-adopt" data-name="${escapeHtml(example.name)}">${escapeHtml(t('kommando', 'Use as a template'))}</button></div></div>`,
		)
		.join('')
	list.innerHTML = `<div class="kommando__macros">
		<div class="kommando__confirm-head"><span class="kommando__preview-icon" data-group="macro" aria-hidden="true">${iconHtml({ group: 'macro', icon: '⛓' })}</span><h3>${escapeHtml(t('kommando', 'Macros'))}</h3></div>
		${rows || `<p class="kommando__macro-empty">${escapeHtml(t('kommando', 'No macros yet. A macro is a word that runs several commands in a row.'))}</p>`}
		${examples ? `<div class="kommando__macro-sub">${escapeHtml(t('kommando', 'Templates'))}</div>${examples}` : ''}
		<div class="kommando__confirm-actions">
			<button type="button" class="kommando__btn kommando__btn--primary" data-action="macro-new">${escapeHtml(t('kommando', 'New macro'))}</button>
			<button type="button" class="kommando__btn" data-action="macro-close">${escapeHtml(t('kommando', 'Close'))}</button>
		</div></div>`
	list.querySelector<HTMLElement>('[data-action="macro-new"]')?.focus()
}

async function onMacroAction(target: HTMLElement): Promise<void> {
	const editor = state.editor
	if (!editor) return
	const action = target.dataset.action
	const index = Number(target.dataset.index ?? -1)
	if (action === 'macro-close') {
		closeEditorStep()
		return
	}
	if (action === 'macro-back') {
		closeEditorStep()
		return
	}
	if (action === 'macro-new') {
		Object.assign(editor, { mode: 'form', editingAlias: null, draftName: '', draftEnabled: true, draftSteps: [], error: '' })
		render()
		return
	}
	if (action === 'macro-adopt') {
		const example = availableExamples(macros, loadDismissedExamples()).find((m) => m.name === target.dataset.name)
		if (!example) return
		Object.assign(editor, { mode: 'form', editingAlias: null, draftName: example.name, draftEnabled: true, draftSteps: example.steps.map((s) => ({ ...s })), error: '' })
		render()
		return
	}
	if (action === 'macro-edit' && macros[index]) {
		const macro = macros[index]
		Object.assign(editor, { mode: 'form', editingAlias: macroAlias(macro.name), draftName: macro.name, draftEnabled: isEnabled(macro), draftSteps: macro.steps.map((s) => ({ ...s })), error: '' })
		render()
		return
	}
	if (action === 'macro-toggle' && macros[index]) {
		await persistMacros(macros.map((m, i) => (i === index ? { ...m, enabled: !isEnabled(m) } : m)))
		render()
		return
	}
	if (action === 'macro-delete' && macros[index]) {
		if (editor.armedDelete !== index) {
			editor.armedDelete = index
			render()
			return
		}
		editor.armedDelete = -1
		await persistMacros(macros.filter((_, i) => i !== index))
		render()
		return
	}
	if (action === 'macro-save') {
		const name = (list?.querySelector<HTMLInputElement>('#kommando-macro-name')?.value ?? '').trim()
		const text = list?.querySelector<HTMLTextAreaElement>('#kommando-macro-steps')?.value ?? ''
		const enabled = list?.querySelector<HTMLInputElement>('#kommando-macro-enabled')?.checked ?? true
		editor.draftName = name
		editor.draftEnabled = enabled
		try {
			editor.draftSteps = parseStepsText(text)
		} catch (error) {
			editor.error = error instanceof Error ? error.message : String(error)
			render()
			return
		}
		const macro: Macro = { name, steps: editor.draftSteps, enabled }
		const known = new Set(commandTitles().keys())
		const errors = validateMacro(macro, { knownIds: known })
		const clash = macros.some((m) => macroAlias(m.name) === macroAlias(name) && macroAlias(m.name) !== editor.editingAlias)
		if (clash) errors.push(t('kommando', 'A macro with this name already exists'))
		if (errors.length) {
			editor.error = errors.join(' · ')
			render()
			return
		}
		const next = editor.editingAlias ? macros.map((m) => (macroAlias(m.name) === editor.editingAlias ? macro : m)) : [...macros, macro]
		await persistMacros(next)
		saveDismissedExamples([...loadDismissedExamples(), ...(EXAMPLE_NAMES.has(macroAlias(name)) ? [name] : [])])
		editor.mode = 'list'
		editor.error = ''
		render()
	}
}

const EXAMPLE_NAMES = new Set(['morning', 'standup'])

export { copyToClipboard, frecency, forget }
