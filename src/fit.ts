/**
 * Fit: will the open tasks fit into the coming days? Reads the person's own calendars and task lists
 * over CalDAV, shows each day with its meetings and the tasks poured into the gaps, and can reserve
 * those times as events (with one-click removal). Own bundle, loaded on first use.
 */
import {
	atMinute,
	blockIcs,
	buildDays,
	dayKey,
	deadline,
	plan,
	readMeetings,
	readTasks,
	type Block,
	type Day,
	type FitPlan,
	type Meeting,
	type Planned,
	type Settings,
	type Task,
} from './fit-core'
import type { FitHost, FitView } from './types'

interface Calendar {
	path: string
	uri: string
	name: string
	events: boolean
	todos: boolean
	writable: boolean
}

const MAX_CALENDARS = 20
const MAX_TASKS = 300
const SVG = (body: string) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"'
const CALDAV = 'urn:ietf:params:xml:ns:caldav'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', content = ''): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag)
	if (className) node.className = 'kfit__' + className
	if (content) node.textContent = content
	return node
}

/** Only our own fixed icon markup goes in this way; titles never do. */
function iconNode(markup: string, className = 'icon'): HTMLSpanElement {
	const node = el('span', className)
	node.setAttribute('aria-hidden', 'true')
	node.innerHTML = markup
	return node
}

