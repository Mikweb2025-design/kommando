/**
 * Personal macros: pure logic (matching, validation, storage helpers).
 *
 * A macro is `{ name, steps: [{ command, args? }] }` where `command` is an
 * existing palette command id. Typing the macro name (exact or prefix) in the
 * palette shows it at the top of the results; running it executes the steps
 * sequentially through the palette's normal command resolution path.
 *
 * Safety choice: steps that target admin commands (`admin:*`) are refused —
 * at save time and again before execution — with an explanation. They are
 * never run silently (or at all) from a macro. Other confirmation-gated
 * commands (share, meeting, Talk message, …) run only after the macro's own
 * confirmation screen, which lists every step; see docs/API.md.
 *
 * Storage: macros are stored server-side in the personal prefs JSON
 * (`POST /api/settings/personal`, field `macros`, validated by
 * `OCA\Kommando\Service\Prefs`), mirrored to localStorage as a fallback for
 * older servers / offline use.
 */
import { normalize } from './parser'
import type { Macro, MacroStep } from './types'

export const MAX_MACROS = 50
export const MAX_STEPS = 20
export const MACRO_STORAGE_KEY = 'kommando.macros.v1'
export const MACRO_DISMISSED_KEY = 'kommando.macros.dismissedExamples.v1'

/** Command ids that can never be a macro step. */
export const FORBIDDEN_PREFIXES = ['admin:']

/** Shipped examples: disabled until the user enables them, only real ids. */
export const EXAMPLE_MACROS: Macro[] = [
	{
		name: 'morning',
		example: true,
		enabled: false,
		steps: [
			{ command: 'action:status', args: { text: 'in a meeting for 1 hour' } },
			{ command: 'app:calendar' },
		],
	},
	{
		name: 'standup',
		example: true,
		enabled: false,
		steps: [
			{ command: 'action:status', args: { text: 'do not disturb until 14:00' } },
			{ command: 'app:spreed' },
		],
	},
]

export function isEnabled(macro: Macro): boolean {
	return macro.enabled !== false
}

/** Normalised alias used for matching: trimmed, lower-case, accents folded. */
export function macroAlias(name: string): string {
	return normalize(name).trim().replace(/\s+/g, ' ')
}

export function isForbiddenCommand(command: string): boolean {
	const id = command.trim()
	return FORBIDDEN_PREFIXES.some((prefix) => id.startsWith(prefix))
}

export function validateMacroName(name: string): string | null {
	const alias = macroAlias(name)
	if (alias.length < 2) return 'Macro name must be at least 2 characters'
	if (alias.length > 32) return 'Macro name must be at most 32 characters'
	if (!/^[a-z0-9][a-z0-9 _.-]*$/.test(alias)) {
		return 'Macro name may only contain letters, numbers, spaces, -, _ and .'
	}
	return null
}

export interface StepValidationOptions {
	/** Known command ids. When given, unknown ids are rejected. */
	knownIds?: ReadonlySet<string> | ReadonlyArray<string>
}

/** Validates one macro; returns a list of human-readable problems (empty = ok). */
export function validateMacro(macro: Macro, options: StepValidationOptions = {}): string[] {
	const errors: string[] = []
	const nameError = validateMacroName(macro.name ?? '')
	if (nameError) errors.push(nameError)
	if (!Array.isArray(macro.steps) || macro.steps.length === 0) {
		errors.push('A macro needs at least one step')
		return errors
	}
	if (macro.steps.length > MAX_STEPS) {
		errors.push(`A macro may have at most ${MAX_STEPS} steps`)
	}
	const known = options.knownIds ? new Set(options.knownIds) : null
	macro.steps.forEach((step, index) => {
		const label = `Step ${index + 1}`
		const command = (step?.command ?? '').trim()
		if (!command) {
			errors.push(`${label}: missing command id`)
			return
		}
		if (isForbiddenCommand(command)) {
			errors.push(`${label}: admin commands cannot be used in macros (${command})`)
			return
		}
		if (command.startsWith('macro:') || command === 'action:macros') {
			errors.push(`${label}: macros cannot run other macros (${command})`)
			return
		}
		if (known && !known.has(command)) {
			errors.push(`${label}: unknown command "${command}"`)
		}
		if (step.args) {
			for (const [key, value] of Object.entries(step.args)) {
				if (!/^[A-Za-z0-9_.-]{1,40}$/.test(key)) errors.push(`${label}: bad argument name "${key}"`)
				if (typeof value !== 'string') errors.push(`${label}: argument "${key}" must be text`)
			}
		}
	})
	return errors
}

const COMMAND_RE = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,160}$/

/**
 * Parses the editor's arg text: comma-separated `key=value` pairs (values may
 * contain spaces, but not commas), or a JSON object. Throws on malformed input.
 */
export function parseMacroArgs(text: string): Record<string, string> {
	const raw = (text ?? '').trim()
	if (!raw) return {}
	if (raw.startsWith('{')) {
		const parsed = JSON.parse(raw) as Record<string, unknown>
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error('Arguments must be key=value pairs or a JSON object')
		}
		const out: Record<string, string> = {}
		for (const [key, value] of Object.entries(parsed)) out[key] = String(value)
		return out
	}
	const out: Record<string, string> = {}
	for (const part of raw.split(',')) {
		const pair = part.trim()
		if (!pair) continue
		const eq = pair.indexOf('=')
		if (eq <= 0) throw new Error(`Bad argument "${pair}" (expected key=value)`)
		out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
	}
	return out
}

export function serializeMacroArgs(args?: Record<string, string>): string {
	if (!args || !Object.keys(args).length) return ''
	return Object.entries(args)
		.map(([key, value]) => `${key}=${value}`)
		.join(', ')
}

