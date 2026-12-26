import { describe, expect, it } from 'vitest'
import { blockIcs, buildDays, durationFromTitle, order, parseDuration, parseFit, parseIcs, parseTime, plan, readMeetings, readTasks, type Meeting, type Settings, type Task } from '../src/fit-core'

process.env.TZ = 'Europe/Berlin'

const S: Settings = { from: 9 * 60, to: 17 * 60, lunch: true, days: 5, guess: 30 }
const at = (d: number, h = 0, m = 0, month = 11, year = 2026) => new Date(year, month, d, h, m).getTime()
/* Monday 7 December 2026, 08:00 */
const now = at(7, 8)
const task = (uid: string, over: Partial<Task> = {}): Task => ({ uid, title: uid, due: null, dueDateOnly: false, start: null, priority: 0, created: 0, percent: 0, estimate: 60, list: 'personal', file: uid + '.ics', ...over })
const meeting = (start: number, end: number, over: Partial<Meeting> = {}): Meeting => ({ title: 'm', start, end, allDay: false, task: '', file: 'm' + start, ...over })
const run = (tasks: Task[], meetings: Meeting[] = [], settings = S, from = now, chosen: Record<string, number> = {}) => plan(from, tasks, buildDays(from, meetings, settings), settings, chosen)

describe('reading', () => {
	it('unfolds lines, keeps parameters and skips alarms', () => {
		const [t] = parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nSUMMARY:Very long\r\n  title\r\nDUE;TZID="Europe/Berlin":20261209T120000\r\nBEGIN:VALARM\r\nSUMMARY:alarm\r\nEND:VALARM\r\nEND:VTODO\r\nEND:VCALENDAR', 'VTODO')
		expect(t.SUMMARY.map((p) => p.value)).toEqual(['Very long title'])
		expect(t.DUE[0].params.TZID).toBe('Europe/Berlin')
	})
	it('reads UTC, zoned (summer and winter), floating and date values', () => {
		expect(parseTime({ value: '20261207T090000Z', params: {} })?.at).toBe(Date.UTC(2026, 11, 7, 9))
		expect(parseTime({ value: '20260701T090000', params: { TZID: 'America/New_York' } })?.at).toBe(Date.UTC(2026, 6, 1, 13))
		expect(parseTime({ value: '20261201T090000', params: { TZID: 'America/New_York' } })?.at).toBe(Date.UTC(2026, 11, 1, 14))
		expect(parseTime({ value: '20261207T090000', params: { TZID: 'Nowhere/Land' } })?.at).toBe(at(7, 9))
		expect(parseTime({ value: '20261207', params: { VALUE: 'DATE' } })).toEqual({ at: at(7), dateOnly: true })
		expect(parseTime({ value: 'soon', params: {} })).toBeNull()
	})
	it('reads durations from properties and titles', () => {
		expect(parseDuration('PT1H30M')).toBe(90)
		expect(parseDuration('P1DT2H')).toBe(1560)
		expect(parseDuration('x')).toBe(0)
		expect(['Offer (45m)', 'Report 2h', 'Slides 1,5 h', 'Call 1h30', 'Review 90 min', 'Fix ~3 hrs'].map(durationFromTitle)).toEqual([45, 120, 90, 90, 90, 180])
		expect(['Buy 2 milk', 'Room 5m2', 'Version 3.0', 'Meet at 15:00', '24h-Service'].map(durationFromTitle)).toEqual([0, 0, 0, 0, 0])
	})
	it('keeps only open tasks and notes containers', () => {
		const parents = new Set<string>()
		const todo = (body: string) => readTasks(`BEGIN:VTODO\n${body}\nEND:VTODO`, 'l', 'f.ics', parents)
		expect(todo('UID:a\nSTATUS:COMPLETED')).toEqual([])
		expect(todo('UID:a\nPERCENT-COMPLETE:100')).toEqual([])
		const [child] = todo('UID:b\nSUMMARY:Write\\, check 2h\nRELATED-TO:parent\nDUE;VALUE=DATE:20261209\nPRIORITY:1')
		expect(child).toMatchObject({ title: 'Write, check 2h', estimate: 120, dueDateOnly: true, priority: 1 })
		expect([...parents]).toEqual(['parent'])
	})
	it('ignores free, cancelled and declined entries', () => {
		const ev = (extra: string) => readMeetings(`BEGIN:VEVENT\nDTSTART:20261207T090000Z\nDTEND:20261207T100000Z\n${extra}\nEND:VEVENT`, 'f', 'me@x.de')
		expect(ev('SUMMARY:a')).toHaveLength(1)
		expect(ev('TRANSP:TRANSPARENT')).toEqual([])
		expect(ev('STATUS:CANCELLED')).toEqual([])
		expect(ev('ATTENDEE;PARTSTAT=DECLINED:mailto:me@x.de')).toEqual([])
		expect(ev('ATTENDEE;PARTSTAT=DECLINED:mailto:you@x.de')).toHaveLength(1)
	})
})

