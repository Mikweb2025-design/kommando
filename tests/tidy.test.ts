import { describe, expect, it } from 'vitest'
import {
	MAX_HASH_FILE,
	canMove,
	cleanFolder,
	dateInName,
	freeName,
	hashCandidates,
	parseTidy,
	plan,
	seriesPrefix,
	versionBase,
	type TidyFile,
} from '../src/tidy-core'

const NOW = new Date(2026, 11, 23, 12).getTime()
const names = { duplicates: 'Duplicates', versions: 'Older versions', screenshots: 'Screenshots', photos: 'Photos', packages: 'Installers', archive: 'Archive' }
let id = 0
const file = (name: string, extra: Partial<TidyFile> = {}): TidyFile => ({
	name,
	size: 100 + ++id,
	mtime: new Date(2026, 10, 1).getTime(),
	mime: /\.(png|jpe?g|heic)$/i.test(name) ? 'image/jpeg' : 'application/pdf',
	id,
	perms: 'RGDNVW',
	shared: false,
	...extra,
})
const run = (files: TidyFile[], extra = {}) => plan(files, { now: NOW, names, ...extra })
const pileOf = (result: ReturnType<typeof plan>, name: string) => result.piles.find((p) => p.files.some((f) => f.file.name === name))

describe('plan', () => {
	it('handles an empty folder and a single file', () => {
		expect(run([])).toEqual({ piles: [], stay: [], locked: [] })
		const one = file('notes.pdf')
		expect(run([one]).stay).toEqual([one])
	})

	it('moves identical copies and keeps the unmarked, older one', () => {
		const result = run([
			file('report (1).pdf', { size: 5, hash: 'a', mtime: 1000 }),
			file('report.pdf', { size: 5, hash: 'a', mtime: 2000 }),
			file('other.pdf', { size: 5, hash: 'b' }),
		], { now: 3000 })
		expect(pileOf(result, 'report (1).pdf')?.kind).toBe('duplicates')
		expect(result.stay.map((f) => f.name).sort()).toEqual(['other.pdf', 'report.pdf'])
	})

	it('does not call files duplicates without a compared content', () => {
		const result = run([file('a.pdf', { size: 5 }), file('b.pdf', { size: 5 })])
		expect(result.piles).toEqual([])
	})

	it('keeps the newest version and moves the older ones', () => {
		const result = run([
			file('Offer_v1.docx', { mtime: NOW - 3000 }),
			file('Offer_v2.docx', { mtime: NOW - 2000 }),
			file('Offer final.docx', { mtime: NOW - 1000 }),
			file('Offer.xlsx'),
		])
		expect(result.piles).toHaveLength(1)
		expect(result.piles[0].files.map((f) => f.file.name)).toEqual(['Offer_v1.docx', 'Offer_v2.docx'])
		expect(result.piles[0].files[0].reason).toEqual({ code: 'older-version', other: 'Offer final.docx' })
	})

	it('does not treat numbered camera files as versions', () => {
		expect(versionBase('IMG_0001').marked).toBe(false)
		expect(versionBase('Offer_v2 final (1)')).toEqual({ base: 'offer', marked: true })
		expect(versionBase('Jahresalt').marked).toBe(false)
	})

	it('groups screenshots, and photos by the date in the name', () => {
		const result = run([
			file('Screenshot 2026-01-02 at 10.00.png'),
			file('Bildschirmfoto 2026-02-02.png'),
			file('IMG_20250314_101010.jpg'),
			file('PXL_20250315_1.jpg'),
			file('PXL_20250401_1.jpg'),
			file('holiday.jpg', { mtime: new Date(2025, 3, 5).getTime() }),
		])
		expect(pileOf(result, 'Bildschirmfoto 2026-02-02.png')?.folder).toBe('Screenshots')
		expect(pileOf(result, 'IMG_20250314_101010.jpg')?.folder).toBe('Photos/2025-03')
		expect(pileOf(result, 'holiday.jpg')?.folder).toBe('Photos/2025-04')
	})

	it('uses one folder per year when months are many, and leaves a few photos alone', () => {
		const many = Array.from({ length: 8 }, (_, i) => file(`IMG_2025${String(i + 1).padStart(2, '0')}01.jpg`))
		expect(run(many).piles.map((p) => p.folder)).toEqual(['Photos/2025'])
		expect(run(many.slice(0, 3)).piles).toEqual([])
	})

	it('finds series, packages and untouched files, each file once', () => {
		const old = new Date(2023, 5, 1).getTime()
		const result = run([
			file('Invoice_2026-01.pdf'),
			file('Invoice_2026-02.pdf'),
			file('invoice 2026-03.pdf', { mtime: old }),
			file('setup.dmg', { mtime: old }),
			file('old-contract.pdf', { mtime: old }),
			file('tax.pdf', { mtime: old }),
		])
		expect(pileOf(result, 'invoice 2026-03.pdf')?.folder).toBe('Invoice')
		expect(pileOf(result, 'setup.dmg')?.kind).toBe('packages')
		expect(pileOf(result, 'tax.pdf')?.folder).toBe('Archive/2023')
		const moved = result.piles.flatMap((p) => p.files.map((f) => f.file))
		expect(new Set(moved).size).toBe(moved.length)
		expect(moved.length + result.stay.length).toBe(6)
	})

	it('treats exactly one year as recent', () => {
		const result = run([file('a.pdf', { mtime: NOW - 365 * 86400000 }), file('b.pdf', { mtime: NOW - 365 * 86400000 })])
		expect(result.piles).toEqual([])
	})

	it('never touches what may not be moved, hidden files or the readme', () => {
		const locked = file('setup.exe', { perms: 'RG' })
		const result = run([locked, file('.hidden.zip'), file('Readme.md')])
		expect(result.piles).toEqual([])
		expect(result.locked).toEqual([locked])
		expect(result.stay).toHaveLength(2)
		expect(canMove(file('x', { perms: 'SRGMDNVW' }))).toBe(false)
	})

	it('renames a target folder that a file already occupies', () => {
		const result = run([file('a.zip')], { taken: ['Installers'], folders: [] })
		expect(result.piles[0].folder).toBe('Installers 2')
		expect(run([file('a.zip')], { taken: ['Installers'], folders: ['Installers'] }).piles[0].folder).toBe('Installers')
	})
})

