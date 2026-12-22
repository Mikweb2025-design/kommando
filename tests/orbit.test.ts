import { describe, expect, it } from 'vitest'
import {
	CENTRE,
	MIN_STAGE,
	NODE,
	dayDistance,
	layoutOrbit,
	localTime,
	markdownText,
	matches,
	meetingNote,
	nearestMoment,
	overlaps,
	relativeTime,
	relevantFiles,
	ringOf,
	toRings,
	travel,
	zoneOffset,
	type Direction,
	type Meeting,
	type Thing,
} from '../src/orbit-core'
import { parseAbout, parseCommand } from '../src/parser'

const NOW = new Date(2026, 11, 22, 10, 0)
const at = (month: number, day: number, hour = 9, year = 2026) => new Date(year, month, day, hour).getTime()
const thing = (id: string, over: Partial<Thing> = {}): Thing => ({ id, kind: 'file', title: id, when: NOW.getTime(), facts: [], reason: '', href: '/f/' + id, ...over })

describe('parseAbout', () => {
	it.each([
		['about Anna', 'Anna'],
		['everything about anna weber', 'Anna Weber'],
		['who is Anna?', 'Anna'],
		["who's Anna", 'Anna'],
		['über Anna', 'Anna'],
		['ÜBER Anna', 'Anna'],
		['ueber Anna', 'Anna'],
		['alles über Jürg Müller', 'Jürg Müller'],
		['wer ist Anna', 'Anna'],
		['su Anna', 'Anna'],
		['info su Anna', 'Anna'],
		['su di Anna', 'Anna'],
		['chi è Anna?', 'Anna'],
		['à propos de Anna', 'Anna'],
		['a propos d’Anna', 'Anna'],
		['sur Anna', 'Anna'],
		['sobre Anna', 'Anna'],
		['acerca de José', 'José'],
		['quién es Anna', 'Anna'],
		['orbit: @anna', 'Anna'],
	])('%s', (text, name) => {
		expect(parseAbout(text)).toBe(name)
		expect(parseCommand(text, NOW).intent).toBe('about')
	})
	it.each(['about', 'orbit', 'su', 'Susanna', 'surname', 'über 3 kg', 'aboutAnna', 'budget about', 'sobremesa', ''])('is not a person: "%s"', (text) => {
		expect(parseAbout(text)).toBeNull()
	})
	it('leaves the other commands alone', () => {
		expect(parseCommand('meeting about budget with Anna tomorrow', NOW).intent).toBe('meeting')
		expect(parseCommand('note about Anna', NOW).intent).toBe('note')
		expect(parseCommand('share report with Anna', NOW).intent).toBe('share')
	})
})

describe('rings', () => {
	it('uses calendar days, not 24 hours', () => {
		expect(ringOf(at(11, 22, 0), NOW)).toBe(0)
		expect(ringOf(new Date(2026, 11, 21, 23, 59).getTime(), NOW)).toBe(1)
		expect(ringOf(at(11, 15), NOW)).toBe(1)
		expect(ringOf(at(11, 14, 23), NOW)).toBe(2)
	})
	it('treats the future like the past, across the year end', () => {
		expect(ringOf(at(11, 29), NOW)).toBe(1)
		expect(ringOf(at(0, 2, 9, 2027), NOW)).toBe(2)
		expect(dayDistance(new Date(2026, 11, 31, 23), new Date(2027, 0, 1, 1))).toBe(1)
	})
	it('counts days across both clock changes', () => {
		expect(dayDistance(new Date(2026, 9, 24, 23), new Date(2026, 9, 26, 0))).toBe(2)
		expect(dayDistance(new Date(2026, 2, 28, 0), new Date(2026, 2, 30, 23))).toBe(2)
	})
	it('sorts nearest first, the featured one ahead, ties by id', () => {
		const rings = toRings([thing('b'), thing('a'), thing('far', { when: at(11, 22, 1) }), thing('next', { when: at(11, 22, 20), featured: true })], NOW)
		expect(rings[0].map((t) => t.id)).toEqual(['next', 'a', 'b', 'far'])
		expect(toRings([], NOW)).toEqual([[], [], []])
	})
	it('picks the nearest known moment', () => {
		expect(nearestMoment(NOW, [at(10, 1), at(11, 23), null, 0])).toBe(at(11, 23))
		expect(nearestMoment(NOW, [undefined, null])).toBe(0)
	})
})

