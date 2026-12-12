/** Small fzf-style matcher + local frecency store. */

const STORE_KEY = 'kommando.frecency.v1'

interface FrecencyEntry {
	count: number
	last: number
}

type FrecencyMap = Record<string, FrecencyEntry>

function read(): FrecencyMap {
	try {
		const raw = localStorage.getItem(STORE_KEY)
		if (!raw) return {}
		const parsed = JSON.parse(raw) as FrecencyMap
		return parsed && typeof parsed === 'object' ? parsed : {}
	} catch {
		return {}
	}
}

function write(map: FrecencyMap): void {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(map))
	} catch {
		/* storage full or private mode */
	}
}

export function remember(id: string): void {
	const map = read()
	const entry = map[id] ?? { count: 0, last: 0 }
	entry.count += 1
	entry.last = Date.now()
	map[id] = entry
	// keep the map small
	const entries = Object.entries(map).sort((a, b) => b[1].last - a[1].last).slice(0, 300)
	write(Object.fromEntries(entries))
}

export function frecency(id: string): number {
	const entry = read()[id]
	if (!entry) return 0
	const ageDays = (Date.now() - entry.last) / 86400000
	const recency = Math.max(0.15, 1 / (1 + ageDays / 14))
	return Math.min(1, Math.log2(entry.count + 1) / 4) * recency
}

export function recentIds(limit = 8): string[] {
	return Object.entries(read())
		.sort((a, b) => b[1].last - a[1].last)
		.slice(0, limit)
		.map(([id]) => id)
}

export function forget(id: string): void {
	const map = read()
	delete map[id]
	write(map)
}

/**
 * Returns 0 when there is no match. Higher scores are better.
 * Matches at word starts and consecutive runs score highest.
 */
export function fuzzyScore(query: string, target: string): number {
	if (query === '') return 1
	const q = query.toLowerCase().trim()
	const t = target.toLowerCase()
	if (t === q) return 200
	const direct = t.indexOf(q)
	if (direct !== -1) {
		const boundary = direct === 0 || /[\s\-_/.:]/.test(t[direct - 1])
		return 120 + (boundary ? 40 : 0) + Math.max(0, 20 - direct) - Math.max(0, t.length - q.length) * 0.2
	}
	let qi = 0
	let score = 0
	let consecutive = 0
	for (let i = 0; i < t.length && qi < q.length; i++) {
		if (t[i] === q[qi]) {
			const boundary = i === 0 || /[\s\-_/.:]/.test(t[i - 1])
			score += 6 + (boundary ? 8 : 0) + consecutive * 4
			consecutive += 1
			qi += 1
		} else {
			consecutive = 0
		}
	}
	if (qi < q.length) return 0
	return Math.max(1, score - (t.length - q.length) * 0.05)
}

export function highlight(title: string, query: string): string {
	const q = query.trim()
	if (!q) return escapeHtml(title)
	const index = title.toLowerCase().indexOf(q.toLowerCase())
	if (index === -1) return escapeHtml(title)
	return (
		escapeHtml(title.slice(0, index)) +
		'<mark>' +
		escapeHtml(title.slice(index, index + q.length)) +
		'</mark>' +
		escapeHtml(title.slice(index + q.length))
	)
}

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (ch) => {
		switch (ch) {
			case '&': return '&amp;'
			case '<': return '&lt;'
			case '>': return '&gt;'
			case '"': return '&quot;'
			default: return '&#39;'
		}
	})
}
