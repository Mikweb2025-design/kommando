import { describe, expect, it } from 'vitest'
import {
	MAX_FINDS,
	MAX_TEXT,
	addDays,
	analyse,
	buildIcs,
	cleanTitle,
	dayKey,
	dayStrip,
	findDates,
	findDuration,
	findExtras,
	findTimes,
	foldIcs,
	ibanValid,
	keyToDate,
	peopleIn,
	splitSentences,
	textRuns,
	type DayEvent,
} from '../src/unpack-core'

// Wednesday, 23 December 2026
const NOW = new Date(2026, 11, 23, 10, 0)
const date = (text: string) => findDates(text, NOW)[0]?.value
const time = (text: string) => findTimes(text)[0]?.value

describe('dates', () => {
	it('reads the forms of five languages', () => {
		for (const text of ['on 2027-01-08', 'am 08.01.2027', '8/1/27 works', 'am 8.1. um neun', 'on January 8', '8th of January', "l'8 gennaio", '8. Januar 2027', 'le 8 janvier', 'el 8 de enero']) {
			expect(date(text), text).toBe('2027-01-08')
		}
	})
	it('reads relative words and weekdays', () => {
		expect(date('tomorrow')).toBe('2026-12-24')
		expect(date('übermorgen')).toBe('2026-12-25')
		expect(date('heute noch')).toBe('2026-12-23')
		expect(date('next Tuesday')).toBe('2026-12-29')
		expect(date('am Montag')).toBe('2026-12-28')
		expect(date('venerdì prossimo')).toBe('2026-12-25')
		expect(date('Wednesday')).toBe('2026-12-30')
		expect(date('in 2 weeks')).toBe('2027-01-06')
		expect(date('tra 10 giorni')).toBe('2027-01-02')
	})
	it('rolls over the year but keeps a recent past day', () => {
		expect(date('on 15 March')).toBe('2027-03-15')
		expect(date('on 20 December')).toBe('2026-12-20')
	})
	it('does not invent dates', () => {
		for (const text of ['Guten Morgen Anna', 'por la mañana', 'hier ist der Plan', 'version 3.2 is out', 'we are open 24/7', 'on 31.02.', 'you may join', 'room 12.5']) {
			expect(date(text), text).toBeUndefined()
		}
	})
})

describe('times', () => {
	it('reads clock times', () => {
		expect(time('at 10:30')).toEqual({ start: '10:30', minutes: 0 })
		expect(time('um 14 Uhr')?.start).toBe('14:00')
		expect(time('alle 9')?.start).toBe('09:00')
		expect(time('at 3')?.start).toBe('15:00')
		expect(time('3pm')?.start).toBe('15:00')
		expect(time('9.15 Uhr')?.start).toBe('09:15')
		expect(time('at noon')?.start).toBe('12:00')
	})
	it('reads ranges', () => {
		expect(time('10-11 Uhr')).toEqual({ start: '10:00', minutes: 60 })
		expect(time('von 9 bis 10:30')).toEqual({ start: '09:00', minutes: 90 })
		expect(time('dalle 14 alle 16')).toEqual({ start: '14:00', minutes: 120 })
		expect(time('from 2 to 3pm')).toEqual({ start: '14:00', minutes: 60 })
		expect(time('11 to 1pm')).toEqual({ start: '11:00', minutes: 120 })
		expect(time('10:00–11:30')).toEqual({ start: '10:00', minutes: 90 })
	})
	it('ignores counted things', () => {
		for (const text of ['send a 3 page offer', 'at 3 locations', 'we have 10-12 people', 'costs 14.50 €', 'ISO 9001', 'um 20% mehr']) {
			expect(time(text), text).toBeUndefined()
		}
	})
	it('reads durations but not "in 2 hours"', () => {
		expect(findDuration('for 30 minutes')?.minutes).toBe(30)
		expect(findDuration('per 1,5 ore')?.minutes).toBe(90)
		expect(findDuration('in 2 hours')).toBeNull()
		expect(findDuration('for one hour')?.minutes).toBe(60)
		expect(findDuration('eine halbe Stunde')?.minutes).toBe(30)
		expect(findDuration('per un’ora')?.minutes).toBe(60)
	})
})