describe('time texts', () => {
	it('relative', () => {
		expect(relativeTime(at(11, 23, 1), NOW, 'en')).toBe('tomorrow')
		expect(relativeTime(NOW.getTime() - 20 * 60000, NOW, 'en')).toBe('20 minutes ago')
		expect(relativeTime(NOW.getTime() + 119 * 60000, NOW, 'en')).toBe('in 1 hour')
		expect(relativeTime(at(11, 19), NOW, 'de')).toBe('vor 3 Tagen')
		expect(relativeTime(at(5, 1), NOW, 'en')).toBe('Jun 1')
		expect(relativeTime(at(5, 1, 9, 2025), NOW, 'en')).toBe('Jun 1, 2025')
	})
	it('zone offsets follow summer time', () => {
		expect(zoneOffset('Europe/Berlin', new Date('2026-10-25T00:59:00Z'))).toBe(120)
		expect(zoneOffset('Europe/Berlin', new Date('2026-10-25T01:00:00Z'))).toBe(60)
		expect(zoneOffset('Asia/Kolkata', new Date('2026-12-31T20:00:00Z'))).toBe(330)
	})
	it('local time', () => {
		const now = new Date('2026-12-31T20:00:30Z')
		expect(localTime('Asia/Tokyo', now, 'de', 'Europe/Berlin')).toEqual({ clock: '05:00', ahead: 480 })
		expect(localTime('Europe/Berlin', now, 'de', 'Europe/Berlin')?.ahead).toBe(0)
		expect(localTime('Mars/Base', now, 'de')).toBeNull()
	})
})

describe('filter', () => {
	it('needs every word, ignores accents and case', () => {
		expect(matches('muller bud', 'Budget 2027', 'Jürg Müller')).toBe(true)
		expect(matches('budget x', 'Budget')).toBe(false)
		expect(matches('  ', 'anything')).toBe(true)
	})
})

describe('layout', () => {
	const names = (ring: number, n: number) => Array.from({ length: n }, (_, i) => `r${ring}n${i}`)
	const sizes: Array<[number, number]> = [[MIN_STAGE.w, MIN_STAGE.h], [760, 520], [820, 606], [1000, 640]]
	const counts = [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 1, 1], [3, 5, 8], [2, 0, 9], [6, 9, 12], [12, 20, 30], [0, 24, 0]]
	it.each(sizes)('never overlaps and stays inside at %i x %i', (w, h) => {
		for (const [a, b, c] of counts) {
			const out = layoutOrbit([names(0, a), names(1, b), names(2, c)], w, h)
			const boxes = [out.centre, ...out.labels, ...out.placed.map((p) => ({ ...p, ...NODE }))]
			boxes.forEach((box, i) => {
				expect(Math.abs(box.x) + box.w / 2).toBeLessThanOrEqual(w / 2 + 1)
				expect(Math.abs(box.y) + box.h / 2).toBeLessThanOrEqual(h / 2 + 1)
				for (const other of boxes.slice(i + 1)) expect(overlaps(box, other)).toBe(false)
			})
			expect(out.placed.length + out.hidden.length).toBe(a + b + c)
		}
	})
	it('seats an ordinary amount completely', () => {
		expect(layoutOrbit([names(0, 3), names(1, 5), names(2, 7)], 820, 600).hidden).toEqual([])
	})
	it('arrow keys reach every node from the centre', () => {
		for (const [a, b, c] of counts) {
			const { placed } = layoutOrbit([names(0, a), names(1, b), names(2, c)], 820, 600)
			const seen = new Set([CENTRE])
			const queue = [CENTRE]
			while (queue.length) {
				const from = queue.pop() as string
				for (const dir of ['up', 'down', 'left', 'right'] as Direction[]) {
					const to = travel(from, dir, placed)
					if (to && !seen.has(to)) {
						seen.add(to)
						queue.push(to)
					}
				}
			}
			expect(seen.size).toBe(placed.length + 1)
		}
	})
	it('stays put when nothing lies in that direction', () => {
		expect(travel(CENTRE, 'up', [])).toBeNull()
		expect(travel('a', 'right', [{ id: 'a', x: 50, y: 0 }])).toBeNull()
		expect(travel('a', 'left', [{ id: 'a', x: 50, y: 0 }])).toBe(CENTRE)
	})
})

