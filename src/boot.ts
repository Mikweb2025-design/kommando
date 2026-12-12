/**
 * Kommando boot bundle.
 * Runs on every logged-in page. Tiny: only binds the shortcut and injects the
 * palette bundle the first time it is needed.
 */

interface Prefs {
	shortcut: string
	shortcutAlt: string
	ai: boolean
	syncFrecency: boolean
}

const SELF = document.currentScript as HTMLScriptElement | null
const BASE = SELF?.src.replace(/boot\.js(\?.*)?$/, '') ?? appUrl('/apps/kommando/js/')

const PREF_KEY = 'kommando.prefs'
const DEFAULT_PREFS: Prefs = { shortcut: 'ctrl+k', shortcutAlt: 'ctrl+shift+k', ai: true, syncFrecency: false }

let prefs: Prefs = { ...DEFAULT_PREFS }
let paletteScriptPromise: Promise<void> | null = null
let requested = false

function readPrefs(): Prefs {
	try {
		const raw = localStorage.getItem(PREF_KEY)
		if (!raw) return { ...DEFAULT_PREFS }
		const parsed = JSON.parse(raw) as Partial<Prefs>
		return {
			shortcut: typeof parsed.shortcut === 'string' && parsed.shortcut ? parsed.shortcut : DEFAULT_PREFS.shortcut,
			shortcutAlt: typeof parsed.shortcutAlt === 'string' && parsed.shortcutAlt ? parsed.shortcutAlt : DEFAULT_PREFS.shortcutAlt,
			ai: parsed.ai !== false,
			syncFrecency: parsed.syncFrecency === true,
		}
	} catch {
		return { ...DEFAULT_PREFS }
	}
}

function normalise(combo: string): string {
	return combo
		.toLowerCase()
		.replace(/\s+/g, '')
		.replace(/command|cmd|⌘/g, 'meta')
		.replace(/control|ctrl|⌃/g, 'ctrl')
		.replace(/option|alt|⌥/g, 'alt')
		.replace(/shift|⇧/g, 'shift')
		.split('+')
		.filter(Boolean)
		.sort()
		.join('+')
}

function matches(event: KeyboardEvent, combo: string): boolean {
	const parts = normalise(combo).split('+')
	const key = event.key.toLowerCase()
	const wantsPrimary = parts.includes('meta') || parts.includes('ctrl')
	const hasPrimary = event.metaKey || event.ctrlKey
	if (wantsPrimary !== hasPrimary) return false
	if (parts.includes('shift') !== event.shiftKey) return false
	if (parts.includes('alt') !== event.altKey) return false
	const wanted = parts.find((p) => !['ctrl', 'meta', 'shift', 'alt'].includes(p))
	if (!wanted) return false
	if (wanted === 'space') return key === ' ' || key === 'spacebar'
	return key === wanted
}

function appUrl(path: string): string {
	const oc = window.OC
	if (oc?.generateUrl) return oc.generateUrl(path)
	return '/index.php' + path
}

function loadPalette(): Promise<void> {
	if (paletteScriptPromise) return paletteScriptPromise
	paletteScriptPromise = new Promise<void>((resolve, reject) => {
		const existing = document.getElementById('kommando-palette-script') as HTMLScriptElement | null
		if (existing) {
			existing.addEventListener('load', () => resolve())
			existing.addEventListener('error', () => reject(new Error('palette script failed')))
			return
		}
		const script = document.createElement('script')
		script.id = 'kommando-palette-script'
		script.src = BASE + 'palette.js?v=' + encodeURIComponent(version())
		script.async = true
		const nonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content
		if (nonce) script.setAttribute('nonce', nonce)
		script.addEventListener('load', () => resolve())
		script.addEventListener('error', () => reject(new Error('palette script failed')))
		document.head.appendChild(script)
	})
	return paletteScriptPromise
}

function version(): string {
	const match = SELF?.src.match(/[?&]v=([^&]+)/)
	return match ? decodeURIComponent(match[1]) : '0.1.0'
}

function openPalette(): void {
	requested = true
	loadPalette()
		.then(() => {
			if (window.OCA?.Kommando?.open) {
				window.OCA.Kommando.open()
			} else {
				requested = false
			}
		})
		.catch(() => {
			requested = false
			// eslint-disable-next-line no-console
			console.warn('[kommando] palette could not be loaded')
		})
}

function onKeydown(event: KeyboardEvent): void {
	if (event.defaultPrevented) return
	if (event.isComposing) return
	const target = event.target as HTMLElement | null
	if (target && target.closest('#kommando-root')) return
	if (!matches(event, prefs.shortcut) && !matches(event, prefs.shortcutAlt)) return
	event.preventDefault()
	event.stopPropagation()
	openPalette()
}

function onShortcutSync(): void {
	prefs = readPrefs()
}

function addHeaderButton(): void {
	if (document.getElementById('kommando-header-button')) return
	const menu = document.querySelector('.header-end, .header-right #appmenu, .header-right .header-menu')
	if (!menu) return
	const button = document.createElement('button')
	button.id = 'kommando-header-button'
	button.type = 'button'
	button.className = 'button-unstyled header-button kommando-header-button'
	button.setAttribute('aria-label', 'Kommando')
	button.setAttribute('title', 'Kommando (Ctrl+K)')
	button.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9.5 5a2.5 2.5 0 0 1 2.45 2H12a2.5 2.5 0 1 1 0 5H8a2.5 2.5 0 1 1 2-4h.05A2.5 2.5 0 0 1 9.5 5Zm0 1.5A1 1 0 1 0 10.5 8h-1A1 1 0 0 0 8.5 6.5h1Zm-1 4A1 1 0 1 0 7.5 12v-1a1 1 0 0 0 1 1Zm3.5 0a1 1 0 0 0 0-2h-1v2h1Zm3 0a1 1 0 1 0 1-1v1a1 1 0 0 0-1-1h-1v1h1Zm0 1h-1v1a1 1 0 1 0 1-1Z"/></svg>'
	button.addEventListener('click', (event) => {
		event.preventDefault()
		openPalette()
	})
	menu.insertBefore(button, menu.firstChild)
}

function start(): void {
	prefs = readPrefs()
	window.addEventListener('keydown', onKeydown, { capture: true })
	window.addEventListener('kommando:prefs', onShortcutSync as EventListener)
	addHeaderButton()
	if (requested) openPalette()

	// Public API, available before the palette bundle is loaded. Commands are
	// queued and flushed by the palette on load; once it is loaded it replaces
	// this facade with the real implementation.
	const pending = (window.__kommandoPending ??= [])
	window.OCA = window.OCA ?? {}
	if (!window.OCA.Kommando) {
		window.OCA.Kommando = {
			open: openPalette,
			close: () => undefined,
			refresh: () => undefined,
			registerCommand: (command) => {
				if (command?.id && command?.title) pending.push(command)
			},
		}
	}

	window.KommandoBoot = {
		get ready() {
			return !!window.OCA?.Kommando?.open
		},
		open: openPalette,
	}
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', start)
} else {
	start()
}

export {}
