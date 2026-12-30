/**
 * Open doors: who can get at what you share. Pure logic over the sharing API's own answer, no DOM.
 */

export const TYPE = { user: 0, group: 1, link: 3, mail: 4, remote: 6, circle: 7, remoteGroup: 9, talk: 10, deck: 12, mesh: 15 } as const

export const UPDATE = 2
export const CREATE = 4
export const DELETE = 8

/** As returned by GET /apps/files_sharing/api/v1/shares. */
export interface RawShare {
	id?: string | number
	share_type?: number
	permissions?: number
	stime?: number
	expiration?: string | null
	password?: string | null
	token?: string | null
	url?: string | null
	path?: string
	item_type?: string
	file_source?: number
	item_mtime?: number
	share_with?: string | null
	share_with_displayname?: string | null
	label?: string | null
	can_edit?: boolean
}

export type Level = 'open' | 'ajar' | 'shut' | 'inside'
/** 0 people and groups here, 1 other servers and email, 2 anyone with the link. */
export type Ring = 0 | 1 | 2

export interface Door {
	id: string
	type: number
	level: Level
	ring: Ring
	path: string
	name: string
	folder: boolean
	fileId: number
	who: string
	permissions: number
	/** 'view' read only, 'edit' can change things, 'drop' upload without seeing. */
	access: 'view' | 'edit' | 'drop'
	since: number
	/** YYYY-MM-DD or ''. */
	until: string
	password: boolean
	url: string
	/** Content changed after the share was made (only told for doors that lead outside). */
	changed: number
	canEdit: boolean
}

export function toDoor(raw: RawShare): Door | null {
	const type = Number(raw.share_type)
	const id = String(raw.id ?? '')
	if (!id || !Number.isFinite(type) || !raw.path) return null
	const permissions = Number(raw.permissions) || 0
	const ring: Ring = type === TYPE.link ? 2 : type === TYPE.mail || type === TYPE.remote || type === TYPE.remoteGroup || type === TYPE.mesh ? 1 : 0
	const write = (permissions & (UPDATE | CREATE | DELETE)) !== 0
	const access = !(permissions & 1) && permissions & CREATE ? 'drop' : write ? 'edit' : 'view'
	const until = String(raw.expiration ?? '').slice(0, 10)
	const password = !!raw.password
	const since = Number(raw.stime) || 0
	const mtime = Number(raw.item_mtime) || 0
	const clean = raw.path.replace(/\/+$/, '')
	const byLink = type === TYPE.link || type === TYPE.mail
	return {
		id,
		type,
		ring,
		level: levelOf(ring, byLink, password, until !== '', write),
		path: clean || '/',
		name: clean.slice(clean.lastIndexOf('/') + 1) || '/',
		folder: raw.item_type === 'folder',
		fileId: Number(raw.file_source) || 0,
		who: String((type === TYPE.link ? raw.label : raw.share_with_displayname || raw.share_with) ?? ''),
		permissions,
		access,
		since,
		until,
		password,
		url: String(raw.url ?? ''),
		changed: ring > 0 && mtime > since + 60 ? mtime : 0,
		canEdit: raw.can_edit !== false,
	}
}

function levelOf(ring: Ring, byLink: boolean, password: boolean, dated: boolean, write: boolean): Level {
	if (ring === 0) return 'inside'
	if (byLink) {
		if (password && dated) return 'shut'
		if (!password && (write || (!dated && ring === 2))) return 'open'
		return 'ajar'
	}
	return write && !dated ? 'ajar' : 'shut'
}

const RANK: Record<Level, number> = { open: 0, ajar: 1, shut: 2, inside: 3 }

/** Worst first; within a level the oldest first, then by path so ties keep their place. */
export function sortDoors(doors: Door[]): Door[] {
	return [...doors].sort((a, b) => RANK[a.level] - RANK[b.level] || b.ring - a.ring || a.since - b.since || a.path.localeCompare(b.path) || a.id.localeCompare(b.id))
}

export function readShares(rows: unknown): Door[] {
	if (!Array.isArray(rows)) return []
	const seen = new Set<string>()
	const out: Door[] = []
	for (const row of rows) {
		const door = row && typeof row === 'object' ? toDoor(row as RawShare) : null
		if (door && !seen.has(door.id)) {
			seen.add(door.id)
			out.push(door)
		}
	}
	return sortDoors(out)
}

export function counts(doors: Door[]): Record<Level, number> {
	const out: Record<Level, number> = { open: 0, ajar: 0, shut: 0, inside: 0 }
	for (const door of doors) out[door.level]++
	return out
}

