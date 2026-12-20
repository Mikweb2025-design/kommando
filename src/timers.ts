/**
 * Quick timers: "timer 25", "timer 10 min", "timer 1h30", "timer 90s".
 * Pure parsing/formatting plus a tiny localStorage-backed store and browser notification.
 */

export interface KommandoTimer {
	id: string
	label: string
	endAt: number
	durationMs: number
}

const TIMER_KEY = 'kommando.timers.v1'

/** Parse "timer ..." / "countdown ..." text into milliseconds (null when not a timer). */
export function parseTimer(text: string): { ms: number, label: string } | null {
	const raw = text.trim()
	const m = raw.match(/^(?:timer|countdown|contdown|temporizzer|timer?|zeitmesser|minuteur|cuenta atras|cuenta atrás)\s+(.+)$/i)
	if (!m) return null
	let rest = m[1].trim()
	if (!rest) return null
	// clock style 1h30m, 1:30, 90s
	let ms = 0
	let matched = false
	const clock = rest.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?\b/)
	if (clock) {
		const a = Number(clock[1])
		const b = Number(clock[2])
		const c = clock[3] !== undefined ? Number(clock[3]) : null
		ms = c !== null ? ((a * 60 + b) * 60 + c) * 1000 : (a * 60 + b) * 1000
		rest = rest.slice(clock[0].length).trim()
		matched = true
	} else {
		const re = /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|ore|ora|stunden?|std|minuti|minuten|minutes?|mins?|min|m|seconds?|secs?|sekunden?|secondi|s|sec)(?=$|[^a-z])/gi
		let r: RegExpExecArray | null
		while ((r = re.exec(rest)) !== null) {
			const v = Number(r[1].replace(',', '.'))
			const unit = r[2].toLowerCase()
			if (/^(hours?|hrs?|h|ore|ora|stunden?|std)$/.test(unit)) ms += v * 3600000
			else if (/^(minuti|minuten|minutes?|mins?|min|m)$/.test(unit)) ms += v * 60000
			else ms += v * 1000
			matched = true
		}
		if (matched) {
			rest = rest.replace(re, '').trim()
			const tail = rest.match(/^(\d+)\b/)
			if (tail) {
				ms += Number(tail[1]) * 60000
				rest = rest.slice(tail[0].length).trim()
			}
		} else {
			// bare number means minutes
			const bare = rest.match(/^(\d+(?:[.,]\d+)?)\b/)
			if (bare) {
				ms = Number(bare[1].replace(',', '.')) * 60000
				rest = rest.slice(bare[0].length).trim()
				matched = true
			}
		}
	}
	if (!matched || !(ms > 0)) return null
	// cap at 24 hours
	ms = Math.min(ms, 24 * 3600000)
	return { ms, label: rest || '' }
}

/** 65 000 -> "1:05"; 3 725 000 -> "1:02:05". */
export function formatRemaining(ms: number): string {
	const total = Math.max(0, Math.ceil(ms / 1000))
	const h = Math.floor(total / 3600)
	const m = Math.floor((total % 3600) / 60)
	const s = total % 60
	const p = (n: number) => String(n).padStart(2, '0')
	return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`
}

export function loadTimers(now = Date.now()): KommandoTimer[] {
	try {
		const raw = localStorage.getItem(TIMER_KEY)
		const list = raw ? JSON.parse(raw) as KommandoTimer[] : []
		if (!Array.isArray(list)) return []
		const live = list.filter((t) => t && typeof t.endAt === 'number' && t.endAt > now)
		if (live.length !== list.length) saveTimers(live)
		return live
	} catch {
		return []
	}
}

export function saveTimers(timers: KommandoTimer[]): void {
	try {
		localStorage.setItem(TIMER_KEY, JSON.stringify(timers))
	} catch {
		/* storage full or private mode */
	}
}

export function startTimer(label: string, ms: number, now = Date.now()): KommandoTimer {
	const timer: KommandoTimer = {
		id: `t${now}-${Math.random().toString(36).slice(2, 7)}`,
		label,
		endAt: now + ms,
		durationMs: ms,
	}
	saveTimers([...loadTimers(now), timer])
	scheduleTimer(timer, now)
	return timer
}

export function cancelTimer(id: string, now = Date.now()): void {
	saveTimers(loadTimers(now).filter((t) => t.id !== id))
}

function notify(timer: KommandoTimer): void {
	const title = timer.label ? `Timer done: ${timer.label}` : 'Timer done'
	const body = `Your ${formatRemaining(timer.durationMs)} timer has finished.`
	try {
		if (typeof Notification !== 'undefined') {
			if (Notification.permission === 'granted') {
				new Notification(title, { body })
			} else if (Notification.permission !== 'denied') {
				void Notification.requestPermission().then((p) => {
					if (p === 'granted') new Notification(title, { body })
				})
			}
		}
	} catch {
		/* notifications unavailable */
	}
	try {
		window.dispatchEvent(new CustomEvent('kommando:timer-done', { detail: { timer } }))
	} catch {
		/* ignore */
	}
}

function scheduleTimer(timer: KommandoTimer, now = Date.now()): void {
	const left = timer.endAt - now
	if (left <= 0) return
	if (left > 2 ** 31 - 1) return
	window.setTimeout(() => {
		saveTimers(loadTimers().filter((t) => t.id !== timer.id))
		notify(timer)
	}, left)
}

/** Reschedule timers that survived a page reload. */
export function restoreTimers(now = Date.now()): void {
	for (const timer of loadTimers(now)) scheduleTimer(timer, now)
}
