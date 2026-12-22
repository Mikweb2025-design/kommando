/**
 * Local natural-language parser for Italian, German, English, French and Spanish.
 * No AI, no network: dates, times, durations, people, rooms, boards and status.
 */

export interface ParsedTimeRange {
	start: Date
	end: Date
	hasTime: boolean
}

export interface ParsedCommand {
	intent:
		| 'meeting'
		| 'task'
		| 'note'
		| 'card'
		| 'status'
		| 'share'
		| 'message'
		| 'call'
		| 'mail'
		| 'about'
		| 'search'
	title: string
	people: string[]
	when?: ParsedTimeRange
	durationMin: number
	location?: string
	priority?: 'high' | 'low'
	board?: string
	column?: string
	status?: { status: string; message?: string; clearAt?: number }
	subject?: string
	body?: string
	addTalkLink: boolean
	raw: string
}

const DAY = 24 * 60 * 60 * 1000

const WEEKDAYS: Record<string, number> = {
	// Italian
	domenica: 0, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6,
	// German
	sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonnabend: 6,
	// English
	sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
	// French
	dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6,
	// Spanish
	domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
}

const MONTHS: Record<string, number> = {
	gennaio: 0, febbraio: 1, marzo: 2, aprile: 3, maggio: 4, giugno: 5, luglio: 6, agosto: 7, settembre: 8, ottobre: 9, novembre: 10, dicembre: 11,
	januar: 0, februar: 1, marz: 2, april: 3, mai: 4, juni: 5, juli: 6, august: 7, september: 8, oktober: 9, november: 10, dezember: 11,
	january: 0, february: 1, march: 2, may: 4, june: 5, july: 6, october: 9, december: 11,
	janvier: 0, fevrier: 1, mars: 2, avril: 3, juin: 5, juillet: 6, aout: 7, septembre: 8, decembre: 11,
	enero: 0, febrero: 1, abril: 3, mayo: 4, junio: 5, julio: 6, septiembre: 8, setiembre: 8, octubre: 9, diciembre: 11,
}

/** Remove accents and lowercase, keeping the length of the string stable enough for matching. */
export function normalize(text: string): string {
	return text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/ß/g, 'ss')
		.replace(/[’‘]/g, "'")
}

export function startOfDay(date: Date): Date {
	const d = new Date(date)
	d.setHours(0, 0, 0, 0)
	return d
}

function atTime(base: Date, hours: number, minutes: number): Date {
	const d = new Date(base)
	d.setHours(hours, minutes, 0, 0)
	return d
}

function adjustTwoDigitYear(year: number): number {
	return year < 100 ? (year < 70 ? 2000 + year : 1900 + year) : year
}

