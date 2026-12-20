import { describe, expect, it } from 'vitest'
import {
	EXAMPLE_MACROS,
	availableExamples,
	isForbiddenCommand,
	loadLocalMacros,
	macroAlias,
	matchMacros,
	parseMacroArgs,
	parseStepsText,
	sanitizeMacros,
	saveLocalMacros,
	serializeStepsText,
	validateMacro,
	validateMacroName,
} from '../src/macros'
import type { Macro } from '../src/types'

const m = (name: string, command = 'app:calendar', extra: Partial<Macro> = {}): Macro => ({ name, steps: [{ command }], ...extra })

describe('macro names and matching', () => {
	it('normalises aliases', () => {
		expect(macroAlias('  Stand  UP ')).toBe('stand up')
	})
	it('validates names', () => {
		expect(validateMacroName('a')).not.toBeNull()
		expect(validateMacroName('x'.repeat(33))).not.toBeNull()
		expect(validateMacroName('stand-up 2')).toBeNull()
		expect(validateMacroName('bad/name')).not.toBeNull()
	})
	it('ranks exact > prefix > word > substring > fuzzy and skips disabled', () => {
		const list = [m('standup'), m('stand'), m('daily standup'), m('misstandup'), m('sxtxaxnxd'), m('standby', 'app:calendar', { enabled: false })]
		const res = matchMacros('stand', list).map((r) => r.macro.name)
		expect(res[0]).toBe('stand')
		expect(res).toContain('standup')
		expect(res.indexOf('standup')).toBeLessThan(res.indexOf('daily standup'))
		expect(res.indexOf('daily standup')).toBeLessThan(res.indexOf('misstandup'))
		expect(res).not.toContain('standby')
		expect(matchMacros('stand', list)[0].exact).toBe(true)
		expect(matchMacros('', list)).toEqual([])
		expect(matchMacros('>stand', list).length).toBeGreaterThan(0)
	})
	it('never matches the shipped examples while they are disabled', () => {
		expect(matchMacros('morning', EXAMPLE_MACROS)).toEqual([])
	})
})

describe('macro safety', () => {
	it('refuses admin commands, nested macros and unknown ids', () => {
		expect(isForbiddenCommand('admin:user.create')).toBe(true)
		expect(validateMacro(m('boom', 'admin:user.disable')).join()).toMatch(/admin commands/)
		expect(validateMacro(m('loop', 'macro:other')).join()).toMatch(/cannot run other macros/)
		expect(validateMacro(m('ghost', 'nope:nothing'), { knownIds: ['app:calendar'] }).join()).toMatch(/unknown command/)
		expect(validateMacro(m('fine', 'app:calendar'), { knownIds: ['app:calendar'] })).toEqual([])
	})
	it('limits steps and checks args', () => {
		const many: Macro = { name: 'many', steps: Array.from({ length: 21 }, () => ({ command: 'app:calendar' })) }
		expect(validateMacro(many).join()).toMatch(/at most 20/)
		expect(validateMacro({ name: 'empty', steps: [] }).join()).toMatch(/at least one step/)
		expect(validateMacro({ name: 'badarg', steps: [{ command: 'x:y', args: { 'bad key': 'v' } }] }).join()).toMatch(/bad argument name/)
	})
	it('sanitizes stored data: drops bad, duplicate and forbidden macros', () => {
		const out = sanitizeMacros([
			m('ok'), m('OK'), m('x'), m('adm', 'admin:thing'), { name: 'nosteps', steps: [] }, 'junk', null,
			{ name: 'args', steps: [{ command: 'action:status', args: { text: 5, 'bad key': 'v' } }] },
		])
		expect(out.map((x) => x.name)).toEqual(['ok', 'args'])
		expect(out[1].steps[0].args).toEqual({ text: '5' })
		expect(sanitizeMacros('nope')).toEqual([])
		expect(sanitizeMacros(Array.from({ length: 80 }, (_, i) => m('macro' + i))).length).toBe(50)
	})
})

describe('steps text and args', () => {
	it('parses key=value and JSON args', () => {
		expect(parseMacroArgs('text=Focus time, until=14:00')).toEqual({ text: 'Focus time', until: '14:00' })
		expect(parseMacroArgs('{"a": 1}')).toEqual({ a: '1' })
		expect(() => parseMacroArgs('nonsense')).toThrow()
	})
	it('round-trips the editor text and skips comments', () => {
		const steps = parseStepsText('# morning\naction:status text=Focus, until=14:00\n\napp:calendar\n')
		expect(steps).toEqual([{ command: 'action:status', args: { text: 'Focus', until: '14:00' } }, { command: 'app:calendar' }])
		expect(parseStepsText(serializeStepsText({ name: 'x', steps }))).toEqual(steps)
		expect(() => parseStepsText('bad id!')).toThrow()
	})
})

describe('storage and examples', () => {
	it('stores sanitized macros locally and offers unshadowed examples', () => {
		const mem: Record<string, string> = {}
		const storage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v } }
		saveLocalMacros([m('keep'), m('adm', 'admin:x')], storage)
		expect(loadLocalMacros(storage).map((x) => x.name)).toEqual(['keep'])
		expect(availableExamples([m('morning')], []).map((x) => x.name)).toEqual(['standup'])
		expect(availableExamples([], ['standup']).map((x) => x.name)).toEqual(['morning'])
	})
})