/**
 * Parses one command per line: `command.id` optionally followed by args
 * (`key=value, …` or a JSON object). Blank lines and `#` comments are skipped.
 */
export function parseStepsText(text: string): MacroStep[] {
	const steps: MacroStep[] = []
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim()
		if (!trimmed || trimmed.startsWith('#')) continue
		const space = trimmed.search(/\s/)
		const command = space === -1 ? trimmed : trimmed.slice(0, space)
		const rest = space === -1 ? '' : trimmed.slice(space).trim()
		if (!COMMAND_RE.test(command)) throw new Error(`Bad command id "${command}"`)
		steps.push(rest ? { command, args: parseMacroArgs(rest) } : { command })
	}
	return steps
}

export function serializeStepsText(macro: Macro): string {
	return macro.steps
		.map((step) => {
			const args = serializeMacroArgs(step.args)
			return args ? `${step.command} ${args}` : step.command
		})
		.join('\n')
}

/** Drops invalid/forbidden/duplicate macros; used for stored data and server replies. */
export function sanitizeMacros(input: unknown): Macro[] {
	if (!Array.isArray(input)) return []
	const seen = new Set<string>()
	const out: Macro[] = []
	for (const raw of input.slice(0, MAX_MACROS)) {
		if (!raw || typeof raw !== 'object') continue
		const candidate = raw as Macro
		const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
		if (validateMacroName(name)) continue
		const alias = macroAlias(name)
		if (seen.has(alias)) continue
		if (!Array.isArray(candidate.steps) || candidate.steps.length === 0 || candidate.steps.length > MAX_STEPS) continue
		let bad = false
		const steps: MacroStep[] = []
		for (const step of candidate.steps) {
			const command = typeof step?.command === 'string' ? step.command.trim() : ''
			if (!COMMAND_RE.test(command) || isForbiddenCommand(command) || command.startsWith('macro:') || command === 'action:macros') {
				bad = true
				break
			}
			const args: Record<string, string> = {}
			if (step.args && typeof step.args === 'object') {
				for (const [key, value] of Object.entries(step.args).slice(0, 10)) {
					if (/^[A-Za-z0-9_.-]{1,40}$/.test(key)) args[key] = String(value).slice(0, 500)
				}
			}
			steps.push(Object.keys(args).length ? { command, args } : { command })
		}
		if (bad || !steps.length) continue
		seen.add(alias)
		out.push({
			name,
			steps,
			enabled: candidate.enabled !== false,
			...(candidate.example === true ? { example: true } : {}),
		})
	}
	return out
}

export interface MacroMatch {
	macro: Macro
	score: number
	exact: boolean
}

/**
 * Matches a typed query against macro names.
 * Exact alias > prefix > word-start/fuzzy subsequence. Disabled macros
 * (including the shipped examples) never match.
 */
export function matchMacros(query: string, macros: Macro[]): MacroMatch[] {
	const q = macroAlias(query.replace(/^>/, ''))
	if (!q) return []
	const out: MacroMatch[] = []
	for (const macro of macros) {
		if (!isEnabled(macro)) continue
		const alias = macroAlias(macro.name)
		let score = 0
		let exact = false
		if (alias === q) {
			score = 1000
			exact = true
		} else if (alias.startsWith(q)) {
			score = 800 - (alias.length - q.length)
		} else if (alias.split(/[\s_-]+/).some((word) => word.startsWith(q))) {
			score = 600 - (alias.length - q.length)
		} else if (alias.includes(q)) {
			score = 400 - (alias.length - q.length)
		} else {
			// subsequence (fuzzy): all query characters appear in order
			let qi = 0
			for (const ch of alias) if (ch === q[qi]) qi += 1
			if (qi < q.length) continue
			score = 200 - (alias.length - q.length)
		}
		if (score > 0) out.push({ macro, score, exact })
	}
	return out.sort((a, b) => b.score - a.score)
}

/** Examples still offered in the editor (not shadowed by a user macro, not dismissed). */
export function availableExamples(macros: Macro[], dismissed: string[] = []): Macro[] {
	const taken = new Set([...macros.map((m) => macroAlias(m.name)), ...dismissed.map(macroAlias)])
	return EXAMPLE_MACROS.filter((example) => !taken.has(macroAlias(example.name)))
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
	try {
		return typeof localStorage !== 'undefined' ? localStorage : null
	} catch {
		return null
	}
}

export function loadLocalMacros(storage: StorageLike | null = defaultStorage()): Macro[] {
	if (!storage) return []
	try {
		const raw = storage.getItem(MACRO_STORAGE_KEY)
		if (!raw) return []
		return sanitizeMacros(JSON.parse(raw) as unknown)
	} catch {
		return []
	}
}

export function saveLocalMacros(macros: Macro[], storage: StorageLike | null = defaultStorage()): void {
	if (!storage) return
	try {
		storage.setItem(MACRO_STORAGE_KEY, JSON.stringify(sanitizeMacros(macros)))
	} catch {
		/* private mode / quota: the server copy (if any) still applies */
	}
}

export function loadDismissedExamples(storage: StorageLike | null = defaultStorage()): string[] {
	if (!storage) return []
	try {
		const raw = storage.getItem(MACRO_DISMISSED_KEY)
		const parsed = raw ? (JSON.parse(raw) as unknown) : []
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
	} catch {
		return []
	}
}

export function saveDismissedExamples(names: string[], storage: StorageLike | null = defaultStorage()): void {
	if (!storage) return
	try {
		storage.setItem(MACRO_DISMISSED_KEY, JSON.stringify([...new Set(names.map(macroAlias))]))
	} catch {
		/* ignore */
	}
}
