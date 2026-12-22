import { describe, expect, it } from 'vitest'
import {
	formatWhen,
	normalize,
	parseCommand,
	parseDurationMinutes,
	parseLocation,
	parsePeople,
	parsePriority,
	parseTimeRange,
	startOfDay,
	toDateInput,
	toLocalInput,
} from '../src/parser'

/** Fixed reference point: Tuesday 10 March 2026, 09:00 local time. */
const NOW = new Date(2026, 2, 10, 9, 0, 0)

const day = (month: number, date: number, hours = 9, minutes = 0) => new Date(2026, month, date, hours, minutes, 0, 0)
const nextDay = (month: number, date: number) => day(month, date)

describe('normalize', () => {
	const cases: Array<[string, string]> = [
		['Riunione', 'riunione'],
		['Città', 'citta'],
		['Übermorgen', 'ubermorgen'],
		['Straße', 'strasse'],
		['D’accordo', "d'accordo"],
		['  Spazi  ', '  spazi  '],
	]
	it.each(cases)('%s → %s', (input, expected) => {
		expect(normalize(input)).toBe(expected)
	})
})

describe('startOfDay / date inputs', () => {
	it('strips the time component', () => {
		expect(startOfDay(day(2, 10, 18, 45)).getHours()).toBe(0)
	})
	it('formats a local input value', () => {
		expect(toLocalInput(day(2, 10, 8, 5))).toBe('2026-03-10T08:05')
	})
	it('formats a date input value', () => {
		expect(toDateInput(day(2, 10))).toBe('2026-03-10')
	})
})

describe('parseDurationMinutes', () => {
	const cases: Array<[string, number | null]> = [
		['1 ora', 60],
		['2 ore', 120],
		['30 minuti', 30],
		['90 min', 90],
		['1,5 ore', 90],
		['1.5 ore', 90],
		['45 minutes', 45],
		['2 hours', 120],
		['1 hour', 60],
		['2 Stunden', 120],
		['1 heure', 60],
		['3 horas', 180],
		['mezz’ora', 30],
		['half an hour', 30],
		['halbe Stunde', 30],
		['demi-heure', 30],
		['15 min', 15],
		['90 minuten', 90],
		['nessuna durata', null],
		['meeting', null],
	]
	it.each(cases)('%s → %s', (input, expected) => {
		expect(parseDurationMinutes(input)).toBe(expected)
	})
})

describe('parsePeople', () => {
	const cases: Array<[string, string[]]> = [
		['riunione con Anna domani alle 10', ['Anna']],
		['meeting with Anna and Marco tomorrow', ['Anna', 'Marco']],
		['besprechung mit Julia und Tom', ['Julia', 'Tom']],
		['réunion avec Sophie demain', ['Sophie']],
		['reunión con Carlos mañana', ['Carlos']],
		['call con Anna, Marco e Giulia', ['Anna', 'Marco', 'Giulia']],
		['@anna scrivi un messaggio', ['anna']],
		['condividi Offerta Bianchi con Anna', ['Anna']],
		['riunione con Anna Weber alle 10', ['Anna Weber']],
		['task: chiamare Bianchi', []],
		['meeting tomorrow at 10', []],
		['con team domani', []],
		['riunione con Anna per 1 ora', ['Anna']],
		['meeting with Anna in sala Blu', ['Anna']],
		['meeting with Anna & Marco', ['Anna', 'Marco']],
		['besprechung mit Julia, Tom', ['Julia', 'Tom']],
		['riunione con Anna e Marco e Giulia', ['Anna', 'Marco', 'Giulia']],
		['share report.pdf with Anna and Marco', ['Anna', 'Marco']],
	]
	it.each(cases)('%s → %j', (input, expected) => {
		expect(parsePeople(input)).toEqual(expected)
	})
})

describe('parseLocation', () => {
	const cases: Array<[string, string | undefined]> = [
		['riunione in sala Blu', 'Blu'],
		['meeting in room 42', '42'],
		['besprechung im Raum Nord', 'Nord'],
		['réunion salle Victor Hugo', 'Victor Hugo'],
		['riunione in sala Blu con Anna', 'Blu'],
		['nessuna location', undefined],
		['meeting with Anna tomorrow at 10 for 1 hour in Blue room', 'Blue room'],
		['meeting in the Fjord room with Anna', 'Fjord room'],
		['meeting in meeting room 42', '42'],
		['workshop in aula Magna', 'Magna'],
		['standup in stanza 12', '12'],
	]
	it.each(cases)('%s → %s', (input, expected) => {
		expect(parseLocation(input)).toBe(expected)
	})
})