describe('sentences, titles, people', () => {
	it('splits without cutting abbreviations or dates', () => {
		const parts = splitSentences('Please call Dr. Weber on 8. Januar. Then send it!\nBye').map((s) => s.text)
		expect(parts).toEqual(['Please call Dr. Weber on 8. Januar.', 'Then send it!', 'Bye'])
	})
	it('keeps offsets', () => {
		const text = '  One thing.  Another one. '
		for (const s of splitSentences(text)) expect(text.slice(s.from, s.to)).toBe(s.text)
	})
	it('cleans titles', () => {
		const sentence = 'Please send the offer to Weber by Friday.'
		expect(cleanTitle(sentence, [{ from: sentence.indexOf('Friday'), to: sentence.indexOf('Friday') + 6 }])).toBe('Send the offer to Weber')
		expect(cleanTitle('- [ ] bitte das Angebot prüfen', [])).toBe('Das Angebot prüfen')
	})
	it('drops a trailing verb left over after the date', () => {
		expect(analyse('The dinner is on 15 January at 19:00.', NOW).finds[0].title).toBe('The dinner')
	})
	it('keeps the subject of a meeting, not the phrase around it', () => {
		expect(analyse('Wir treffen uns am 29.12. um 9 Uhr zum Team standup.', NOW).finds[0].title).toBe('Team standup')
	})
	it('finds people without turning words into names', () => {
		expect(peopleIn('Lunch with Anna Weber and Marco')).toEqual(['Anna Weber', 'Marco'])
		expect(peopleIn('Jonas: book the room')).toEqual(['Jonas'])
		expect(peopleIn('TODO: book the room')).toEqual([])
		expect(peopleIn('ask @lea or write to kim@example.org')).toEqual(['kim@example.org', 'lea'])
	})
})

describe('extras', () => {
	it('finds links, amounts, phones and checks an IBAN', () => {
		const found = findExtras('See https://example.org/a?b=1. Pay 1.250,00 € to DE89 3704 0044 0532 0130 00 or call +49 30 1234567, mail a@b.de.')
		expect(found.map((e) => e.kind)).toEqual(['link', 'money', 'iban', 'phone', 'email'])
		expect(found[0].value).toBe('https://example.org/a?b=1')
		expect(found[2].valid).toBe(true)
		expect(ibanValid('DE89 3704 0044 0532 0130 01')).toBe(false)
	})
})

const MAIL = `Subject: Re: Spring fair
Date: 2026-12-23

Hi Daniele,
good news. Let's meet on Tuesday at 10:00 with Anna Weber for 45 minutes.
Please send the floor plan to the caterer by 8 January.
Can you book the van? The hall is closed on 31 December.
Marco: order 200 flyers

Best regards
Tom
Call me tomorrow at 9`

describe('analyse', () => {
	const result = analyse(MAIL, NOW)
	it('sorts sentences into meetings, tasks and dates', () => {
		expect(result.finds.map((f) => [f.kind, f.date, f.time, f.checked])).toEqual([
			['meeting', '2026-12-29', '10:00', true],
			['task', '2027-01-08', '', true],
			['task', '', '', true],
			['date', '2026-12-31', '', false],
			['task', '', '', true],
		])
		expect(result.finds[0].minutes).toBe(45)
		expect(result.finds[0].people).toEqual(['Anna Weber'])
		expect(result.finds[1].title).toBe('Send the floor plan to the caterer')
		expect(result.finds[4].people).toEqual(['Marco'])
		expect(result.subject).toBe('Spring fair')
		expect(result.written).toBe('2026-12-23')
	})
	it('points at the text it came from', () => {
		for (const find of result.finds) expect(MAIL.slice(find.span.from, find.span.to).length).toBeGreaterThan(5)
		const meeting = result.finds[0]
		expect(meeting.marks.map((m) => MAIL.slice(m.from, m.to))).toContain('Tuesday')
		expect(textRuns(MAIL, result.finds, result.extras).map((r) => r.text).join('')).toBe(MAIL)
	})
	it('counts relative words from the day the mail was written', () => {
		const old = analyse('Sent: 1 December 2026\nLet us meet tomorrow at 10.', NOW)
		expect(old.finds[0].date).toBe('2026-12-02')
		expect(old.finds[0].past).toBe(true)
		expect(old.finds[0].checked).toBe(false)
	})
	it('works in German and Italian', () => {
		const de = analyse('Bitte schick mir das Protokoll bis Freitag.\nWir treffen uns am 7.1. um 14 Uhr im Büro.', NOW)
		expect(de.finds.map((f) => [f.kind, f.date, f.time])).toEqual([['task', '2026-12-25', ''], ['meeting', '2027-01-07', '14:00']])
		const it_ = analyse('Ci vediamo giovedì dalle 9 alle 10. Puoi preparare il preventivo entro domani?', NOW)
		expect(it_.finds.map((f) => [f.kind, f.date, f.minutes])).toEqual([['meeting', '2026-12-24', 60], ['task', '2026-12-24', 0]])
	})
	it('gives a time the day named just before', () => {
		const r = analyse('Friday works for me. Can we meet at 11:00?', NOW)
		expect(r.finds[r.finds.length - 1]).toMatchObject({ kind: 'meeting', date: '2026-12-25', time: '11:00' })
	})
	it('is honest with nothing to find, and empty text', () => {
		expect(analyse('', NOW)).toMatchObject({ finds: [], extras: [], words: 0 })
		expect(analyse('Thanks, that was a lovely evening.', NOW).finds).toEqual([])
		expect(analyse('> please send it by Friday\n- [x] call Anna', NOW).finds).toEqual([])
	})
	it('drops repeats and stays bounded', () => {
		expect(analyse('Please call Anna.\nPlease call Anna.', NOW).finds).toHaveLength(1)
		const many = Array.from({ length: 100 }, (_, i) => `Please check item ${i}.`).join('\n')
		expect(analyse(many, NOW).finds).toHaveLength(MAX_FINDS)
		expect(analyse('a'.repeat(MAX_TEXT + 5), NOW).truncated).toBe(true)
	})
})