describe('days', () => {
	it('skips weekends, cuts meetings and lunch, starts now', () => {
		const days = buildDays(at(11, 14, 5), [meeting(at(11, 15), at(11, 16))], S)
		expect(days.map((d) => new Date(d.date).getDate())).toEqual([11, 14, 15, 16, 17])
		expect(days[0].free).toEqual([{ start: at(11, 14, 15), end: at(11, 15) }, { start: at(11, 16), end: at(11, 17) }])
		expect(days[1].free).toEqual([{ start: at(14, 9), end: at(14, 12) }, { start: at(14, 13), end: at(14, 17) }])
	})
	it('leaves today out once the working day is over', () => {
		expect(new Date(buildDays(at(7, 16, 45), [], S)[0].date).getDate()).toBe(8)
	})
	it('frees a day with an all-day entry unless asked to plan it', () => {
		const holiday = [meeting(at(7), at(8), { allDay: true })]
		expect(buildDays(now, holiday, S)[0]).toMatchObject({ off: true, free: [] })
		expect(buildDays(now, holiday, S, new Set(['2026-12-07']))[0].free).toHaveLength(2)
	})
	it('crosses the year and keeps wall-clock hours across a clock change', () => {
		const days = buildDays(at(31, 8), [], S)
		expect(new Date(days[1].date).getFullYear()).toBe(2027)
		const spring = buildDays(at(27, 8, 0, 2), [], S)
		expect(new Date(spring[1].date).getDate()).toBe(30)
		expect(spring[1].free[0]).toEqual({ start: at(30, 9, 0, 2), end: at(30, 12, 0, 2) })
	})
})