describe('note for the meeting', () => {
	const texts = {
		title: 'Budget with Anna', when: 'When', where: 'Where', lastTime: 'Last time', filesSince: 'Changed since', filesRecent: 'Recent', openPoints: 'Open',
		notes: 'Notes', nothingOpen: 'Nothing open.', noFiles: 'No files.', unread: '2 unread', missing: 'Not included',
	}
	const meeting = (over: Partial<Meeting> = {}): Meeting => ({ title: 'Sync', location: '', start: at(11, 23), end: at(11, 23, 10), allDay: false, day: null, href: '/cal/1', ...over })
	const base = { unread: 0, missing: [], texts, origin: 'https://cloud.test', when: () => 'Wed 09:00' }

	it('prefers files changed since the last meeting', () => {
		const last = meeting({ start: at(11, 10), end: at(11, 10, 10) })
		const files = [thing('old', { changed: at(11, 1) }), thing('new', { changed: at(11, 20) }), thing('newer', { changed: at(11, 21) })]
		expect(relevantFiles(files, last).files.map((f) => f.id)).toEqual(['newer', 'new'])
		expect(relevantFiles(files.slice(0, 1), last)).toMatchObject({ sinceLast: false, files: [{ id: 'old' }] })
		expect(relevantFiles([], null).files).toEqual([])
	})
	it('links every line and keeps foreign text as text', () => {
		const { body: out, preview } = meetingNote({
			...base, next: meeting({ location: 'Room [3]' }), last: meeting({ title: 'Old *one*' }), unread: 2, missing: ['Deck'],
			things: [thing('1', { title: 'a](http://evil) \n# x.pdf', hint: 'today' }), thing('c', { kind: 'card', title: 'Offer', href: '/deck/1', hint: 'Sales' }), thing('t', { kind: 'talk', href: '/call/x' })],
		})
		expect(out).toContain('- [a\\](http://evil) \\# x.pdf](https://cloud.test/f/1), today')
		expect(out).toContain('**Where:** Room \\[3\\]')
		expect(out).toContain('[Old \\*one\\*](https://cloud.test/cal/1), Wed 09:00')
		expect(out).toContain('- [ ] [Offer](https://cloud.test/deck/1), Sales')
		expect(out).toContain('- [ ] [2 unread](https://cloud.test/call/x)')
		expect(out).toContain('> Not included: Deck')
		expect(preview.map((row) => row.label)).toEqual(['When', 'Where', 'Last time', 'Recent', 'Open', 'Not included'])
		expect(preview[4].value).toBe('Offer  (Sales)\n2 unread')
	})
	it('is honest when there is nothing', () => {
		const { body: out, preview } = meetingNote({ ...base, next: meeting(), last: null, things: [] })
		expect(preview.map((row) => row.value)).toEqual(['Wed 09:00', 'No files.', 'Nothing open.'])
		expect(out).toContain('No files.')
		expect(out).toContain('Nothing open.')
		expect(out).not.toContain('Last time')
		expect(out).not.toContain('Where')
	})
	it('escapes markdown', () => {
		expect(markdownText(' <b>`x`</b>\n| y ')).toBe('\\<b\\>\\`x\\`\\</b\\> \\| y')
	})
})
