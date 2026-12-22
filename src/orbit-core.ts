/**
 * Orbit, pure part: which ring something belongs to, where it is drawn, how the
 * arrow keys travel, and the note for the next meeting. No DOM, no network.
 */
import { normalize } from './parser'

export type ThingKind = 'event' | 'file' | 'talk' | 'card' | 'task'
export type Ring = 0 | 1 | 2

/** One thing that connects the two people. Every thing links to the real object. */
export interface Thing {
	id: string
	kind: ThingKind
	title: string
	/** Moment (ms) that decides the ring: the last change, or the date when that is nearer. */
	when: number
	/** Facts for the detail panel, already translated. */
	facts: Array<{ label: string; value: string }>
	/** One line that says why it is here. */
	reason: string
	href: string
	badge?: string
	folder?: boolean
	/** Unix ms of the last change, for the note. */
	changed?: number
	by?: 'me' | 'them'
	/** Text for the note, e.g. board or due date. */
	hint?: string
	/** The next shared meeting gets a marked place. */
	featured?: boolean
}

export interface Meeting {
	title: string
	location: string
	start: number
	end: number
	allDay: boolean
	day: string | null
	href: string
}

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

/** Whole calendar days from now to then in local time; immune to 23 and 25 hour days. */
export function dayDistance(now: Date, then: Date): number {
	const utc = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
	return Math.round((utc(then) - utc(now)) / 86400000)
}

export function ringOf(when: number, now: Date): Ring {
	const days = Math.abs(dayDistance(now, new Date(when)))
	return days === 0 ? 0 : days <= 7 ? 1 : 2
}

/** The moment closest to now; what is due tomorrow matters more than its edit three weeks ago. */
export function nearestMoment(now: Date, moments: Array<number | null | undefined>): number {
	const real = moments.filter((m): m is number => typeof m === 'number' && Number.isFinite(m) && m > 0)
	if (!real.length) return 0
	return real.reduce((best, m) => (Math.abs(m - now.getTime()) < Math.abs(best - now.getTime()) ? m : best))
}

/** "in 2 hours", "yesterday", "3 days ago"; a plain date beyond a month. */
export function relativeTime(when: number, now: Date, locale: string): string {
	const then = new Date(when)
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
	const days = dayDistance(now, then)
	if (Math.abs(days) > 30) {
		return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: then.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(then)
	}
	if (days !== 0) return rtf.format(days, 'day')
	const minutes = Math.round((when - now.getTime()) / 60000)
	if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute')
	return rtf.format(Math.trunc(minutes / 60), 'hour')
}

/** Offset of a zone from UTC in minutes at a given moment. */
export function zoneOffset(zone: string, at: Date): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
	}).formatToParts(at)
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
	const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
	return Math.round((local - Math.floor(at.getTime() / 60000) * 60000) / 60000)
}

/** Their wall clock and the difference to mine in minutes, or null for an unknown zone. */
export function localTime(zone: string, now: Date, locale: string, mine?: string): { clock: string; ahead: number } | null {
	try {
		return {
			clock: new Intl.DateTimeFormat(locale, { timeZone: zone, timeStyle: 'short' }).format(now),
			ahead: zoneOffset(zone, now) - (mine ? zoneOffset(mine, now) : -now.getTimezoneOffset()),
		}
	} catch {
		return null
	}
}

/* ------------------------------------------------------------------ */
/* Order and filter                                                    */
/* ------------------------------------------------------------------ */

/** Three rings, each with the thing nearest to now first. */
export function toRings(things: Thing[], now: Date): Thing[][] {
	const rings: Thing[][] = [[], [], []]
	for (const thing of things) rings[ringOf(thing.when, now)].push(thing)
	const distance = (t: Thing) => Math.abs(t.when - now.getTime())
	for (const ring of rings) {
		ring.sort((a, b) => Number(b.featured ?? false) - Number(a.featured ?? false) || distance(a) - distance(b) || a.id.localeCompare(b.id))
	}
	return rings
}