const at = (day: string, clock: string) => keyToDate(day, clock)!.getTime() / 1000
const event = (title: string, from: string, to: string, day = '2026-12-29'): DayEvent => ({ title, start: at(day, from), end: at(day, to), allDay: false, day: null, endDay: null })

describe('dayStrip', () => {
	const events = [event('Dentist', '10:30', '11:00'), event('Standup', '09:00', '10:00'), { title: 'Holiday', start: 0, end: 0, allDay: true, day: '2026-12-28', endDay: '2026-12-31' }]
	it('marks what overlaps, not what only touches', () => {
		const strip = dayStrip(events, '2026-12-29', '10:00', 60, 'Fair planning')!
		expect(strip.clashes.map((e) => e.title)).toEqual(['Dentist'])
		expect(strip.allDay).toEqual(['Holiday'])
		expect(strip.already).toBeNull()
		expect([strip.fromHour, strip.toHour]).toEqual([8, 18])
	})
	it('sees an entry that is already there', () => {
		expect(dayStrip(events, '2026-12-29', '09:00', 60, 'Daily standup')!.already?.title).toBe('Standup')
		expect(dayStrip(events, '2026-12-29', '', 0, 'Holiday')!.already?.title).toBe('Holiday')
	})
	it('respects the end of an all-day event and bad input', () => {
		expect(dayStrip(events, '2026-12-31', '', 0, 'x')!.allDay).toEqual([])
		expect(dayStrip(events, 'nope', '', 0, 'x')).toBeNull()
	})
})

describe('calendar objects', () => {
	const base = { uid: 'u1', title: 'A, b; c', date: '2026-12-31', time: '', minutes: 0, description: 'one\ntwo' }
	it('writes an all-day event across the year end', () => {
		const ics = buildIcs('VEVENT', base, NOW)
		expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101')
		expect(ics).toContain('SUMMARY:A\\, b\\; c')
		expect(ics).not.toContain('ATTENDEE')
	})
	it('adds invitations only with organizer and guests', () => {
		const ics = buildIcs('VEVENT', { ...base, time: '10:00', minutes: 30, organizer: { email: 'me@example.org', name: 'Me' }, attendees: [{ email: 'a@example.org', name: 'A "x"' }] }, NOW)
		expect(ics.replace(/\r\n /g, '')).toContain('CN="A x";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:a@example.org')
	})
	it('writes a task with and without a date', () => {
		expect(buildIcs('VTODO', base, NOW)).toContain('DUE;VALUE=DATE:20261231')
		expect(buildIcs('VTODO', { ...base, date: '' }, NOW)).not.toContain('DUE')
		expect(() => buildIcs('VEVENT', { ...base, date: '' }, NOW)).toThrow()
	})
	it('folds long lines by bytes', () => {
		for (const line of foldIcs('SUMMARY:' + 'ü'.repeat(200)).split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
	})
	it('adds calendar days over DST and year ends', () => {
		expect(dayKey(addDays(new Date(2026, 2, 28, 23), 1))).toBe('2026-03-29')
		expect(dayKey(addDays(new Date(2026, 11, 31), 1))).toBe('2027-01-01')
	})
})
