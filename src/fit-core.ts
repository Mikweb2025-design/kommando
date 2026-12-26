/**
 * Fit: the pure part. Reads iCalendar text, works out how long tasks take, and places them into the
 * free time of the coming working days, earliest due date first. No DOM, no network.
 */

export const MIN_CHUNK = 30
const MINUTE = 60_000

/* ------------------------------ iCalendar ------------------------------ */

export interface IcsProp {
	value: string
	params: Record<string, string>
}

export type IcsComponent = Record<string, IcsProp[]>

/** All components of one kind ("VEVENT", "VTODO"); nested parts such as alarms are left out. */
export function parseIcs(text: string, kind: string): IcsComponent[] {
	const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')
	const out: IcsComponent[] = []
	let current: IcsComponent | null = null
	let nested = 0
	for (const line of lines) {
		const head = line.match(/^([A-Za-z0-9-]+)((?:;[^:;=]+=(?:"[^"]*"|[^:;"]*))*):(.*)$/)
		if (!head) continue
		const name = head[1].toUpperCase()
		if (name === 'BEGIN') {
			if (current) nested++
			else if (head[3].toUpperCase() === kind) current = {}
			continue
		}
		if (name === 'END') {
			if (nested) nested--
			else if (current && head[3].toUpperCase() === kind) {
				out.push(current)
				current = null
			}
			continue
		}
		if (!current || nested) continue
		const params: Record<string, string> = {}
		for (const m of head[2].matchAll(/;([^=;]+)=("[^"]*"|[^;]*)/g)) params[m[1].toUpperCase()] = m[2].replace(/^"|"$/g, '')
		;(current[name] ??= []).push({ value: head[3], params })
	}
	return out
}

const unescapeText = (value: string) => value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
export const escapeText = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

export const text = (c: IcsComponent, name: string) => unescapeText(c[name]?.[0]?.value ?? '').trim()

/** Minutes a time zone is ahead of UTC at one moment. */
function offset(at: number, zone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
	}).formatToParts(new Date(at))
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
	return (Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(at / 1000) * 1000) / MINUTE
}

export interface IcsTime {
	at: number
	/** Only a date was given; `at` is local midnight of that day. */
	dateOnly: boolean
}

export function parseTime(prop: IcsProp | undefined): IcsTime | null {
	const m = prop?.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
	if (!m) return null
	const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0))
	if (!m[4]) return { at: new Date(y, mo - 1, d).getTime(), dateOnly: true }
	const utc = Date.UTC(y, mo - 1, d, h, mi, s)
	if (m[7]) return { at: utc, dateOnly: false }
	const zone = prop?.params.TZID
	if (zone) {
		try {
			// Twice, so that a time next to a clock change gets the offset of its own side.
			const guess = utc - offset(utc, zone) * MINUTE
			return { at: utc - offset(guess, zone) * MINUTE, dateOnly: false }
		} catch {
			/* a zone this browser does not know: read it as local time */
		}
	}
	return { at: new Date(y, mo - 1, d, h, mi, s).getTime(), dateOnly: false }
}

/** "PT1H30M", "P1DT2H" as minutes; 0 when it cannot be read. */
export function parseDuration(value: string): number {
	const m = value.trim().match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/)
	if (!m) return 0
	const [w, d, h, min] = [1, 2, 3, 4].map((i) => Number(m[i] ?? 0))
	return w * 7 * 1440 + d * 1440 + h * 60 + min
}

/** A duration written in a title: "(45m)", "2h", "1,5 h", "1h30", "90 min". */
export function durationFromTitle(title: string): number {
	const hours = title.match(/(?:^|[\s([~])(\d{1,2}(?:[.,]\d)?)\s?(?:h|std\.?|hrs?|ore|ora)\s?(\d{2})?(?:\s?m(?:in)?)?(?=$|[\s)\],.;:])/i)
	const minutes = title.match(/(?:^|[\s([~])(\d{1,3})\s?(?:min(?:uten|uti|utes)?\.?|m)(?=$|[\s)\],.;:])/i)
	let out = 0
	if (hours) out = Math.round(Number(hours[1].replace(',', '.')) * 60) + Number(hours[2] ?? 0)
	else if (minutes) out = Number(minutes[1])
	return out >= 5 && out <= 40 * 60 ? out : 0
}

/* ------------------------------ tasks & events -------------------------- */