describe('parsePriority', () => {
	const cases: Array<[string, 'high' | 'low' | undefined]> = [
		['chiamare Bianchi !alta', 'high'],
		['chiamare Bianchi !high', 'high'],
		['chiamare Bianchi !hoch', 'high'],
		['priorità alta', 'high'],
		['high priority', 'high'],
		['chiamare Bianchi !bassa', 'low'],
		['chiamare Bianchi !low', 'low'],
		['low priority', 'low'],
		['chiamare Bianchi', undefined],
		['alta tensione', undefined],
		['aufgabe: anrufen !hoch', 'high'],
		['priorité haute', 'high'],
		['priorita bassa', 'low'],
	]
	it.each(cases)('%s → %s', (input, expected) => {
		expect(parsePriority(input)).toBe(expected)
	})
})

describe('parseTimeRange', () => {
	const cases: Array<[string, Date, Date]> = [
		['domani alle 10', day(2, 11, 10), day(2, 11, 11)],
		['tomorrow at 10', day(2, 11, 10), day(2, 11, 11)],
		['morgen um 10', day(2, 11, 10), day(2, 11, 11)],
		['mañana a las 10', day(2, 11, 10), day(2, 11, 11)],
		['demain à 10', day(2, 11, 10), day(2, 11, 11)],
		['dopodomani alle 15', day(2, 12, 15), day(2, 12, 16)],
		['oggi alle 18', day(2, 10, 18), day(2, 10, 19)],
		['today at 18', day(2, 10, 18), day(2, 10, 19)],
		['venerdì alle 9', day(2, 13, 9), day(2, 13, 10)],
		['friday at 9', day(2, 13, 9), day(2, 13, 10)],
		['lunedì alle 8:30', day(2, 16, 8, 30), day(2, 16, 9, 30)],
		['sabato prossimo alle 11', day(2, 21, 11), day(2, 21, 12)],
		['domani alle 10 per 2 ore', day(2, 11, 10), day(2, 11, 12)],
		['tomorrow at 10 for 30 minutes', day(2, 11, 10), day(2, 11, 10, 30)],
		['domani dalle 10 alle 12', day(2, 11, 10), day(2, 11, 12)],
		['tomorrow from 10 to 12', nextDay(2, 11), day(2, 11, 12)],
		['domani alle 14:15', day(2, 11, 14, 15), day(2, 11, 15, 15)],
		['domani alle 14.30', day(2, 11, 14, 30), day(2, 11, 15, 30)],
		['domani a mezzogiorno', day(2, 11, 12), day(2, 11, 13)],
		['tomorrow at noon', day(2, 11, 12), day(2, 11, 13)],
		['domani a mezzanotte', day(2, 11, 0), day(2, 11, 1)],
		['domani', day(2, 11, 9), day(2, 11, 10)],
		['tomorrow', day(2, 11, 9), day(2, 11, 10)],
		['15 marzo alle 10', day(2, 15, 10), day(2, 15, 11)],
		['march 15 at 10', day(2, 15, 10), day(2, 15, 11)],
		['15/03 alle 9', day(2, 15, 9), day(2, 15, 10)],
		['15.03.2026 alle 9', day(2, 15, 9), day(2, 15, 10)],
		['2026-03-15 alle 9', day(2, 15, 9), day(2, 15, 10)],
		['fra 2 ore', new Date(NOW.getTime() + 2 * 3600_000), new Date(NOW.getTime() + 4 * 3600_000)],
		['in 30 minuti', new Date(NOW.getTime() + 30 * 60_000), new Date(NOW.getTime() + 60 * 60_000)],
		['domani alle 10:30 per 45 minuti', day(2, 11, 10, 30), day(2, 11, 11, 15)],
		['prossimo lunedì alle 9', day(2, 23, 9), day(2, 23, 10)],
		['next friday at 16', day(2, 20, 16), day(2, 20, 17)],
		['15 giugno alle 9', day(5, 15, 9), day(5, 15, 10)],
	]
	it.each(cases)('%s', (input, start, end) => {
		const range = parseTimeRange(input, NOW)
		expect(range).toBeDefined()
		expect(range!.start.getTime()).toBe(start.getTime())
		expect(range!.end.getTime()).toBe(end.getTime())
	})

	it('returns undefined without a date or time', () => {
		expect(parseTimeRange('chiamare Bianchi', NOW)).toBeUndefined()
	})
	it('flags a range without an explicit time', () => {
		expect(parseTimeRange('domani', NOW)!.hasTime).toBe(false)
	})
	it('flags a range with a time', () => {
		expect(parseTimeRange('domani alle 10', NOW)!.hasTime).toBe(true)
	})
	it('moves a past weekday to next week', () => {
		const range = parseTimeRange('martedì alle 10', NOW)!
		expect(range.start.getDate()).toBe(17)
	})
})