function explicitDate(text: string, now: Date): { date: Date; matched: string } | null {
	let m: RegExpMatchArray | null
	// 2026-03-15
	if ((m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/))) {
		const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
		if (isValidDate(d)) return { date: d, matched: m[0] }
	}
	// 15.03.2026, 15/03/2026, 15-03-2026, with optional two digit year
	if ((m = text.match(/\b(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\b/)) && !isTimeSuffix(text, m.index ?? 0)) {
		const day = Number(m[1])
		const month = Number(m[2])
		const year = m[3] ? adjustTwoDigitYear(Number(m[3])) : now.getFullYear()
		if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
			const d = new Date(year, month - 1, day)
			if (isValidDate(d) && d.getMonth() === month - 1) {
				if (!m[3] && d.getTime() < startOfDay(now).getTime()) d.setFullYear(year + 1)
				return { date: d, matched: m[0] }
			}
		}
	}
	// 15 marzo / 15. März / march 15 / 15 de marzo / 15 mars
	const monthNames = Object.keys(MONTHS).join('|')
	if ((m = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\.?\\s*(?:di\\s+|de\\s+|of\\s+)?(${monthNames})\\b`, 'i')))) {
		const day = Number(m[1])
		const month = MONTHS[m[2].toLowerCase()]
		let d = new Date(now.getFullYear(), month, day)
		if (d.getTime() < startOfDay(now).getTime()) d = new Date(now.getFullYear() + 1, month, day)
		if (isValidDate(d)) return { date: d, matched: m[0] }
	}
	if ((m = text.match(new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i')))) {
		const day = Number(m[2])
		const month = MONTHS[m[1].toLowerCase()]
		let d = new Date(now.getFullYear(), month, day)
		if (d.getTime() < startOfDay(now).getTime()) d = new Date(now.getFullYear() + 1, month, day)
		if (isValidDate(d)) return { date: d, matched: m[0] }
	}
	return null
}

function isTimeSuffix(text: string, index: number): boolean {
	const before = text.slice(Math.max(0, index - 12), index)
	return /(?:alle|at|um|a las|a les|à|ore|dalle|von|from|de|desde)\s*$/i.test(before)
}

function isValidDate(d: Date): boolean {
	return !Number.isNaN(d.getTime())
}

export function parseDurationMinutes(text: string): number | null {
	const t = normalize(text)
	const half = t.match(/\b(mezz'ora|halbe stunde|half an hour|demi-heure|media hora)\b/)
	if (half) return 30
	const m = t.match(
		/\b(\d+(?:[.,]\d+)?)\s*(ore|ora|ora e mezza|h|hours?|hour|stunden?|stunde|heures?|heure|horas?|hora|minuti|minuten|minutes?|minute|mins?|min)\b/,
	)
	if (!m) return null
	const value = Number(m[1].replace(',', '.'))
	const unit = m[2]
	if (/^(min|mins|minute|minutes|minuti|minuten)$/.test(unit)) return Math.round(value)
	if (/^(h|hours?|hour|stunden?|stunde|heures?|heure|horas?|hora|ore|ora)$/.test(unit)) {
		return Math.round(value * 60)
	}
	return null
}

function timeFromText(text: string, now: Date): { hours: number; minutes: number; matched: string } | null {
	let m: RegExpMatchArray | null
	if ((m = text.match(/\b(\d{1,2}):(\d{2})\b/))) {
		const h = Number(m[1])
		const min = Number(m[2])
		if (h <= 23 && min <= 59) return { hours: h, minutes: min, matched: m[0] }
	}
	if ((m = text.match(/\b(?:dalle|dalle ore|alle|ore|at|um|a las|a les|a|à|h)\s*(\d{1,2})(?:[:.h](\d{2}))?\b/))) {
		const h = Number(m[1])
		const min = m[2] ? Number(m[2]) : 0
		if (h <= 23 && min <= 59) return { hours: h, minutes: min, matched: m[0] }
	}
	if ((m = text.match(/\b(\d{1,2})\s*(?:uhr|o'clock|h)\b/))) {
		const h = Number(m[1])
		if (h <= 23) return { hours: h, minutes: 0, matched: m[0] }
	}
	if (/\b(mezzogiorno|mittag|noon|midi|mediodia)\b/.test(text)) return { hours: 12, minutes: 0, matched: 'noon' }
	if (/\b(mezzanotte|mitternacht|midnight|minuit|medianoche)\b/.test(text)) return { hours: 0, minutes: 0, matched: 'midnight' }
	return null
}

function explicitEndTime(text: string): { hours: number; minutes: number } | null {
	let m: RegExpMatchArray | null
	// dalle 10 alle 11 / von 10 bis 11 / from 10 to 11 / de 10 a 11
	if ((m = text.match(/\b(?:dalle|von|from|de|desde)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:alle|bis|to|a|hasta|fino alle|-|–|—)\s*(\d{1,2})(?:[:.](\d{2}))?/))) {
		const h = Number(m[3])
		const min = m[4] ? Number(m[4]) : 0
		if (h <= 23 && min <= 59) return { hours: h, minutes: min }
	}
	if ((m = text.match(/(?<![\d-])\b(\d{1,2})(?:[:.](\d{2}))?\s*[-–—]\s*(\d{1,2})(?:[:.](\d{2}))?\b(?![\d-])/))) {
		const h = Number(m[3])
		const min = m[4] ? Number(m[4]) : 0
		if (h <= 23 && min <= 59) return { hours: h, minutes: min }
	}
	return null
}

export function parseTimeRange(text: string, now = new Date()): ParsedTimeRange | undefined {
	const t = normalize(text)
	const base = startOfDay(now)
	let date: Date | null = null
	let hasDate = false

	if (/\b(dopodomani|ubermorgen|pasado manana|apres-demain|day after tomorrow)\b/.test(t)) {
		date = new Date(base.getTime() + 2 * DAY)
		hasDate = true
	} else if (/\b(domani|tomorrow|morgen|manana|demain)\b/.test(t)) {
		date = new Date(base.getTime() + DAY)
		hasDate = true
	} else if (/\b(oggi|today|heute|hoy|aujourd'hui)\b/.test(t)) {
		date = new Date(base)
		hasDate = true
	} else if (/\b(ieri|yesterday|gestern|ayer|hier)\b/.test(t)) {
		date = new Date(base.getTime() - DAY)
		hasDate = true
	}

	if (!date) {
		const explicit = explicitDate(t, now)
		if (explicit) {
			date = startOfDay(explicit.date)
			hasDate = true
		}
	}

	// next weekday
	if (!date) {
		const nextWeek = /\b(prossim[oa]|next|naechste[nr]?|prochain[e]?|proxim[oa])\b/.test(t)
		for (const name of Object.keys(WEEKDAYS)) {
			const re = new RegExp(`\\b${name}\\b`)
			if (re.test(t)) {
				const target = WEEKDAYS[name]
				const today = now.getDay()
				let delta = (target - today + 7) % 7
				if (delta === 0) delta = 7
				if (nextWeek && delta < 7) delta += 7
				date = new Date(base.getTime() + delta * DAY)
				hasDate = true
				break
			}
		}
	}

	// relative hours/minutes
	let relativeMinutes = 0
	let relative = false
	let m: RegExpMatchArray | null
	if ((m = t.match(/\b(?:fra|in|tra|in etwa)\s+(\d+)\s*(?:ore|ora|stunden?|stunde|hours?|hour|heures?|heure|horas?|hora|h)\b/))) {
		relativeMinutes += Number(m[1]) * 60
		relative = true
	}
	if ((m = t.match(/\b(?:fra|in|tra)\s+(\d+)\s*(?:minuti|minuten|minutes?|min|minuten)\b/))) {
		relativeMinutes += Number(m[1])
		relative = true
	}
	if (relative) {
		const start = new Date(now.getTime() + relativeMinutes * 60000)
		const duration = parseDurationMinutes(t) ?? 60
		return { start, end: new Date(start.getTime() + duration * 60000), hasTime: true }
	}

	const time = timeFromText(t, now)
	const duration = parseDurationMinutes(t)
	if (!hasDate && !time) return undefined
	const startDay = date ?? startOfDay(now)
	let start = atTime(startDay, 9, 0)
	if (time) {
		start = atTime(startDay, time.hours, time.minutes)
		if (!hasDate && start.getTime() < now.getTime() - 60000 && !/\b(alle|at|um|a las|à)\b/.test(t)) {
			// "10:30" already passed today -> keep today, the preview shows the real date
		}
	}
	const endTime = explicitEndTime(t)
	let end: Date
	if (endTime) {
		end = atTime(startDay, endTime.hours, endTime.minutes)
		if (end <= start) end = new Date(end.getTime() + DAY)
	} else {
		const minutes = duration ?? 60
		end = new Date(start.getTime() + minutes * 60000)
	}
	return { start, end, hasTime: time !== null }
}

const STOP_NAMES = new Set([
	'il', 'la', 'lo', 'the', 'der', 'die', 'das', 'le', 'la', 'les', 'el', 'los', 'las',
	'un', 'una', 'uno', 'a', 'an', 'ein', 'eine', 'un', 'une', 'e', 'ed', 'and', 'und', 'y', 'et',
	'team', 'gruppo', 'group', 'squadra',
])

export function parsePeople(text: string): string[] {
	const original = text
	const out: string[] = []
	// @names first
	for (const m of original.matchAll(/@([\p{L}\p{N}._-]{2,40})/gu)) {
		out.push(m[1])
	}
	const connector = /(?:^|\s)(?:con|with|mit|avec|junto a)\s+([^.;:!?]+)/i
	const match = connector.exec(original)
	if (match) {
		let chunk = match[1]
		const marker = /\b(?:domani|tomorrow|morgen|mañana|manana|demain|oggi|today|heute|hoy|aujourd'hui|dopodomani|übermorgen|ubermorgen|alle|at|um|a las|a les|per|for|für|fur|in|im|nella|nello|sala|raum|room|salle|dalle|von|from|scadenza|due|priorità|priorita|priority|link|talk|\d{1,2}[:.]\d{2}|\d{1,2}\s*(?:ore|uhr|h|hours?|stunden?|heures?|horas?|minuti|minuten|minutes?))\b/i
		const cut = chunk.search(marker)
		if (cut > 0) {
			chunk = chunk.slice(0, cut)
		}
		for (const raw of chunk.split(/\s*(?:,|&|\+|;|\be\b|\bed\b|\band\b|\bund\b|\by\b|\bet\b)\s*/i)) {
			const name = raw.trim().replace(/^[-–—\s]+|[-–—\s]+$/g, '').replace(/\s+/g, ' ')
			if (name.length >= 2 && name.length <= 60 && !STOP_NAMES.has(name.toLowerCase()) && !/^\d+$/.test(name)) {
				out.push(displayName(name))
			}
		}
	}
	const seen = new Set<string>()
	return out.filter((name) => {
		const key = name.toLowerCase()
		if (name.length === 0 || seen.has(key)) {
			return false
		}
		seen.add(key)
		return true
	})
}

/** Restores a natural capitalisation when the input was typed in lowercase. */
function displayName(name: string): string {
	if (name !== name.toLowerCase()) {
		return name
	}
	return name.replace(/(^|[\s-])(\p{L})/gu, (_all, prefix: string, first: string) => prefix + first.toUpperCase())
}

export function parseLocation(text: string): string | undefined {
	// "in Blue room", "in the Blue room"; a number after it means "in meeting room 42".
	const named = text.match(/\bin\s+(?:the\s+)?((?!the\b)[\p{L}\p{N}'’\-]+\s+(?:meeting\s+)?room)\b(?!\s+\d)/iu)
	if (named) return named[1]
	const m = text.match(/\b(?:sala|aula|stanza|raum|room|salle|salon|sala de)\s+([\p{L}\p{N} .'’\-]{2,40})/iu)
	if (!m) return undefined
	return m[1].replace(/\s+(?:con|with|mit|per|for|e|and|und)\b.*$/i, '').trim()
}

export function parsePriority(text: string): 'high' | 'low' | undefined {
	const t = normalize(text)
	if (/(?:^|\s)(?:!alta|!high|!hoch|!haute|priorita alta|high priority|hohe prioritat|priorite haute)(?:\s|$)/.test(t)) return 'high'
	if (/(?:^|\s)(?:!bassa|!low|!niedrig|priorita bassa|low priority)(?:\s|$)/.test(t)) return 'low'
	return undefined
}

function stripWhen(text: string): string {
	let t = text
	t = t.replace(/\b(dopodomani|ubermorgen|pasado manana|apres-demain|day after tomorrow|domani|tomorrow|morgen|manana|demain|oggi|today|heute|hoy|aujourd'hui)\b/gi, ' ')
	t = t.replace(/\b(prossim[oa]|next|naechste[nr]?|prochain[e]?|proxim[oa])\b/gi, ' ')
	t = t.replace(/(?<!\p{L})(domenica|luned[ìi]?|marted[ìi]?|mercoled[ìi]?|gioved[ìi]?|venerd[ìi]?|sabato|sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sunday|monday|tuesday|wednesday|thursday|friday|saturday|dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi|domingo|lunes|martes|miercoles|jueves|viernes|sabado)(?!\p{L})/giu, ' ')
	t = t.replace(/\b(dalle|alle|at|um|a las|a les|a|à|ore|from|von|de|desde|fino alle|bis|to|hasta)\s*\d{1,2}(?:[:.]\d{2})?(?:\s*(?:uhr|o'clock|h))?\b/gi, ' ')
	t = t.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
	t = t.replace(/\b(per|for|für|fur|pour|durante|por)\s+\d+(?:[.,]\d+)?\s*(?:ore|ora|h|hours?|hour|stunden?|stunde|heures?|heure|horas?|hora|minuti|minuten|minutes?|min|mins?)\b/gi, ' ')
	t = t.replace(/\b\d+(?:[.,]\d+)?\s*(?:ore|ora|h|hours?|hour|stunden?|stunde|heures?|heure|horas?|hora|minuti|minuten|minutes?|min|mins?)\b/gi, ' ')
	t = t.replace(/\b(?:sala|raum|room|salle)\s+[\p{L}\p{N} .'’\-]{2,40}/giu, ' ')
	t = t.replace(/(?:^|\s)(?:!alta|!high|!hoch|!haute|!bassa|!low|!niedrig)(?=\s|$)/gi, ' ')
	t = t.replace(/\b(?:priorita alta|priorita bassa|high priority|low priority|hohe prioritat|priorite haute)\b/gi, ' ')
	t = t.replace(/\s+\b(?:on|at|il|lo|la|the|am|um|di|del|della|de|des|du|of)\s*$/i, ' ')
	return t.replace(/\s+/g, ' ').trim()
}

function cleanTitle(text: string): string {
	return stripWhen(text)
		.replace(/^[\s,;:.\-–—]+|[\s,;:.\-–—]+$/g, '')
		.replace(/\b(?:con|with|mit|avec|junto a)\s+.*$/i, '')
		.replace(/\s+/g, ' ')
		.trim()
}

function statusFromText(text: string, now: Date): ParsedCommand['status'] {
	const t = normalize(text)
	let status = 'dnd'
	let message = text.replace(/^(?:stato|status|imposta stato|set status)\s*[:\-]?\s*/i, '').trim()
	if (/\b(non disturbare|do not disturb|dnd|nicht storen|ne pas deranger|no molestar)\b/.test(t)) {
		status = 'dnd'
		message = /non disturbare|do not disturb|dnd|nicht storen|ne pas deranger|no molestar/.exec(text)?.[0] ?? 'Do not disturb'
	} else if (/\b(assente|away|abwesend|absent|ausente|fuori sede)\b/.test(t)) {
		status = 'away'
	} else if (/\b(online|disponibile|verfugbar|available|disponible)\b/.test(t)) {
		status = 'online'
	} else if (/\b(offline|invisibile|invisible|unsichtbar)\b/.test(t)) {
		status = 'offline'
	} else if (/\b(in riunione|in a meeting|im meeting|en reunion|en reunion|riunione)\b/.test(t)) {
		status = 'dnd'
	}
	let clearAt: number | undefined
	const duration = parseDurationMinutes(t)
	if (duration) clearAt = Math.round((now.getTime() + duration * 60000) / 1000)
	const until = t.match(/\b(?:fino alle|until|bis|jusqu'a|hasta(?: las)?)\s*(\d{1,2})(?::(\d{2}))?\b/)
	if (until) {
		const d = new Date(now)
		d.setHours(Number(until[1]), until[2] ? Number(until[2]) : 0, 0, 0)
		if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
		clearAt = Math.round(d.getTime() / 1000)
	}
	return { status, message: message || undefined, clearAt }
}

/**
 * "about Anna", "über Anna", "su Anna", "à propos d'Anna", "sobre Anna" and friends.
 * Returns the name, or null when the sentence asks for something else.
 */
export function parseAbout(text: string): string | null {
	const words = [
		'orbit',
		"(?:everything |all |more )?about", "who(?: i|')s",
		'(?:alles |infos? )?(?:über|ueber)', 'wer ist',
		'(?:tutto |info(?:rmazioni)? )?su(?: di)?', "chi (?:è|e'|e)",
		'(?:tout |infos? )?sur', '(?:à|a) propos de', 'qui est',
		'(?:todo |info(?:rmación)? )?sobre', 'acerca de', 'qui[eé]n es',
	].join('|')
	const m = text.trim().replace(/[’‘]/g, "'").match(new RegExp(`^(?:(?:${words})(?:\\s*:\\s*|\\s+)|(?:à|a) propos d')(.+)$`, 'iu'))
	const name = (m?.[1] ?? '').replace(/^[@"“„«\s]+|["”“»?!.\s]+$/g, '').replace(/\s+/g, ' ')
	return name.length >= 2 && name.length <= 60 && /^\p{L}/u.test(name) ? displayName(name) : null
}

export function parseCommand(text: string, now = new Date()): ParsedCommand {
	const raw = text.trim()
	const t = normalize(raw)
	const when = parseTimeRange(raw, now)
	const people = parsePeople(raw)
	const durationMin = parseDurationMinutes(raw) ?? 60
	const location = parseLocation(raw)
	const priority = parsePriority(raw)
	const addTalkLink = /\b(talk|link talk|video call|videocall|videokonferenz)\b/.test(t)
	const base: ParsedCommand = {
		intent: 'search',
		title: raw,
		people,
		when,
		durationMin,
		location,
		priority,
		addTalkLink,
		raw,
	}

	if (/^\s*(?:stato|status|imposta stato|set status)\b/i.test(raw) || /^\s*(?:in riunione|non disturbare|dnd|assente|away|online|offline)\b/i.test(raw)) {
		return { ...base, intent: 'status', status: statusFromText(raw, now), title: raw }
	}

	const meeting = raw.match(/^\s*(?:riunione|meeting|appuntamento|besprechung|treffen|r[ée]uni[óo]n|rdv)\b[:\s]*(.*)$/i)
	if (meeting) {
		const rest = meeting[1]
		const title = cleanTitle(rest) || (people.length ? 'Meeting with ' + people.join(', ') : 'Meeting')
		return { ...base, intent: 'meeting', title }
	}

	const task = raw.match(/^\s*(?:compito|task|attivita|attività|aufgabe|tarea|tache|tâche)\b[:\s]*(.*)$/i)
	if (task) {
		const rest = task[1]
		return { ...base, intent: 'task', title: stripWhen(rest) || rest || 'Task', priority }
	}

	const note = raw.match(/^\s*(?:nota|note|notiz|notizen)\b[:\s]*(.*)$/i)
	if (note) {
		return { ...base, intent: 'note', title: note[1] || 'Note' }
	}

	const about = parseAbout(raw)
	if (about) {
		return { ...base, intent: 'about', people: [about], title: about }
	}

	const card = raw.match(/^\s*(?:card|karte|tarjeta|carte)\b[:\s]*(.*)$/i)
	if (card) {
		const rest = card[1]
		const boardMatch = rest.match(/\b(?:in|su|auf|dans|en)\s+([^/]+)\/([^,;]+)/i)
		return {
			...base,
			intent: 'card',
			title: stripWhen(rest).replace(/\b(?:in|su|auf|dans|en)\s+.*$/i, '').trim() || rest,
			board: boardMatch?.[1]?.trim(),
			column: boardMatch?.[2]?.trim(),
		}
	}

	const share = raw.match(/^\s*(?:condividi|share|teile|partager|comparte|compartir)\b\s*(.*)$/i)
	if (share) {
		const rest = share[1].trim()
		const file = rest.replace(/\s+(?:con|with|mit|avec|junto a)\s+[^,.;:!?]+$/i, '').trim()
		return { ...base, intent: 'share', title: file || rest }
	}

	const mail = raw.match(/^\s*(?:mail|email|e-mail)\s+(?:a|to|an|a|para)\s+([^:]+)(?::\s*(.*))?$/i)
	if (mail) {
		return { ...base, intent: 'mail', people: [mail[1].trim()], subject: mail[2]?.trim() ?? '', title: mail[2]?.trim() ?? 'Mail' }
	}

	const message = raw.match(/^\s*(?:scrivi|invia|manda|send|message|nachricht|envoyer)\b\s*(?:un messaggio\s*)?(?:a|to|an|a)?\s*([^:]+)?(?::\s*(.*))?$/i)
	if (message) {
		return { ...base, intent: 'message', people: message[1] ? [message[1].trim()] : people, body: message[2]?.trim() ?? '', title: message[2]?.trim() ?? '' }
	}

	const call = raw.match(/^\s*(?:chiama|call|rufe|appelle|llama)\b\s*(.*)$/i)
	if (call) {
		return { ...base, intent: 'call', people: [call[1].trim()], title: 'Call ' + call[1].trim() }
	}

	return base
}

export function formatWhen(when: ParsedTimeRange | undefined, locale: string): string {
	if (!when) return ''
	const opts: Intl.DateTimeFormatOptions = when.hasTime
		? { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
		: { weekday: 'short', day: '2-digit', month: 'short' }
	const start = new Intl.DateTimeFormat(locale, opts).format(when.start)
	if (!when.hasTime) return start
	const end = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(when.end)
	return `${start}–${end}`
}

export function toLocalInput(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function toDateInput(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
