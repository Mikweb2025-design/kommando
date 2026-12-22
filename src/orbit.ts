/**
 * Orbit: everything between you and one person. Its own bundle, loaded by the palette on
 * first use. The palette passes in what it already has (OCS, translations, icons, commands),
 * so nothing is bundled twice.
 */
import {
	CENTRE,
	MIN_STAGE,
	layoutOrbit,
	localTime,
	matches,
	meetingNote,
	nearestMoment,
	relativeTime,
	toRings,
	travel,
	type Direction,
	type Meeting,
	type Placed,
	type Thing,
} from './orbit-core'
import type { OrbitAction, OrbitHost, OrbitView } from './types'

type Source = 'status' | 'profile' | 'agenda' | 'files' | 'talk' | 'deck'
type SourceState = 'pending' | 'done' | 'failed'

interface Profile {
	headline?: string | null
	role?: string | null
	organisation?: string | null
	timezone?: string
	actions?: Array<{ id: string; target?: string }>
}

interface AgendaEvent { id: string; title: string; location: string; start: number; end: number; allDay: boolean; day: string | null; href: string }
interface Agenda {
	matched: boolean
	meetings: { next: AgendaEvent | null; last: AgendaEvent | null }
	tasks: Array<{ id: string; title: string; due: number | null; changed: number | null; href: string }>
}
interface SharedFile { id: number; name: string; path: string; folder: boolean; changed: number; shared: number; by: 'me' | 'them' }
interface Room { token: string; type: number; name: string; unreadMessages?: number; lastActivity?: number }

const MAX_BOARDS = 10
const MAX_CARDS = 12
const SVG = 'http://www.w3.org/2000/svg'

function h(tag: string, attrs: Record<string, string> = {}, ...children: Array<Node | string | null>): HTMLElement {
	const node = document.createElement(tag)
	for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
	for (const child of children) if (child !== null) node.append(child)
	return node
}

