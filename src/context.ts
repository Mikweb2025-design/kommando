import type { AppContext } from './types'

export function detectContext(): AppContext {
	const ctx: AppContext = { app: currentApp() }
	const url = new URL(window.location.href)
	const dir = url.searchParams.get('dir')
	if (dir !== null) ctx.folder = dir === '' ? '/' : dir

	const selected = selectedFiles()
	if (selected.length > 0) {
		ctx.file = joinPath(ctx.folder ?? '/', selected[0])
	}

	if (ctx.app === 'spreed') {
		const m = window.location.pathname.match(/\/call\/([A-Za-z0-9_-]+)/)
		if (m) ctx.talkToken = m[1]
		const hash = window.location.hash.match(/\/call\/([A-Za-z0-9_-]+)/)
		if (!ctx.talkToken && hash) ctx.talkToken = hash[1]
	}
	if (ctx.app === 'deck') {
		const m = window.location.hash.match(/\/board\/(\d+)/)
		if (m) ctx.deckBoard = m[1]
	}
	return ctx
}

export function currentApp(): string {
	const path = window.location.pathname
	const app = path.match(/\/apps\/([A-Za-z0-9_-]+)/)
	if (app) return app[1]
	const hash = window.location.hash.match(/^#\/([A-Za-z0-9_-]+)/)
	if (hash) return hash[1]
	const body = document.body
	if (body.classList.contains('body-user')) {
		const content = document.querySelector('#content') as HTMLElement | null
		const cls = content?.className.match(/\bapp-([A-Za-z0-9_-]+)/)
		if (cls) return cls[1]
	}
	return 'dashboard'
}

export function selectedFiles(): string[] {
	const names: string[] = []
	const seen = new Set<string>()
	const push = (value: string | null | undefined) => {
		const name = (value ?? '').trim()
		if (name && !seen.has(name)) {
			seen.add(name)
			names.push(name)
		}
	}
	// Nextcloud 31+ Files
	document.querySelectorAll<HTMLElement>('.files-list__row.selected, tr.selected[data-cy-files-list-row-name]').forEach((row) => {
		push(row.dataset.cyFilesListRowName)
		push(row.querySelector('.files-list__row-name-text, .files-list__row-name')?.textContent)
		push(row.querySelector('td.filename .nametext .name, td.filename a.name')?.textContent)
	})
	// legacy
	document.querySelectorAll<HTMLElement>('#fileList tr.selected').forEach((row) => {
		push(row.querySelector('td.filename .nametext .name, td.filename a.name')?.textContent)
	})
	return names
}

export function currentFolder(): string {
	const dir = new URL(window.location.href).searchParams.get('dir')
	if (dir === null) return '/'
	return dir === '' ? '/' : dir
}

export function joinPath(folder: string, name: string): string {
	const base = folder === '/' ? '' : folder.replace(/\/$/, '')
	return `${base}/${name}`.replace(/\/+/g, '/')
}

export function appLabel(appId: string): string {
	const link = document.querySelector<HTMLAnchorElement>(`#appmenu a[href*="/apps/${appId}/"]`)
	return link?.textContent?.trim() || appId
}
