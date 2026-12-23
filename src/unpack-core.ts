/**
 * Unpack, pure part: what a pasted mail, chat or minutes contains. Dates, times, the sentences
 * that ask for something, links and numbers, each with its place in the text. No DOM, no network.
 * Deterministic rules for Italian, German, English, French and Spanish: what they do not
 * recognise stays out, nothing is guessed.
 */

export const MAX_TEXT = 20000
export const MAX_FINDS = 40

export type FindKind = 'meeting' | 'task' | 'date'
export type ExtraKind = 'link' | 'email' | 'phone' | 'money' | 'iban'
export type Why = 'meeting' | 'deadline' | 'request' | 'date'

export interface Span {
	from: number
	to: number
}

export interface Find {
	id: string
	kind: FindKind
	title: string
	/** Local calendar day, YYYY-MM-DD, or '' without one. */
	date: string
	/** HH:MM, or '' for a whole day. */
	time: string
	minutes: number
	/** Names and addresses the sentence mentions; who they are is looked up later. */
	people: string[]
	/** The sentence it comes from, and the words that gave the date and time. */
	span: Span
	marks: Span[]
	why: Why
	/** Preselected: the sentence clearly asks for it and it is not over. */
	checked: boolean
	past: boolean
}

export interface Extra {
	kind: ExtraKind
	value: string
	span: Span
	/** IBAN only: the check digits match. */
	valid?: boolean
}

export interface Analysis {
	finds: Find[]
	extras: Extra[]
	subject: string
	/** Day found in a Date/Sent header: relative words count from there. */
	written: string
	words: number
	truncated: boolean
}

/* ------------------------------------------------------------------ */
/* Days                                                                */
/* ------------------------------------------------------------------ */

const pad = (n: number) => String(n).padStart(2, '0')

export function dayKey(date: Date): string {
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Local midnight plus n calendar days; safe across 23 and 25 hour days and year ends. */
export function addDays(date: Date, days: number): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

export function keyToDate(key: string, time = ''): Date | null {
	const d = key.match(/^(\d{4})-(\d{2})-(\d{2})$/)
	if (!d) return null
	const t = time.match(/^(\d{1,2}):(\d{2})$/)
	const date = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), t ? Number(t[1]) : 0, t ? Number(t[2]) : 0)
	return dayKey(date) === key || t ? date : null
}

/* ------------------------------------------------------------------ */
/* Dates and times with their place in the sentence                    */
/* ------------------------------------------------------------------ */

const B = '(?<![\\p{L}\\p{N}_])'
const E = '(?![\\p{L}\\p{N}_])'
const word = (body: string) => new RegExp(B + '(?:' + body + ')' + E, 'giu')

const MONTHS: string[][] = [
	['january', 'jan', 'januar', 'jänner', 'gennaio', 'gen', 'janvier', 'enero'],
	['february', 'feb', 'februar', 'febbraio', 'février', 'fevrier', 'febrero'],
	['march', 'märz', 'maerz', 'mär', 'marzo', 'mars'],
	['april', 'apr', 'aprile', 'avril', 'abril'],
	['may', 'mai', 'maggio', 'mayo'],
	['june', 'jun', 'juni', 'giugno', 'giu', 'juin', 'junio'],
	['july', 'jul', 'juli', 'luglio', 'lug', 'juillet', 'julio'],
	['august', 'aug', 'agosto', 'ago', 'août', 'aout'],
	['september', 'sept', 'sep', 'settembre', 'set', 'septembre', 'septiembre'],
	['october', 'oct', 'oktober', 'okt', 'ottobre', 'ott', 'octobre', 'octubre'],
	['november', 'nov', 'novembre', 'noviembre'],
	['december', 'dec', 'dezember', 'dez', 'dicembre', 'dic', 'décembre', 'decembre', 'diciembre'],
]
const MONTH_NAMES = MONTHS.flat().sort((a, b) => b.length - a.length).join('|')
const monthIndex = (name: string) => MONTHS.findIndex((m) => m.includes(name.toLowerCase()))

const WEEKDAYS: string[][] = [
	['sunday', 'sonntag', 'domenica', 'dimanche', 'domingo'],
	['monday', 'montag', 'lunedì', 'lunedi', 'lundi', 'lunes'],
	['tuesday', 'dienstag', 'martedì', 'martedi', 'mardi', 'martes'],
	['wednesday', 'mittwoch', 'mercoledì', 'mercoledi', 'mercredi', 'miércoles', 'miercoles'],
	['thursday', 'donnerstag', 'giovedì', 'giovedi', 'jeudi', 'jueves'],
	['friday', 'freitag', 'venerdì', 'venerdi', 'vendredi', 'viernes'],
	['saturday', 'samstag', 'sonnabend', 'sabato', 'samedi', 'sábado', 'sabado'],
]
const WEEKDAY_NAMES = WEEKDAYS.flat().join('|')