describe('parseCommand intents', () => {
	it('parses an Italian meeting', () => {
		const parsed = parseCommand('riunione con Anna domani alle 10 per 1 ora', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.title).toBe('Meeting with Anna')
		expect(parsed.people).toEqual(['Anna'])
		expect(parsed.durationMin).toBe(60)
		expect(parsed.when?.start.getTime()).toBe(day(2, 11, 10).getTime())
	})
	it('parses an English meeting', () => {
		const parsed = parseCommand('meeting with Anna tomorrow at 10 for 1 hour', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.people).toContain('Anna')
	})
	it('parses a German meeting', () => {
		const parsed = parseCommand('Besprechung mit Julia morgen um 10', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.people).toContain('Julia')
	})
	it('parses a French meeting', () => {
		const parsed = parseCommand('réunion avec Sophie demain à 10', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.people).toContain('Sophie')
	})
	it('parses a Spanish meeting', () => {
		const parsed = parseCommand('reunión con Carlos mañana a las 10', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.people).toContain('Carlos')
	})
	it('keeps a custom meeting title', () => {
		const parsed = parseCommand('riunione: offerta Bianchi domani alle 10', NOW)
		expect(parsed.intent).toBe('meeting')
		expect(parsed.title).toBe('offerta Bianchi')
	})
	it('detects a talk link request', () => {
		const parsed = parseCommand('riunione con Anna domani alle 10 talk', NOW)
		expect(parsed.addTalkLink).toBe(true)
	})
	it('parses an Italian task', () => {
		const parsed = parseCommand('compito: chiamare Bianchi venerdì !alta', NOW)
		expect(parsed.intent).toBe('task')
		expect(parsed.title).toBe('chiamare Bianchi')
		expect(parsed.priority).toBe('high')
		expect(parsed.when?.start.getDate()).toBe(13)
	})
	it('parses an English task', () => {
		const parsed = parseCommand('task: call Bianchi on Friday !high', NOW)
		expect(parsed.intent).toBe('task')
		expect(parsed.title).toBe('call Bianchi')
		expect(parsed.priority).toBe('high')
	})
	it('parses a German task', () => {
		const parsed = parseCommand('aufgabe: Bianchi anrufen morgen', NOW)
		expect(parsed.intent).toBe('task')
		expect(parsed.title).toBe('Bianchi anrufen')
	})
	it('parses a Spanish task', () => {
		const parsed = parseCommand('tarea: llamar a Bianchi mañana', NOW)
		expect(parsed.intent).toBe('task')
	})
	it('parses a French task', () => {
		const parsed = parseCommand('tâche: appeler Bianchi demain', NOW)
		expect(parsed.intent).toBe('task')
	})
	it('parses a note', () => {
		const parsed = parseCommand('nota: idee per la riunione', NOW)
		expect(parsed.intent).toBe('note')
		expect(parsed.title).toBe('idee per la riunione')
	})
	it('parses an English note', () => {
		const parsed = parseCommand('note: meeting ideas', NOW)
		expect(parsed.intent).toBe('note')
		expect(parsed.title).toBe('meeting ideas')
	})
	it('parses a Deck card', () => {
		const parsed = parseCommand('card: offerta Bianchi in Vendite/Da fare', NOW)
		expect(parsed.intent).toBe('card')
		expect(parsed.board).toBe('Vendite')
		expect(parsed.column).toBe('Da fare')
	})
	it('parses a Deck card without a column', () => {
		const parsed = parseCommand('card: offerta Bianchi', NOW)
		expect(parsed.intent).toBe('card')
		expect(parsed.title).toBe('offerta Bianchi')
	})
	it('parses a status', () => {
		const parsed = parseCommand('stato: concentrato per 1 ora', NOW)
		expect(parsed.intent).toBe('status')
		expect(parsed.status?.message).toContain('concentrato')
		expect(parsed.status?.clearAt).toBeGreaterThan(Math.round(NOW.getTime() / 1000))
	})
	it('parses a do-not-disturb status', () => {
		const parsed = parseCommand('non disturbare fino alle 14:00', NOW)
		expect(parsed.intent).toBe('status')
		expect(parsed.status?.status).toBe('dnd')
	})
	it('parses an away status', () => {
		const parsed = parseCommand('stato: assente', NOW)
		expect(parsed.intent).toBe('status')
		expect(parsed.status?.status).toBe('away')
	})
	it('parses an online status', () => {
		const parsed = parseCommand('status: online', NOW)
		expect(parsed.intent).toBe('status')
		expect(parsed.status?.status).toBe('online')
	})
	it('parses an offline status', () => {
		const parsed = parseCommand('stato: offline', NOW)
		expect(parsed.status?.status).toBe('offline')
	})
	it('parses a share', () => {
		const parsed = parseCommand('condividi Offerta Bianchi con Anna', NOW)
		expect(parsed.intent).toBe('share')
		expect(parsed.title).toBe('Offerta Bianchi')
	})
	it('parses an English share', () => {
		const parsed = parseCommand('share report.pdf with Anna', NOW)
		expect(parsed.intent).toBe('share')
		expect(parsed.title).toBe('report.pdf')
	})
	it('parses a mail', () => {
		const parsed = parseCommand('mail a anna: proposta', NOW)
		expect(parsed.intent).toBe('mail')
		expect(parsed.people).toEqual(['anna'])
		expect(parsed.subject).toBe('proposta')
	})
	it('parses a message', () => {
		const parsed = parseCommand('scrivi a Anna: ci vediamo alle 10', NOW)
		expect(parsed.intent).toBe('message')
		expect(parsed.body).toBe('ci vediamo alle 10')
	})
	it('parses a call', () => {
		const parsed = parseCommand('chiama Anna', NOW)
		expect(parsed.intent).toBe('call')
		expect(parsed.people).toEqual(['Anna'])
	})
	it('falls back to search', () => {
		const parsed = parseCommand('Offerta Bianchi', NOW)
		expect(parsed.intent).toBe('search')
	})
	it('keeps the raw text', () => {
		expect(parseCommand('  nota: test  ', NOW).raw).toBe('nota: test')
	})
	it('parses a German note', () => {
		const parsed = parseCommand('notiz: Ideen für morgen', NOW)
		expect(parsed.intent).toBe('note')
	})
	it('parses a status with an until time', () => {
		const parsed = parseCommand('stato: non disturbare fino alle 14:00', NOW)
		expect(parsed.intent).toBe('status')
		expect(parsed.status?.clearAt).toBeGreaterThan(Math.round(NOW.getTime() / 1000))
	})
	it('defaults the duration to 60 minutes', () => {
		expect(parseCommand('riunione con Anna', NOW).durationMin).toBe(60)
	})
})

