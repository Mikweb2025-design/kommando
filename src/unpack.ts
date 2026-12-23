/**
 * Unpack: a pasted text on the left, what it asks for on the right, a thread from every card to
 * the words it comes from. Built as its own bundle, loaded on first use.
 */
import {
	analyse,
	buildIcs,
	dayStrip,
	keyToDate,
	addDays,
	dayKey,
	textRuns,
	type Analysis,
	type DayEvent,
	type DayStrip,
	type Extra,
	type Find,
} from './unpack-core'
import type { UnpackHost, UnpackView } from './types'

interface Guest {
	email: string
	name: string
}

interface Card {
	find: Find
	kind: 'event' | 'task'
	title: string
	date: string
	time: string
	minutes: number
	on: boolean
	/** The person has ticked or unticked it: nothing changes it behind their back. */
	touched: boolean
	invite: boolean
	status: 'idle' | 'working' | 'done' | 'failed' | 'undone'
	error: string
	href: string
	undo: (() => Promise<void>) | null
}

const SVG = 'http://www.w3.org/2000/svg'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag)
	if (className) node.className = 'kunpack__' + className
	if (text) node.textContent = text
	return node
}

/** Only our own fixed icon markup goes in this way; text never does. */
function iconNode(markup: string, className = 'icon'): HTMLSpanElement {
	const node = el('span', className)
	node.setAttribute('aria-hidden', 'true')
	node.innerHTML = markup
	return node
}

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

