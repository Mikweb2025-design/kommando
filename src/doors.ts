/**
 * Open doors: every share of this account on one picture, the most exposed first, with the fixes
 * next to it. Uses the sharing API with the person's own permissions; nothing changes without a
 * click. Own bundle, loaded on first use.
 */
import {
	RADII,
	TYPE,
	counts,
	dateIn,
	makePassword,
	matches,
	radar,
	readShares,
	undated,
	viewOnly,
	type Door,
	type Level,
} from './doors-core'
import type { DoorsHost, DoorsView } from './types'

/** What a change can be taken back to. Never holds a password. */
interface Back {
	id: string
	field: 'expireDate' | 'password' | 'permissions'
	value: string | number
}

const API = '/apps/files_sharing/api/v1/shares'
const PAGE = 40
const NS = 'http://www.w3.org/2000/svg'
const LEVELS: Level[] = ['open', 'ajar', 'shut', 'inside']

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag)
	if (className) node.className = 'kdoors__' + className
	if (text) node.textContent = text
	return node
}

function svg(tag: string, attributes: Record<string, string | number> = {}, className = ''): SVGElement {
	const node = document.createElementNS(NS, tag)
	for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value))
	if (className) node.setAttribute('class', 'kdoors__' + className)
	return node
}

/** Only our own fixed icon markup goes in this way; names of files never do. */
function iconNode(markup: string, className = 'icon'): HTMLSpanElement {
	const node = el('span', className)
	node.setAttribute('aria-hidden', 'true')
	node.innerHTML = markup
	return node
}

function random(n: number): number {
	const max = Math.floor(0x100000000 / n) * n
	const box = new Uint32Array(1)
	do crypto.getRandomValues(box)
	while (box[0] >= max)
	return box[0] % n
}