/** Every typed word must appear somewhere; accents and case do not matter. */
export function matches(query: string, ...haystack: string[]): boolean {
	const words = normalize(query).split(/\s+/).filter(Boolean)
	const text = normalize(haystack.join(' '))
	return words.every((word) => text.includes(word))
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export interface Point { x: number; y: number }
export interface Box extends Point { w: number; h: number }
export interface Placed extends Point { id: string; ring: Ring }
export interface OrbitLayout {
	radii: Array<{ rx: number; ry: number }>
	placed: Placed[]
	/** Things without a free place. They stay reachable through filter and list. */
	hidden: string[]
	centre: Box
	labels: Box[]
}

export const NODE = { w: 118, h: 60 }
const LABEL = { w: 116, h: 20 }
const GAP = 4
/** Below this the picture would be cramped, the list is used instead. */
export const MIN_STAGE = { w: 620, h: 470 }

export function overlaps(a: Box, b: Box, gap = 0): boolean {
	return Math.abs(a.x - b.x) * 2 < a.w + b.w + gap * 2 && Math.abs(a.y - b.y) * 2 < a.h + b.h + gap * 2
}

/**
 * Places the things on three ellipses around the origin. Never lets two boxes touch:
 * what does not fit is reported as hidden instead of being drawn on top of something.
 */
export function layoutOrbit(rings: string[][], width: number, height: number): OrbitLayout {
	const halfW = width / 2
	const halfH = height / 2
	const outer = { rx: halfW - NODE.w / 2 - 8, ry: halfH - NODE.h / 2 - 6 }
	const centre: Box = { x: 0, y: 0, w: 176, h: Math.min(168, height * 0.32) }
	const inner = { rx: Math.min(outer.rx * 0.52, 190), ry: centre.h / 2 + NODE.h / 2 + 4 }
	const radii = [0, 1, 2].map((i) => ({
		rx: inner.rx + ((outer.rx - inner.rx) * i) / 2,
		ry: inner.ry + ((outer.ry - inner.ry) * i) / 2,
	}))
	const labels: Box[] = radii.map((r) => ({ x: 0, y: -r.ry, ...LABEL }))
	const taken: Box[] = [centre, ...labels]
	const placed: Placed[] = []
	const hidden: string[] = []
	rings.forEach((ids, index) => {
		const ring = index as Ring
		const slots = ellipsePoints(radii[index].rx, radii[index].ry, 144)
		const free = (p: Point, extra: Box[]) => {
			const box = { ...p, ...NODE }
			return Math.abs(p.x) + NODE.w / 2 <= halfW && Math.abs(p.y) + NODE.h / 2 <= halfH
				&& !taken.some((t) => overlaps(box, t, GAP)) && !extra.some((t) => overlaps(box, t, GAP))
		}
		// Try evenly spread positions at several rotations, keep the one that seats most.
		let best: Array<{ id: string; p: Point }> = []
		let bestMoved = Infinity
		for (let turn = 0; turn < slots.length && ids.length; turn += 3) {
			const seats: Array<{ id: string; p: Point }> = []
			const boxes: Box[] = []
			let moved = 0
			ids.forEach((id, i) => {
				const ideal = turn + Math.round((i * slots.length) / ids.length)
				for (let step = 0; step <= slots.length / 2; step++) {
					const near = [ideal + step, ideal - step].map((n) => slots[((n % slots.length) + slots.length) % slots.length])
					const p = near.find((candidate) => free(candidate, boxes))
					if (p) {
						seats.push({ id, p })
						boxes.push({ ...p, ...NODE })
						moved += step
						return
					}
				}
			})
			if (seats.length > best.length || (seats.length === best.length && moved < bestMoved)) {
				best = seats
				bestMoved = moved
			}
			if (best.length === ids.length && bestMoved === 0) break
		}
		for (const { id, p } of best) {
			placed.push({ id, ring, x: Math.round(p.x), y: Math.round(p.y) })
			taken.push({ ...p, ...NODE })
		}
		const seated = new Set(best.map((s) => s.id))
		hidden.push(...ids.filter((id) => !seated.has(id)))
	})
	return { radii, placed, hidden, centre, labels }
}

/** Points at equal arc length, clockwise from the upper right. */
function ellipsePoints(rx: number, ry: number, count: number): Point[] {
	const fine = 1440
	const at = (i: number): Point => {
		const a = -Math.PI / 3 + (i / fine) * Math.PI * 2
		return { x: rx * Math.cos(a), y: ry * Math.sin(a) }
	}
	const lengths = [0]
	for (let i = 1; i <= fine; i++) {
		const a = at(i - 1)
		const b = at(i)
		lengths.push(lengths[i - 1] + Math.hypot(b.x - a.x, b.y - a.y))
	}
	const out: Point[] = []
	let i = 0
	for (let n = 0; n < count; n++) {
		const target = (lengths[fine] * n) / count
		while (lengths[i] < target) i++
		out.push(at(i))
	}
	return out
}

/* ------------------------------------------------------------------ */
/* Travel                                                              */
/* ------------------------------------------------------------------ */

export type Direction = 'up' | 'down' | 'left' | 'right'
export const CENTRE = 'centre'

/** The neighbour in a direction: straight ahead wins over near but sideways. */
export function travel(from: string, direction: Direction, placed: Array<Point & { id: string }>): string | null {
	const all = [{ id: CENTRE, x: 0, y: 0 }, ...placed]
	const start = all.find((p) => p.id === from) ?? all[0]
	let best: string | null = null
	let bestScore = Infinity
	for (const p of all) {
		if (p.id === start.id) continue
		const dx = p.x - start.x
		const dy = p.y - start.y
		const ahead = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy
		const aside = Math.abs(direction === 'left' || direction === 'right' ? dy : dx)
		if (ahead < 6) continue
		const score = ahead + aside * 2 + (aside > ahead * 2 ? 1000 : 0)
		if (score < bestScore) {
			best = p.id
			bestScore = score
		}
	}
	return best
}

/* ------------------------------------------------------------------ */
/* Note for the meeting                                                */
/* ------------------------------------------------------------------ */

export interface NoteTexts {
	title: string
	when: string
	where: string
	lastTime: string
	filesSince: string
	filesRecent: string
	openPoints: string
	notes: string
	nothingOpen: string
	noFiles: string
	unread: string
	missing: string
}

/** Files changed since the last meeting; without any, the five most recent ones. */
export function relevantFiles(things: Thing[], last: Meeting | null): { files: Thing[]; sinceLast: boolean } {
	const files = things.filter((t) => t.kind === 'file').sort((a, b) => (b.changed ?? b.when) - (a.changed ?? a.when) || a.id.localeCompare(b.id))
	const since = last ? files.filter((f) => (f.changed ?? f.when) >= last.end) : []
	return since.length ? { files: since.slice(0, 10), sinceLast: true } : { files: files.slice(0, 5), sinceLast: false }
}

/** Titles come from other people: they must stay text in the Markdown note. */
export function markdownText(value: string): string {
	return value.replace(/\s+/g, ' ').trim().replace(/([\\`*_[\]<>#|~])/g, '\\$1')
}

function link(title: string, href: string, origin: string): string {
	const text = markdownText(title) || '…'
	if (!href) return text
	const url = /^https?:/i.test(href) ? href : origin + href
	return `[${text}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')})`
}

export function meetingNote(input: {
	next: Meeting
	last: Meeting | null
	things: Thing[]
	unread: number
	missing: string[]
	texts: NoteTexts
	origin: string
	when: (m: Meeting) => string
}): { body: string; preview: Array<{ label: string; value: string }> } {
	const { next, last, things, texts, origin } = input
	const lines = [`# ${markdownText(texts.title)}`, '', `**${texts.when}:** ${input.when(next)}  `]
	if (next.location) lines.push(`**${texts.where}:** ${markdownText(next.location)}  `)
	if (last) lines.push(`**${texts.lastTime}:** ${link(last.title, last.href, origin)}, ${input.when(last)}  `)
	const { files, sinceLast } = relevantFiles(things, last)
	lines.push('', `## ${sinceLast ? texts.filesSince : texts.filesRecent}`, '')
	if (files.length) for (const f of files) lines.push(`- ${link(f.title, f.href, origin)}${f.hint ? `, ${markdownText(f.hint)}` : ''}`)
	else lines.push(texts.noFiles)
	const open = things.filter((t) => t.kind === 'card' || t.kind === 'task')
	lines.push('', `## ${texts.openPoints}`, '')
	for (const t of open) lines.push(`- [ ] ${link(t.title, t.href, origin)}${t.hint ? `, ${markdownText(t.hint)}` : ''}`)
	const talk = things.find((t) => t.kind === 'talk')
	if (input.unread > 0 && talk) lines.push(`- [ ] ${link(texts.unread, talk.href, origin)}`)
	else if (!open.length) lines.push(texts.nothingOpen)
	if (input.missing.length) lines.push('', `> ${texts.missing}: ${input.missing.join(', ')}`)
	lines.push('', `## ${texts.notes}`, '', '- ', '')

	const names = (list: Thing[], empty: string) => list.map((t) => `${t.title}${t.hint ? `  (${t.hint})` : ''}`).join('\n') || empty
	const unread = input.unread > 0 && talk ? [texts.unread] : []
	return {
		body: lines.join('\n'),
		preview: [
			{ label: texts.when, value: input.when(next) },
			...(next.location ? [{ label: texts.where, value: next.location }] : []),
			...(last ? [{ label: texts.lastTime, value: `${last.title}, ${input.when(last)}` }] : []),
			{ label: sinceLast ? texts.filesSince : texts.filesRecent, value: names(files, texts.noFiles) },
			{ label: texts.openPoints, value: [...(open.length ? [names(open, '')] : []), ...unread].join('\n') || texts.nothingOpen },
			...(input.missing.length ? [{ label: texts.missing, value: input.missing.join(', ') }] : []),
		],
	}
}