export function fold(text: string): string {
	return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Every word has to appear in the name of the file, its path or the person it is shared with. */
export function matches(door: Door, filter: string): boolean {
	const words = fold(filter).split(/\s+/).filter(Boolean)
	if (!words.length) return true
	const hay = fold(`${door.path} ${door.who}`)
	return words.every((word) => hay.includes(word))
}

/** Links and mail shares without an end date that this account may change. */
export function undated(doors: Door[]): Door[] {
	return doors.filter((d) => (d.type === TYPE.link || d.type === TYPE.mail) && !d.until && d.canEdit)
}

/** The local calendar date `days` after `now`, as YYYY-MM-DD (safe across DST and year ends). */
export function dateIn(days: number, now: Date): string {
	const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12)
	const two = (n: number) => String(n).padStart(2, '0')
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** Read only, keeping the right to share it on if it had one. */
export function viewOnly(permissions: number): number {
	return 1 | (permissions & 16)
}

/** A password that satisfies the usual rules: upper, lower, digit, symbol; no look-alike letters. */
export function makePassword(random: (n: number) => number): string {
	const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789']
	const all = sets.join('')
	const chars = sets.map((set) => set[random(set.length)])
	while (chars.length < 16) chars.push(all[random(all.length)])
	for (let i = chars.length - 1; i > 0; i--) {
		const j = random(i + 1)
		;[chars[i], chars[j]] = [chars[j], chars[i]]
	}
	return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-')
}

export interface Dot {
	door: Door
	x: number
	y: number
	/** 0..1 clockwise from twelve o'clock, for the sweep. */
	turn: number
}

export interface Radar {
	dots: Dot[]
	/** One line per file, from the middle to its outermost door. */
	spokes: Array<{ x: number; y: number; level: Level; turn: number }>
	files: number
	/** Files left off the picture because there are too many. */
	hidden: number
}

export const RADII: readonly [number, number, number] = [98, 164, 230]
/** Degrees left free at the top for the names of the rings. */
export const GAP = 68

/** One direction per file, most exposed files first (clockwise), one dot per share on its ring. */
export function radar(doors: Door[], max = 360): Radar {
	const byFile = new Map<string, Door[]>()
	for (const door of sortDoors(doors)) {
		const key = String(door.fileId || door.path)
		const list = byFile.get(key)
		if (list) list.push(door)
		else byFile.set(key, [door])
	}
	const all = [...byFile.values()]
	const shown = all.slice(0, max)
	const dots: Dot[] = []
	const spokes: Radar['spokes'] = []
	const span = 360 - GAP
	shown.forEach((list, i) => {
		const degrees = GAP / 2 + (span * (i + 0.5)) / shown.length
		const angle = (degrees * Math.PI) / 180
		const at = (r: number) => ({ x: Math.round(Math.sin(angle) * r * 10) / 10, y: Math.round(-Math.cos(angle) * r * 10) / 10, turn: degrees / 360 })
		const used = [0, 0, 0]
		for (const door of list) {
			const n = used[door.ring]++
			// Several shares of one file on one ring step inwards, then stay put.
			dots.push({ door, ...at(RADII[door.ring] - Math.min(n, 3) * 13) })
		}
		const far = Math.max(...list.map((d) => d.ring)) as Ring
		spokes.push({ ...at(RADII[far]), level: list[0].level })
	})
	return { dots, spokes, files: all.length, hidden: all.length - shown.length }
}

/** "who can see Anna", "open doors", "offene Türen" …: null if this is something else, else the filter. */
export function parseDoors(query: string): string | null {
	const q = query.trim().replace(/[?!.]+$/, '')
	const plain = /^(?:doors|open\s+doors|my\s+shares|exposure|shared\s+links|offene\s+t[üu]ren|meine\s+freigaben|porte\s+aperte|le\s+mie\s+condivisioni|portes\s+ouvertes|mes\s+partages|puertas\s+abiertas|mis\s+compartidos)$/i
	if (plain.test(q)) return ''
	const who = q.match(/^(?:who\s+can\s+see|wer\s+(?:kann\s+)?sieht|wer\s+kann\s+sehen|chi\s+(?:pu[oò]\s+vedere|vede)|qui\s+(?:peut\s+voir|voit)|qui[ée]n\s+(?:puede\s+ver|ve))(?:\s+(.+))?$/i)
	if (who) return (who[1] ?? '').trim()
	return null
}