export interface Task {
	uid: string
	title: string
	/** Latest moment the work has to be finished, or null. */
	due: number | null
	dueDateOnly: boolean
	/** Not to be started before this moment. */
	start: number | null
	/** 1 (highest) to 9, 0 when unset. */
	priority: number
	created: number
	percent: number
	/** Minutes written on the task or in its title, 0 when unknown. */
	estimate: number
	list: string
	file: string
}

export interface Meeting {
	title: string
	start: number
	end: number
	allDay: boolean
	/** Task this block was reserved for by Fit, "" for everything else. */
	task: string
	file: string
}

/** Open tasks of one calendar object; `parents` collects tasks that are only containers. */
export function readTasks(ics: string, list: string, file: string, parents: Set<string>): Task[] {
	const out: Task[] = []
	for (const c of parseIcs(ics, 'VTODO')) {
		const status = text(c, 'STATUS').toUpperCase()
		if (status === 'COMPLETED' || status === 'CANCELLED' || c.COMPLETED || c['RECURRENCE-ID']) continue
		const percent = Math.max(0, Math.min(100, Number(text(c, 'PERCENT-COMPLETE')) || 0))
		if (percent === 100) continue
		for (const rel of c['RELATED-TO'] ?? []) {
			if ((rel.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT') parents.add(rel.value.trim())
		}
		const title = text(c, 'SUMMARY')
		const due = parseTime(c.DUE?.[0])
		out.push({
			uid: text(c, 'UID') || file,
			title,
			due: due?.at ?? null,
			dueDateOnly: due?.dateOnly ?? false,
			start: parseTime(c.DTSTART?.[0])?.at ?? null,
			priority: Number(text(c, 'PRIORITY')) || 0,
			created: parseTime(c.CREATED?.[0])?.at ?? 0,
			percent,
			estimate: parseDuration(text(c, 'ESTIMATED-DURATION')) || durationFromTitle(title),
			list,
			file,
		})
	}
	return out
}

/** Entries that take up time. `me` is the own address: a declined invitation does not count. */
export function readMeetings(ics: string, file: string, me: string): Meeting[] {
	const out: Meeting[] = []
	const mine = me.trim().toLowerCase()
	for (const c of parseIcs(ics, 'VEVENT')) {
		if (text(c, 'STATUS').toUpperCase() === 'CANCELLED' || text(c, 'TRANSP').toUpperCase() === 'TRANSPARENT') continue
		const declined = mine && (c.ATTENDEE ?? []).some((a) => a.value.toLowerCase() === 'mailto:' + mine && a.params.PARTSTAT?.toUpperCase() === 'DECLINED')
		if (declined) continue
		const start = parseTime(c.DTSTART?.[0])
		if (!start) continue
		const given = parseTime(c.DTEND?.[0])?.at
		let end = given ?? start.at + (parseDuration(text(c, 'DURATION')) || (start.dateOnly ? 1440 : 0)) * MINUTE
		if (end < start.at) end = start.at
		out.push({ title: text(c, 'SUMMARY'), start: start.at, end, allDay: start.dateOnly, task: text(c, 'X-KOMMANDO-FIT'), file })
	}
	return out
}

/* ------------------------------ days ----------------------------------- */

export interface Settings {
	/** Minutes after midnight. */
	from: number
	to: number
	lunch: boolean
	days: number
	/** Minutes for a task that says nothing about its length. */
	guess: number
}

export interface Span {
	start: number
	end: number
}

export interface Day {
	/** Local midnight. */
	date: number
	open: number
	close: number
	free: Span[]
	meetings: Meeting[]
	allDay: Meeting[]
	off: boolean
}

export const dayKey = (at: number) => {
	const d = new Date(at)
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local wall-clock time on a day; correct across clock changes. */
export const atMinute = (date: number, minute: number) => {
	const d = new Date(date)
	return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime()
}

function cut(spans: Span[], start: number, end: number): Span[] {
	const out: Span[] = []
	for (const s of spans) {
		if (end <= s.start || start >= s.end) {
			out.push(s)
			continue
		}
		if (start > s.start) out.push({ start: s.start, end: start })
		if (end < s.end) out.push({ start: end, end: s.end })
	}
	return out
}

/**
 * The next working days (Monday to Friday), today included while there is still time, with what is free.
 * An all-day entry blocks its day unless the date is listed in `open`.
 */
export function buildDays(now: number, meetings: Meeting[], settings: Settings, open: Set<string> = new Set()): Day[] {
	const days: Day[] = []
	// Planning starts on the next quarter hour.
	const soonest = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE
	const today = new Date(now)
	for (let i = 0; days.length < settings.days && i < settings.days * 3 + 7; i++) {
		const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i)
		if (date.getDay() === 0 || date.getDay() === 6) continue
		const midnight = date.getTime()
		const from = atMinute(midnight, settings.from)
		const to = atMinute(midnight, settings.to)
		if (to - Math.max(from, soonest) < MIN_CHUNK * MINUTE) continue
		const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
		const here = meetings.filter((m) => m.start < next && m.end > midnight)
		const allDay = here.filter((m) => m.allDay)
		const off = allDay.length > 0 && !open.has(dayKey(midnight))
		let free: Span[] = off ? [] : [{ start: Math.max(from, soonest), end: to }]
		if (settings.lunch) free = cut(free, atMinute(midnight, 12 * 60), atMinute(midnight, 13 * 60))
		const timed = here.filter((m) => !m.allDay).sort((a, b) => a.start - b.start)
		for (const m of timed) free = cut(free, m.start, m.end)
		days.push({ date: midnight, open: from, close: to, free: free.filter((s) => s.end - s.start >= MIN_CHUNK * MINUTE), meetings: timed, allDay, off })
	}
	return days
}

/* ------------------------------ plan ----------------------------------- */

export interface Block {
	task: Task
	start: number
	end: number
	late: boolean
}

export type Verdict = 'fits' | 'late' | 'overdue' | 'open'

export interface Planned {
	task: Task
	minutes: number
	/** Already reserved in the calendar, ahead of now. */
	booked: number
	blocks: Block[]
	/** Minutes that find no place before the due date although it lies ahead. */
	short: number
	/** Minutes that find no place in the shown days at all. */
	unplaced: number
	verdict: Verdict
	done: number | null
}

export interface FitPlan {
	items: Planned[]
	/** Tasks whose start date lies after the shown days. */
	later: Task[]
	free: number
	used: number
	/** Task time already reserved in the calendar. */
	booked: number
	meetings: number
	short: number
	unplaced: number
	finished: number | null
	/** The last moment covered by the shown days. */
	until: number
}

/** The moment a task has to be done by: a date means the end of that working day. */
export function deadline(task: Task, settings: Settings): number | null {
	if (task.due === null) return null
	return task.dueDateOnly ? atMinute(task.due, settings.to) : task.due
}

export function order(tasks: Task[], settings: Settings): Task[] {
	const rank = (p: number) => p || 5.5
	return [...tasks].sort((a, b) =>
		(deadline(a, settings) ?? Infinity) - (deadline(b, settings) ?? Infinity) ||
		rank(a.priority) - rank(b.priority) ||
		a.created - b.created ||
		a.title.localeCompare(b.title) ||
		a.uid.localeCompare(b.uid))
}

export function minutesFor(task: Task, settings: Settings, chosen?: number): number {
	if (chosen) return chosen
	const whole = task.estimate || settings.guess
	return Math.max(15, Math.ceil((whole * (100 - task.percent)) / 100 / 15) * 15)
}

/**
 * Earliest due date first, splitting a task over several gaps of at least half an hour. With splitting
 * allowed this order meets every due date that any order could meet.
 */
export function plan(now: number, tasks: Task[], days: Day[], settings: Settings, chosen: Record<string, number> = {}): FitPlan {
	const free: Span[] = days.flatMap((d) => d.free.map((s) => ({ ...s })))
	const length = (s: Span) => (s.end - s.start) / MINUTE
	const total = free.reduce((sum, s) => sum + length(s), 0)
	const until = days.length ? days[days.length - 1].close : now
	// Times reserved for a task that is planned count as task work, not as meetings.
	const known = new Set(tasks.map((task) => task.uid))
	const meetings = days.reduce((sum, d) => sum + d.meetings.reduce((n, m) => n + (known.has(m.task) ? 0 : Math.max(0, Math.min(m.end, d.close) - Math.max(m.start, d.open)) / MINUTE), 0), 0)
	const reserved = new Map<string, Span[]>()
	const seen = new Set<string>()
	for (const day of days) {
		for (const m of day.meetings) {
			const key = m.file + '|' + m.start
			if (!m.task || seen.has(key) || m.end <= now) continue
			seen.add(key)
			reserved.set(m.task, [...(reserved.get(m.task) ?? []), { start: Math.max(m.start, now), end: m.end }])
		}
	}
	const later: Task[] = []
	const items: Planned[] = []
	for (const task of order(tasks, settings)) {
		if (task.start !== null && task.start > until) {
			later.push(task)
			continue
		}
		const minutes = minutesFor(task, settings, chosen[task.uid])
		const held = (reserved.get(task.uid) ?? []).sort((a, b) => a.start - b.start)
		const booked = Math.min(minutes, Math.round(held.reduce((sum, s) => sum + length(s), 0)))
		const due = deadline(task, settings)
		const overdue = due !== null && due <= now
		const blocks: Block[] = []
		let left = minutes - booked
		for (let i = 0; i < free.length && left > 0; i++) {
			const span = free[i]
			const start = Math.max(span.start, task.start ?? span.start)
			const room = (span.end - start) / MINUTE
			// A whole short task may use a short rest; a split piece is at least half an hour.
			if (room < Math.min(left, MIN_CHUNK)) continue
			let take = Math.min(room, left)
			if (left - take > 0 && left - take < MIN_CHUNK) take = left - MIN_CHUNK
			if (take < Math.min(left, MIN_CHUNK)) continue
			const end = start + take * MINUTE
			blocks.push({ task, start, end, late: due !== null && !overdue && end > due })
			const rest = [{ start: span.start, end: start }, { start: end, end: span.end }].filter((s) => length(s) >= 15)
			free.splice(i, 1, ...rest)
			i += rest.filter((s) => s.end <= start).length - 1
			left -= take
		}
		// Reserved time first, then the new pieces; only as much as the task needs counts.
		let need = minutes
		let after = 0
		let end: number | null = null
		for (const s of [...held, ...blocks]) {
			const used = Math.min(need, length(s))
			if (used <= 0) continue
			const stop = s.start + used * MINUTE
			need -= used
			end = Math.max(end ?? stop, stop)
			if (due !== null) after += Math.max(0, stop - Math.max(s.start, due)) / MINUTE
		}
		const short = due !== null && !overdue && due <= until ? left + Math.round(after) : 0
		const verdict: Verdict = overdue ? 'overdue' : short > 0 ? 'late' : left > 0 ? 'open' : 'fits'
		items.push({ task, minutes, booked, blocks, short, unplaced: left, verdict, done: left > 0 ? null : end })
	}
	const ends = items.filter((p) => p.task.due !== null && p.done !== null).map((p) => p.done as number)
	return {
		items,
		later,
		free: total,
		used: items.reduce((sum, p) => sum + p.blocks.reduce((n, b) => n + (b.end - b.start) / MINUTE, 0), 0),
		booked: items.reduce((sum, p) => sum + p.booked, 0),
		meetings,
		short: items.reduce((sum, p) => sum + p.short, 0),
		unplaced: items.reduce((sum, p) => sum + p.unplaced, 0),
		finished: ends.length ? Math.max(...ends) : null,
		until,
	}
}

/* ------------------------------ writing -------------------------------- */

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')

/** A line of iCalendar is at most 75 bytes; longer ones continue after a space. */
function fold(line: string): string {
	const encoder = new TextEncoder()
	let out = ''
	let size = 0
	for (const ch of line) {
		const bytes = encoder.encode(ch).length
		if (size + bytes > 74) {
			out += '\r\n '
			size = 1
		}
		out += ch
		size += bytes
	}
	return out
}

export function blockIcs(uid: string, block: Block, now: number): string {
	return [
		'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kommando//Fit//EN', 'BEGIN:VEVENT',
		'UID:' + uid,
		'DTSTAMP:' + stamp(now),
		'DTSTART:' + stamp(block.start),
		'DTEND:' + stamp(block.end),
		'SUMMARY:' + escapeText(block.task.title),
		'CATEGORIES:Kommando',
		'X-KOMMANDO-FIT:' + block.task.uid,
		'END:VEVENT', 'END:VCALENDAR', '',
	].map(fold).join('\r\n')
}

export function parseFit(query: string): boolean {
	return /^(?:fit(?:\s+(?:my\s+)?week)?|will\s+(?:it|my\s+week)\s+fit\??|plan(?:\s+my)?\s+week|wochenplan|woche\s+planen|passt\s+das\??|passt\s+meine\s+woche\??|pianifica(?:\s+la)?(?:\s+settimana)?|ci\s+sta\??|planifier(?:\s+ma\s+semaine)?|planificar(?:\s+mi\s+semana)?)$/i.test(query.trim())
}
