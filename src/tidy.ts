/**
 * Tidy: reads one folder, shows where every file would go, moves only what is ticked and can put it
 * all back. Uses WebDAV with the person's own permissions; nothing is ever deleted except folders
 * this feature created itself and that are empty again. Own bundle, loaded on first use.
 */
import {
	MAX_FILES,
	cleanFolder,
	freeName,
	hashCandidates,
	plan,
	type Pile,
	type Plan,
	type Reason,
	type TidyFile,
} from './tidy-core'
import type { TidyHost, TidyView } from './types'

interface Entry {
	name: string
	isFolder: boolean
	size: number
	mtime: number
	mime: string
	id: number
	perms: string
	shared: boolean
}

interface Listing {
	self: Entry | null
	entries: Entry[]
}

interface Journal {
	folder: string
	at: number
	moves: Array<{ from: string; to: string }>
	dirs: string[]
}

const MAX_TILES = 600
const PROPS = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getcontenttype/><oc:fileid/><oc:permissions/><oc:size/><oc:share-types/></d:prop></d:propfind>'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag)
	if (className) node.className = 'ktidy__' + className
	if (text) node.textContent = text
	return node
}

/** Only our own fixed icon markup goes in this way; names of files never do. */
function iconNode(markup: string, className = 'icon'): HTMLSpanElement {
	const node = el('span', className)
	node.setAttribute('aria-hidden', 'true')
	node.innerHTML = markup
	return node
}

const join = (folder: string, name: string) => `${folder === '/' ? '' : folder}/${name}`
const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const status = (error: unknown) => Number(String((error as Error)?.message).replace(/\D+/g, '')) || 0

