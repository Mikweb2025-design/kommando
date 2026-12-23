/**
 * Tidy: decides which files of one folder belong together. Pure functions, no network, no DOM.
 * Every file ends up in exactly one pile or stays where it is, and each decision has a reason.
 */

export interface TidyFile {
	name: string
	size: number
	/** Milliseconds since 1970. */
	mtime: number
	mime: string
	id: number
	/** WebDAV oc:permissions, e.g. "RGDNVW". */
	perms: string
	shared: boolean
	/** SHA-256 of the content, only when it was compared. */
	hash?: string
}

export type PileKind = 'duplicates' | 'versions' | 'screenshots' | 'photos' | 'packages' | 'series' | 'archive'

export type Reason =
	| { code: 'same-content'; other: string }
	| { code: 'older-version'; other: string }
	| { code: 'screenshot' }
	| { code: 'photo-name' }
	| { code: 'photo-modified' }
	| { code: 'package' }
	| { code: 'series'; other: string }
	| { code: 'untouched' }

export interface PileFile {
	file: TidyFile
	reason: Reason
}

export interface Pile {
	key: string
	kind: PileKind
	/** Target, relative to the tidied folder; may contain "/". */
	folder: string
	files: PileFile[]
}

export interface Plan {
	piles: Pile[]
	stay: TidyFile[]
	/** Files that stay because this account may not move them. */
	locked: TidyFile[]
}

export interface FolderNames {
	duplicates: string
	versions: string
	screenshots: string
	photos: string
	packages: string
	archive: string
}

export const MAX_FILES = 1500
export const MAX_HASH_FILE = 25 * 1024 * 1024
export const MAX_HASH_TOTAL = 150 * 1024 * 1024
export const MAX_HASH_COUNT = 300
const YEAR = 365 * 24 * 3600 * 1000