describe('parseCommand across languages', () => {
	const cases: Array<[string, string, string]> = [
		['riunione con Anna domani alle 10', 'meeting', 'Meeting with Anna'],
		['meeting with Anna tomorrow at 10', 'meeting', 'Meeting with Anna'],
		['Besprechung mit Anna morgen um 10', 'meeting', 'Meeting with Anna'],
		['compito: pagare fattura', 'task', 'pagare fattura'],
		['task: pay invoice', 'task', 'pay invoice'],
		['nota: idea', 'note', 'idea'],
		['note: idea', 'note', 'idea'],
		['card: idea', 'card', 'idea'],
		['condividi file.pdf', 'share', 'file.pdf'],
		['share file.pdf', 'share', 'file.pdf'],
	]
	it.each(cases)('%s → %s', (input, intent, title) => {
		const parsed = parseCommand(input, NOW)
		expect(parsed.intent).toBe(intent)
		expect(parsed.title).toBe(title)
	})
})

describe('formatWhen', () => {
	it('formats a range in Italian', () => {
		const range = parseTimeRange('domani alle 10 per 1 ora', NOW)!
		const text = formatWhen(range, 'it')
		expect(text).toMatch(/10:00/)
		expect(text).toMatch(/11:00/)
	})
	it('formats a range in English', () => {
		const range = parseTimeRange('tomorrow at 10', NOW)!
		expect(formatWhen(range, 'en')).toMatch(/10:00/)
	})
	it('handles an undefined range', () => {
		expect(formatWhen(undefined, 'it')).toBe('')
	})
})

describe('parser edge cases', () => {
	const inputs = [
		'',
		'   ',
		'???',
		'riunione',
		'compito:',
		'nota:',
		'card:',
		'condividi',
		'mail a',
		'scrivi a',
		'chiama',
	]
	it.each(inputs)('never throws on %j', (input) => {
		expect(() => parseCommand(input, NOW)).not.toThrow()
	})
})
