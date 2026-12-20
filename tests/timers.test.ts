import { describe, expect, it } from 'vitest'
import { formatRemaining, parseTimer, saveTimers, loadTimers, cancelTimer, type KommandoTimer } from '../src/timers'

const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
	getItem: (k: string) => store.get(k) ?? null,
	setItem: (k: string, v: string) => { store.set(k, v) },
	removeItem: (k: string) => { store.delete(k) },
	clear: () => { store.clear() },
	key: () => null,
	get length() { return store.size },
} as Storage

describe('parseTimer', () => {
	it('understands bare minutes and words', () => {
		expect(parseTimer('timer 25')).toEqual({ ms: 25 * 60000, label: '' })
		expect(parseTimer('timer 10 min')).toEqual({ ms: 10 * 60000, label: '' })
		expect(parseTimer('timer 90 seconds')).toEqual({ ms: 90000, label: '' })
		expect(parseTimer('timer 1h30')).toEqual({ ms: 90 * 60000, label: '' })
		expect(parseTimer('timer 1 h 30 min focus')).toEqual({ ms: 90 * 60000, label: 'focus' })
		expect(parseTimer('countdown 1:30')).toEqual({ ms: 90000, label: '' })
		expect(parseTimer('timer 5:06:07')).toEqual({ ms: (5 * 3600 + 6 * 60 + 7) * 1000, label: '' })
	})
	it('ignores non-timers and nonsense', () => {
		expect(parseTimer('timer')).toBeNull()
		expect(parseTimer('timer zero')).toBeNull()
		expect(parseTimer('timer 0')).toBeNull()
		expect(parseTimer('remind me tomorrow')).toBeNull()
	})
	it('caps at 24 hours', () => {
		expect(parseTimer('timer 48h')?.ms).toBe(24 * 3600000)
	})
})

describe('formatRemaining', () => {
	it('formats mm:ss and h:mm:ss', () => {
		expect(formatRemaining(65000)).toBe('1:05')
		expect(formatRemaining(0)).toBe('0:00')
		expect(formatRemaining(-100)).toBe('0:00')
		expect(formatRemaining(3725000)).toBe('1:02:05')
	})
})

describe('timer storage', () => {
	it('drops expired timers and cancels', () => {
		const now = 1000000
		const t: KommandoTimer = { id: 'a', label: '', endAt: now + 1000, durationMs: 1000 }
		const u: KommandoTimer = { id: 'b', label: '', endAt: now - 1, durationMs: 1000 }
		saveTimers([t, u])
		expect(loadTimers(now).map((x) => x.id)).toEqual(['a'])
		cancelTimer('a', now)
		expect(loadTimers(now)).toEqual([])
	})
})