export interface When {
	date: string
	time: string
	/** Minutes, 0 when the text says neither an end nor a duration. */
	minutes: number
	marks: Span[]
}

interface Hit<T> extends Span {
	value: T
}

function scan<T>(text: string, pattern: RegExp, read: (m: RegExpExecArray) => T | null, out: Array<Hit<T>>): void {
	pattern.lastIndex = 0
	let m: RegExpExecArray | null
	while ((m = pattern.exec(text))) {
		const from = m.index
		const to = from + m[0].length
		if (out.some((h) => from < h.to && to > h.from)) continue
		const value = read(m)
		if (value !== null) out.push({ from, to, value })
	}
}

/** A day of this year; without a written year a day more than a month ago means next year. */
function calendarDay(day: number, month: number, year: string | undefined, now: Date): string | null {
	const y = year ? (year.length === 2 ? 2000 + Number(year) : Number(year)) : now.getFullYear()
	let date = new Date(y, month, day)
	if (date.getMonth() !== month || date.getDate() !== day) return null
	if (!year && date < addDays(now, -30)) date = new Date(y + 1, month, day)
	return dayKey(date)
}

export function findDates(text: string, now: Date): Array<Hit<string>> {
	const out: Array<Hit<string>> = []
	scan(text, word('(\\d{4})-(\\d{2})-(\\d{2})'), (m) => calendarDay(Number(m[3]), Number(m[2]) - 1, m[1], now), out)
	// 15.03.2026, 15/03/26
	scan(text, word('(\\d{1,2})([./])(\\d{1,2})\\2(\\d{4}|\\d{2})'), (m) => calendarDay(Number(m[1]), Number(m[3]) - 1, m[4], now), out)
	// 15.03. (German) and, after a word that announces a date, 15.3 or 15/3
	scan(text, new RegExp(B + '(\\d{1,2})\\.(\\d{1,2})\\.(?![\\p{L}\\p{N}])', 'giu'), (m) => calendarDay(Number(m[1]), Number(m[2]) - 1, undefined, now), out)
	scan(text, /(?<=(?<![\p{L}])(?:am|den|bis|vom|ab|on|by|until|before|il|entro|le|avant|el|del|al)\s+)(\d{1,2})[./](\d{1,2})(?![\p{L}\p{N}./])/giu, (m) => calendarDay(Number(m[1]), Number(m[2]) - 1, undefined, now), out)
	scan(text, word('(\\d{1,2})(?:st|nd|rd|th|er|º)?\\.?\\s*(?:of\\s+|di\\s+|de\\s+)?(' + MONTH_NAMES + ')(?:\\.?,?\\s+(?:de\\s+)?(\\d{4}))?'), (m) => calendarDay(Number(m[1]), monthIndex(m[2]), m[3], now), out)
	scan(text, word('(' + MONTH_NAMES + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![:.]\\d)(?:,?\\s+(\\d{4}))?'), (m) => calendarDay(Number(m[2]), monthIndex(m[1]), m[3], now), out)
	const offset = (days: number) => dayKey(addDays(now, days))
	scan(text, word('day after tomorrow|dopodomani|übermorgen|uebermorgen|après-demain|pasado mañana'), () => offset(2), out)
	// "Guten Morgen" and "por la mañana" are not tomorrow; French "hier" is German "here".
	scan(text, /(?<![\p{L}])(?<!guten\s)(?<!am\s)(?<!heute\s)(?<!la\s)(?<!las\s)(tomorrow|domani|morgen|demain|mañana)(?![\p{L}])/giu, () => offset(1), out)
	scan(text, word('today|tonight|oggi|stasera|heute|aujourd[\'’]hui|hoy'), () => offset(0), out)
	scan(text, word('(?:in|tra|fra|dans|en)\\s+(\\d{1,2})\\s+(days?|giorni|tagen?|jours?|días|weeks?|settimane|wochen?|semaines?|semanas?)'), (m) => offset(Number(m[1]) * (/^(w|s)/i.test(m[2]) ? 7 : 1)), out)
	scan(text, word('(?:(?:next|this|coming|nächste[nr]?|kommenden?|diese[nr]?|prossim[oa]|questo|questa|prochain|ce|próximo|el)\\s+)?(' + WEEKDAY_NAMES + ')(?:\\s+(?:prossim[oa]|prochain|que viene))?'), (m) => {
		const target = WEEKDAYS.findIndex((names) => names.includes(m[1].toLowerCase()))
		return offset((target - now.getDay() + 7) % 7 || 7)
	}, out)
	return out.sort((a, b) => a.from - b.from)
}

interface Clock {
	start: string
	/** Minutes until the end, 0 when there is none. */
	minutes: number
}

function clockValue(hour: string, minute: string | undefined, half: string | undefined): string | null {
	let h = Number(hour)
	const m = Number(minute ?? 0)
	const suffix = (half ?? '').toLowerCase().replace(/\./g, '')
	if (suffix === 'pm' && h < 12) h += 12
	else if (suffix === 'am' && h === 12) h = 0
	// "at 3" in a work text is the afternoon.
	else if (!suffix.match(/am|pm/) && minute === undefined && h >= 1 && h <= 6) h += 12
	return h <= 23 && m <= 59 ? `${pad(h)}:${pad(m)}` : null
}

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

const HALF = '(a\\.?m\\.?|p\\.?m\\.?|uhr|o\'clock|h)'
const LEAD = 'from|von|dalle(?:\\s+ore)?|de|desde'

export function findTimes(text: string, taken: Span[] = []): Array<Hit<Clock>> {
	const out: Array<Hit<Clock>> = taken.map((s) => ({ from: s.from, to: s.to, value: { start: '', minutes: 0 } }))
	const range = new RegExp(`(?<![\\p{L}\\p{N}.,:/-])(?:(${LEAD}|at|um|alle|à)\\s+)?(\\d{1,2})(?:[:.h](\\d{2}))?\\s*${HALF}?\\s*(?:-|–|—|to|bis|alle|a|à|hasta)\\s*(\\d{1,2})(?:[:.h](\\d{2}))?\\s*${HALF}?(?![\\p{L}\\p{N}%€$])`, 'giu')
	scan(text, range, (m) => {
		const lead = (m[1] ?? '').toLowerCase()
		const marked = m[3] || m[6] || m[4] || m[7] || new RegExp(`^(?:${LEAD})$`).test(lead)
		if (!marked) return null
		const half = m[4] ?? (/[ap]/i.test(m[7] ?? '') ? m[7] : undefined)
		let start = clockValue(m[2], m[3], half)
		const end = clockValue(m[5], m[6], m[7] ?? m[4])
		if (!start || !end) return null
		// "2 to 3pm": both are afternoon; "11 to 1pm": the start stays in the morning.
		if (minutesOf(start) > minutesOf(end) && /p/i.test(m[7] ?? '')) start = clockValue(m[2], m[3] ?? '0', 'am') ?? start
		const minutes = minutesOf(end) - minutesOf(start)
		return minutes > 0 ? { start, minutes } : null
	}, out)
	const single = (pattern: RegExp, read: (m: RegExpExecArray) => string | null) =>
		scan(text, pattern, (m) => {
			const start = read(m)
			return start ? { start, minutes: 0 } : null
		}, out)
	const announced = '(?:(?:at|um|alle(?:\\s+ore)?|ore|à|a las|a les|gegen|around|verso(?:\\s+le)?)\\s+)'
	single(new RegExp(`(?<![\\p{L}\\p{N}.,:/-])${announced}?(\\d{1,2})[:h](\\d{2})(?:\\s*${HALF})?(?![\\p{L}\\p{N}])`, 'giu'), (m) => clockValue(m[1], m[2], m[3]))
	single(new RegExp(`(?<![\\p{L}\\p{N}.,:/-])${announced}?(\\d{1,2})(?:\\.(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr|o'clock)(?![\\p{L}\\p{N}])`, 'giu'), (m) => clockValue(m[1], m[2], m[3]))
	// A bare hour only counts when nothing that could be counted follows it.
	single(new RegExp(`(?<![\\p{L}])${announced}(\\d{1,2})(?:\\.(\\d{2}))?(?=$|\\s*(?:[,;!?)]|\\.(?!\\d))|\\s+(?:in|im|on|with|mit|con|nella|nel|for|per|für|and|und|e|sharp|works|ok|passt|va)(?![\\p{L}]))`, 'giu'), (m) => clockValue(m[1], m[2], undefined))
	scan(text, word('(?:at\\s+)?noon|mittags?|a mezzogiorno|mezzogiorno|à midi|al mediodía'), () => ({ start: '12:00', minutes: 0 }), out)
	return out.filter((h) => h.value.start !== '').sort((a, b) => a.from - b.from)
}

const SPOKEN: Array<[RegExp, number]> = [
	[/(?<![\p{L}])(?:(?:for|für|per|pour|durante|por)\s+)?(?:half an hour|eine halbe stunde|mezz[’']ora|une demi-heure|media hora)(?![\p{L}])/iu, 30],
	[/(?<![\p{L}])(?:for|für|per|pour|durante|por)\s+(?:one hour|an hour|eine stunde|un[’']ora|une heure|una hora)(?![\p{L}])/iu, 60],
	[/(?<![\p{L}])(?:for|für|per|pour|durante|por)\s+(?:two hours|zwei stunden|due ore|deux heures|dos horas)(?![\p{L}])/iu, 120],
]

export function findDuration(text: string): (Span & { minutes: number }) | null {
	for (const [pattern, minutes] of SPOKEN) {
		const found = pattern.exec(text)
		if (found) return { from: found.index, to: found.index + found[0].length, minutes }
	}
	const m = /(?<![\p{L}\p{N}])(?:(?:for|per|für|pendant|durante|por)\s+)?(\d{1,3}(?:[.,]5)?)\s*(minutes?|mins?|minuten|minuti|minutos|hours?|stunden?|ore|ora|heures?|horas?)(?![\p{L}])/iu.exec(text)
	if (!m || /(?<![\p{L}])(?:in|tra|fra|dans|en)\s+$/iu.test(text.slice(0, m.index))) return null
	const value = Number(m[1].replace(',', '.'))
	const minutes = Math.round(/^m/i.test(m[2]) ? value : value * 60)
	return minutes >= 5 && minutes <= 12 * 60 ? { from: m.index, to: m.index + m[0].length, minutes } : null
}

/** The first date, time and length of one sentence. */
export function readWhen(sentence: string, now: Date): When {
	const dates = findDates(sentence, now)
	const time = findTimes(sentence, dates)[0]
	const duration = findDuration(sentence)
	const marks: Span[] = []
	if (dates[0]) marks.push({ from: dates[0].from, to: dates[0].to })
	if (time) marks.push({ from: time.from, to: time.to })
	if (duration && (!time || duration.from >= time.to || duration.to <= time.from)) marks.push({ from: duration.from, to: duration.to })
	return { date: dates[0]?.value ?? '', time: time?.value.start ?? '', minutes: time?.value.minutes || duration?.minutes || 0, marks }
}

/* ------------------------------------------------------------------ */
/* Sentences                                                           */
/* ------------------------------------------------------------------ */

export interface Sentence extends Span {
	text: string
	line: number
}

const ABBREVIATION = /(?<![\p{L}])(?:mr|mrs|ms|dr|prof|nr|no|ca|bzw|ggf|inkl|vs|etc|ecc|sig|dott|ing|str|tel|st|sr|sra|jan|feb|mär|apr|jun|jul|aug|sep|sept|okt|oct|nov|dez|dec|z\.\s?b|e\.g|i\.e|[a-z])\.$/iu

const ORDINAL_FOLLOWS = new RegExp(`^\\s+(?:${MONTH_NAMES})(?![\\p{L}])`, 'iu')

export function splitSentences(text: string): Sentence[] {
	const out: Sentence[] = []
	let offset = 0
	text.split('\n').forEach((line, index) => {
		let start = 0
		const push = (end: number) => {
			const raw = line.slice(start, end)
			const lead = raw.length - raw.trimStart().length
			const clean = raw.trim()
			if (clean) out.push({ from: offset + start + lead, to: offset + start + lead + clean.length, text: clean, line: index })
			start = end
		}
		const stop = /[.!?]+(?=\s+[\p{Lu}@"„«¿¡])|;(?=\s)/gu
		let m: RegExpExecArray | null
		while ((m = stop.exec(line))) {
			const end = m.index + m[0].length
			if (m[0] === '.' && ABBREVIATION.test(line.slice(Math.max(0, end - 6), end))) continue
			// "8. Januar" is a day of the month, "at 10. Then" is the end of a sentence.
			if (m[0] === '.' && /(?<!\d)\d{1,2}\.$/.test(line.slice(0, end)) && ORDINAL_FOLLOWS.test(line.slice(end))) continue
			push(end)
		}
		push(line.length)
		offset += line.length + 1
	})
	return out
}

const MEETING = word('meeting|meet|call|catch[- ]up|sync|stand[- ]?up|kick[- ]?off|workshop|demo|review meeting|interview|lunch|dinner|webinar|appointment|see you|let[\'’]s (?:talk|meet)|riunione|incontro|incontriamoci|appuntamento|chiamata|videochiamata|call conference|pranzo|cena|colloquio|ci vediamo|ci sentiamo|sentiamoci|vediamoci|termin|treffen|besprechung|telefonat|telko|videokonferenz|jour fixe|mittagessen|vorstellungsgespräch|sehen uns|réunion|rendez-vous|déjeuner|on se voit|reunión|cita|llamada|nos vemos|comida')
const DEADLINE = word('by|until|before|deadline|due|no later than|entro|scadenza|prima d[ie]l?|bis|spätestens|frist|fällig|deadline|avant|d[\'’]ici|échéance|antes del?|a más tardar|para el|fecha límite')
const REQUEST = word('please|pls|can you|could you|would you|will you|need(?:s)? to|we need|i need|must|should|have to|has to|don[\'’]t forget|remember to|make sure|todo|to[- ]do|action(?: item)?|per favore|per piacere|potresti|puoi|potete|devi|dobbiamo|deve|bisogna|occorre|ricorda(?:ti)?|da fare|mi serve|serve|bitte|kannst du|könntest du|können (?:sie|wir|ihr)|könnten sie|würdest du|muss|musst|müssen|müsst|soll(?:st|en|te)?|nicht vergessen|denk(?:t)? (?:bitte )?(?:dran|daran)|aufgabe|merci de|peux-tu|pouvez-vous|il faut|n[\'’]oublie|à faire|por favor|puedes|podrías|hay que|tenemos que|no olvides|pendiente')
const IMPERATIVE = /^(?:[-*•–]\s*|\d+[.)]\s+|\[\s?\]\s*)*(?:(?:send|prepare|check|call|book|update|review|confirm|share|write|order|pay|fix|draft|finish|submit|schedule|remind|manda|invia|prepara|controlla|chiama|prenota|conferma|aggiorna|scrivi|ordina|paga|rivedi|finisci|consegna|schick|sende|prüfe|bereite|ruf|buche|bestätige|aktualisiere|schreib|bestelle|überweise|envoie|prépare|vérifie|appelle|réserve|confirme|envía|prepara|revisa|llama|reserva|confirma)(?![\p{L}]))/iu
const INFINITIVE = /(?<![\p{L}])(?:schicken|senden|prüfen|vorbereiten|anrufen|buchen|bestätigen|aktualisieren|klären|erledigen|liefern|bestellen|einladen|organisieren|erstellen|überarbeiten|abschicken|nachfragen|freigeben)\s*[.!]?$/iu
const BULLET_TODO = /^(?:[-*•]\s*)?(?:\[\s?\]|todo\s*[:-])/iu
const DONE = /^(?:[-*•]\s*)?\[[xX]\]/

const HEADER = /^(?:from|to|cc|bcc|von|an|da|a|de|para|à)\s*:/iu
const SUBJECT = /^(?:subject|betreff|oggetto|objet|asunto)\s*:\s*(.+)$/iu
const SENT = /^(?:date|sent|datum|gesendet|data|inviato|envoyé|enviado)\s*:\s*(.+)$/iu
const SIGNOFF = /^(?:best(?: regards| wishes)?|kind regards|regards|cheers|sincerely|viele grüße|liebe grüße|beste grüße|freundliche grüße|mit freundlichen grüßen|gruß|lg|vg|mfg|cordiali saluti|distinti saluti|un saluto|saluti|a presto|cordialement|bien à vous|saludos(?: cordiales)?|atentamente)\s*[,!.]?$|^--\s*$/iu

/* ------------------------------------------------------------------ */
/* Titles and people                                                   */
/* ------------------------------------------------------------------ */

const BEFORE = /(?:(?<![\p{L}])(?:on|at|by|until|before|from|the|for|due|no later than|il|entro|per|alle|dalle|le|ore|am|um|bis|spätestens|ab|zum|den|vom|à|avant|pour|el|antes del?|para)\s*)+$/iu
const FILLER = /^(?:(?:hi|hello|hey|dear|ciao|salve|caro|cara|hallo|liebe[r]?|bonjour|salut|hola)(?![\p{L}])[^,!:]{0,30}[,!:]\s*|(?:[-*•–]|\d+[.)]|\[\s?\])\s*|(?:please|pls|kindly|can you|could you|would you|will you|can we|could we|shall we|let['’]s|we need to|we have to|you need to|i need you to|need to|don['’]t forget to|remember to|make sure to|also|and|then|so|todo|to[- ]do|action(?: item)?|wir treffen uns (?:zum|zur|für das|für den)|let['’]s meet (?:for|about)|ci vediamo per|per favore|per piacere|potresti|puoi|potete|dobbiamo|devi|bisogna|ricordati di|ricorda di|inoltre|poi|bitte|kannst du|könntest du|können wir|können sie|wir müssen|du musst|außerdem|und|dann|merci de|peux-tu|pouvez-vous|il faut|por favor|puedes|hay que|tenemos que)(?![\p{L}])\s*[,:-]?\s*)/iu

export function cleanTitle(sentence: string, marks: Span[]): string {
	let title = ''
	let last = 0
	for (const mark of [...marks].sort((a, b) => a.from - b.from)) {
		title += sentence.slice(last, mark.from).replace(BEFORE, '') + ' '
		last = Math.max(last, mark.to)
	}
	title += sentence.slice(last)
	title = title.replace(/\s+/g, ' ').trim()
	for (let i = 0; i < 6; i++) {
		const next = title.replace(FILLER, '').replace(/^[\s,;:.–—-]+/, '')
		if (next === title) break
		title = next
	}
	title = title
		.replace(/\s+([,;:.!?])/g, '$1')
		.replace(/,(\s*,)+/g, ',')
		.replace(/[\s,;:.!?–—-]+$/, '')
		.replace(/(?:\s+(?:on|at|by|and|or|the|il|alle|e|um|am|bis|und|le|et|el|y|works|passt|va bene|is|are|will be|ist|sind|findet statt|è|sono|est|será))+$/iu, '')
		.replace(/[\s,;:–—-]+$/, '')
		.trim()
	if (title.length > 90) title = title.slice(0, 89).replace(/\s+\S*$/, '') + '…'
	return title.charAt(0).toUpperCase() + title.slice(1)
}

const NAME = "\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)?"
const NOT_A_NAME = /^(?:todo|note|notes|ps|agenda|topic|action|subject|betreff|oggetto|info|important|wichtig|importante|fyi|reminder|deadline|meeting|call|the|der|die|das|il|la|le|team|all|everyone|alle|tutti|next|steps)$/i

export function peopleIn(sentence: string): string[] {
	const out: string[] = []
	for (const m of sentence.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) out.push(m[0])
	for (const m of sentence.matchAll(/(?<![\p{L}\p{N}.])@([\p{L}\p{N}._-]{2,40})/gu)) out.push(m[1].replace(/[._-]+$/, ''))
	const owner = new RegExp(`^(?:[-*•]\\s*)?(?:\\[\\s?\\]\\s*)?(${NAME}):\\s`, 'u').exec(sentence)
	if (owner && !NOT_A_NAME.test(owner[1]) && !WEEKDAYS.flat().includes(owner[1].toLowerCase())) out.push(owner[1])
	const joined = new RegExp(`(?<![\\p{L}])(?:[Ww]ith|[Mm]it|[Cc]on|[Aa]vec)\\s+(${NAME}(?:(?:\\s*,\\s*|\\s+(?:and|und|e|et|y)\\s+)${NAME})*)`, 'u').exec(sentence)
	if (joined) {
		for (const name of joined[1].split(/\s*,\s*|\s+(?:and|und|e|et|y)\s+/)) {
			if (!NOT_A_NAME.test(name.split(/\s+/)[0]) && !new RegExp(`^(?:${WEEKDAY_NAMES}|${MONTH_NAMES})$`, 'iu').test(name)) out.push(name)
		}
	}
	return [...new Set(out)].slice(0, 8)
}

/* ------------------------------------------------------------------ */
/* Links and numbers                                                   */
/* ------------------------------------------------------------------ */

export function ibanValid(iban: string): boolean {
	const compact = iban.replace(/\s+/g, '').toUpperCase()
	if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false
	let rest = 0
	for (const char of compact.slice(4) + compact.slice(0, 4)) {
		const value = parseInt(char, 36)
		rest = (rest * (value > 9 ? 100 : 10) + value) % 97
	}
	return rest === 1
}

export function findExtras(text: string): Extra[] {
	const hits: Array<Hit<Omit<Extra, 'span'>>> = []
	const add = (kind: ExtraKind, pattern: RegExp, ok: (value: string) => boolean = () => true) =>
		scan(text, pattern, (m) => (ok(m[0]) ? { kind, value: m[0] } : null), hits)
	add('link', /https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/giu)
	add('email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu)
	add('iban', /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Z0-9])/gu)
	add('money', /(?:(?:€|\$|£|EUR|CHF|USD|GBP)\s?\d{1,3}(?:[.,' ]?\d{3})*(?:[.,]\d{1,2})?)|(?:\d{1,3}(?:[.,']?\d{3})*(?:[.,]\d{1,2})?\s?(?:€|EUR(?![a-z])|CHF(?![a-z])|USD(?![a-z])|Euro(?![a-z])|euros?(?![a-z])))/giu)
	add('phone', /(?<![\p{L}\p{N}.])(?:\+\d{1,3}|0\d{1,4})(?:[ \/().-]{0,2}\d){6,12}(?!\d)/gu, (v) => !/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(v))
	return hits
		.map((h) => ({ ...h.value, span: { from: h.from, to: h.to }, ...(h.value.kind === 'iban' ? { valid: ibanValid(h.value.value) } : {}) }))
		.sort((a, b) => a.span.from - b.span.from)
		.slice(0, MAX_FINDS)
}

/* ------------------------------------------------------------------ */
/* The whole text                                                      */
/* ------------------------------------------------------------------ */

export function analyse(input: string, today: Date): Analysis {
	const truncated = input.length > MAX_TEXT
	const text = input.slice(0, MAX_TEXT).replace(/\r/g, '')
	const sentences = splitSentences(text)
	let subject = ''
	let written = ''
	for (const s of sentences) {
		const found = SUBJECT.exec(s.text)
		if (found && !subject) subject = found[1].replace(/^(?:(?:re|aw|fwd?|wg|r|i)\s*:\s*)+/i, '').trim()
		const sent = SENT.exec(s.text)
		if (sent && !written) written = findDates(sent[1], today)[0]?.value ?? ''
	}
	const now = keyToDate(written) ?? today
	const todayKey = dayKey(today)
	const finds: Find[] = []
	const seen = new Set<string>()
	let signed = false
	let lastDay: { date: string; line: number } | null = null
	for (const s of sentences) {
		if (finds.length >= MAX_FINDS) break
		if (SIGNOFF.test(s.text)) signed = true
		if (signed || s.text.startsWith('>') || HEADER.test(s.text) || SUBJECT.test(s.text) || SENT.test(s.text) || DONE.test(s.text) || s.text.length > 400) continue
		// Links carry digits and words that are no dates.
		const bare = s.text.replace(/https?:\/\/\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (m) => ' '.repeat(m.length))
		const when = readWhen(bare, now)
		MEETING.lastIndex = DEADLINE.lastIndex = REQUEST.lastIndex = 0
		const meeting = MEETING.test(bare)
		const deadline = DEADLINE.test(bare)
		const request = REQUEST.test(bare) || IMPERATIVE.test(bare) || INFINITIVE.test(bare) || BULLET_TODO.test(bare) || /^(?:[-*•]\s*)?\p{Lu}[\p{L}'’-]+:\s+\S+\s+\S+/u.test(bare) && !NOT_A_NAME.test(bare.replace(/^[-*•]\s*/, '').split(':')[0]) && s.text.length < 160
		// "Tuesday works for me. 10:00?" - a time right after the day it belongs to.
		if (!when.date && when.time && lastDay && s.line - lastDay.line <= 1) when.date = lastDay.date
		if (when.date) lastDay = { date: when.date, line: s.line }

		let kind: FindKind
		let why: Why
		if (deadline && when.date) {
			kind = 'task'
			why = 'deadline'
		} else if (when.time && when.date && (meeting || !request)) {
			kind = 'meeting'
			why = meeting ? 'meeting' : 'date'
		} else if (meeting && when.date && !request) {
			kind = 'meeting'
			why = 'meeting'
		} else if (request) {
			kind = 'task'
			why = 'request'
		} else if (meeting && when.time) {
			kind = 'meeting'
			why = 'meeting'
			when.date = dayKey(now)
		} else if (when.date) {
			kind = 'date'
			why = 'date'
		} else {
			continue
		}

		let title = cleanTitle(s.text, when.marks)
		if (title.replace(/[^\p{L}]/gu, '').length < 4) title = subject || title || cleanTitle(s.text, [])
		if (!title) continue
		const key = `${kind}|${title.toLowerCase()}|${when.date}|${when.time}`
		if (seen.has(key)) continue
		seen.add(key)
		const past = when.date !== '' && when.date < todayKey
		finds.push({
			id: 'f' + finds.length,
			kind,
			title,
			date: when.date,
			time: kind === 'task' ? '' : when.time,
			minutes: when.minutes || (when.time ? 60 : 0),
			people: peopleIn(s.text),
			span: { from: s.from, to: s.to },
			marks: when.marks.map((m) => ({ from: s.from + m.from, to: s.from + m.to })),
			why,
			checked: !past && why !== 'date',
			past,
		})
	}
	return { finds, extras: findExtras(text), subject, written, words: text.split(/\s+/).filter(Boolean).length, truncated }
}

/** The text cut into runs, each knowing which finds it belongs to, for highlighting. */
export function textRuns(text: string, finds: Find[], extras: Extra[]): Array<{ text: string; find: string; mark: boolean; extra: ExtraKind | '' }> {
	const cuts = new Set<number>([0, text.length])
	for (const f of finds) for (const s of [f.span, ...f.marks]) cuts.add(s.from).add(s.to)
	for (const e of extras) cuts.add(e.span.from).add(e.span.to)
	const points = [...cuts].filter((p) => p >= 0 && p <= text.length).sort((a, b) => a - b)
	const inside = (s: Span, from: number, to: number) => s.from <= from && s.to >= to
	const out: Array<{ text: string; find: string; mark: boolean; extra: ExtraKind | '' }> = []
	for (let i = 0; i + 1 < points.length; i++) {
		const from = points[i]
		const to = points[i + 1]
		const find = finds.find((f) => inside(f.span, from, to))
		out.push({
			text: text.slice(from, to),
			find: find?.id ?? '',
			mark: !!find?.marks.some((m) => inside(m, from, to)),
			extra: extras.find((e) => inside(e.span, from, to))?.kind ?? '',
		})
	}
	return out
}

/* ------------------------------------------------------------------ */
/* The calendar day                                                    */
/* ------------------------------------------------------------------ */

export interface DayEvent {
	title: string
	/** Unix seconds. */
	start: number
	end: number
	allDay: boolean
	/** All-day events: first day and the day after the last, YYYY-MM-DD. */
	day: string | null
	endDay: string | null
}

export interface Block {
	title: string
	/** Per cent of the strip. */
	left: number
	width: number
	clash: boolean
}

export interface DayStrip {
	fromHour: number
	toHour: number
	blocks: Block[]
	proposed: { left: number; width: number } | null
	clashes: DayEvent[]
	allDay: string[]
	/** An entry with the same start and a matching name. */
	already: DayEvent | null
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function sameThing(a: string, b: string): boolean {
	const x = plain(a)
	const y = plain(b)
	if (!x || !y) return false
	if (x.includes(y) || y.includes(x)) return true
	const words = new Set(x.split(' ').filter((w) => w.length > 3))
	return y.split(' ').some((w) => words.has(w))
}

export function dayStrip(events: DayEvent[], date: string, time: string, minutes: number, title: string): DayStrip | null {
	const midnight = keyToDate(date)
	if (!midnight) return null
	const dayStart = midnight.getTime() / 1000
	const dayEnd = addDays(midnight, 1).getTime() / 1000
	const startDate = time ? keyToDate(date, time) : null
	const start = startDate ? startDate.getTime() / 1000 : 0
	const end = start + Math.max(5, minutes || 60) * 60
	const timed = events.filter((e) => !e.allDay && e.start < dayEnd && e.end > dayStart)
	const allDayEvents = events.filter((e) => e.allDay && !!e.day && e.day <= date && date < (e.endDay ?? e.day + '~'))
	const hour = (t: number) => (Math.min(dayEnd, Math.max(dayStart, t)) - dayStart) / 3600
	const edges = [...timed.flatMap((e) => [hour(e.start), hour(e.end)]), ...(start ? [hour(start), hour(end)] : [])]
	const fromHour = Math.max(0, Math.floor(Math.min(8, ...edges)))
	const toHour = Math.min(24, Math.ceil(Math.max(18, ...edges)))
	const place = (a: number, b: number) => ({
		left: ((hour(a) - fromHour) / (toHour - fromHour)) * 100,
		width: (Math.max(0.15, hour(b) - hour(a)) / (toHour - fromHour)) * 100,
	})
	const clashes = start ? timed.filter((e) => e.start < end && e.end > start) : []
	return {
		fromHour,
		toHour,
		blocks: timed.map((e) => ({ title: e.title, ...place(e.start, e.end), clash: clashes.includes(e) })),
		proposed: start ? place(start, end) : null,
		clashes,
		allDay: allDayEvents.map((e) => e.title),
		already: (start ? timed.filter((e) => Math.abs(e.start - start) < 60) : allDayEvents).find((e) => sameThing(e.title, title)) ?? null,
	}
}

/* ------------------------------------------------------------------ */
/* Calendar objects                                                    */
/* ------------------------------------------------------------------ */

export function escapeIcs(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Content lines may be 75 bytes long at most; a character is never cut in two. */
export function foldIcs(line: string): string {
	const bytes = new TextEncoder()
	let out = ''
	let used = 0
	for (const char of line) {
		const size = bytes.encode(char).length
		if (used + size > 74) {
			out += '\r\n '
			used = 1
		}
		out += char
		used += size
	}
	return out
}

export interface IcsInput {
	uid: string
	title: string
	date: string
	time: string
	minutes: number
	description: string
	/** Writing these makes the server send invitations. */
	organizer?: { email: string; name: string }
	attendees?: Array<{ email: string; name: string }>
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
const cn = (name: string) => `"${name.replace(/["\r\n]/g, '')}"`
const address = (email: string) => email.replace(/[\s:;,"]/g, '')

export function buildIcs(type: 'VEVENT' | 'VTODO', input: IcsInput, now: Date): string {
	const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kommando//Unpack//EN', 'BEGIN:' + type, 'UID:' + input.uid, 'DTSTAMP:' + stamp(now), 'SUMMARY:' + escapeIcs(input.title)]
	if (input.description) lines.push('DESCRIPTION:' + escapeIcs(input.description))
	const day = keyToDate(input.date)
	if (type === 'VTODO') {
		if (day) lines.push('DUE;VALUE=DATE:' + input.date.replace(/-/g, ''))
		lines.push('STATUS:NEEDS-ACTION')
	} else {
		if (!day) throw new Error('an event needs a date')
		const start = input.time ? keyToDate(input.date, input.time) : null
		if (start) {
			lines.push('DTSTART:' + stamp(start), 'DTEND:' + stamp(new Date(start.getTime() + Math.max(5, input.minutes || 60) * 60000)))
		} else {
			lines.push('DTSTART;VALUE=DATE:' + input.date.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + dayKey(addDays(day, 1)).replace(/-/g, ''))
		}
		if (input.organizer && input.attendees?.length) {
			lines.push(`ORGANIZER;CN=${cn(input.organizer.name)}:mailto:${address(input.organizer.email)}`)
			for (const a of input.attendees) {
				lines.push(`ATTENDEE;CN=${cn(a.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${address(a.email)}`)
			}
		}
	}
	lines.push('END:' + type, 'END:VCALENDAR')
	return lines.map(foldIcs).join('\r\n') + '\r\n'
}