const PACKAGES = new Set(['dmg', 'pkg', 'exe', 'msi', 'deb', 'rpm', 'apk', 'appimage', 'iso', 'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'])
const SCREENSHOT = /^(screenshot|screen shot|screen[ _-]?recording|bildschirmfoto|bildschirmaufnahme|schermata|istantanea|capture d[’' ]?[eé]cran|captura de (pantalla|ecrã)|captura)(?![\p{L}])/iu
/** Words that mark a copy or a revision of another file, at the end of a name. */
const MARKER = /(?:\s*\((?:\d{1,3}|copy|kopie|copia|copie)\)|[ _.-]+(?:v\d{1,3}|final|finale|endg(?:ü|ue)ltig|copy|kopie|copia|copie|old|alt|neu|new|draft|entwurf|bozza|rev\d{0,3}|korrigiert)\d{0,2}|\s+-\s+(?:copy|kopie|copia|copie)(?:\s*\(\d+\))?)$/iu

export function splitName(name: string): { stem: string; ext: string } {
	const dot = name.lastIndexOf('.')
	if (dot <= 0 || name.length - dot > 9) return { stem: name, ext: '' }
	return { stem: name.slice(0, dot), ext: name.slice(dot + 1) }
}

/** "Offer_v2 final (1)" -> { base: "offer", marked: true } */
export function versionBase(stem: string): { base: string; marked: boolean } {
	let base = stem.normalize('NFC')
	let marked = false
	for (let i = 0; i < 5; i++) {
		const next = base.replace(MARKER, '').trim()
		if (next === base || next === '') break
		base = next
		marked = true
	}
	return { base: base.toLowerCase(), marked }
}

export function canMove(file: TidyFile): boolean {
	// D delete, V move; M marks external storage mounts, which stay where they are.
	return /D/.test(file.perms) && /V/.test(file.perms) && !file.perms.includes('M')
}

/** Year and month written in a camera or messenger file name. */
export function dateInName(name: string, now: number): { year: number; month: number } | null {
	const m = name.match(/(?<!\d)(20\d{2}|19[89]\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)/)
	if (!m) return null
	const year = Number(m[1])
	if (year > new Date(now).getFullYear()) return null
	return { year, month: Number(m[2]) }
}

/** The word a numbered series starts with: "Invoice_2026-01.pdf" -> "Invoice". */
export function seriesPrefix(stem: string): string {
	const m = stem.match(/^(\p{L}[\p{L}&]{3,}(?:[ _-]\p{L}{3,})?)[ _.#-]+(?:nr[ ._-]*|no[ ._-]*)?\d/iu)
	if (!m) return ''
	return /^(img|dsc|pxl|vid|mov|photo|image|file)$/i.test(m[1]) ? '' : m[1]
}

/**
 * Which files are worth reading to compare them byte for byte: only those that share their exact
 * size with another one, smallest groups of bytes first, within fixed limits.
 */
export function hashCandidates(files: TidyFile[]): { read: TidyFile[]; skipped: number } {
	const bySize = new Map<number, TidyFile[]>()
	for (const file of files) {
		if (file.size <= 0) continue
		const group = bySize.get(file.size)
		if (group) group.push(file)
		else bySize.set(file.size, [file])
	}
	const read: TidyFile[] = []
	let skipped = 0
	let total = 0
	for (const [size, group] of [...bySize].sort((a, b) => a[0] - b[0])) {
		if (group.length < 2) continue
		const bytes = size * group.length
		if (size > MAX_HASH_FILE || total + bytes > MAX_HASH_TOTAL || read.length + group.length > MAX_HASH_COUNT) {
			skipped += group.length
			continue
		}
		total += bytes
		read.push(...group)
	}
	return { read, skipped }
}

/** The copy to keep: no copy marker, then the oldest, then the shortest name. */
function keeperOrder(a: TidyFile, b: TidyFile): number {
	const marked = (f: TidyFile) => Number(versionBase(splitName(f.name).stem).marked)
	return marked(a) - marked(b) || a.mtime - b.mtime || a.name.length - b.name.length || a.name.localeCompare(b.name)
}

function group<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
	const out = new Map<string, T[]>()
	for (const item of items) {
		const k = key(item)
		if (!k) continue
		const list = out.get(k)
		if (list) list.push(item)
		else out.set(k, [item])
	}
	return out
}

export function plan(files: TidyFile[], options: { now: number; names: FolderNames; taken?: Iterable<string>; folders?: Iterable<string> }): Plan {
	const { now, names } = options
	const piles = new Map<string, Pile>()
	const locked: TidyFile[] = []
	const placed = new Set<TidyFile>()
	const add = (kind: PileKind, folder: string, file: TidyFile, reason: Reason) => {
		const key = kind + ':' + folder
		let pile = piles.get(key)
		if (!pile) {
			pile = { key, kind, folder, files: [] }
			piles.set(key, pile)
		}
		pile.files.push({ file, reason })
		placed.add(file)
	}

	// Hidden files and the folder's own readme belong where they are.
	const open: TidyFile[] = []
	for (const file of files) {
		if (file.name.startsWith('.') || /^readme(\.md|\.txt)?$/i.test(file.name)) continue
		if (!canMove(file)) locked.push(file)
		else open.push(file)
	}
	const rest = () => open.filter((f) => !placed.has(f))

	for (const same of group(rest(), (f) => (f.hash ? f.size + ':' + f.hash : '')).values()) {
		if (same.length < 2) continue
		const [keep, ...others] = [...same].sort(keeperOrder)
		for (const file of others) add('duplicates', names.duplicates, file, { code: 'same-content', other: keep.name })
	}

	const versionKey = (f: TidyFile) => {
		const { stem, ext } = splitName(f.name)
		return versionBase(stem).base + '.' + ext.toLowerCase()
	}
	for (const family of group(rest(), versionKey).values()) {
		if (family.length < 2 || !family.some((f) => versionBase(splitName(f.name).stem).marked)) continue
		const [newest, ...older] = [...family].sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name))
		for (const file of older) add('versions', names.versions, file, { code: 'older-version', other: newest.name })
	}

	const shots = rest().filter((f) => /^(image|video)\//.test(f.mime) && SCREENSHOT.test(f.name))
	if (shots.length >= 2) {
		for (const file of shots) add('screenshots', names.screenshots, file, { code: 'screenshot' })
	}

	const photos = rest()
		.filter((f) => /^(image|video)\//.test(f.mime) && !SCREENSHOT.test(f.name) && f.mime !== 'image/svg+xml')
		.map((file) => {
			const named = dateInName(file.name, now)
			const date = new Date(file.mtime)
			return { file, year: named?.year ?? date.getFullYear(), month: named?.month ?? date.getMonth() + 1, named: named !== null }
		})
	if (photos.length >= 4) {
		// Many months would give many small folders: then one per year.
		const byYear = new Set(photos.map((p) => p.year + '-' + p.month)).size > 6
		for (const p of photos) {
			const folder = names.photos + '/' + p.year + (byYear ? '' : '-' + String(p.month).padStart(2, '0'))
			add('photos', folder, p.file, { code: p.named ? 'photo-name' : 'photo-modified' })
		}
	}

	for (const file of rest()) {
		if (PACKAGES.has(splitName(file.name).ext.toLowerCase())) add('packages', names.packages, file, { code: 'package' })
	}

	for (const series of group(rest(), (f) => seriesPrefix(splitName(f.name).stem).toLowerCase()).values()) {
		if (series.length < 3) continue
		const label = seriesPrefix(splitName(series[0].name).stem)
		const folder = label.charAt(0).toUpperCase() + label.slice(1)
		for (const file of series) add('series', folder, file, { code: 'series', other: label })
	}

	const old = rest().filter((f) => now - f.mtime > YEAR)
	if (old.length >= 2) {
		for (const file of old) add('archive', names.archive + '/' + new Date(file.mtime).getFullYear(), file, { code: 'untouched' })
	}

	// A file that already carries a folder's name would block that folder.
	const blocked = new Set([...(options.taken ?? [])].map((n) => n.toLowerCase()))
	const existing = new Set([...(options.folders ?? [])].map((n) => n.toLowerCase()))
	const order: PileKind[] = ['duplicates', 'versions', 'screenshots', 'photos', 'series', 'packages', 'archive']
	const list = [...piles.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.folder.localeCompare(b.folder))
	for (const pile of list) {
		const [head, ...tail] = pile.folder.split('/')
		let name = head
		for (let i = 2; blocked.has(name.toLowerCase()) && !existing.has(name.toLowerCase()); i++) name = head + ' ' + i
		pile.folder = [name, ...tail].join('/')
		pile.files.sort((a, b) => a.file.name.localeCompare(b.file.name))
	}

	return { piles: list, stay: files.filter((f) => !placed.has(f) && !locked.includes(f)), locked }
}

/** "name.ext" -> "name (2).ext" until it is free. `taken` holds lower-case names. */
export function freeName(name: string, taken: Set<string>): string {
	const { stem, ext } = splitName(name)
	let out = name
	for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${stem} (${i})${ext ? '.' + ext : ''}`
	return out
}

/** A folder name the person typed: safe, relative, never outside the tidied folder. */
export function cleanFolder(value: string): string {
	return value
		.split(/[/\\]+/)
		.map((part) => part.replace(/[\u0000-\u001f<>:"|?*]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/\.+$/, '').trim().slice(0, 80))
		.filter(Boolean)
		.slice(0, 4)
		.join('/')
}

/** "tidy Downloads", "aufräumen", "riordina /Scans" -> the folder, "" for none, null for something else. */
export function parseTidy(query: string): string | null {
	const m = query.trim().match(/^(?:tidy(?:\s+up)?|aufräumen|aufraeumen|riordina|ranger|ordenar)(?:\s+(.*))?$/i)
	if (!m) return null
	const folder = (m[1] ?? '').trim().replace(/^\/+|\/+$/g, '')
	if (!folder) return ''
	return folder.split('/').some((p) => p === '..' || p === '.') ? '' : '/' + folder
}
