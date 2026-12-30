import { describe, expect, it } from 'vitest'
import {
	GAP,
	RADII,
	counts,
	dateIn,
	makePassword,
	matches,
	parseDoors,
	radar,
	readShares,
	toDoor,
	undated,
	viewOnly,
	type RawShare,
} from '../src/doors-core'

const share = (over: RawShare = {}): RawShare => ({ id: '1', share_type: 3, permissions: 1, stime: 1000, path: '/Docs/a.txt', file_source: 7, item_mtime: 900, ...over })
const level = (over: RawShare) => toDoor(share(over))!.level

describe('levels', () => {
	it('calls a link without password and end date wide open', () => expect(level({})).toBe('open'))
	it('calls a writable link without password wide open even with an end date', () => expect(level({ permissions: 15, expiration: '2027-01-01 00:00:00' })).toBe('open'))
	it('is half open with only one of the two', () => {
		expect(level({ expiration: '2027-01-01' })).toBe('ajar')
		expect(level({ password: 'hash' })).toBe('ajar')
	})
	it('is protected with both', () => expect(level({ password: 'hash', expiration: '2027-01-01' })).toBe('shut'))
	it('treats upload-only links as writable and labels them', () => {
		expect(toDoor(share({ permissions: 4 }))).toMatchObject({ level: 'open', access: 'drop' })
	})
	it('mail shares: forwardable, so half open without password or date; open if also writable', () => {
		expect(level({ share_type: 4 })).toBe('ajar')
		expect(level({ share_type: 4, permissions: 15 })).toBe('open')
	})
	it('remote shares', () => {
		expect(level({ share_type: 6 })).toBe('shut')
		expect(level({ share_type: 6, permissions: 3 })).toBe('ajar')
	})
	it('keeps people, groups, Talk and Deck inside', () => {
		for (const type of [0, 1, 7, 10, 12]) expect(toDoor(share({ share_type: type, permissions: 31 }))).toMatchObject({ level: 'inside', ring: 0 })
	})
})

describe('reading', () => {
	it('ignores rubbish and duplicates', () => {
		expect(readShares(null)).toEqual([])
		expect(readShares([])).toEqual([])
		expect(readShares([null, 3, {}, share(), share()])).toHaveLength(1)
	})
	it('notes content changed after sharing only for doors leading outside', () => {
		expect(toDoor(share({ item_mtime: 2000 }))!.changed).toBe(2000)
		expect(toDoor(share({ item_mtime: 1030 }))!.changed).toBe(0)
		expect(toDoor(share({ item_mtime: 2000, share_type: 0 }))!.changed).toBe(0)
	})
	it('sorts worst first, oldest first, ties by path', () => {
		const list = readShares([
			share({ id: '1', share_type: 0 }),
			share({ id: '2', path: '/b', stime: 5 }),
			share({ id: '3', path: '/a', stime: 5 }),
			share({ id: '4', password: 'x', expiration: '2027-01-01' }),
		])
		expect(list.map((d) => d.id)).toEqual(['3', '2', '4', '1'])
		expect(counts(list)).toEqual({ open: 2, ajar: 0, shut: 1, inside: 1 })
	})
	it('takes the name from the path, also for folders', () => expect(toDoor(share({ path: '/Press kit/', item_type: 'folder' }))).toMatchObject({ name: 'Press kit', folder: true }))
	it('offers an end date only for changeable endless links and mails', () => {
		const list = readShares([share({ id: '1' }), share({ id: '2', share_type: 4 }), share({ id: '3', expiration: '2027-01-01' }), share({ id: '4', can_edit: false }), share({ id: '5', share_type: 0 })])
		expect(undated(list).map((d) => d.id).sort()).toEqual(['1', '2'])
	})
	it('filters by person, path and accents', () => {
		const door = toDoor(share({ share_type: 0, share_with_displayname: 'Zoë Müller' }))!
		expect(matches(door, '')).toBe(true)
		expect(matches(door, 'zoe docs')).toBe(true)
		expect(matches(door, 'muller')).toBe(true)
		expect(matches(door, 'anna')).toBe(false)
	})
})

describe('helpers', () => {
	it('counts calendar days across a year end and a DST change', () => {
		expect(dateIn(7, new Date(2026, 11, 30, 23, 59))).toBe('2027-01-06')
		expect(dateIn(1, new Date(2027, 2, 27, 23, 30))).toBe('2027-03-28')
		expect(dateIn(1, new Date(2027, 9, 30, 0, 10))).toBe('2027-10-31')
	})
	it('view only keeps the right to reshare and nothing else', () => {
		expect(viewOnly(31)).toBe(17)
		expect(viewOnly(15)).toBe(1)
	})
	it('makes passwords with every kind of character', () => {
		let n = 0
		const password = makePassword((max) => n++ % max)
		expect(password).toMatch(/^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/)
		expect(password).toMatch(/[A-Z]/)
		expect(password).toMatch(/[a-z]/)
		expect(password).toMatch(/\d/)
	})
	it('understands the words that open it', () => {
		expect(parseDoors('doors')).toBe('')
		expect(parseDoors('Offene Türen')).toBe('')
		expect(parseDoors('porte aperte')).toBe('')
		expect(parseDoors('who can see Anna?')).toBe('Anna')
		expect(parseDoors('wer sieht')).toBe('')
		expect(parseDoors('chi può vedere Marco Rossi')).toBe('Marco Rossi')
		expect(parseDoors('share report.pdf')).toBeNull()
		expect(parseDoors('doorstep')).toBeNull()
	})
})

describe('radar', () => {
	it('is empty without shares', () => expect(radar([])).toEqual({ dots: [], spokes: [], files: 0, hidden: 0 }))
	it('puts one share on its ring, away from the labels at the top', () => {
		const { dots } = radar(readShares([share()]))
		expect(Math.hypot(dots[0].x, dots[0].y)).toBeCloseTo(RADII[2], 0)
		expect(dots[0].y).toBeGreaterThan(0)
	})
	it('gives one direction per file and steps shares of the same ring inwards', () => {
		const plot = radar(readShares([share({ id: '1' }), share({ id: '2' }), share({ id: '3', share_type: 0 })]))
		expect(plot.files).toBe(1)
		expect(plot.spokes).toHaveLength(1)
		expect(new Set(plot.dots.map((d) => d.turn)).size).toBe(1)
		expect(plot.dots.map((d) => Math.round(Math.hypot(d.x, d.y)))).toEqual([RADII[2], RADII[2] - 13, RADII[0]])
	})
	it('never uses the gap at the top and caps a huge account', () => {
		const many = readShares(Array.from({ length: 2000 }, (_, i) => share({ id: String(i), file_source: i + 1, path: `/f${i}` })))
		const plot = radar(many)
		expect(plot.files).toBe(2000)
		expect(plot.hidden).toBe(1640)
		for (const dot of plot.dots) {
			expect(dot.turn * 360).toBeGreaterThan(GAP / 2 - 0.001)
			expect(dot.turn * 360).toBeLessThan(360 - GAP / 2 + 0.001)
		}
	})
})