describe('helpers', () => {
	it('reads only files that share a size, within the limits', () => {
		const a = file('a', { size: 10 })
		const b = file('b', { size: 10 })
		const big = [file('c', { size: MAX_HASH_FILE + 1 }), file('d', { size: MAX_HASH_FILE + 1 })]
		expect(hashCandidates([a, b, file('e', { size: 11 }), file('z', { size: 0 }), file('y', { size: 0 }), ...big])).toEqual({ read: [a, b], skipped: 2 })
	})

	it('finds a free name', () => {
		expect(freeName('a.pdf', new Set(['a.pdf', 'a (2).pdf']))).toBe('a (3).pdf')
		expect(freeName('Makefile', new Set(['makefile']))).toBe('Makefile (2)')
	})

	it('keeps typed folder names inside the folder', () => {
		expect(cleanFolder('../..//etc')).toBe('etc')
		expect(cleanFolder('Photos / 2025:03')).toBe('Photos/2025 03')
		expect(cleanFolder(' .. ')).toBe('')
	})

	it('reads dates and series names', () => {
		expect(dateInName('IMG-20241231-WA0001.jpg', NOW)).toEqual({ year: 2024, month: 12 })
		expect(dateInName('20991231.jpg', NOW)).toBeNull()
		expect(dateInName('order 123202401019.pdf', NOW)).toBeNull()
		expect(seriesPrefix('Rechnung Nr. 12')).toBe('Rechnung')
		expect(seriesPrefix('IMG_2024')).toBe('')
	})

	it('understands the command in five languages', () => {
		expect(parseTidy('tidy')).toBe('')
		expect(parseTidy('tidy up Downloads/')).toBe('/Downloads')
		expect(parseTidy('aufräumen /Scans/2026')).toBe('/Scans/2026')
		expect(parseTidy('riordina Foto')).toBe('/Foto')
		expect(parseTidy('ranger ../x')).toBe('')
		expect(parseTidy('tidying')).toBeNull()
		expect(parseTidy('meeting tidy')).toBeNull()
	})
})