function create(host: TidyHost): TidyView {
	const { t, locale } = host
	const root = el('div')
	root.className = 'ktidy'
	host.mount.replaceChildren(root)

	let folder = '/'
	let result: Plan | null = null
	let files: TidyFile[] = []
	let targetNames: string[] = []
	let after = true
	let running = false
	let dead = false
	let timer = 0
	let turn = 0
	const off = new Set<string>()
	const tiles = new Map<TidyFile, HTMLElement>()
	let field: HTMLElement | null = null
	let resize: ResizeObserver | null = null

	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
	const number = (n: number) => n.toLocaleString(locale)
	const count = (n: number) => (n === 1 ? t('1 file') : t('{n} files', { n: number(n) }))
	const bytes = (n: number) => {
		const units = ['B', 'KB', 'MB', 'GB', 'TB']
		let i = 0
		while (n >= 1000 && i < units.length - 1) {
			n /= 1000
			i++
		}
		return `${n.toLocaleString(locale, { maximumFractionDigits: n < 10 && i ? 1 : 0 })} ${units[i]}`
	}
	const journalKey = 'kommando-tidy:' + host.uid

	function readJournal(): Journal | null {
		try {
			const value = JSON.parse(localStorage.getItem(journalKey) ?? 'null') as Journal | null
			return value && value.moves?.length ? value : null
		} catch {
			return null
		}
	}

	function writeJournal(journal: Journal): void {
		try {
			if (journal.moves.length || journal.dirs.length) localStorage.setItem(journalKey, JSON.stringify(journal))
			else localStorage.removeItem(journalKey)
		} catch {
			/* private window: undo then only works while the card is open */
		}
	}

	/* ------------------------------ WebDAV --------------------------- */

	async function list(path: string): Promise<Listing> {
		const response = await host.dav('PROPFIND', path === '/' ? '/' : path, PROPS, { Depth: '1', 'Content-Type': 'application/xml' })
		const xml = new DOMParser().parseFromString(await response.text(), 'application/xml')
		const nodes = Array.from(xml.getElementsByTagNameNS('DAV:', 'response'))
		const parsed = nodes.map((node): Entry => {
			const prop = (ns: string, name: string) => node.getElementsByTagNameNS(ns, name)[0]?.textContent ?? ''
			const oc = 'http://owncloud.org/ns'
			const href = prop('DAV:', 'href').replace(/\/$/, '')
			const isFolder = node.getElementsByTagNameNS('DAV:', 'collection').length > 0
			return {
				name: decodeURIComponent(href.slice(href.lastIndexOf('/') + 1)),
				isFolder,
				size: Number(prop(oc, 'size') || prop('DAV:', 'getcontentlength')) || 0,
				mtime: Date.parse(prop('DAV:', 'getlastmodified')) || 0,
				mime: prop('DAV:', 'getcontenttype'),
				id: Number(prop(oc, 'fileid')) || 0,
				perms: prop(oc, 'permissions'),
				shared: node.getElementsByTagNameNS(oc, 'share-type').length > 0,
			}
		})
		// The first response is the folder itself.
		return { self: parsed[0] ?? null, entries: parsed.slice(1) }
	}

	async function hash(path: string): Promise<string | undefined> {
		if (!window.crypto?.subtle) return undefined
		try {
			const data = await (await host.dav('GET', path)).arrayBuffer()
			const digest = await crypto.subtle.digest('SHA-256', data)
			return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
		} catch {
			return undefined
		}
	}

	/* ------------------------------ frame ---------------------------- */

	function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
		const node = el('button', className, label)
		node.type = 'button'
		node.addEventListener('click', onClick)
		return node
	}

	function header(subtitle: string): HTMLElement {
		const head = el('header', 'head')
		const back = button('', 'back', () => {
			if (running) return
			if (result || subtitle) renderPick()
			else host.leave()
		})
		back.setAttribute('aria-label', t('Back'))
		back.append(iconNode('<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5-7 7 7 7"/></svg>'))
		head.append(back, iconNode(host.icon('tidy'), 'mark'), el('h3', 'title', t('Tidy up')), el('span', 'where', subtitle), el('kbd', 'esc', 'esc'))
		return head
	}

	/* ------------------------------ pick ----------------------------- */

	function renderPick(): void {
		const mine = ++turn
		result = null
		window.clearTimeout(timer)
		const stage = el('div', 'pick')
		const lead = el('p', 'lead', t('Which folder should be tidied?'))
		const note = el('p', 'note', t('You see where every file would go before anything moves. Subfolders stay as they are.'))
		const grid = el('div', 'folders')
		grid.setAttribute('role', 'list')
		const wait = el('p', 'note', t('Loading…'))
		wait.setAttribute('role', 'status')
		stage.append(lead, note, grid, wait)

		const journal = readJournal()
		if (journal) {
			const row = el('div', 'last')
			row.append(
				el('span', '', t('Last time: {n} moved out of {folder}', { n: count(journal.moves.length), folder: journal.folder })),
				button(t('Undo that'), 'ghost', () => void undo()),
			)
			stage.append(row)
		}
		root.replaceChildren(header(''), stage)
		root.querySelector<HTMLElement>('.ktidy__back')?.focus()

		void list('/')
			.then(({ entries }) => {
				if (mine !== turn || dead) return
				wait.remove()
				const top = entries.filter((e) => !e.isFolder).length
				const choices = entries.filter((e) => e.isFolder && !e.name.startsWith('.')).sort((a, b) => b.size - a.size).slice(0, 60)
				const add = (path: string, name: string, detail: string) => {
					const item = button('', 'folder', () => void read(path))
					item.setAttribute('role', 'listitem')
					item.append(iconNode(host.icon('folder'), 'foldericon'), el('span', 'foldername', name), el('span', 'foldersize', detail))
					grid.append(item)
				}
				if (top) add('/', t('Loose files at the top'), count(top))
				for (const e of choices) add('/' + e.name, e.name, bytes(e.size))
				if (!grid.childElementCount) stage.append(el('p', 'note', t('There is nothing to tidy yet: no files and no folders.')))
				grid.querySelector<HTMLElement>('button')?.focus()
			})
			.catch(() => {
				if (mine === turn) wait.textContent = t('Your files could not be read')
			})
	}

	/* ------------------------------ read ----------------------------- */

	async function read(path: string): Promise<void> {
		const mine = ++turn
		folder = path
		result = null
		off.clear()
		const stage = el('div', 'reading')
		const line = el('p', 'lead', t('Reading {folder} …', { folder: path }))
		line.setAttribute('role', 'status')
		const bar = el('div', 'bar')
		const fill = el('i')
		bar.append(fill)
		stage.append(line, bar)
		root.replaceChildren(header(path), stage)
		root.querySelector<HTMLElement>('.ktidy__back')?.focus()

		let listing: Listing
		try {
			listing = await list(path)
		} catch (error) {
			if (mine !== turn || dead) return
			line.textContent = status(error) === 404 ? t('There is no folder {folder}', { folder: path }) : t('Your files could not be read')
			bar.remove()
			stage.append(button(t('Choose another folder'), 'ghost', renderPick))
			return
		}
		if (mine !== turn || dead) return
		const all = listing.entries.filter((e) => !e.isFolder).sort((a, b) => a.name.localeCompare(b.name))
		files = all.slice(0, MAX_FILES).map((e) => ({ name: e.name, size: e.size, mtime: e.mtime, mime: e.mime, id: e.id, perms: e.perms, shared: e.shared }))
		targetNames = listing.entries.filter((e) => e.isFolder).map((e) => e.name)

		const { read: candidates, skipped } = hashCandidates(files)
		let done = 0
		const queue = [...candidates]
		const worker = async () => {
			for (let file = queue.shift(); file && mine === turn && !dead; file = queue.shift()) {
				file.hash = await hash(join(path, file.name))
				done++
				line.textContent = t('Comparing files of the same size: {done} of {total}', { done: number(done), total: number(candidates.length) })
				fill.style.width = `${(done / candidates.length) * 100}%`
			}
		}
		await Promise.all([worker(), worker(), worker()])
		if (mine !== turn || dead) return

		result = plan(files, {
			now: Date.now(),
			names: {
				duplicates: t('Duplicates'),
				versions: t('Older versions'),
				screenshots: t('Screenshots'),
				photos: t('Photos'),
				packages: t('Installers and archives'),
				archive: t('Archive'),
			},
			taken: files.map((f) => f.name),
			folders: targetNames,
		})
		const notes: string[] = []
		if (all.length > files.length) notes.push(t('Only the first {n} of {total} files were looked at.', { n: number(files.length), total: number(all.length) }))
		if (skipped) notes.push(t('{n} of the same size were too large to compare, so they are not called duplicates.', { n: count(skipped) }))
		if (result.locked.length) notes.push(t('{n} stay: you may not move them.', { n: count(result.locked.length) }))
		if (listing.self && /[SM]/.test(listing.self.perms)) notes.push(t('This folder was shared with you: others will see the change.'))
		renderPlan(notes)
	}

	/* ------------------------------ plan ----------------------------- */

	const moving = () => (result?.piles ?? []).filter((p) => !off.has(p.key))

	function reasonText(reason: Reason): string {
		switch (reason.code) {
		case 'same-content': return t('identical to {name}', { name: reason.other })
		case 'older-version': return t('newer: {name}', { name: reason.other })
		case 'screenshot': return t('screenshot by its name')
		case 'photo-name': return t('date from the file name')
		case 'photo-modified': return t('date of the last change')
		case 'package': return t('installer or archive')
		case 'series': return t('name starts with “{name}”', { name: reason.other })
		case 'untouched': return t('not changed for over a year')
		}
	}

	function pileText(pile: Pile): string {
		switch (pile.kind) {
		case 'duplicates': return t('Byte for byte the same as a file that stays')
		case 'versions': return t('A newer version of each one stays')
		case 'screenshots': return t('Screenshots and screen recordings')
		case 'photos': return t('Pictures and videos, by date')
		case 'packages': return t('Installers and compressed files')
		case 'series': return t('A numbered series with the same name')
		case 'archive': return t('Untouched for over a year')
		}
	}

	function renderPlan(notes: string[]): void {
		if (!result) return
		const stage = el('div', 'plan')
		const hero = el('div', 'hero')
		const head = el('div', 'headline')
		const total = el('h4', 'total')
		const sentence = el('p', 'sentence')
		sentence.setAttribute('role', 'status')
		head.append(total, sentence)
		const toggle = el('div', 'toggle')
		toggle.setAttribute('role', 'group')
		toggle.setAttribute('aria-label', t('Show'))
		const before = button(t('Now'), 'seg', () => show(false))
		const later = button(t('Afterwards'), 'seg', () => show(true))
		toggle.append(before, later)
		hero.append(head, toggle)

		field = el('div', 'field')
		field.setAttribute('role', 'img')
		tiles.clear()
		for (const file of files.slice(0, MAX_TILES)) {
			const tile = el('i', 'tile')
			tile.title = file.name
			tiles.set(file, tile)
			field.append(tile)
		}

		const cards = el('div', 'cards')
		const foot = el('footer', 'foot')
		const promise = el('span', 'promise', t('Nothing is deleted. Files are only moved, and one click brings them back.'))
		const go = button('', 'primary', () => void apply())
		foot.append(promise, go)

		function update(): void {
			const piles = moving()
			const n = piles.reduce((sum, p) => sum + p.files.length, 0)
			total.textContent = count(files.length)
			if (!files.length) sentence.textContent = t('There are no files directly in this folder.')
			else if (!result?.piles.length) sentence.textContent = t('Already tidy: no identical copies, older versions, series or forgotten files to move.')
			else sentence.textContent = t('{moved} into folders: {folders}. Staying where they are: {stay}.', { moved: number(n), folders: number(piles.length), stay: number(files.length - n) })
			go.textContent = n === 1 ? t('Move 1 file') : t('Move {n} files', { n: number(n) })
			go.disabled = n === 0
			field?.setAttribute('aria-label', sentence.textContent)
			layout()
		}

		function show(next: boolean): void {
			after = next
			before.setAttribute('aria-pressed', String(!next))
			later.setAttribute('aria-pressed', String(next))
			layout()
		}

		for (const pile of result.piles) {
			const card = el('section', 'card')
			card.dataset.kind = pile.kind
			const row = el('div', 'cardrow')
			const check = el('input', 'check')
			check.type = 'checkbox'
			check.checked = true
			check.setAttribute('aria-label', t('Move these files to {folder}', { folder: pile.folder }))
			check.addEventListener('change', () => {
				if (check.checked) off.delete(pile.key)
				else off.add(pile.key)
				card.classList.toggle('is-off', !check.checked)
				update()
			})
			const name = el('input', 'name')
			name.type = 'text'
			name.value = pile.folder
			name.spellcheck = false
			name.setAttribute('aria-label', t('Folder name'))
			name.addEventListener('change', () => {
				pile.folder = cleanFolder(name.value) || pile.folder
				name.value = pile.folder
				update()
			})
			const size = pile.files.reduce((sum, f) => sum + f.file.size, 0)
			row.append(check, el('b', 'dot'), name)
			const meta = el('p', 'meta', `${count(pile.files.length)} · ${bytes(size)}`)
			const why = el('p', 'why', pileText(pile))
			const details = el('details', 'details')
			details.append(el('summary', '', t('Show the files')))
			details.addEventListener('toggle', () => {
				if (!details.open || details.childElementCount > 1) return
				const ul = el('ul', 'list')
				for (const { file, reason } of pile.files.slice(0, 200)) {
					const li = el('li')
					const link = el('a', 'file', file.name)
					link.href = host.url('/f/' + file.id)
					link.target = '_blank'
					link.rel = 'noopener'
					li.append(link, el('span', 'reason', reasonText(reason) + (file.shared ? ' · ' + t('shared, stays shared') : '')))
					ul.append(li)
				}
				if (pile.files.length > 200) ul.append(el('li', 'reason', t('and {n} more', { n: number(pile.files.length - 200) })))
				details.append(ul)
			})
			card.append(row, meta, why, details)
			card.addEventListener('pointerenter', () => highlight(pile))
			card.addEventListener('pointerleave', () => highlight(null))
			card.addEventListener('focusin', () => highlight(pile))
			card.addEventListener('focusout', () => highlight(null))
			cards.append(card)
		}

		for (const note of notes) cards.append(el('p', 'warn', note))
		stage.append(hero, field, cards)
		root.replaceChildren(header(folder), stage, foot)
		if (!files.length) field.hidden = true

		// First the mess as it is, then the files walk to their places.
		field.classList.add('is-still')
		after = reduced
		show(after)
		update()
		// The mess appears where it is; only the way to the folders is animated.
		void field.offsetWidth
		field.classList.remove('is-still')
		if (!reduced) timer = window.setTimeout(() => show(true), 650)
		resize?.disconnect()
		resize = new ResizeObserver(() => layout())
		resize.observe(field)
		;(go.disabled ? root.querySelector<HTMLElement>('.ktidy__back') : go)?.focus()
	}

	function highlight(pile: Pile | null): void {
		field?.classList.toggle('has-focus', pile !== null)
		const chosen = new Set(pile?.files.map((f) => f.file))
		for (const [file, tile] of tiles) tile.classList.toggle('is-lit', chosen.has(file))
	}

	/** Places every file: scattered as "now", stacked by destination as "afterwards". */
	function layout(): void {
		if (!field || !result || !files.length) return
		const width = field.clientWidth
		if (!width) return
		const piles = after ? moving() : []
		const kind = new Map<TidyFile, string>()
		for (const pile of moving()) for (const { file } of pile.files) kind.set(file, pile.kind)
		for (const [file, tile] of tiles) tile.dataset.kind = kind.get(file) ?? 'stay'
		field.querySelectorAll('.ktidy__stack').forEach((node) => node.remove())
		const height = field.clientHeight

		if (!after) {
			const size = Math.max(7, Math.min(18, Math.floor(Math.sqrt((width * height) / tiles.size) * 0.55)))
			let i = 0
			for (const tile of tiles.values()) {
				// Fixed pseudo-random places, so the picture is the same every time.
				const x = ((i * 0.754877666 + 0.13) % 1) * (width - size * 1.4 - 8) + 4
				const y = ((i * 0.569840296 + 0.29) % 1) * (height - size * 1.8 - 8) + 4
				place(tile, x, y, size, ((i * 47) % 51) - 25, i)
				i++
			}
			return
		}

		const inPile = new Set(piles.flatMap((p) => p.files.map((f) => f.file)))
		const columns = [
			{ label: t('stay'), kind: 'stay', members: files.filter((f) => !inPile.has(f)) },
			...piles.map((p) => ({ label: p.folder, kind: p.kind as string, members: p.files.map((f) => f.file) })),
		]
		const fit = Math.max(2, Math.floor(width / 84))
		const rows = Math.ceil(columns.length / fit)
		// Balanced rows, so that no lonely stacks hang at the end.
		const perRow = Math.ceil(columns.length / rows)
		const cw = width / perRow
		const ch = height / rows
		const room = ch - 56
		const largest = Math.max(1, ...columns.map((c) => c.members.length))
		let size = 24
		const across = (s: number) => Math.max(1, Math.floor((cw - 16) / (s + 3)))
		while (size > 3 && Math.ceil(largest / across(size)) * (size * 1.25 + 3) > room) size--
		let order = 0
		columns.forEach((column, c) => {
			const left = (c % perRow) * cw
			const bottom = Math.floor(c / perRow) * ch + room
			const n = Math.min(across(size), Math.max(1, column.members.length))
			const inset = left + (cw - n * (size + 3) + 3) / 2
			column.members.forEach((file, i) => {
				const tile = tiles.get(file)
				if (tile) place(tile, inset + (i % n) * (size + 3), bottom - (Math.floor(i / n) + 1) * (size * 1.25 + 3), size, 0, order++)
			})
			const label = el('div', 'stack')
			label.dataset.kind = column.kind
			label.style.left = `${left + 4}px`
			label.style.top = `${bottom + 4}px`
			label.style.width = `${cw - 8}px`
			label.append(el('b', '', number(column.members.length)), el('span', '', column.label.replace(/-/g, '\u2011').replace(/\//g, '/\u200b')))
			label.title = column.label
			field?.append(label)
		})
	}

	function place(tile: HTMLElement, x: number, y: number, size: number, turnBy: number, order: number): void {
		tile.style.transitionDelay = reduced ? '0ms' : `${Math.min(order * 4, 700)}ms`
		tile.style.width = `${size}px`
		tile.style.height = `${size * 1.25}px`
		tile.style.transform = `translate(${x}px, ${y}px) rotate(${turnBy}deg)`
	}

	/* ------------------------------ move ----------------------------- */

	function working(label: string): { say: (text: string, share: number) => void } {
		resize?.disconnect()
		window.clearTimeout(timer)
		const stage = el('div', 'reading')
		const line = el('p', 'lead', label)
		line.setAttribute('role', 'status')
		const bar = el('div', 'bar')
		const fill = el('i')
		bar.append(fill)
		stage.append(line, bar)
		root.replaceChildren(header(folder), stage)
		return {
			say: (text, share) => {
				line.textContent = text
				fill.style.width = `${share * 100}%`
			},
		}
	}

	async function names(path: string): Promise<Set<string>> {
		return new Set((await list(path)).entries.map((e) => e.name.toLowerCase()))
	}

	/** Moves one file without ever overwriting: a taken name gets a number. */
	async function move(from: string, dir: string, name: string, taken: Set<string>): Promise<string> {
		for (let attempt = 0; ; attempt++) {
			const to = join(dir, freeName(name, taken))
			try {
				await host.dav('MOVE', from, undefined, { Destination: host.davUrl(to), Overwrite: 'F' })
				taken.add(baseName(to).toLowerCase())
				return to
			} catch (error) {
				if (status(error) !== 412 || attempt > 4) throw error
				taken.add(baseName(to).toLowerCase())
			}
		}
	}

	async function apply(): Promise<void> {
		const piles = moving()
		if (running || !piles.length) return
		running = true
		const total = piles.reduce((sum, p) => sum + p.files.length, 0)
		const view = working(t('Moving …'))
		const journal: Journal = { folder, at: Date.now(), moves: [], dirs: [] }
		const failed: string[] = []
		const folders = new Set<string>()
		/** Folders known to exist, so none is asked for twice. */
		const present = new Set(targetNames.map((name) => join(folder, name)))
		let done = 0
		for (const pile of piles) {
			let target = folder
			let taken: Set<string>
			try {
				for (const part of cleanFolder(pile.folder).split('/')) {
					target = join(target, part)
					if (present.has(target)) continue
					try {
						await host.dav('MKCOL', target)
						journal.dirs.push(target)
						writeJournal(journal)
					} catch (error) {
						// 405: it is there already.
						if (status(error) !== 405) throw error
					}
					present.add(target)
				}
				taken = await names(target)
			} catch {
				failed.push(...pile.files.map((f) => f.file.name))
				done += pile.files.length
				continue
			}
			for (const { file } of pile.files) {
				if (dead) break
				const from = join(folder, file.name)
				try {
					journal.moves.push({ from, to: await move(from, target, file.name, taken) })
					writeJournal(journal)
					folders.add(target)
				} catch {
					failed.push(file.name)
				}
				view.say(t('Moving {done} of {total}', { done: number(++done), total: number(total) }), done / total)
			}
		}
		running = false
		if (dead) return
		result = null
		renderDone(
			journal.moves.length === 1 ? t('1 file moved') : t('{n} files moved', { n: number(journal.moves.length) }),
			t('Folders used: {n}', { n: number(folders.size) }),
			failed,
			journal.moves.length > 0,
		)
	}

	async function undo(): Promise<void> {
		const journal = readJournal()
		if (running || !journal) return
		running = true
		folder = journal.folder
		const total = journal.moves.length
		const view = working(t('Putting everything back …'))
		const known = new Map<string, Set<string>>()
		const left: Journal['moves'] = []
		let done = 0
		for (const entry of [...journal.moves].reverse()) {
			if (dead) return void (running = false)
			const dir = parent(entry.from)
			try {
				let taken = known.get(dir)
				if (!taken) known.set(dir, (taken = await names(dir)))
				await move(entry.to, dir, baseName(entry.from), taken)
				journal.moves = journal.moves.filter((m) => m !== entry)
				writeJournal(journal)
			} catch {
				left.push(entry)
			}
			view.say(t('Putting back {done} of {total}', { done: number(++done), total: number(total) }), done / total)
		}
		// Folders made for the tidy-up go again, but only when nothing is left inside.
		for (const dir of [...journal.dirs].reverse()) {
			try {
				if (!(await list(dir)).entries.length) await host.dav('DELETE', dir)
			} catch {
				/* already gone */
			}
		}
		journal.dirs = []
		journal.moves = left
		writeJournal(journal)
		running = false
		if (dead) return
		result = null
		const back = total - left.length
		renderDone(
			back === 1 ? t('1 file is back') : t('{n} files are back', { n: number(back) }),
			t('Everything is where it was.'),
			left.map((m) => baseName(m.to)),
			false,
		)
	}

	function renderDone(title: string, detail: string, failed: string[], canUndo: boolean): void {
		const stage = el('div', 'done')
		stage.append(iconNode('<svg viewBox="0 0 64 64" width="72" height="72" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><circle cx="32" cy="32" r="28"/><path d="m20 33 8.500 8.500L45 24"/></svg>', failed.length ? 'seal is-partial' : 'seal'))
		const line = el('p', 'lead', title)
		line.setAttribute('role', 'status')
		stage.append(line)
		if (!failed.length || canUndo) stage.append(el('p', 'note', detail))
		if (failed.length) {
			stage.append(el('p', 'warn', t('{n} could not be moved and stayed: {names}', { n: count(failed.length), names: failed.slice(0, 8).join(', ') + (failed.length > 8 ? ' …' : '') })))
		}
		const row = el('div', 'actions')
		if (canUndo) row.append(button(t('Undo all'), 'ghost', () => void undo()))
		const open = el('a', 'ghost', t('Open the folder'))
		open.href = host.url('/apps/files/') + '?dir=' + encodeURIComponent(folder)
		const finish = button(t('Done'), 'primary', () => host.close())
		row.append(open, finish)
		stage.append(row)
		root.replaceChildren(header(folder), stage)
		finish.focus()
	}

	root.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return
		event.preventDefault()
		event.stopPropagation()
		if ((event.target as HTMLElement).classList.contains('ktidy__name')) {
			;(event.target as HTMLElement).blur()
			root.querySelector<HTMLElement>('.ktidy__primary')?.focus()
			return
		}
		if (!running) host.leave()
	})

	return {
		focus: () => {
			if (host.folder) void read(host.folder)
			else renderPick()
		},
		escape: () => {
			if (!running) host.leave()
		},
		destroy: () => {
			dead = true
			turn++
			window.clearTimeout(timer)
			resize?.disconnect()
			root.remove()
		},
	}
}

window.__kommandoTidy = create