function create(host: DoorsHost): DoorsView {
	const { t, locale } = host
	const root = el('div')
	root.className = 'kdoors'
	// The Files app behind us listens for Enter and the arrows and would act on its own list.
	// Nextcloud's hotkeys stand down while a .modal-mask exists, so we put an invisible one here.
	const guard = document.createElement('span')
	guard.className = 'modal-mask'
	// (not display:none: the check skips elements that are not rendered)
	guard.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'
	host.mount.replaceChildren(root, guard)

	let doors: Door[] = []
	let filter = host.filter
	let selected = ''
	let limit = PAGE
	let busy = false
	let dead = false
	let armed = ''
	let swept = false
	let days = 30
	let notice: { text: string; back: Back[]; error: boolean } | null = null
	let fresh: { id: string; password: string } | null = null
	let dots = new Map<string, SVGElement>()

	const number = (n: number) => n.toLocaleString(locale)
	const day = (value: Date) => value.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
	const isoDay = (iso: string) => day(new Date(iso + 'T12:00:00'))
	const links = (n: number) => (n === 1 ? t('1 share') : t('{n} shares', { n: number(n) }))

	function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
		const node = el('button', className, label)
		node.type = 'button'
		node.addEventListener('click', onClick)
		return node
	}

	const levelName = (level: Level) => ({ open: t('Wide open'), ajar: t('Half open'), shut: t('Protected'), inside: t('People here') })[level]
	const whoLabel = (door: Door): string => {
		if (door.type === TYPE.link) return door.who ? t('Link “{label}”', { label: door.who }) : t('Anyone with the link')
		if (door.type === TYPE.mail) return t('By email to {who}', { who: door.who })
		if (door.type === TYPE.group) return t('Group {who}', { who: door.who })
		if (door.type === TYPE.talk) return t('Talk conversation {who}', { who: door.who })
		if (door.type === TYPE.deck) return t('Deck card {who}', { who: door.who })
		if (door.type === TYPE.circle) return t('Team {who}', { who: door.who })
		if (door.ring === 1) return t('Other server: {who}', { who: door.who })
		return door.who
	}
	const accessLabel = (door: Door) => ({ view: t('can view'), edit: t('can change'), drop: t('can upload only') })[door.access]

	/* ------------------------------ data ----------------------------- */

	async function load(): Promise<void> {
		doors = readShares(await host.ocs(API))
	}

	/** One change to one share; returns how to take it back. */
	async function change(door: Door, field: Back['field'], value: string | number): Promise<Back> {
		await host.ocs(`${API}/${encodeURIComponent(door.id)}`, 'PUT', { [field]: value })
		const before = field === 'expireDate' ? door.until : field === 'permissions' ? door.permissions : ''
		return { id: door.id, field, value: before }
	}

	const why = (error: unknown): string => {
		const data = (error as { response?: { data?: { ocs?: { meta?: { message?: string } } } } })?.response?.data
		return data?.ocs?.meta?.message || (error as Error)?.message || ''
	}

	async function apply(targets: Door[], field: Back['field'], value: (door: Door) => string | number, done: (n: number) => string): Promise<void> {
		if (busy) return
		busy = true
		fresh = null
		armed = ''
		const back: Back[] = []
		let failed = ''
		let bad = 0
		for (const [i, door] of targets.entries()) {
			if (targets.length > 1) say(t('Changing {i} of {n} …', { i: i + 1, n: targets.length }))
			try {
				const next = value(door)
				back.push(await change(door, field, next))
				if (field === 'password' && next) fresh = { id: door.id, password: String(next) }
			} catch (error) {
				bad++
				failed = why(error)
			}
			if (dead) return
		}
		const parts = back.length ? [done(back.length)] : []
		if (bad) parts.push(t('{n} could not be changed: {why}', { n: number(bad), why: failed }))
		notice = { text: parts.join(' '), back, error: bad > 0 }
		await refresh()
	}

	async function undo(): Promise<void> {
		if (busy || !notice) return
		busy = true
		const rest: Back[] = []
		for (const step of notice.back) {
			try {
				await host.ocs(`${API}/${encodeURIComponent(step.id)}`, 'PUT', { [step.field]: step.value })
			} catch {
				rest.push(step)
			}
			if (dead) return
		}
		fresh = null
		notice = rest.length
			? { text: t('{n} changes could not be taken back.', { n: number(rest.length) }), back: rest, error: true }
			: { text: t('Taken back. Everything is as before.'), back: [], error: false }
		await refresh()
	}

	async function closeDoor(door: Door): Promise<void> {
		if (busy) return
		busy = true
		fresh = null
		armed = ''
		try {
			await host.ocs(`${API}/${encodeURIComponent(door.id)}`, 'DELETE')
			selected = ''
			notice = { text: t('Closed: {name} is no longer shared this way.', { name: door.name }), back: [], error: false }
		} catch (error) {
			notice = { text: t('{n} could not be changed: {why}', { n: 1, why: why(error) }), back: [], error: true }
		}
		await refresh()
	}

	async function refresh(): Promise<void> {
		try {
			await load()
		} catch (error) {
			notice = { text: t('Your shares could not be read: {why}', { why: why(error) }), back: [], error: true }
		}
		busy = false
		if (dead) return
		render()
		// A new password is shown only now: bring it into view.
		const secret = root.querySelector<HTMLElement>('.kdoors__secret')
		secret?.scrollIntoView({ block: 'nearest' })
		;(secret?.querySelector('button') ?? root.querySelector<HTMLElement>('.kdoors__toast button, .kdoors__filter'))?.focus()
	}

	/* ------------------------------ frame ---------------------------- */

	function header(): HTMLElement {
		const head = el('header', 'head')
		const back = button('', 'back', () => host.leave())
		back.setAttribute('aria-label', t('Back'))
		back.append(iconNode('<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5-7 7 7 7"/></svg>'))
		head.append(back, iconNode(host.icon('doors'), 'mark'), el('h3', 'title', t('Open doors')), el('span', 'where', doors.length ? links(doors.length) : ''), el('kbd', 'esc', 'esc'))
		return head
	}

	function center(text: string, note = '', action: HTMLElement | null = null): void {
		const stage = el('div', 'blank')
		stage.setAttribute('role', 'status')
		stage.append(iconNode(host.icon('doors'), 'blankmark'), el('p', 'lead', text))
		if (note) stage.append(el('p', 'note', note))
		if (action) stage.append(action)
		root.replaceChildren(header(), stage)
	}

	function say(text: string): void {
		const node = root.querySelector('.kdoors__progress')
		if (node) node.textContent = text
	}

	const shown = () => doors.filter((d) => matches(d, filter))

	/* ------------------------------ radar ---------------------------- */

	function picture(): HTMLElement {
		const box = el('div', 'radar')
		const plot = radar(doors)
		const image = svg('svg', { viewBox: '-250 -250 500 500', role: 'img', focusable: 'false' }, 'map' + (swept ? '' : ' kdoors__map--sweep'))
		const all = counts(doors)
		image.setAttribute('aria-label', t('Map of your shares: {open} wide open, {ajar} half open, {shut} protected, {inside} with people here', all as unknown as Record<string, number>))

		for (const [i, r] of [...RADII].entries()) image.append(svg('circle', { r: r + 14, fill: 'none' }, `ring kdoors__ring--${i}`))
		for (const spoke of plot.spokes) image.append(svg('line', { x1: 0, y1: 0, x2: spoke.x, y2: spoke.y, 'data-level': spoke.level }, 'spoke'))
		const names = [t('People here'), t('Email, other servers'), t('Anyone with link')]
		for (const [i, r] of [...RADII].entries()) {
			const label = svg('text', { x: 0, y: -r + 4, 'text-anchor': 'middle' }, 'ringname')
			label.textContent = names[i]
			image.append(label)
		}

		dots = new Map()
		const size = plot.dots.length > 120 ? 4 : plot.dots.length > 40 ? 6 : 8.5
		for (const dot of plot.dots) {
			const group = svg('g', { transform: `translate(${dot.x} ${dot.y})`, 'data-level': dot.door.level }, 'dot')
			group.style.setProperty('--turn', `${Math.round(dot.turn * 1100)}ms`)
			if (dot.door.level === 'open' && plot.dots.length <= 120) group.append(svg('circle', { r: size }, 'halo'))
			group.append(svg('circle', { r: size }, 'core'))
			const title = svg('title')
			title.textContent = `${dot.door.name} · ${whoLabel(dot.door)}`
			group.append(title)
			group.addEventListener('click', () => select(dot.door.id, true))
			group.addEventListener('pointerenter', () => caption(dot.door))
			group.addEventListener('pointerleave', () => caption(doors.find((d) => d.id === selected)))
			dots.set(dot.door.id, group)
			image.append(group)
		}

		const hub = svg('g', {}, 'hub')
		hub.append(svg('circle', { r: 46 }))
		const figure = svg('text', { x: 0, y: 3, 'text-anchor': 'middle' }, 'hubnumber')
		figure.textContent = number(all.open)
		const word = svg('text', { x: 0, y: 24, 'text-anchor': 'middle' }, 'hubword')
		word.textContent = t('wide open')
		hub.append(figure, word)
		hub.setAttribute('data-clean', all.open ? '0' : '1')
		image.append(hub)

		const legend = el('p', 'legend')
		for (const level of LEVELS) {
			const item = el('span', 'key', `${levelName(level)} ${number(all[level])}`)
			item.dataset.level = level
			legend.append(item)
		}
		const text = el('p', 'caption')
		text.setAttribute('aria-hidden', 'true')
		box.append(image, legend, text)
		if (plot.hidden) box.append(el('p', 'note', t('The map shows the {shown} most exposed of {all} shared files; the list has all.', { shown: number(plot.files - plot.hidden), all: number(plot.files) })))
		return box
	}

	function caption(door?: Door): void {
		const node = root.querySelector('.kdoors__caption')
		if (node) node.textContent = door ? `${door.name} · ${whoLabel(door)}` : ''
	}

	function light(): void {
		const list = new Set(shown().map((d) => d.id))
		for (const [id, dot] of dots) {
			dot.classList.toggle('is-off', !list.has(id))
			dot.classList.toggle('is-on', id === selected)
		}
		caption(doors.find((d) => d.id === selected))
	}

	/* ------------------------------ list ----------------------------- */

	function select(id: string, reveal: boolean): void {
		selected = selected === id && !reveal ? '' : id
		armed = ''
		const at = shown().findIndex((d) => d.id === id)
		if (at >= limit) limit = at + 1
		renderList()
		light()
		const row = root.querySelector<HTMLElement>(`[data-door="${CSS.escape(id)}"] .kdoors__row`)
		if (reveal) row?.scrollIntoView({ block: 'nearest' })
		row?.focus({ preventScroll: true })
	}

	function chips(door: Door): HTMLElement {
		const box = el('span', 'chips')
		const chip = (text: string, tone = '') => {
			const node = el('span', 'chip', text)
			if (tone) node.dataset.tone = tone
			box.append(node)
		}
		const byLink = door.type === TYPE.link || door.type === TYPE.mail
		if (byLink && !door.password) chip(t('no password'), 'warn')
		if (byLink && !door.until) chip(t('never ends'), 'warn')
		if (door.until) chip(t('ends {date}', { date: isoDay(door.until) }))
		if (door.access !== 'view') chip(accessLabel(door), door.ring ? 'warn' : '')
		if (door.changed) chip(t('changed since'), 'info')
		return box
	}

	function detail(door: Door): HTMLElement {
		const box = el('div', 'detail')
		const facts = el('ul', 'facts')
		facts.append(el('li', '', t('Shared on {date}, {access}', { date: day(new Date(door.since * 1000)), access: accessLabel(door) })))
		if (door.changed) facts.append(el('li', '', door.folder ? t('Something in this folder changed on {date}, after you shared it. Whoever has access sees it as it is now.', { date: day(new Date(door.changed * 1000)) }) : t('This file changed on {date}, after you shared it. Whoever has access sees it as it is now.', { date: day(new Date(door.changed * 1000)) })))
		if (door.level === 'open') facts.append(el('li', '', door.access === 'view' ? t('Anyone who gets this address can open it, for as long as it exists.') : t('Anyone who gets this address can add or change things, without a password.')))
		box.append(facts)

		const file = el('a', 'file', t('Show in Files'))
		file.href = host.url(`/f/${door.fileId}`)
		file.target = '_blank'
		file.rel = 'noopener'

		const actions = el('div', 'actions')
		const byLink = door.type === TYPE.link || door.type === TYPE.mail
		if (door.canEdit && byLink && !door.until) {
			const until = dateIn(days, new Date())
			actions.append(button(t('End on {date}', { date: isoDay(until) }), 'primary', () => void apply([door], 'expireDate', () => until, () => t('{name} now ends on {date}.', { name: door.name, date: isoDay(until) }))))
		}
		if (door.canEdit && byLink && !door.password) {
			actions.append(button(t('Add password'), 'ghost', () => void apply([door], 'password', () => makePassword(random), () => t('{name} is now protected by a password.', { name: door.name }))))
		}
		if (door.canEdit && byLink && door.access === 'edit') {
			actions.append(button(t('Make view only'), 'ghost', () => void apply([door], 'permissions', () => viewOnly(door.permissions), () => t('{name} can now only be viewed.', { name: door.name }))))
		}
		if (door.url) {
			const copy = button(t('Copy link'), 'ghost', () => void write(door.url, copy))
			actions.append(copy)
		}
		actions.append(file)
		if (door.canEdit) {
			const sure = armed === door.id
			const close = button(sure ? t('Yes, stop sharing (cannot be undone)') : t('Stop sharing …'), 'danger', () => {
				if (armed === door.id) void closeDoor(door)
				else {
					armed = door.id
					renderList()
					root.querySelector<HTMLElement>('.kdoors__danger')?.focus()
				}
			})
			actions.append(close)
		}
		box.append(actions)

		if (fresh?.id === door.id) {
			const secret = el('div', 'secret')
			const code = el('code', '', fresh.password)
			const password = fresh.password
			const copy = button(t('Copy password'), 'ghost', () => void write(password, copy))
			secret.append(el('span', '', t('New password, shown only now:')), code, copy)
			box.append(secret)
		}
		return box
	}

	async function write(text: string, from: HTMLButtonElement): Promise<void> {
		const label = from.textContent ?? ''
		try {
			await navigator.clipboard.writeText(text)
			from.textContent = t('Copied')
		} catch {
			from.textContent = text
		}
		window.setTimeout(() => (from.textContent = label), 2500)
	}

	function renderList(): void {
		const list = root.querySelector<HTMLElement>('.kdoors__list')
		if (!list) return
		const scroll = list.scrollTop
		const found = shown()
		const nodes: HTMLElement[] = []
		let group: Level | null = null
		let items: HTMLElement | null = null
		const totals = counts(found)
		for (const door of found.slice(0, limit)) {
			if (door.level !== group) {
				group = door.level
				const head = el('h4', 'group', `${levelName(group)} · ${number(totals[group])}`)
				head.dataset.level = group
				items = el('ul', 'items')
				nodes.push(head, items)
			}
			const item = el('li', 'item')
			item.dataset.door = door.id
			item.dataset.level = door.level
			const row = button('', 'row', () => select(door.id, false))
			row.setAttribute('aria-expanded', String(selected === door.id))
			const words = el('span', 'words')
			words.append(el('span', 'name', door.name), el('span', 'who', `${whoLabel(door)} · ${door.path}`), chips(door))
			row.append(el('span', 'pin'), iconNode(host.icon(door.folder ? 'folder' : 'file'), 'kind'), words)
			item.append(row)
			if (selected === door.id) item.append(detail(door))
			items!.append(item)
		}
		if (!found.length) nodes.push(el('p', 'note', t('Nothing you share matches “{filter}”.', { filter })))
		if (found.length > limit) nodes.push(button(t('Show more ({n})', { n: number(found.length - limit) }), 'ghost', () => {
			limit += PAGE
			renderList()
		}))
		list.replaceChildren(...nodes)
		list.scrollTop = scroll
		const hint = root.querySelector('.kdoors__hint')
		if (hint) hint.textContent = !filter ? '' : found.length === 1 ? t('1 share matches. Members of a shared group or team are not looked up.') : t('{n} shares match. Members of a shared group or team are not looked up.', { n: number(found.length) })
	}

	function render(): void {
		if (!doors.length) {
			center(t('Every door is closed'), t('You share no files or folders with anyone. Shares that others made are not listed here.'), notice ? el('p', 'note', notice.text) : null)
			return
		}
		const all = counts(doors)
		const body = el('div', 'body')
		const side = el('div', 'side')
		const answer = el('p', 'answer')
		answer.textContent = all.open
			? all.open === 1
				? t('1 share is wide open to anyone who has the address.')
				: t('{n} shares are wide open to anyone who has the address.', { n: number(all.open) })
			: all.ajar
				? t('Nothing is wide open. Could be tighter: {n}.', { n: links(all.ajar) })
				: t('Nothing is wide open. Well kept.')
		answer.dataset.level = all.open ? 'open' : all.ajar ? 'ajar' : 'shut'
		side.append(answer, picture())

		const main = el('div', 'main')
		const search = el('input', 'filter')
		search.type = 'search'
		search.value = filter
		search.placeholder = t('Who can see … (a person, a group or a file)')
		search.setAttribute('aria-label', search.placeholder)
		search.addEventListener('input', () => {
			filter = search.value
			limit = PAGE
			selected = ''
			renderList()
			light()
		})
		const hint = el('p', 'hint')
		hint.setAttribute('role', 'status')
		main.append(search, hint)

		const open = undated(doors)
		if (open.length) {
			const bulk = el('div', 'bulk')
			const select = el('select', 'days')
			select.setAttribute('aria-label', t('End date'))
			for (const n of [7, 30, 90]) {
				const option = el('option', '', t('in {n} days', { n }))
				option.value = String(n)
				option.selected = n === days
				select.append(option)
			}
			select.addEventListener('change', () => {
				days = Number(select.value)
				armed = ''
				render()
				root.querySelector<HTMLElement>('.kdoors__days')?.focus()
			})
			const sure = armed === 'bulk'
			const until = dateIn(days, new Date())
			const go = button(
				sure ? t('Yes, end them on {date}', { date: isoDay(until) }) : open.length === 1 ? t('Give 1 endless link an end date') : t('Give {n} endless links an end date', { n: number(open.length) }),
				'primary',
				() => {
					if (armed === 'bulk') void apply(undated(doors), 'expireDate', () => until, (n) => (n === 1 ? t('1 link now ends on {date}.', { date: isoDay(until) }) : t('{n} links now end on {date}.', { n: number(n), date: isoDay(until) })))
					else {
						armed = 'bulk'
						render()
						root.querySelector<HTMLElement>('.kdoors__bulk .kdoors__primary')?.focus()
					}
				},
			)
			bulk.append(go, select)
			main.append(bulk)
		}

		const list = el('div', 'list')
		main.append(list)

		const toast = el('div', 'toast')
		toast.setAttribute('role', 'status')
		if (notice) {
			toast.dataset.tone = notice.error ? 'error' : 'ok'
			toast.append(el('span', '', notice.text))
			if (notice.back.length) toast.append(button(t('Undo'), 'ghost', () => void undo()))
		}
		main.append(toast, el('p', 'progress'))

		body.append(side, main)
		root.replaceChildren(header(), body)
		swept = true
		renderList()
		light()
	}

	async function start(): Promise<void> {
		center(t('Loading…'))
		try {
			await load()
		} catch (error) {
			if (dead) return
			center(t('Your shares could not be read: {why}', { why: why(error) }), '', button(t('Try again'), 'ghost', () => void start()))
			return
		}
		if (dead) return
		render()
		root.querySelector<HTMLElement>('.kdoors__filter')?.focus({ preventScroll: true })
	}

	root.addEventListener('keydown', (event) => {
		const key = event.key
		if (key === 'Escape') {
			event.preventDefault()
			event.stopPropagation()
			escape()
			return
		}
		if (key !== 'ArrowDown' && key !== 'ArrowUp') return
		const target = event.target as HTMLElement
		if (!target.matches('.kdoors__row, .kdoors__filter')) return
		const rows = Array.from(root.querySelectorAll<HTMLElement>('.kdoors__row'))
		const at = rows.indexOf(target)
		const next = rows[at + (key === 'ArrowDown' ? 1 : -1)] ?? (key === 'ArrowUp' ? root.querySelector<HTMLElement>('.kdoors__filter') : null)
		event.preventDefault()
		next?.focus()
	})
	root.addEventListener('focusin', (event) => {
		const id = (event.target as HTMLElement).closest<HTMLElement>('[data-door]')?.dataset.door
		if (!id) return
		for (const [key, dot] of dots) dot.classList.toggle('is-on', key === id)
		caption(doors.find((d) => d.id === id))
	})

	function escape(): void {
		if (busy) return
		if (armed) {
			armed = ''
			render()
			root.querySelector<HTMLElement>('.kdoors__filter')?.focus()
		} else if (selected) {
			selected = ''
			renderList()
			light()
			root.querySelector<HTMLElement>('.kdoors__filter')?.focus()
		} else host.leave()
	}

	void start()

	return {
		focus: () => root.querySelector<HTMLElement>('.kdoors__filter, .kdoors__back')?.focus(),
		escape,
		destroy: () => {
			dead = true
			root.remove()
			guard.remove()
		},
	}
}

window.__kommandoDoors = create