function create(host: UnpackHost): UnpackView {
	const { t, locale, boot } = host
	const root = el('div')
	root.className = 'kunpack'
	host.mount.replaceChildren(root)

	let text = host.text
	let written = ''
	let analysis: Analysis | null = null
	let cards: Card[] = []
	let keepNote = false
	let noteResult: { href: string; undo: () => Promise<void> } | null = null
	let running = false
	let finished = false
	let dead = false
	let frame = 0
	let dayTimer = 0
	/** name in the text -> the one account or contact it means, null when unclear */
	const guests = new Map<string, Guest | null>()
	/** day -> its events, null when the calendar could not be read */
	const days = new Map<string, DayEvent[] | null>()

	let main: HTMLElement | null = null
	let source: HTMLElement | null = null
	let column: HTMLElement | null = null
	let threads: SVGSVGElement | null = null
	let foot: HTMLElement | null = null

	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
	const fmt = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(date)
	const clock = (seconds: number) => fmt(new Date(seconds * 1000), { hour: '2-digit', minute: '2-digit' })

	/* ---------------------------------------------------------------- */

	function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
		const node = el('button', className, label)
		node.type = 'button'
		node.addEventListener('click', onClick)
		return node
	}

	function header(summary: Array<[string, string, number]>): HTMLElement {
		const head = el('header', 'head')
		const back = button('', 'back', () => host.leave())
		back.setAttribute('aria-label', t('Back'))
		back.append(iconNode('<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5-7 7 7 7"/></svg>'))
		const title = el('h3', 'title', t('Unpack'))
		head.append(back, iconNode(host.icon('unpack'), 'mark'), title)
		const chips = el('div', 'chips')
		chips.setAttribute('role', 'status')
		for (const [kind, label, count] of summary) {
			if (!count) continue
			const chip = el('span', 'chip')
			chip.dataset.kind = kind
			chip.append(el('b', '', String(count)), document.createTextNode(label))
			chips.append(chip)
		}
		head.append(chips, el('kbd', 'esc', 'esc'))
		return head
	}

	/* ------------------------------ paste ---------------------------- */

	function renderPaste(): void {
		analysis = null
		const stage = el('div', 'paste')
		const lead = el('p', 'lead', t('Paste a mail, a chat or the minutes of a meeting.'))
		lead.id = 'kunpack-lead'
		const area = el('textarea', 'area')
		area.value = text
		area.setAttribute('aria-labelledby', 'kunpack-lead')
		area.placeholder = t('Hi Anna, let’s meet on Tuesday at 10:00. Please send the offer by Friday …')
		area.maxLength = 30000
		const go = button(t('Unpack'), 'primary', () => {
			if (!area.value.trim()) {
				area.focus()
				return
			}
			text = area.value
			written = ''
			renderResult()
		})
		area.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
				event.preventDefault()
				go.click()
			}
		})
		area.addEventListener('input', () => host.keep(area.value))
		// Pasting into the empty field unpacks at once.
		area.addEventListener('paste', () => {
			if (!area.value) window.setTimeout(() => area.value.trim().length >= 40 && go.click(), 0)
		})
		const row = el('div', 'pasterow')
		row.append(el('span', 'privacy', t('The text is read in your browser. Nothing is created before you say so.')), el('kbd', '', 'Ctrl ↵'), go)
		stage.append(lead, area, row)
		root.replaceChildren(header([]), stage)
		area.focus()
	}

	/* ------------------------------ result --------------------------- */

	function today(): Date {
		return new Date()
	}

	function renderResult(): void {
		host.keep(text)
		text = text.replace(/\r/g, '')
		const chosen = keyToDate(written)
		// A day chosen by hand wins over a Date or Sent header in the text.
		const read = chosen ? text.replace(/^(?:date|sent|datum|gesendet|data|inviato|envoyé|enviado)\s*:.*$/gimu, (line) => ' '.repeat(line.length)) : text
		analysis = analyse(read, chosen ?? today())
		if (chosen) {
			const now = dayKey(today())
			for (const f of analysis.finds) {
				f.past = f.date !== '' && f.date < now
				f.checked = !f.past && f.why !== 'date'
			}
		}
		finished = false
		noteResult = null
		cards = analysis.finds.map((find) => ({
			find,
			kind: find.kind === 'task' ? 'task' : 'event',
			title: find.title,
			date: find.date,
			time: find.time,
			minutes: find.minutes || 60,
			on: find.checked,
			touched: false,
			invite: false,
			status: 'idle',
			error: '',
			href: '',
			undo: null,
		}))
		draw()
		void lookUpPeople()
		void loadDays()
	}

	function draw(): void {
		if (!analysis) return
		const a = analysis
		const extrasCount = a.extras.length
		const head = header([
			['event', t('Events'), cards.filter((c) => c.kind === 'event').length],
			['task', t('Tasks'), cards.filter((c) => c.kind === 'task').length],
			['extra', t('Links and numbers'), extrasCount],
		])
		main = el('div', 'main')
		if (!reduced) main.classList.add('is-entering')

		const left = el('section', 'left')
		left.setAttribute('aria-label', t('Your text'))
		const tools = el('div', 'lefthead')
		const label = el('label', 'written', t('Written on'))
		const date = el('input', 'input')
		date.type = 'date'
		date.value = written || a.written || dayKey(today())
		date.title = t('“Tomorrow” and weekdays count from this day')
		date.addEventListener('change', () => {
			written = date.value
			renderResult()
			root.querySelector<HTMLInputElement>('.kunpack__written input')?.focus()
		})
		label.append(date)
		tools.append(label, button(t('Change text'), 'link', renderPaste))
		source = el('div', 'source')
		source.tabIndex = 0
		paintSource()
		left.append(tools, source)

		column = el('section', 'cards')
		column.setAttribute('aria-label', t('What was found'))
		if (!cards.length) {
			const empty = el('div', 'empty')
			empty.append(
				iconNode(host.icon('unpack'), 'emptymark'),
				el('p', 'emptytitle', t('No date or request found here')),
				el('p', 'emptytext', t('Unpack looks for dates, times and sentences that ask for something, in English, German, Italian, French and Spanish. You can still keep the text as a note.')),
			)
			column.append(empty)
		}
		for (const card of cards) column.append(cardNode(card))
		if (a.extras.length) column.append(extrasNode(a.extras))
		if (a.truncated) column.append(el('p', 'warn', t('Only the first 20 000 characters were read.')))

		threads = document.createElementNS(SVG, 'svg')
		threads.setAttribute('class', 'kunpack__threads')
		threads.setAttribute('aria-hidden', 'true')
		main.append(left, column, threads)
		foot = el('footer', 'foot')
		root.replaceChildren(head, main, foot)
		drawFoot()
		for (const scroller of [main, source, column]) scroller.addEventListener('scroll', schedule, { passive: true })
		// The threads are measured again once the cards have stopped moving.
		column.addEventListener('animationend', schedule)
		schedule()
		if (!reduced) {
			const entering = main
			window.setTimeout(() => entering.classList.remove('is-entering'), 1100)
		}
	}

	function paintSource(): void {
		if (!source || !analysis) return
		const kinds = new Map(cards.map((c) => [c.find.id, c]))
		const nodes = textRuns(text.slice(0, 20000), analysis.finds, analysis.extras).map((run) => {
			if (!run.find && !run.extra) return document.createTextNode(run.text)
			const card = kinds.get(run.find)
			const span = el('span', run.mark ? 'mark-when' : run.find ? 'sentence' : 'extra', run.text)
			if (run.extra) span.classList.add('kunpack__extra')
			if (card) {
				span.dataset.find = run.find
				span.dataset.kind = card.kind
				span.classList.toggle('is-off', !card.on)
				span.addEventListener('mouseenter', () => activate(run.find))
				span.addEventListener('click', () => {
					const node = column?.querySelector<HTMLElement>(`[data-card="${run.find}"]`)
					node?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
					node?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
					activate(run.find)
				})
			}
			return span
		})
		source.replaceChildren(...nodes)
	}

	function extrasNode(extras: Extra[]): HTMLElement {
		const box = el('div', 'extras')
		box.append(el('h4', 'subhead', t('Links and numbers')))
		const list = el('div', 'extralist')
		const names: Record<Extra['kind'], string> = { link: t('Link'), email: t('Email'), phone: t('Phone'), money: t('Amount'), iban: 'IBAN' }
		for (const extra of extras) {
			const item = button('', 'copy', () => {
				void navigator.clipboard?.writeText(extra.value)
				note.textContent = t('Copied')
				window.setTimeout(() => (note.textContent = names[extra.kind]), 1400)
			})
			const note = el('small', '', names[extra.kind])
			const value = el('span', '', extra.value)
			item.append(note, value)
			item.title = t('Copy')
			if (extra.kind === 'iban') {
				const check = el('em', extra.valid ? 'ok' : 'bad', extra.valid ? t('check digits match') : t('check digits do not match'))
				item.append(check)
			}
			list.append(item)
		}
		box.append(list)
		return box
	}

	function reason(card: Card): string {
		const why = { meeting: t('Sounds like a meeting'), deadline: t('Has a deadline'), request: t('Asks for something'), date: t('A date without a clear request') }[card.find.why]
		return card.find.past ? `${why} · ${t('already past')}` : why
	}

	function cardNode(card: Card): HTMLElement {
		const id = card.find.id
		const node = el('article', 'card')
		node.dataset.card = id
		node.dataset.kind = card.kind
		node.style.setProperty('--i', String(cards.indexOf(card)))
		node.classList.toggle('is-off', !card.on && card.status === 'idle')
		node.addEventListener('mouseenter', () => activate(id))
		node.addEventListener('focusin', () => activate(id))

		const top = el('div', 'cardtop')
		const check = el('input', 'check')
		check.type = 'checkbox'
		check.checked = card.on
		check.disabled = card.status === 'done' || running
		check.setAttribute('aria-label', t('Create “{title}”', { title: card.title }))
		check.addEventListener('change', () => {
			card.on = check.checked
			card.touched = true
			node.classList.toggle('is-off', !card.on)
			paintSource()
			drawFoot()
			schedule()
		})
		const kind = el('div', 'kinds')
		kind.setAttribute('role', 'group')
		kind.setAttribute('aria-label', t('Kind'))
		for (const [value, label, icon] of [['event', t('Event'), 'event'], ['task', t('Task'), 'task']] as const) {
			const choice = button(label, 'kind', () => {
				card.kind = value
				card.touched = true
				card.on = true
				redrawCard(card)
				paintSource()
				drawFoot()
				void loadDays()
				column?.querySelector<HTMLElement>(`[data-card="${id}"] [aria-pressed="true"]`)?.focus()
			})
			choice.setAttribute('aria-pressed', String(card.kind === value))
			choice.disabled = card.status === 'done' || running
			choice.prepend(iconNode(host.icon(icon)))
			kind.append(choice)
		}
		top.append(check, kind, el('span', card.find.past ? 'why-past' : 'why', reason(card)))

		const title = el('input', 'input')
		title.classList.add('kunpack__name')
		title.value = card.title
		title.maxLength = 200
		title.disabled = card.status === 'done'
		title.setAttribute('aria-label', t('Title'))
		title.addEventListener('input', () => {
			card.title = title.value
			drawFoot()
		})

		const row = el('div', 'row')
		const field = (type: string, label: string, value: string, apply: (v: string) => void) => {
			const input = el('input', 'input')
			input.type = type
			input.value = value
			input.disabled = card.status === 'done'
			input.setAttribute('aria-label', label)
			input.title = label
			input.addEventListener('change', () => {
				apply(input.value)
				drawFoot()
				void loadDays()
				drawDay(card)
			})
			row.append(input)
			return input
		}
		field('date', card.kind === 'task' ? t('Due') : t('Day'), card.date, (v) => (card.date = v))
		if (card.kind === 'event') {
			field('time', t('Start (empty: all day)'), card.time, (v) => (card.time = v))
			const length = field('number', t('Minutes'), String(card.minutes), (v) => (card.minutes = Math.min(720, Math.max(5, Number(v) || 60))))
			length.min = '5'
			length.step = '5'
			length.classList.add('kunpack__minutes')
			// The unit stays with its number when the row wraps.
			const group = el('span', 'length')
			group.append(length, el('span', 'unit', t('min')))
			row.append(group)
		}

		node.append(top, title, row, el('div', 'day'), el('div', 'guests'), el('div', 'state'))
		drawParts(card, node)
		return node
	}

	function redrawCard(card: Card): void {
		const old = column?.querySelector<HTMLElement>(`[data-card="${card.find.id}"]`)
		if (old) {
			const active = old.contains(document.activeElement) ? document.activeElement : null
			const at = active ? [...old.querySelectorAll('input, button')].indexOf(active) : -1
			const fresh = cardNode(card)
			old.replaceWith(fresh)
			if (at >= 0) fresh.querySelectorAll<HTMLElement>('input, button')[at]?.focus()
		}
		schedule()
	}

	const cardElement = (card: Card) => column?.querySelector<HTMLElement>(`[data-card="${card.find.id}"]`) ?? null

	function stripFor(card: Card): DayStrip | null {
		const events = days.get(card.date)
		return card.kind === 'event' && events ? dayStrip(events, card.date, card.time, card.minutes, card.title) : null
	}

	function drawDay(card: Card, node = cardElement(card)): void {
		const box = node?.querySelector<HTMLElement>('.kunpack__day')
		if (!box) return
		box.replaceChildren()
		if (card.kind !== 'event' || card.status === 'done') return
		if (!card.date) {
			box.append(el('p', 'warn', t('Pick a day to create this event')))
			return
		}
		if (days.get(card.date) === null) {
			box.append(el('p', 'hint', t('Your calendar could not be read, so clashes are not shown')))
			return
		}
		const strip = stripFor(card)
		if (!strip) return
		const day = keyToDate(card.date) as Date
		const span = strip.toHour - strip.fromHour
		const bar = el('div', 'bar')
		bar.setAttribute('role', 'img')
		// A whole day has no place on a clock: only the hours already taken are drawn then.
		const drawBar = !!card.time || strip.blocks.length > 0
		const verdict = strip.already
			? t('Already in your calendar: {title}', { title: strip.already.title })
			: strip.clashes.length
				? t('Overlaps with {title} ({time})', { title: strip.clashes[0].title || t('an untitled event'), time: `${clock(strip.clashes[0].start)}–${clock(strip.clashes[0].end)}` })
				: card.time
					? t('Your calendar is free then')
					: t('All day')
		const dayName = fmt(day, { weekday: 'long', day: 'numeric', month: 'long' })
		bar.setAttribute('aria-label', `${dayName}. ${verdict}`)
		for (let hour = Math.ceil(strip.fromHour / 3) * 3; hour < strip.toHour; hour += 3) {
			const tick = el('i', 'tick')
			tick.style.left = ((hour - strip.fromHour) / span) * 100 + '%'
			tick.dataset.hour = String(hour)
			bar.append(tick)
		}
		const place = (className: string, left: number, width: number, title: string) => {
			const block = el('span', className)
			block.style.left = left + '%'
			block.style.width = width + '%'
			block.title = title
			bar.append(block)
		}
		for (const b of strip.blocks) place(b.clash ? 'busy-clash' : 'busy', b.left, b.width, b.title)
		if (strip.proposed) place('proposed', strip.proposed.left, strip.proposed.width, card.title)
		const caption = el('p', strip.already || strip.clashes.length ? 'clash' : 'free')
		caption.append(el('span', 'dayname', dayName), document.createTextNode(verdict))
		if (strip.allDay.length && !strip.already) caption.append(el('span', 'allday', t('All day: {title}', { title: strip.allDay[0] })))
		if (drawBar) box.append(bar)
		box.append(caption)
	}

	function drawParts(card: Card, node: HTMLElement): void {
		drawDay(card, node)
		const box = node.querySelector<HTMLElement>('.kunpack__guests') as HTMLElement
		box.replaceChildren()
		if (card.find.people.length) {
			const found = card.find.people.map((name) => guests.get(name)).filter((g): g is Guest => !!g)
			const unclear = card.find.people.filter((name) => guests.get(name) === null)
			if (card.kind === 'event' && found.length && card.status !== 'done') {
				if (boot.user.email) {
					const label = el('label', 'invite')
					const toggle = el('input', 'check')
					toggle.type = 'checkbox'
					toggle.checked = card.invite
					toggle.addEventListener('change', () => {
						card.invite = toggle.checked
						drawFoot()
					})
					const who = el('span', '', t('Send an invitation to {names}', { names: found.map((g) => g.name).join(', ') }))
					who.title = found.map((g) => g.email).join(', ')
					label.append(toggle, who)
					box.append(label)
				} else {
					box.append(el('p', 'hint', t('Add an email address to your profile to send invitations')))
				}
			}
			if (card.kind === 'event' && unclear.length) box.append(el('p', 'hint', t('No single match for {names}', { names: unclear.join(', ') })))
		}
		const state = node.querySelector<HTMLElement>('.kunpack__state') as HTMLElement
		state.replaceChildren()
		node.dataset.status = card.status
		if (card.status === 'working') state.append(el('span', 'working', t('Creating…')))
		if (card.status === 'done') {
			state.append(el('span', 'done', t('Created')))
			if (card.href) {
				const open = el('a', 'open', t('Open'))
				open.href = card.href
				state.append(open)
			}
		}
		if (card.status === 'failed') state.append(el('span', 'failed', `${t('Not created')}: ${card.error}`))
		if (card.status === 'undone') state.append(el('span', 'hint', t('Removed again')))
	}

	const ready = (card: Card) => card.on && card.status !== 'done' && card.title.trim() !== '' && (card.kind === 'task' || card.date !== '')

	const guestsOf = (card: Card) =>
		card.kind === 'event' && card.invite && boot.user.email ? card.find.people.map((n) => guests.get(n)).filter((g): g is Guest => !!g) : []

	function drawFoot(): void {
		if (!foot) return
		const todo = cards.filter(ready)
		const invites = new Set(todo.flatMap((c) => guestsOf(c).map((g) => g.email))).size
		// The footer is rebuilt often; a focused button keeps the focus.
		const held = foot.contains(document.activeElement) ? (document.activeElement as HTMLElement).className : ''
		foot.replaceChildren()
		if (held) queueMicrotask(() => foot?.querySelector<HTMLElement>('.' + CSS.escape(held.split(' ')[0]))?.focus())
		const keep = el('label', 'keep')
		const toggle = el('input', 'check')
		toggle.type = 'checkbox'
		toggle.checked = keepNote || !!noteResult
		toggle.disabled = !!noteResult || running
		toggle.addEventListener('change', () => {
			keepNote = toggle.checked
			drawFoot()
			foot?.querySelector<HTMLInputElement>('.kunpack__keep input')?.focus()
		})
		keep.append(toggle, el('span', '', boot.apps.notes ? t('Keep the text as a note') : t('Keep the text as a file')))
		if (noteResult) {
			const open = el('a', 'open', t('Open'))
			open.href = noteResult.href
			keep.append(open)
		}
		foot.append(keep)
		const status = el('span', 'progress')
		status.setAttribute('role', 'status')
		const created = cards.filter((c) => c.status === 'done').length + (noteResult ? 1 : 0)
		if (finished) status.textContent = t('Created: {count}', { count: created })
		foot.append(status)
		if (created && !running) foot.append(button(t('Undo all'), 'secondary', () => void undoAll()))
		const count = todo.length + (keepNote && !noteResult ? 1 : 0)
		const label = running
			? t('Creating…')
			: invites
				? t('Create {count} and send invitations: {invites}', { count, invites })
				: t('Create: {count}', { count })
		if (count || !finished) {
			const go = button(label, 'primary', () => void run())
			go.disabled = running || !count
			foot.append(go)
		} else {
			foot.append(button(t('Done'), 'primary', () => host.close()))
		}
	}

	/* ------------------------------ threads -------------------------- */

	let active = ''

	function activate(id: string): void {
		if (active === id) return
		active = id
		root.querySelectorAll<HTMLElement>('[data-find], [data-card], [data-thread]').forEach((node) => {
			node.classList.toggle('is-active', (node.dataset.find ?? node.dataset.card ?? node.dataset.thread) === id)
		})
	}

	function schedule(): void {
		cancelAnimationFrame(frame)
		frame = requestAnimationFrame(drawThreads)
	}

	function drawThreads(): void {
		if (!threads || !main || !source || !column) return
		const base = main.getBoundingClientRect()
		const left = source.getBoundingClientRect()
		const right = column.getBoundingClientRect()
		// Side by side only; stacked on a phone there is nothing to connect.
		if (right.left < left.right) {
			threads.replaceChildren()
			return
		}
		const paths: SVGElement[] = []
		for (const card of cards) {
			const spans = source.querySelectorAll<HTMLElement>(`[data-find="${card.find.id}"]`)
			const node = cardElement(card)
			if (!spans.length || !node) continue
			const from = spans[0].getClientRects()[0]
			const to = node.getBoundingClientRect()
			if (!from) continue
			const y1 = from.top + from.height / 2
			const y2 = to.top + 24
			if (y1 < left.top || y1 > left.bottom || y2 < right.top || y2 > right.bottom) continue
			const x1 = left.right - base.left
			const x2 = to.left - base.left
			const a = y1 - base.top
			const b = y2 - base.top
			const bend = (x2 - x1) * 0.55
			const path = document.createElementNS(SVG, 'path')
			path.setAttribute('d', `M${x1} ${a} C${x1 + bend} ${a} ${x2 - bend} ${b} ${x2} ${b}`)
			path.setAttribute('pathLength', '1')
			path.style.setProperty('--i', String(cards.indexOf(card)))
			const dot = document.createElementNS(SVG, 'circle')
			dot.setAttribute('cx', String(x2))
			dot.setAttribute('cy', String(b))
			dot.setAttribute('r', '3.5')
			const start = document.createElementNS(SVG, 'circle')
			start.setAttribute('cx', String(x1))
			start.setAttribute('cy', String(a))
			start.setAttribute('r', '2.5')
			for (const part of [path, start, dot]) {
				part.dataset.thread = card.find.id
				part.dataset.kind = card.kind
				part.classList.toggle('is-off', !card.on)
				part.classList.toggle('is-active', active === card.find.id)
				paths.push(part)
			}
		}
		threads.replaceChildren(...paths)
	}

	/* ------------------------------ data ----------------------------- */

	async function lookUpPeople(): Promise<void> {
		const names = [...new Set(cards.flatMap((c) => c.find.people))].filter((n) => !guests.has(n)).slice(0, 10)
		for (const name of names) {
			let match: Guest | null = null
			if (name.includes('@')) {
				match = { email: name, name }
			} else {
				const wanted = words(name)
				const hits = (await host.people(name).catch(() => [])).filter(
					(p) => p.email && p.id !== boot.user.uid && wanted.every((w) => words(`${p.label} ${p.id}`).includes(w)),
				)
				if (hits.length === 1) match = { email: hits[0].email as string, name: hits[0].label }
			}
			if (match && match.email.toLowerCase() === (boot.user.email ?? '').toLowerCase()) continue
			guests.set(name, match)
		}
		if (dead || !names.length) return
		for (const card of cards) {
			const node = cardElement(card)
			if (node) drawParts(card, node)
		}
		schedule()
	}

	async function loadDays(): Promise<void> {
		window.clearTimeout(dayTimer)
		const wanted = [...new Set(cards.filter((c) => c.kind === 'event' && c.date).map((c) => c.date))].filter((d) => !days.has(d)).slice(0, 14)
		if (wanted.length) {
			const ranges = wanted
				.map((key) => {
					const start = keyToDate(key) as Date
					return `${start.getTime() / 1000}-${addDays(start, 1).getTime() / 1000}`
				})
				.join(',')
			try {
				const data = await host.api<{ days: DayEvent[][] }>('/api/unpack/days', { ranges })
				wanted.forEach((key, i) => days.set(key, data.days[i] ?? []))
			} catch {
				wanted.forEach((key) => days.set(key, null))
			}
		}
		if (dead) return
		for (const card of cards) {
			const already = stripFor(card)?.already
			if (already && !card.touched && card.on && card.status === 'idle') {
				card.on = false
				redrawCard(card)
				paintSource()
			} else {
				drawDay(card)
			}
		}
		drawFoot()
		schedule()
	}

	/* ------------------------------ write ---------------------------- */

	async function put(url: string, body: string): Promise<void> {
		const res = await fetch(url, {
			method: 'PUT',
			headers: { requesttoken: window.OC?.requestToken ?? '', 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' },
			credentials: 'same-origin',
			body,
		})
		if (!res.ok) throw new Error('HTTP ' + res.status)
	}

	async function remove(url: string): Promise<void> {
		const res = await fetch(url, { method: 'DELETE', headers: { requesttoken: window.OC?.requestToken ?? '' }, credentials: 'same-origin' })
		if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status)
	}

	function refresh(card: Card): void {
		if (dead) return
		redrawCard(card)
		drawFoot()
	}

	async function run(): Promise<void> {
		if (running) return
		const todo = cards.filter(ready)
		running = true
		drawFoot()
		let targets: Awaited<ReturnType<UnpackHost['targets']>> = { events: null, tasks: null }
		let targetError = ''
		if (todo.length) {
			try {
				targets = await host.targets(todo.some((c) => c.kind === 'task'))
			} catch (error) {
				targetError = error instanceof Error ? error.message : String(error)
			}
		}
		for (const card of todo) {
			card.status = 'working'
			refresh(card)
			try {
				const target = card.kind === 'event' ? targets.events : targets.tasks
				if (!target) throw new Error(targetError || t('No calendar you can write to'))
				const uid = 'unpack-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
				const quote = text.slice(card.find.span.from, card.find.span.to)
				const invited = guestsOf(card)
				const ics = buildIcs(
					card.kind === 'event' ? 'VEVENT' : 'VTODO',
					{
						uid,
						title: card.title.trim(),
						date: card.date,
						time: card.kind === 'event' ? card.time : '',
						minutes: card.minutes,
						description: `${t('From a pasted text:')}\n“${quote}”`,
						organizer: invited.length ? { email: boot.user.email as string, name: boot.user.displayName } : undefined,
						attendees: invited,
					},
					new Date(),
				)
				const url = target.url + uid + '.ics'
				await put(url, ics)
				card.undo = () => remove(url)
				card.status = 'done'
				card.href = ''
				const path = encodeURIComponent(target.uri)
				if (card.kind === 'event' && boot.apps.calendar) {
					card.href = host.url('/apps/calendar/edit/' + btoa(new URL(url, window.location.href).pathname))
				} else if (card.kind === 'task' && boot.apps.tasks) {
					card.href = host.url(`/apps/tasks/calendars/${path}/tasks/${uid}.ics`)
				}
			} catch (error) {
				card.status = 'failed'
				card.error = error instanceof Error ? error.message : String(error)
			}
			refresh(card)
		}
		if (keepNote && !noteResult) {
			try {
				const first = analysis?.subject || text.split('\n').find((line) => line.trim())?.trim() || t('Unpacked text')
				noteResult = await host.saveNote(first.slice(0, 60), text)
				keepNote = false
			} catch (error) {
				const failed = el('p', 'warn', `${t('The text could not be kept')}: ${error instanceof Error ? error.message : String(error)}`)
				column?.prepend(failed)
			}
		}
		running = false
		finished = true
		// Every checkbox and switch was locked while writing.
		for (const card of cards) redrawCard(card)
		drawFoot()
		foot?.querySelector<HTMLButtonElement>('.kunpack__primary')?.focus()
	}

	async function undoAll(): Promise<void> {
		running = true
		drawFoot()
		for (const card of cards) {
			if (card.status !== 'done' || !card.undo) continue
			try {
				await card.undo()
				card.status = 'undone'
				card.on = false
			} catch (error) {
				card.error = error instanceof Error ? error.message : String(error)
			}
		}
		if (noteResult) {
			try {
				await noteResult.undo()
				noteResult = null
			} catch {
				/* the link stays, so it can be removed by hand */
			}
		}
		running = false
		finished = false
		days.clear()
		for (const card of cards) redrawCard(card)
		paintSource()
		drawFoot()
		void loadDays()
	}

	/* ---------------------------------------------------------------- */

	// Keys typed here are not for the page behind the palette.
	const keys = (event: KeyboardEvent) => {
		// Tab goes on to the palette, which keeps the focus inside the dialog.
		if (event.key !== 'Tab') event.stopPropagation()
		if (event.key === 'Escape') {
			event.stopPropagation()
			event.preventDefault()
			host.leave()
		}
	}
	host.mount.addEventListener('keydown', keys)
	window.addEventListener('resize', schedule)
	const observer = new ResizeObserver(schedule)
	observer.observe(host.mount)

	if (text.trim()) renderResult()
	else renderPaste()

	return {
		focus: () => {
			const target =
				root.querySelector<HTMLElement>('textarea') ??
				root.querySelector<HTMLElement>('.kunpack__primary:not(:disabled)') ??
				root.querySelector<HTMLElement>('.kunpack__back')
			target?.focus({ preventScroll: true })
		},
		destroy: () => {
			dead = true
			cancelAnimationFrame(frame)
			observer.disconnect()
			window.removeEventListener('resize', schedule)
			host.mount.removeEventListener('keydown', keys)
			host.mount.replaceChildren()
		},
	}
}

window.__kommandoUnpack = create