function openOrbit(host: OrbitHost): OrbitView {
	const { person, boot, locale, t } = host
	const uid = person.uid ?? ''
	const name = person.label
	const things: Partial<Record<Source, Thing[]>> = {}
	const sources = new Map<Source, SourceState>()
	const waiting: Array<Promise<unknown>> = []
	const limits: string[] = []
	let profile: Profile = {}
	let status = ''
	let statusText = ''
	let room: Room | null = null
	let next: Meeting | null = null
	let last: Meeting | null = null
	let query = ''
	let selected = CENTRE
	let stageSelected = CENTRE
	let placed: Placed[] = []
	let wantsList = false
	let gathering = false
	let alive = true
	let email = person.email ?? ''
	let phone = person.phone ?? ''

	/* ---------------------------------------------------------- */
	/* Frame                                                       */
	/* ---------------------------------------------------------- */

	const rings = document.createElementNS(SVG, 'svg')
	rings.setAttribute('class', 'korbit__rings')
	rings.setAttribute('aria-hidden', 'true')
	const nodes = h('div', { class: 'korbit__nodes' })
	const stage = h('div', { class: 'korbit__stage' })
	stage.append(rings, nodes)
	const listBox = h('div', { class: 'korbit__list' })
	const field = h('div', { class: 'korbit__field', id: 'kommando-orbit-things', role: 'listbox', 'aria-label': t('Things between you and {name}', { name }) }, stage, listBox)
	const detail = h('div', { class: 'korbit__detail' })
	const actionsBox = h('div', { class: 'korbit__actions', id: 'kommando-orbit-actions', role: 'listbox', 'aria-label': t('Actions') })
	const sourceBox = h('div', { class: 'korbit__sources' })
	const panel = h('aside', { class: 'korbit__panel' }, detail, actionsBox, sourceBox)
	const live = h('div', { class: 'kommando__sr-only', role: 'status', 'aria-live': 'polite' })
	const key = (label: string) => h('kbd', {}, label)
	const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl'
	const prepareHint = h('span', { hidden: '' }, key(mod), key('↵'), ' ' + t('prepare meeting'))
	const footer = h('footer', { class: 'kommando__footer korbit__footer' },
		h('span', {}, key('←'), key('↑'), key('↓'), key('→'), ' ' + t('travel')),
		h('span', {}, key('↵'), ' ' + t('open')),
		h('span', {}, key('Tab'), ' ' + t('next')),
		prepareHint,
		h('span', { class: 'korbit__footer-end' }, key('esc'), ' ' + t('back')),
	)
	const root = h('section', { class: 'korbit', 'aria-label': t('Orbit: {name}', { name }) }, h('div', { class: 'korbit__main' }, field, panel), footer, live)
	const element = h('div', { class: 'korbit__centre', id: 'korbit-' + CENTRE, role: 'option', 'data-id': CENTRE })
	/** One image for the whole visit; without it the initials stay visible. */
	let picture: HTMLElement | null = uid ? h('img', { alt: '', src: host.url(`/avatar/${encodeURIComponent(uid)}/128/dark`) }) : null
	picture?.addEventListener('error', () => {
		picture?.remove()
		picture = null
	})
	const nodeById = new Map<string, HTMLElement>()
	nodes.append(element)
	host.mount.replaceChildren(root)

	/* ---------------------------------------------------------- */
	/* Data                                                        */
	/* ---------------------------------------------------------- */

	const sourceName: Record<Source, string> = {
		status: t('Status'), profile: t('Profile'), agenda: t('Calendar'), files: t('Files'), talk: 'Talk', deck: 'Deck',
	}

	function load(source: Source, work: () => Promise<void>): void {
		sources.set(source, 'pending')
		waiting.push(work().then(
			() => sources.set(source, 'done'),
			() => sources.set(source, 'failed'),
		).then(() => {
			if (!alive) return
			update()
			if (![...sources.values()].includes('pending')) announce()
		}))
	}

	/** Answers that mean "there is nothing for you here", not "something broke". */
	const quiet = (error: unknown) => {
		const code = (error as { response?: { status?: number } })?.response?.status
		if (code === 400 || code === 404) return null
		throw error
	}

	const time = (seconds: number | null | undefined) => (seconds ? seconds * 1000 : null)
	const ago = (ms: number) => relativeTime(ms, new Date(), locale)
	/** For the note, which is read later: a real date instead of "yesterday". */
	const dated = (label: string, ms: number) => `${label}: ${new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(ms)}`
	const fact = (label: string, value: string | null | undefined) => (value ? [{ label, value }] : [])

	function meetingWhen(m: Meeting): string {
		const day: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }
		if (m.allDay && m.day) {
			const [y, mo, d] = m.day.split('-').map(Number)
			return new Intl.DateTimeFormat(locale, day).format(new Date(y, mo - 1, d))
		}
		const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' })
		return `${new Intl.DateTimeFormat(locale, day).format(m.start)}, ${clock.formatRange(m.start, m.end)}`
	}

	function toMeeting(e: AgendaEvent | null): Meeting | null {
		if (!e) return null
		let start = e.start * 1000
		if (e.allDay && e.day) {
			const [y, mo, d] = e.day.split('-').map(Number)
			start = new Date(y, mo - 1, d).getTime()
		}
		return { ...e, title: e.title || t('Untitled meeting'), start, end: start + (e.end - e.start) * 1000 }
	}

	function eventThing(m: Meeting, isNext: boolean): Thing {
		const running = isNext && m.start <= Date.now()
		return {
			id: isNext ? 'event:next' : 'event:last',
			kind: 'event',
			title: m.title,
			when: running ? Date.now() : isNext ? m.start : m.end,
			reason: running ? t('You are both in this meeting now') : isNext ? t('Your next meeting together') : t('Your last meeting together'),
			facts: [...fact(t('When'), meetingWhen(m)), ...fact(t('Where'), m.location), ...(running ? [] : fact(isNext ? t('Starts') : t('Ended'), ago(isNext ? m.start : m.end)))],
			href: m.href,
			featured: isNext,
		}
	}

	async function loadAgenda(): Promise<void> {
		const data = await host.api<Agenda>('/api/orbit/agenda', uid ? { uid, email } : { email, name })
		next = toMeeting(data.meetings.next)
		last = toMeeting(data.meetings.last)
		if (!data.matched) limits.push(t('{name} shows no email address, so meetings cannot be matched.', { name }))
		things.agenda = [
			...(next ? [eventThing(next, true)] : []),
			...(last ? [eventThing(last, false)] : []),
			...data.tasks.map((task): Thing => {
				const due = time(task.due)
				const changed = time(task.changed)
				return {
					id: 'task:' + task.id,
					kind: 'task',
					title: task.title || t('Untitled task'),
					when: nearestMoment(new Date(), [due, changed]) || Date.now(),
					reason: t('Your open task that names {name}', { name }),
					facts: [...fact(t('Due'), due ? ago(due) : null), ...fact(t('Changed'), changed ? ago(changed) : null)],
					href: task.href,
					hint: due ? dated(t('Due'), due) : undefined,
				}
			}),
		]
	}

	const fileHref = (id: number | string) => host.url('/f/' + encodeURIComponent(String(id)))

	async function loadFiles(): Promise<void> {
		const data = await host.api<{ files: SharedFile[]; capped: boolean }>('/api/orbit/files', { uid })
		if (data.capped) limits.push(t('Only the newest shared files are shown.'))
		things.files = data.files.map((file) => {
			const changed = file.changed * 1000
			const shared = file.shared * 1000
			const reason = file.by === 'me' ? t('You shared this with {name}', { name }) : t('{name} shared this with you', { name })
			return {
				id: 'file:' + file.id,
				kind: 'file',
				title: file.name,
				when: Math.max(changed, shared),
				changed: Math.max(changed, shared),
				reason,
				facts: [...fact(t('Changed'), ago(changed)), ...fact(t('Shared'), shared ? ago(shared) : null), ...fact(t('Path'), file.path)],
				href: fileHref(file.id),
				folder: file.folder,
				by: file.by,
				hint: dated(t('Changed'), changed),
			}
		})
	}

	async function loadTalk(): Promise<void> {
		const rooms = (await host.ocs<Room[]>('/apps/spreed/api/v4/room', { noStatusUpdate: 1 })) ?? []
		room = rooms.find((r) => r.type === 1 && r.name === uid) ?? null
		if (!room) return
		const unread = room.unreadMessages ?? 0
		const active = time(room.lastActivity) ?? Date.now()
		const conversation: Thing = {
			id: 'talk:' + room.token,
			kind: 'talk',
			title: t('Conversation'),
			when: active,
			reason: t('Your conversation in Talk'),
			facts: [{ label: t('Unread'), value: unread ? String(unread) : t('nothing') }, ...fact(t('Last activity'), ago(active))],
			href: host.url('/call/' + encodeURIComponent(room.token)),
			badge: unread ? (unread > 99 ? '99+' : String(unread)) : undefined,
		}
		things.talk = [conversation]
		update()
		type Message = { timestamp: number; actorId?: string; messageParameters?: { file?: { id?: string | number; name?: string; path?: string } } }
		// Grouped by type: pictures and videos count as "media", documents as "file".
		const shared = await host.ocs<Record<string, Record<string, Message>>>(`/apps/spreed/api/v1/chat/${encodeURIComponent(room.token)}/share/overview`, { limit: 10 }).catch(quiet)
		const files = Object.values(shared ?? {}).flatMap((group) => Object.values(group ?? {})).flatMap((message): Thing[] => {
			const file = message.messageParameters?.file
			if (!file?.id) return []
			const when = message.timestamp * 1000
			return [{
				id: 'file:' + file.id,
				kind: 'file',
				title: file.name ?? '',
				when,
				changed: when,
				by: message.actorId === uid ? 'them' : 'me',
				reason: message.actorId === uid ? t('{name} sent this in Talk', { name }) : t('You sent this in Talk'),
				facts: [...fact(t('Shared'), ago(when)), ...fact(t('Path'), file.path)],
				href: fileHref(file.id),
				hint: dated(t('Shared'), when),
			}]
		})
		things.talk = [conversation, ...files]
	}

	interface Board {
		id: number; title: string; archived?: boolean; deletedAt?: number; lastModified?: number
		owner?: string | { uid?: string }; acl?: Array<{ type: number; participant?: string | { uid?: string } }>
	}
	interface Card {
		id: number; title: string; archived?: boolean; done?: string | null; deletedAt?: number; lastModified?: number; duedate?: string | null
		owner?: string | { uid?: string }; assignedUsers?: Array<{ type?: number; participant?: string | { uid?: string } }>
	}
	const who = (value?: string | { uid?: string }) => (typeof value === 'string' ? value : value?.uid ?? '')

	async function loadDeck(): Promise<void> {
		const all = (await host.get<Board[]>('/apps/deck/api/v1.0/boards')) ?? []
		// A board can only hold a card of both when the person is on it, directly or through a group.
		const common = all
			.filter((b) => !b.archived && !b.deletedAt && (who(b.owner) === uid || (Array.isArray(b.acl) ? b.acl : []).some((a) => a.type !== 0 || who(a.participant) === uid)))
			.sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
		if (common.length > MAX_BOARDS) limits.push(t('Only the {n} Deck boards changed last were checked.', { n: MAX_BOARDS }))
		const found = await Promise.all(common.slice(0, MAX_BOARDS).map(async (board) => {
			const stacks = (await host.get<Array<{ title: string; cards?: Card[] }>>(`/apps/deck/api/v1.0/boards/${board.id}/stacks`)) ?? []
			return stacks.flatMap((stack) => (stack.cards ?? []).flatMap((card): Thing[] => {
				const people = new Set([who(card.owner), ...(card.assignedUsers ?? []).filter((a) => !a.type).map((a) => who(a.participant))])
				if (card.archived || card.done || card.deletedAt || !people.has(uid) || !people.has(boot.user.uid)) return []
				const due = card.duedate ? new Date(card.duedate).getTime() : null
				const changed = time(card.lastModified)
				return [{
					id: 'card:' + card.id,
					kind: 'card',
					title: card.title,
					when: nearestMoment(new Date(), [due, changed]) || Date.now(),
					reason: t('You are both on this open card'),
					facts: [{ label: t('Board'), value: `${board.title} / ${stack.title}` }, ...fact(t('Due'), due ? ago(due) : null), ...fact(t('Changed'), changed ? ago(changed) : null)],
					href: host.url(`/apps/deck/board/${board.id}/card/${card.id}`),
					hint: [`${board.title} / ${stack.title}`, due ? dated(t('Due'), due) : ''].filter(Boolean).join(', '),
				}]
			}))
		}))
		const now = Date.now()
		things.deck = found.flat().sort((a, b) => Math.abs(a.when - now) - Math.abs(b.when - now)).slice(0, MAX_CARDS)
	}

	function start(): void {
		if (uid) {
			if (boot.apps.user_status) load('status', async () => {
				const data = await host.ocs<{ status?: string; message?: string | null }>(`/apps/user_status/api/v1/statuses/${encodeURIComponent(uid)}`).catch(quiet)
				status = data?.status ?? 'offline'
				statusText = data?.message ?? ''
			})
			load('profile', async () => {
				profile = (await host.ocs<Profile>(`/profile/${encodeURIComponent(uid)}`).catch(quiet)) ?? {}
				const target = (id: string, scheme: string) => {
					const value = profile.actions?.find((a) => a.id === id)?.target ?? ''
					return value.startsWith(scheme) ? decodeURIComponent(value.slice(scheme.length)) : ''
				}
				email = target('email', 'mailto:') || email
				phone = target('phone', 'tel:') || phone
			})
			if (boot.apps.files_sharing) load('files', loadFiles)
			if (boot.apps.spreed) load('talk', loadTalk)
			if (boot.apps.deck) load('deck', loadDeck)
		}
		if (uid || email) load('agenda', loadAgenda)
	}

	/** All things once; a file that was both shared and sent in Talk appears a single time. */
	function allThings(): Thing[] {
		const out = new Map<string, Thing>()
		for (const source of ['agenda', 'talk', 'deck', 'files'] as Source[]) {
			for (const thing of things[source] ?? []) {
				const seen = out.get(thing.id)
				out.set(thing.id, seen && seen.when > thing.when ? { ...thing, when: seen.when } : thing)
			}
		}
		return [...out.values()]
	}

	const kindName: Record<Thing['kind'], string> = { event: t('Meeting'), file: t('File'), talk: 'Talk', card: t('Deck card'), task: t('Task') }
	const visibleThings = () => allThings().filter((x) => matches(query, x.title, kindName[x.kind], x.reason, ...x.facts.map((f) => f.value)))

	/* ---------------------------------------------------------- */
	/* Actions                                                     */
	/* ---------------------------------------------------------- */

	interface Act { id: string; label: string; icon: string; run: () => void; primary?: boolean }

	function actions(): Act[] {
		const context = () => ({ person: { ...person, email, phone }, token: room?.token ?? '' })
		const act = (kind: OrbitAction, label: string, icon: string): Act => ({ id: 'act:' + kind, label, icon, run: () => host.act(kind, context()) })
		const list: Act[] = []
		if (next && boot.apps.notes) {
			list.push({ id: 'act:prepare', label: gathering ? t('Gathering…') : t('Prepare for the meeting'), icon: 'note', run: () => void prepare(), primary: true })
		}
		if (uid && boot.apps.spreed) list.push(act('message', t('Message'), 'talk'), act('call', t('Call'), 'phone'))
		if (email) list.push(act('mail', t('Mail'), 'mail'))
		if (uid && boot.apps.files_sharing) list.push(act('share', t('Share'), 'link'))
		if (email && boot.apps.calendar) list.push(act('schedule', t('Schedule'), 'event'))
		if (canDraw()) list.push({ id: 'act:view', label: wantsList ? t('Show as orbit') : t('Show as list'), icon: wantsList ? 'globe' : 'grid', run: toggleView })
		return list.filter((a) => !query.trim() || matches(query, a.label))
	}

	function toggleView(): void {
		wantsList = !wantsList
		selected = CENTRE
		update()
	}

	async function prepare(): Promise<void> {
		if (!next || gathering || !boot.apps.notes) return
		gathering = true
		update()
		// The note must not silently miss a source that is still on its way.
		await Promise.race([Promise.allSettled(waiting), new Promise((resolve) => window.setTimeout(resolve, 8000))])
		gathering = false
		if (!alive || !next) return
		const missing = [...sources].filter(([source, state]) => state !== 'done' && source !== 'status' && source !== 'profile').map(([source]) => sourceName[source])
		const unread = room?.unreadMessages ?? 0
		const title = matches(name, next.title) ? next.title : t('{meeting} with {name}', { meeting: next.title, name })
		const note = meetingNote({
			next, last, things: allThings(), unread, missing, origin: window.location.origin, when: meetingWhen,
			texts: {
				title, when: t('When'), where: t('Where'), lastTime: t('Last meeting'),
				filesSince: t('Files since your last meeting'), filesRecent: t('Recent shared files'), openPoints: t('Open points'), notes: t('Notes'),
				nothingOpen: t('No open points found.'), noFiles: t('No shared files found.'),
				unread: t('Unread messages in Talk: {n}', { n: unread }), missing: t('Could not be read'),
			},
		})
		update()
		host.act('note', { person, token: '', title, body: note.body, preview: note.preview })
	}

	/* ---------------------------------------------------------- */
	/* Drawing                                                     */
	/* ---------------------------------------------------------- */

	function canDraw(): boolean {
		return field.clientWidth >= MIN_STAGE.w && field.clientHeight >= MIN_STAGE.h
	}

	const ringNames = (hasFuture: boolean) => [t('Today'), t('This week'), hasFuture ? t('Earlier and later') : t('Earlier')]

	/** Icons come from the palette's own fixed set, never from data. */
	function icon(kind: string): HTMLElement {
		const span = h('span', { class: 'korbit__icon', 'aria-hidden': 'true' })
		span.innerHTML = host.icon(kind)
		return span
	}

	function spoken(thing: Thing): string {
		return [kindName[thing.kind], thing.title, thing.reason, ...thing.facts.slice(0, 2).map((f) => `${f.label}: ${f.value}`)].join(', ')
	}

	let shown: Thing[] = []
	let order: string[] = []

	function update(): void {
		if (!alive) return
		const now = new Date()
		shown = visibleThings()
		const grouped = toRings(shown, now)
		const drawing = canDraw() && !wantsList
		root.classList.toggle('is-list', !drawing)
		const names = ringNames(grouped[2].some((x) => x.when > now.getTime()))
		if (drawing) drawStage(grouped, names)
		else drawList(grouped, names)
		const acts = actions()
		order = [...(query.trim() ? [] : [CENTRE]), ...(drawing ? placed.map((p) => p.id) : grouped.flat().map((x) => x.id)), ...acts.map((a) => a.id)]
		// Someone typing "call" wants to call, not the file whose text contains the word.
		const typed = query.trim().toLocaleLowerCase(locale)
		const meant = typed.length > 2 ? acts.find((a) => a.label.toLocaleLowerCase(locale).startsWith(typed))?.id : undefined
		if (!order.includes(selected)) selected = meant ?? order[0] ?? ''
		drawActions(acts)
		drawSources()
		prepareHint.hidden = !(next && boot.apps.notes)
		select(selected, false)
	}

	function drawCentre(): void {
		const zone = profile.timezone ? localTime(profile.timezone, new Date(), locale) : null
		const states: Record<string, string> = {
			online: t('Online'), away: t('Away'), dnd: t('Do not disturb'), busy: t('Busy'), offline: t('Offline'), invisible: t('Offline'),
		}
		const line = statusText || (status ? states[status] ?? '' : person.uid ? '' : email)
		const avatar = h('span', { class: 'korbit__avatar', 'aria-hidden': 'true' }, name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase())
		if (picture) avatar.append(picture)
		if (status) avatar.append(h('i', { class: 'korbit__status', 'data-status': status }))
		const ahead = zone?.ahead ?? 0
		const hours = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Math.abs(ahead) / 60)
		const clock = zone ? (ahead === 0 ? zone.clock : `${zone.clock} · ${ahead > 0 ? t('{h} h ahead', { h: hours }) : t('{h} h behind', { h: hours })}`) : ''
		element.replaceChildren(
			avatar,
			h('b', { class: 'korbit__name' }, name),
			...(line ? [h('span', { class: 'korbit__line' }, line)] : []),
			...(clock ? [h('span', { class: 'korbit__line korbit__clock' }, clock)] : []),
		)
		element.setAttribute('aria-label', [name, status ? states[status] : '', statusText, zone ? t('Local time {time}', { time: clock }) : ''].filter(Boolean).join(', '))
	}

	function drawStage(grouped: Thing[][], names: string[]): void {
		if (element.parentElement !== nodes) nodes.prepend(element)
		const w = field.clientWidth
		const ht = field.clientHeight
		const layout = layoutOrbit(grouped.map((ring) => ring.map((x) => x.id)), w, ht)
		placed = layout.placed
		rings.setAttribute('viewBox', `${-w / 2} ${-ht / 2} ${w} ${ht}`)
		if (rings.childElementCount === 0) {
			for (let i = 0; i < 3; i++) {
				for (const cls of ['korbit__ring', 'korbit__glint']) {
					const ellipse = document.createElementNS(SVG, 'ellipse')
					ellipse.setAttribute('class', `${cls} is-${i}`)
					ellipse.setAttribute('pathLength', '100')
					rings.append(ellipse)
				}
			}
			const beam = document.createElementNS(SVG, 'line')
			beam.setAttribute('class', 'korbit__beam')
			rings.prepend(beam)
		}
		rings.querySelectorAll('ellipse').forEach((ellipse, i) => {
			const r = layout.radii[Math.floor(i / 2)]
			ellipse.setAttribute('rx', String(r.rx))
			ellipse.setAttribute('ry', String(r.ry))
		})
		nodes.querySelectorAll('.korbit__ring-name, .korbit__more, .korbit__empty').forEach((n) => n.remove())
		names.forEach((label, i) => {
			const tag = h('span', { class: 'korbit__ring-name', role: 'presentation' }, label)
			tag.style.top = `calc(50% - ${layout.radii[i].ry}px)`
			nodes.append(tag)
		})
		const byId = new Map(grouped.flat().map((x) => [x.id, x]))
		for (const [id, node] of nodeById) {
			if (placed.some((p) => p.id === id)) continue
			nodeById.delete(id)
			node.removeAttribute('id')
			node.setAttribute('aria-hidden', 'true')
			node.classList.add('is-gone')
			window.setTimeout(() => node.remove(), 220)
		}
		placed.forEach((p, index) => {
			const thing = byId.get(p.id) as Thing
			let node = nodeById.get(p.id)
			if (!node) {
				node = h('div', { class: 'korbit__node', role: 'option', id: 'korbit-' + p.id, 'data-id': p.id, 'data-group': thing.kind })
				nodeById.set(p.id, node)
				node.style.setProperty('--delay', `${Math.min(index * 24, 260)}ms`)
				nodes.append(node)
				// Starts at the centre and flies out to its ring.
				void node.offsetWidth
			}
			node.classList.toggle('is-featured', thing.featured === true)
			node.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`
			node.setAttribute('aria-label', spoken(thing))
			node.replaceChildren(
				h('span', { class: 'korbit__tile' }, icon(thing.folder ? 'folder' : thing.kind), thing.badge ? h('em', {}, thing.badge) : null),
				h('span', { class: 'korbit__title' }, thing.title),
			)
			node.classList.add('is-in')
		})
		if (layout.hidden.length) {
			const more = h('button', { type: 'button', class: 'korbit__more' }, t('{n} more in the list', { n: layout.hidden.length }))
			more.addEventListener('click', () => { toggleView(); host.input.focus() })
			nodes.append(more)
		}
		const text = emptyText()
		if (text) nodes.append(h('p', { class: 'korbit__empty' }, text))
	}

	function emptyText(): string {
		if (shown.length) return ''
		if (query.trim()) return t('Nothing here matches “{query}”.', { query: query.trim() })
		if ([...sources.values()].includes('pending')) return ''
		if ([...sources.values()].includes('failed')) return t('Nothing found in the sources that answered.')
		return t('Nothing between you and {name} yet. What you share, plan or discuss will appear here.', { name })
	}

	function drawList(grouped: Thing[][], names: string[]): void {
		placed = []
		for (const node of nodeById.values()) node.remove()
		nodeById.clear()
		const rows: HTMLElement[] = query.trim() ? [] : [element]
		grouped.forEach((ring, i) => {
			if (!ring.length) return
			rows.push(h('div', { class: 'korbit__group', role: 'presentation' }, names[i]))
			for (const thing of ring) {
				rows.push(h('div', { class: 'korbit__row', role: 'option', id: 'korbit-' + thing.id, 'data-id': thing.id, 'data-group': thing.kind, 'aria-label': spoken(thing) },
					h('span', { class: 'korbit__tile' }, icon(thing.folder ? 'folder' : thing.kind)),
					h('span', { class: 'korbit__row-text' }, h('b', {}, thing.title), h('span', {}, thing.reason)),
					thing.badge ? h('em', {}, thing.badge) : null,
					h('time', {}, ago(thing.when)),
				))
			}
		})
		const text = emptyText()
		if (text) rows.push(h('p', { class: 'korbit__empty' }, text))
		listBox.replaceChildren(...rows)
	}

	function drawActions(acts: Act[]): void {
		actionsBox.replaceChildren(...acts.map((a) => {
			const button = h('button', { type: 'button', tabindex: '-1', role: 'option', id: 'korbit-' + a.id, 'data-id': a.id, class: 'korbit__act' + (a.primary ? ' is-primary' : '') }, icon(a.icon), h('span', {}, a.label))
			return button
		}))
	}

	function drawSources(): void {
		const chips = [...sources].filter(([, state]) => state !== 'done').map(([source, state]) => {
			const text = state === 'failed' ? t('{source} could not be read', { source: sourceName[source] }) : sourceName[source]
			return h('span', { class: 'korbit__source', 'data-state': state }, text)
		})
		sourceBox.replaceChildren(...chips, ...limits.map((text) => h('span', { class: 'korbit__limit' }, text)))
		root.classList.toggle('is-loading', [...sources.values()].includes('pending'))
	}

	function drawDetail(thing: Thing | undefined): void {
		const row = (label: string, value: string, href = '', extra = '') => h('div', { class: 'korbit__fact' + extra }, h('span', {}, label), href ? h('a', { href, tabindex: '-1' }, value) : h('b', {}, value))
		if (thing) {
			detail.dataset.group = thing.kind
			detail.replaceChildren(
				h('span', { class: 'korbit__eyebrow' }, kindName[thing.kind]),
				h('h3', {}, thing.title),
				h('p', {}, thing.reason),
				...thing.facts.map((f) => row(f.label, f.value)),
				h('span', { class: 'korbit__enter' }, thing.href ? t('Enter opens it') : t('This app is not available to open it')),
			)
			return
		}
		detail.dataset.group = 'person'
		const facts = [
			...(profile.role || profile.organisation ? [row(t('Role'), [profile.role, profile.organisation].filter(Boolean).join(', '))] : []),
			...(email ? [row(t('Email'), email, 'mailto:' + email)] : []),
			...(phone ? [row(t('Phone'), phone, 'tel:' + phone.replace(/[^\d+]/g, ''))] : []),
			...(next ? [row(t('Next meeting'), `${next.title}, ${meetingWhen(next)}`, '', ' is-meeting')] : []),
			...(last ? [row(t('Last meeting'), `${last.title}, ${meetingWhen(last)}`, '', ' is-meeting')] : []),
		]
		detail.replaceChildren(
			h('span', { class: 'korbit__eyebrow' }, uid ? t('Person') : t('Contact')),
			h('h3', {}, name),
			...(profile.headline ? [h('p', {}, profile.headline)] : []),
			...facts,
			...(profileHref() ? [h('span', { class: 'korbit__enter' }, uid ? t('Enter opens the profile') : t('Enter opens the contact'))] : []),
		)
	}

	const profileHref = () => (uid ? host.url('/u/' + encodeURIComponent(uid)) : person.href ?? '')

	/* ---------------------------------------------------------- */
	/* Selection and keys                                          */
	/* ---------------------------------------------------------- */

	function select(id: string, scroll = true): void {
		selected = id
		if (!id.startsWith('act:')) stageSelected = id
		drawCentre()
		if (!id) host.input.removeAttribute('aria-activedescendant')
		root.querySelectorAll('[data-id]').forEach((node) => {
			const on = (node as HTMLElement).dataset.id === id
			node.classList.toggle('is-selected', on)
			node.setAttribute('aria-selected', String(on))
			if (on) {
				host.input.setAttribute('aria-activedescendant', node.id)
				if (scroll) node.scrollIntoView({ block: 'nearest' })
			}
		})
		const focus = id.startsWith('act:') ? stageSelected : id
		drawDetail(shown.find((x) => x.id === focus))
		const at = placed.find((p) => p.id === focus)
		const beam = rings.querySelector('.korbit__beam')
		if (beam) {
			beam.setAttribute('x2', String(at?.x ?? 0))
			beam.setAttribute('y2', String(at?.y ?? 0))
			beam.classList.toggle('is-on', !!at)
			beam.setAttribute('data-group', shown.find((x) => x.id === focus)?.kind ?? '')
		}
	}

	function step(delta: number): void {
		if (!order.length) return
		select(order[(order.indexOf(selected) + delta + order.length) % order.length])
	}

	function arrow(direction: Direction): void {
		const acts = order.filter((id) => id.startsWith('act:'))
		const onAction = selected.startsWith('act:')
		if (root.classList.contains('is-list')) {
			if (direction === 'up' || direction === 'down') return step(direction === 'up' ? -1 : 1)
			if (direction === 'right' && !onAction && acts[0]) return select(acts[0])
			if (direction === 'left' && onAction && order.includes(stageSelected)) return select(stageSelected)
			return
		}
		if (onAction) {
			const index = acts.indexOf(selected)
			if (direction === 'left' || (direction === 'up' && index === 0)) {
				if (order.includes(stageSelected)) select(stageSelected)
				return
			}
			const target = acts[index + (direction === 'up' ? -1 : 1)]
			if (target && direction !== 'right') select(target)
			return
		}
		const target = travel(selected, direction, placed)
		if (target && order.includes(target)) select(target)
		else if (direction === 'right' && acts[0]) select(acts[0])
	}

	function open(id: string): void {
		const act = actions().find((a) => a.id === id)
		if (act) {
			act.run()
			return
		}
		const href = id === CENTRE ? profileHref() : shown.find((x) => x.id === id)?.href
		if (href) host.navigate(href)
	}

	const arrows: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

	function onKey(event: KeyboardEvent): boolean {
		if (event.isComposing) return false
		const direction = arrows[event.key]
		if (event.key === 'Escape') {
			if (host.input.value) {
				host.input.value = ''
				filter('')
			} else host.leave()
		} else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void prepare()
		else if (event.key === 'Enter') open(selected)
		else if (event.key === 'Tab') step(event.shiftKey ? -1 : 1)
		else if (direction && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) arrow(direction)
		else return false
		event.preventDefault()
		event.stopPropagation()
		return true
	}

	function filter(value: string): void {
		query = value
		selected = query.trim() ? '' : CENTRE
		update()
	}

	const target = (event: Event) => (event.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id
	root.addEventListener('mousemove', (event) => {
		const id = target(event)
		if (id && id !== selected && id !== CENTRE) select(id, false)
	})
	root.addEventListener('click', (event) => {
		if ((event.target as HTMLElement).closest('a')) return
		const id = target(event)
		if (!id) return
		// The palette listens for clicks on its own rows further up.
		event.stopPropagation()
		select(id, false)
		if (id !== CENTRE) open(id)
		host.input.focus()
	})
	root.addEventListener('keydown', (event) => void onKey(event))

	function announce(): void {
		const failed = [...sources].filter(([, state]) => state === 'failed').map(([source]) => t('{source} could not be read', { source: sourceName[source] }))
		live.textContent = [t('Found: {n}', { n: allThings().length }), ...failed].join('. ')
	}

	const observer = new ResizeObserver(() => update())
	const tick = window.setInterval(drawCentre, 30000)
	host.input.setAttribute('aria-controls', 'kommando-orbit-things kommando-orbit-actions')
	start()
	update()
	observer.observe(field)

	return {
		key: onKey,
		filter,
		refresh: update,
		destroy: () => {
			alive = false
			observer.disconnect()
			window.clearInterval(tick)
			root.remove()
		},
	}
}

window.__kommandoOrbit = openOrbit