function create(host: FitHost): FitView {
	const { t, locale } = host
	const root = el('div')
	root.className = 'kfit'
	host.mount.replaceChildren(root)

	const key = (name: string) => `kommando-fit-${name}:${host.uid}`
	function stored<T>(name: string, fallback: T): T {
		try {
			return (JSON.parse(localStorage.getItem(key(name)) ?? 'null') as T) ?? fallback
		} catch {
			return fallback
		}
	}
	function store(name: string, value: unknown): void {
		try {
			localStorage.setItem(key(name), JSON.stringify(value))
		} catch {
			/* private window: choices then only last while the card is open */
		}
	}

	const settings: Settings = { from: 9 * 60, to: 17 * 60, lunch: true, days: 5, guess: 30, ...stored<Partial<Settings>>('settings', {}) }
	const chosen = stored<Record<string, number>>('minutes', {})
	const left = new Set<string>(stored<string[]>('left', []))
	const openDays = new Set<string>()
	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

	let calendars: Calendar[] = []
	let tasks: Task[] = []
	let meetings: Meeting[] = []
	let notes: string[] = []
	let days: Day[] = []
	let result: FitPlan | null = null
	let dead = false
	let running = false
	let turn = 0
	let poured = false

	const number = (n: number) => n.toLocaleString(locale)
	const duration = (minutes: number) => {
		const h = Math.floor(minutes / 60)
		const m = Math.round(minutes % 60)
		if (!h) return t('{m} min', { m: number(m) })
		return m ? t('{h} h {m} min', { h: number(h), m: number(m) }) : t('{h} h', { h: number(h) })
	}
	const clock = (at: number) => new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
	const weekday = (at: number) => new Date(at).toLocaleDateString(locale, { weekday: 'short' })
	const shortDate = (at: number) => new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
	const when = (at: number) => `${weekday(at)} ${clock(at)}`
	const title = (task: Task) => task.title || t('(no title)')

	/* ------------------------------ CalDAV --------------------------- */

	const home = () => `calendars/${encodeURIComponent(host.uid)}/`
	const segment = (path: string) => path.split('/').map(encodeURIComponent).join('/')

	async function xml(method: string, path: string, body: string, depth: string): Promise<Element[]> {
		const response = await host.dav(method, path, body, { Depth: depth, 'Content-Type': 'application/xml' })
		const doc = new DOMParser().parseFromString(await response.text(), 'application/xml')
		return Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))
	}

	const hrefName = (node: Element) => decodeURIComponent((node.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? '').replace(/\/$/, '').split('/').pop() ?? '')

	async function listCalendars(): Promise<Calendar[]> {
		const nodes = await xml('PROPFIND', home(), `<?xml version="1.0"?><d:propfind ${NS}><d:prop><d:displayname/><d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/></d:prop></d:propfind>`, '1')
		return nodes.flatMap((node): Calendar[] => {
			if (!node.getElementsByTagNameNS(CALDAV, 'calendar').length) return []
			const uri = hrefName(node)
			// Calendars of others, birthdays and views made by apps are not the own working time.
			if (!uri || /_shared_by_|^contact_birthdays$|^app-generated/.test(uri)) return []
			const comps = Array.from(node.getElementsByTagNameNS(CALDAV, 'comp')).map((c) => c.getAttribute('name'))
			const privileges = node.getElementsByTagNameNS('DAV:', 'current-user-privilege-set')[0]
			return [{
				path: home() + segment(uri) + '/',
				uri,
				name: node.getElementsByTagNameNS('DAV:', 'displayname')[0]?.textContent || uri,
				events: comps.length === 0 || comps.includes('VEVENT'),
				todos: comps.includes('VTODO'),
				writable: !!privileges && ['write', 'bind', 'write-content'].some((p) => privileges.getElementsByTagNameNS('DAV:', p).length > 0),
			}]
		}).slice(0, MAX_CALENDARS)
	}

	async function report(calendar: Calendar, data: string, filter: string): Promise<Array<{ file: string; ics: string }>> {
		const body = `<?xml version="1.0"?><c:calendar-query ${NS}><d:prop>${data}</d:prop><c:filter><c:comp-filter name="VCALENDAR">${filter}</c:comp-filter></c:filter></c:calendar-query>`
		const nodes = await xml('REPORT', calendar.path, body, '1')
		return nodes.map((node) => ({ file: hrefName(node), ics: node.getElementsByTagNameNS(CALDAV, 'calendar-data')[0]?.textContent ?? '' }))
	}

	async function load(): Promise<void> {
		calendars = await listCalendars()
		const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
		const today = atMinute(Date.now(), 0)
		// Two working weeks never reach further than three calendar weeks.
		const from = stamp(today)
		const to = stamp(today + 22 * 86400_000)
		const nextMeetings: Meeting[] = []
		const nextTasks: Task[] = []
		const parents = new Set<string>()
		let failed = 0
		const jobs: Array<() => Promise<void>> = []
		for (const calendar of calendars) {
			if (calendar.events) {
				jobs.push(async () => {
					const found = await report(calendar, `<c:calendar-data><c:expand start="${from}" end="${to}"/></c:calendar-data>`, `<c:comp-filter name="VEVENT"><c:time-range start="${from}" end="${to}"/></c:comp-filter>`)
					for (const { file, ics } of found) nextMeetings.push(...readMeetings(ics, calendar.path + encodeURIComponent(file), host.email))
				})
			}
			if (calendar.todos) {
				jobs.push(async () => {
					const found = await report(calendar, '<c:calendar-data/>', '<c:comp-filter name="VTODO"><c:prop-filter name="COMPLETED"><c:is-not-defined/></c:prop-filter></c:comp-filter>')
					for (const { file, ics } of found) nextTasks.push(...readTasks(ics, calendar.uri, file, parents))
				})
			}
		}
		const queue = [...jobs]
		const worker = async () => {
			for (let job = queue.shift(); job && !dead; job = queue.shift()) await job().catch(() => void failed++)
		}
		await Promise.all([worker(), worker(), worker(), worker()])
		if (jobs.length && failed === jobs.length) throw new Error('unreadable')

		meetings = nextMeetings
		const open = nextTasks.filter((task) => !parents.has(task.uid))
		notes = []
		if (failed) notes.push(t('{n} calendars could not be read, so this plan is incomplete.', { n: number(failed) }))
		if (open.length < nextTasks.length) notes.push(t('Tasks with open subtasks are counted through their subtasks.'))
		open.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (a.priority || 6) - (b.priority || 6))
		if (open.length > MAX_TASKS) notes.push(t('Only the {n} most urgent of {total} open tasks are planned.', { n: number(MAX_TASKS), total: number(open.length) }))
		tasks = open.slice(0, MAX_TASKS)
	}

	/* ------------------------------ frame ---------------------------- */

	function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
		const node = el('button', className, label)
		node.type = 'button'
		node.addEventListener('click', onClick)
		return node
	}

	function header(): HTMLElement {
		const head = el('header', 'head')
		const back = button('', 'back', () => {
			if (!running) host.leave()
		})
		back.setAttribute('aria-label', t('Back'))
		back.append(iconNode(SVG('<path d="m14.5 5-7 7 7 7"/>')))
		head.append(back, iconNode(host.icon('fit'), 'mark'), el('h3', 'title', t('Will it fit?')), el('span', 'where', result && days.length ? `${shortDate(days[0].date)} – ${shortDate(days[days.length - 1].date)}` : ''), el('kbd', 'esc', 'esc'))
		return head
	}

	function message(lead: string, note = '', actions: HTMLElement[] = []): void {
		const stage = el('div', 'message')
		const line = el('p', 'lead', lead)
		line.setAttribute('role', 'status')
		stage.append(line)
		if (note) stage.append(el('p', 'note', note))
		if (actions.length) {
			const row = el('div', 'actions')
			row.append(...actions)
			stage.append(row)
		}
		result = null
		root.replaceChildren(header(), stage)
	}

	async function read(): Promise<void> {
		const mine = ++turn
		message(t('Reading your calendar and tasks …'))
		root.querySelector<HTMLElement>('.kfit__back')?.focus()
		try {
			await load()
		} catch {
			if (mine === turn && !dead) message(t('Your calendar could not be read'), '', [button(t('Try again'), 'ghost', () => void read())])
			return
		}
		if (mine !== turn || dead) return
		if (!tasks.length) {
			const actions: HTMLElement[] = []
			if (host.tasksApp) {
				const link = el('a', 'ghost', t('Open Tasks'))
				link.href = host.url('/apps/tasks/')
				actions.push(link)
			}
			message(t('No open tasks, so there is nothing to fit.'), t('Add tasks with a due date, in the Tasks app or with “task: …” here. Write “2h” or “45m” in a title to say how long it takes.'), actions)
			return
		}
		render()
		root.querySelector<HTMLElement>('.kfit__primary, .kfit__back')?.focus()
	}

	/* ------------------------------ board ---------------------------- */

	const planned = () => tasks.filter((task) => !left.has(task.uid))

	function compute(): void {
		const now = Date.now()
		days = buildDays(now, meetings, settings, openDays)
		result = plan(now, planned(), days, settings, chosen)
	}

	function verdict(p: FitPlan): { tone: string; head: string; line: string } {
		const late = p.items.filter((i) => i.verdict === 'late')
		const overdue = p.items.filter((i) => i.verdict === 'overdue')
		const lastDay = days.length ? `${weekday(days[days.length - 1].date)} ${shortDate(days[days.length - 1].date)}` : ''
		if (!p.items.length) return { tone: 'none', head: t('Nothing to plan'), line: t('Every task is left out or starts later.') }
		if (late.length) {
			return {
				tone: 'late',
				head: t('It will not fit.'),
				line: (late.length === 1 ? t('{time} of work cannot be done before it is due: “{name}”.', { time: duration(p.short), name: title(late[0].task) }) : t('{time} of work in {n} tasks cannot be done before it is due.', { time: duration(p.short), n: number(late.length) })),
			}
		}
		const extra: string[] = []
		if (overdue.length) extra.push(overdue.length === 1 ? t('1 task is already overdue and comes first.') : t('{n} tasks are already overdue and come first.', { n: number(overdue.length) }))
		if (p.unplaced) extra.push(t('{time} finds no room until {day}.', { time: duration(p.unplaced), day: lastDay }))
		if (p.finished !== null) extra.unshift(t('Dated work planned here is done by {when}.', { when: when(p.finished) }))
		else extra.unshift(t('Nothing is due in these days.'))
		extra.push(t('{time} stays free.', { time: duration(Math.max(0, p.free - p.used)) }))
		return { tone: p.unplaced || overdue.length ? 'tight' : 'fits', head: p.unplaced ? t('Nothing is late, but it is full.') : overdue.length ? t('It fits, after the overdue work.') : t('It fits.'), line: extra.join(' ') }
	}

	function meter(p: FitPlan): HTMLElement {
		const box = el('div', 'meter')
		const bar = el('div', 'meterbar')
		const all = Math.max(1, p.meetings + p.booked + p.used + Math.max(0, p.free - p.used) + p.unplaced)
		const legend = el('div', 'legend')
		const parts: Array<[string, number, string]> = [
			['meeting', p.meetings, t('Meetings')],
			['work', p.used + p.booked, t('Tasks')],
			['free', Math.max(0, p.free - p.used), t('Free')],
			['over', p.unplaced, t('No room')],
		]
		for (const [kind, minutes, label] of parts) {
			if (!minutes) continue
			const piece = el('i', 'piece')
			piece.dataset.kind = kind
			piece.style.width = `${(minutes / all) * 100}%`
			bar.append(piece)
			const item = el('span', 'key', `${label} ${duration(minutes)}`)
			item.dataset.kind = kind
			legend.append(item)
		}
		bar.setAttribute('aria-hidden', 'true')
		box.append(bar, legend)
		return box
	}

	function select(label: string, value: number, options: Array<[number, string]>, onChange: (value: number) => void, name: string): HTMLElement {
		const wrap = el('label', 'control')
		const node = el('select', 'select')
		node.dataset.focus = name
		for (const [v, text] of options) {
			const option = el('option', '', text)
			option.value = String(v)
			option.selected = v === value
			node.append(option)
		}
		node.addEventListener('change', () => {
			onChange(Number(node.value))
			store('settings', settings)
			render()
		})
		wrap.append(el('span', '', label), node)
		return wrap
	}

	function controls(): HTMLElement {
		const bar = el('div', 'controls')
		const hours = (from: number, to: number): Array<[number, string]> =>
			Array.from({ length: to - from + 1 }, (_, i) => [(from + i) * 60, clock(atMinute(Date.now(), (from + i) * 60))])
		const lunch = el('label', 'control')
		const check = el('input', 'check')
		check.type = 'checkbox'
		check.checked = settings.lunch
		check.dataset.focus = 'lunch'
		check.addEventListener('change', () => {
			settings.lunch = check.checked
			store('settings', settings)
			render()
		})
		lunch.append(check, el('span', '', t('Lunch break 12–13')))
		bar.append(
			select(t('Look ahead'), settings.days, [[5, t('5 working days')], [10, t('10 working days')]], (v) => (settings.days = v), 'days'),
			select(t('From'), settings.from, hours(5, 11), (v) => (settings.from = v), 'from'),
			select(t('Until'), settings.to, hours(13, 22), (v) => (settings.to = v), 'to'),
			select(t('Unsized tasks'), settings.guess, [15, 30, 45, 60, 90, 120].map((m) => [m, duration(m)] as [number, string]), (v) => (settings.guess = v), 'guess'),
			lunch,
		)
		return bar
	}

	function lanes(p: FitPlan, numbers: Map<string, number>): HTMLElement {
		const box = el('div', 'lanes')
		const span = settings.to - settings.from
		const x = (day: Day, at: number) => Math.max(0, Math.min(100, ((at - day.open) / (day.close - day.open)) * 100))
		const scale = el('div', 'scale')
		scale.setAttribute('aria-hidden', 'true')
		const step = span > 12 * 60 ? 4 : 2
		for (let minute = settings.from; minute <= settings.to; minute += step * 60) {
			const mark = el('span', '', String(minute / 60))
			mark.style.left = `${((minute - settings.from) / span) * 100}%`
			scale.append(mark)
		}
		box.append(scale)
		let order = 0
		const animate = !poured && !reduced
		for (const day of days) {
			const row = el('div', 'lane')
			const label = el('div', 'day')
			label.append(el('b', '', weekday(day.date)), el('span', '', shortDate(day.date)))
			const track = el('div', 'track')
			track.style.setProperty('--hours', String(span / 60))
			const put = (node: HTMLElement, start: number, end: number) => {
				node.style.left = `${x(day, start)}%`
				node.style.width = `${x(day, end) - x(day, start)}%`
				track.append(node)
			}
			if (settings.lunch) {
				const pause = el('i', 'lunch')
				put(pause, atMinute(day.date, 720), atMinute(day.date, 780))
			}
			const now = Date.now()
			if (now > day.open) put(el('i', 'past'), day.open, Math.min(now, day.close))
			for (const m of day.meetings) {
				if (m.end <= day.open || m.start >= day.close) continue
				const reserved = m.task && numbers.has(m.task)
				const node = el('div', reserved ? 'block is-booked' : 'meeting')
				node.title = `${clock(m.start)}–${clock(m.end)} ${m.title}`
				if (reserved) node.dataset.task = m.task
				// The number ties a narrow reserved piece to its task in the list.
				if (reserved) node.append(el('b', 'num', String(numbers.get(m.task))))
				node.append(el('span', 'label', m.title || t('(no title)')))
				put(node, m.start, m.end)
			}
			for (const item of p.items) {
				const n = numbers.get(item.task.uid) ?? 0
				for (const block of item.blocks) {
					if (dayKey(block.start) !== dayKey(day.date)) continue
					const node = button('', 'block', () => focusTask(item.task.uid))
					node.dataset.task = item.task.uid
					node.dataset.tone = block.late ? 'late' : item.verdict === 'overdue' ? 'overdue' : item.task.due === null ? 'undated' : 'ok'
					node.setAttribute('aria-label', `${title(item.task)}, ${when(block.start)}–${clock(block.end)}`)
					node.title = `${clock(block.start)}–${clock(block.end)} ${title(item.task)}`
					node.append(el('b', 'num', String(n)), el('span', 'label', title(item.task)))
					if (animate) {
						node.classList.add('is-pouring')
						node.style.animationDelay = `${Math.min(order++ * 70, 1600)}ms`
					}
					put(node, block.start, block.end)
				}
				// The moment the task is due, drawn on its day when it is in trouble.
				const due = deadline(item.task, settings)
				if (item.verdict === 'late' && due !== null && dayKey(due) === dayKey(day.date)) {
					const flag = el('i', 'flag')
					flag.style.left = `${x(day, due)}%`
					flag.title = t('“{name}” is due here', { name: title(item.task) })
					track.append(flag)
				}
			}
			if (day.allDay.length) {
				const key = dayKey(day.date)
				const chip = button('', day.off ? 'allday is-off' : 'allday', () => {
					if (openDays.has(key)) openDays.delete(key)
					else openDays.add(key)
					render()
				})
				const names = day.allDay.map((m) => m.title).filter(Boolean).join(', ') || t('All day')
				chip.textContent = day.off ? t('{name}: day left free. Plan it anyway', { name: names }) : t('{name}: planned anyway. Leave the day free', { name: names })
				chip.dataset.focus = 'day-' + key
				track.append(chip)
			}
			row.append(label, track)
			box.append(row)
		}
		return box
	}

	function highlight(uid: string | null): void {
		root.querySelector('.kfit__lanes')?.classList.toggle('has-focus', uid !== null)
		for (const node of root.querySelectorAll<HTMLElement>('.kfit__block')) node.classList.toggle('is-lit', node.dataset.task === uid)
	}

	function focusTask(uid: string): void {
		const row = Array.from(root.querySelectorAll<HTMLElement>('.kfit__task')).find((node) => node.dataset.task === uid)
		row?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
		row?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true })
	}

	function dueText(task: Task): string {
		if (task.due === null) return t('no due date')
		const date = `${weekday(task.due)} ${shortDate(task.due)}`
		return t('due {when}', { when: task.dueDateOnly ? date : `${date} ${clock(task.due)}` })
	}

	function slotText(item: Planned): string {
		if (item.verdict === 'late') return t('{time} too little before it is due', { time: duration(item.short) })
		const parts: string[] = []
		if (item.blocks.length) {
			const first = item.blocks[0]
			parts.push(item.blocks.length === 1 ? `${when(first.start)}–${clock(first.end)}` : t('{n} pieces, {start} to {end}', { n: number(item.blocks.length), start: when(first.start), end: when(item.blocks[item.blocks.length - 1].end) }))
		}
		if (item.booked) parts.push(t('{time} already reserved', { time: duration(item.booked) }))
		if (item.unplaced) parts.push(t('{time} without room', { time: duration(item.unplaced) }))
		if (item.verdict === 'overdue') parts.unshift(t('overdue'))
		return parts.join(' · ')
	}

	function row(task: Task, item: Planned | undefined, n: number): HTMLElement {
		const node = el('li', 'task')
		node.dataset.task = task.uid
		node.dataset.tone = !item ? 'off' : item.verdict === 'late' ? 'late' : item.verdict === 'overdue' ? 'overdue' : item.task.due === null ? 'undated' : 'ok'
		const check = el('input', 'check')
		check.type = 'checkbox'
		check.checked = !left.has(task.uid)
		check.dataset.focus = 'on-' + task.uid
		check.setAttribute('aria-label', t('Plan “{name}”', { name: title(task) }))
		check.addEventListener('change', () => {
			if (check.checked) left.delete(task.uid)
			else left.add(task.uid)
			store('left', [...left].slice(-500))
			render()
		})
		const text = el('div', 'tasktext')
		const name = host.tasksApp ? el('a', 'name', title(task)) : el('span', 'name', title(task))
		if (name instanceof HTMLAnchorElement) {
			name.href = host.url(`/apps/tasks/calendars/${encodeURIComponent(task.list)}/tasks/${encodeURIComponent(task.file)}`)
			name.target = '_blank'
			name.rel = 'noopener'
		}
		const calendar = calendars.find((c) => c.uri === task.list)?.name ?? task.list
		text.append(name, el('span', 'meta', `${dueText(task)} · ${calendar}`))
		if (item) text.append(el('span', 'slot', slotText(item)))
		const size = el('div', 'size')
		const minutes = item?.minutes ?? (chosen[task.uid] || task.estimate || settings.guess)
		const change = (delta: number) => {
			chosen[task.uid] = Math.max(15, Math.min(40 * 60, minutes + delta))
			store('minutes', chosen)
			render()
		}
		const step = minutes >= 180 ? 60 : minutes >= 60 ? 30 : 15
		const less = button('−', 'step', () => change(-step))
		less.setAttribute('aria-label', t('Shorter: {name}', { name: title(task) }))
		less.dataset.focus = 'less-' + task.uid
		less.disabled = !item || minutes <= 15
		const more = button('+', 'step', () => change(step))
		more.setAttribute('aria-label', t('Longer: {name}', { name: title(task) }))
		more.dataset.focus = 'more-' + task.uid
		more.disabled = !item
		const value = el('span', 'minutes', duration(minutes))
		const source = chosen[task.uid] ? t('your value') : task.estimate ? t('from the task') : t('assumed')
		value.title = source
		value.append(el('small', '', source))
		size.append(less, value, more)
		node.append(check, el('b', 'num', n ? String(n) : '–'), text, size)
		node.addEventListener('pointerenter', () => highlight(task.uid))
		node.addEventListener('pointerleave', () => highlight(null))
		node.addEventListener('focusin', () => highlight(task.uid))
		node.addEventListener('focusout', () => highlight(null))
		return node
	}

	const newBlocks = () => (result?.items ?? []).flatMap((i) => i.blocks)

	function render(): void {
		if (dead) return
		const scroll = root.querySelector('.kfit__body')?.scrollTop ?? 0
		const focus = (document.activeElement as HTMLElement | null)?.dataset?.focus
		compute()
		const p = result as FitPlan
		const numbers = new Map(p.items.map((item, i) => [item.task.uid, i + 1]))
		const body = el('div', 'body')
		const hero = el('div', 'hero')
		const { tone, head, line } = verdict(p)
		hero.dataset.tone = tone
		const sentence = el('div', 'verdict')
		sentence.setAttribute('role', 'status')
		sentence.append(el('h4', 'answer', head), el('p', 'line', line))
		hero.append(sentence, meter(p))
		body.append(hero, controls(), lanes(p, numbers))

		const list = el('ol', 'tasks')
		list.setAttribute('aria-label', t('Tasks in planning order'))
		for (const item of p.items) list.append(row(item.task, item, numbers.get(item.task.uid) ?? 0))
		for (const task of tasks.filter((x) => left.has(x.uid)).slice(0, 50)) list.append(row(task, undefined, 0))
		body.append(list)
		if (p.later.length) body.append(el('p', 'note', p.later.length === 1 ? t('1 task starts after these days and is not planned.') : t('{n} tasks start after these days and are not planned.', { n: number(p.later.length) })))
		body.append(el('p', 'note', t('Earliest due date goes first, long tasks are split into pieces of at least 30 minutes. Weekends are left free; calendars shared with you are not counted.')))
		for (const note of notes) body.append(el('p', 'warn', note))

		const foot = el('footer', 'foot')
		const held = reserved().length
		const n = newBlocks().length
		foot.append(el('span', 'promise', t('Only new events in your own calendar. Your tasks and meetings are not changed.')))
		if (held) {
			const undo = button(held === 1 ? t('Remove 1 reserved time') : t('Remove {n} reserved times', { n: number(held) }), 'ghost', () => void remove())
			undo.dataset.focus = 'undo'
			foot.append(undo)
		}
		const go = button(n === 1 ? t('Reserve 1 time in my calendar') : t('Reserve {n} times in my calendar', { n: number(n) }), 'primary', () => void reserve())
		go.dataset.focus = 'go'
		if (n) foot.append(go)

		root.replaceChildren(header(), body, foot)
		body.scrollTop = scroll
		if (focus) Array.from(root.querySelectorAll<HTMLElement>('[data-focus]')).find((node) => node.dataset.focus === focus)?.focus({ preventScroll: true })
		poured = true
	}

	/* ------------------------------ write ---------------------------- */

	/** A busy server can refuse a single write: up to two more tries, each after a longer moment. */
	async function write(...args: Parameters<FitHost['dav']>): Promise<void> {
		for (let attempt = 1; ; attempt++) {
			try {
				await host.dav(...args)
				return
			} catch (error) {
				if (attempt === 3 || !/HTTP (423|429|5\d\d)/.test((error as Error).message)) throw error
				await new Promise((done) => window.setTimeout(done, 900 * attempt))
			}
		}
	}

	const status = (error: unknown) => Number(/HTTP (\d+)/.exec((error as Error).message)?.[1] ?? 0)

	/** Deletes one event; true when it is certainly not there any more. */
	async function erase(path: string): Promise<boolean> {
		try {
			await write('DELETE', path)
			return true
		} catch (error) {
			// Removed by hand, or by an earlier try whose answer got lost.
			return status(error) === 404
		}
	}

	/**
	 * Every reserved time there is to remove: what was written from this browser, and what the calendar
	 * itself marks as reserved and still lies ahead (written from another device, say).
	 */
	function reserved(): string[] {
		const ahead = meetings.filter((m) => m.task && m.end > Date.now()).map((m) => m.file)
		return [...new Set([...stored<string[]>('blocks', []), ...ahead])]
	}

	async function reserve(): Promise<void> {
		const blocks: Block[] = newBlocks()
		if (running || !blocks.length) return
		const writable = calendars.filter((c) => c.events && c.writable)
		const target = writable.find((c) => c.uri === 'personal') ?? writable[0]
		if (!target) {
			notes = [...notes, t('There is no calendar you can write to.')]
			render()
			return
		}
		running = true
		message(t('Reserving …'))
		const journal = stored<string[]>('blocks', [])
		let failed = 0
		for (const block of blocks) {
			if (dead) break
			const uid = `kommando-fit-${crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)}`
			const path = target.path + uid + '.ics'
			// Noted before writing: an event must never exist without a way to remove it.
			journal.push(path)
			store('blocks', journal)
			try {
				await write('PUT', path, blockIcs(uid, block, Date.now()), { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' })
			} catch (error) {
				// 412: it is there, an earlier try wrote it and only the answer got lost.
				if (status(error) === 412) continue
				failed++
				if (await erase(path)) {
					journal.splice(journal.indexOf(path), 1)
					store('blocks', journal)
				}
			}
		}
		running = false
		if (dead) return
		await after(failed ? t('{n} times could not be reserved.', { n: number(failed) }) : '')
	}

	async function remove(): Promise<void> {
		const all = reserved()
		if (running || !all.length) return
		running = true
		message(t('Removing …'))
		const rest: string[] = []
		for (const path of all) {
			if (!(await erase(path))) rest.push(path)
		}
		store('blocks', rest)
		running = false
		if (dead) return
		await after(rest.length ? t('{n} times could not be removed.', { n: number(rest.length) }) : '')
	}

	/** Reads again, so the board shows what is really in the calendar now. */
	async function after(warning: string): Promise<void> {
		try {
			await load()
		} catch {
			message(t('Your calendar could not be read'), warning, [button(t('Try again'), 'ghost', () => void read())])
			return
		}
		if (dead) return
		if (warning) notes = [...notes, warning]
		if (!tasks.length) return void read()
		render()
		root.querySelector<HTMLElement>('.kfit__foot button')?.focus()
	}

	root.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return
		event.preventDefault()
		event.stopPropagation()
		if (!running) host.leave()
	})

	return {
		focus: () => void read(),
		escape: () => {
			if (!running) host.leave()
		},
		destroy: () => {
			dead = true
			turn++
			root.remove()
		},
	}
}

window.__kommandoFit = create