describe('plan', () => {
	it('handles nothing and one task', () => {
		expect(run([])).toMatchObject({ items: [], used: 0, short: 0, finished: null })
		const one = run([task('a')])
		expect(one.items[0]).toMatchObject({ verdict: 'fits', done: at(7, 10) })
		expect(one.free).toBe(5 * 420)
	})
	it('orders by due date, then priority, then age', () => {
		const list = [task('none'), task('old', { created: 1 }), task('high', { priority: 1 }), task('soon', { due: at(8), dueDateOnly: true })]
		expect(order(list, S).map((t) => t.uid)).toEqual(['soon', 'high', 'none', 'old'])
		expect(order([task('b'), task('a')], S).map((t) => t.uid)).toEqual(['a', 'b'])
	})
	it('splits a long task around meetings in pieces of at least half an hour', () => {
		const p = run([task('a', { estimate: 240 })], [meeting(at(7, 10), at(7, 11))])
		expect(p.items[0].blocks.map((b) => [b.start, b.end])).toEqual([[at(7, 9), at(7, 10)], [at(7, 11), at(7, 12)], [at(7, 13), at(7, 15)]])
		const tail = run([task('a', { estimate: 195 })])
		expect(tail.items[0].blocks.map((b) => (b.end - b.start) / 60000)).toEqual([165, 30])
	})
	it('says exactly how much does not fit before the due date', () => {
		const p = run([task('a', { estimate: 9 * 60, due: at(7), dueDateOnly: true })])
		expect(p.items[0]).toMatchObject({ verdict: 'late', short: 120 })
		expect(p.short).toBe(120)
		expect(p.items[0].blocks[p.items[0].blocks.length - 1].late).toBe(true)
	})
	it('puts overdue work first without calling it late again', () => {
		const p = run([task('later', { due: at(9), dueDateOnly: true }), task('old', { due: at(1), dueDateOnly: true })])
		expect(p.items.map((i) => [i.task.uid, i.verdict])).toEqual([['old', 'overdue'], ['later', 'fits']])
		expect(p.short).toBe(0)
	})
	it('counts what finds no room at all', () => {
		const p = run([task('big', { estimate: 40 * 60 })])
		expect(p.items[0]).toMatchObject({ verdict: 'open', unplaced: 300, done: null })
		expect(p.used).toBe(p.free)
	})
	it('respects start dates, progress, own values and default length', () => {
		const p = run([task('wait', { start: at(9) }), task('half', { percent: 50, estimate: 120 }), task('guess', { estimate: 0 }), task('mine'), task('never', { start: at(30) })], [], S, now, { mine: 15 })
		const by = Object.fromEntries(p.items.map((i) => [i.task.uid, i]))
		expect(by.wait.blocks[0].start).toBe(at(9, 9))
		expect([by.half.minutes, by.guess.minutes, by.mine.minutes]).toEqual([60, 30, 15])
		expect(p.later.map((t) => t.uid)).toEqual(['never'])
		const taken = p.items.flatMap((i) => i.blocks).sort((a, b) => a.start - b.start)
		taken.slice(1).forEach((b, i) => expect(b.start).toBeGreaterThanOrEqual(taken[i].end))
	})
	it('does not reserve the same work twice', () => {
		const booked = [meeting(at(7, 9), at(7, 10), { task: 'a' }), meeting(at(8, 9), at(8, 10), { task: 'a' })]
		expect(run([task('a', { estimate: 180 })], booked).items[0]).toMatchObject({ booked: 120, unplaced: 0 })
		expect(run([task('a', { estimate: 180 })], booked).used).toBe(60)
		expect(run([task('a', { estimate: 60 })], booked).items[0].blocks).toEqual([])
		const all = run([task('a', { due: at(8), dueDateOnly: true })], [meeting(at(8, 9), at(8, 10), { task: 'a' })])
		expect(all).toMatchObject({ finished: at(8, 10), booked: 60, meetings: 0, short: 0 })
		// Reserved after the due date does not meet it.
		expect(run([task('a', { due: at(7), dueDateOnly: true })], [meeting(at(8, 9), at(8, 10), { task: 'a' })]).items[0]).toMatchObject({ verdict: 'late', short: 60 })
		// A reserved hour that is over does not count as done work.
		expect(run([task('a')], [meeting(at(7, 9), at(7, 10), { task: 'a' })], S, at(7, 11)).items[0].booked).toBe(0)
	})
})

describe('writing and commands', () => {
	it('writes an event that reads back', () => {
		const t = task('uid-1', { title: 'Offer; Acme, final — ' + 'ü'.repeat(80) })
		const ics = blockIcs('x', { task: t, start: at(7, 9), end: at(7, 10), late: false }, now)
		expect(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true)
		expect(readMeetings(ics, 'f', '')[0]).toMatchObject({ title: t.title, task: 'uid-1', start: at(7, 9), end: at(7, 10) })
	})
	it('knows the words that open it, and only those', () => {
		expect(['fit', 'Fit my week', 'will it fit?', 'plan week', 'passt das?', 'Wochenplan', 'pianifica settimana', 'ci sta?', 'planifier', 'planificar mi semana'].every(parseFit)).toBe(true)
		expect(['fitness', 'plan', 'fit anna', 'planning meeting tomorrow'].some(parseFit)).toBe(false)
	})
})
