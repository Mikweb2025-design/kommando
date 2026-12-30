// Line icons (24x24, stroke currentColor) used inside the coloured group tiles.
// Groups that carry their own per-command emoji (action, setting, app) keep it.
const P: Record<string, string> = {
	file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
	person: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.8-3.6 3.7-5.6 7.5-5.6s6.7 2 7.5 5.6"/>',
	talk: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4A8 8 0 1 1 20 12z"/>',
	event: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
	card: '<rect x="4" y="4" width="6.5" height="16" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="10" rx="1.8"/>',
	note: '<path d="M5 4h11l3 3v13H5z"/><path d="M8.5 10h7M8.5 14h7M8.5 17.5h4"/>',
	task: '<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.6 2.6 5-5.4"/>',
	unpack: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
	doors: '<path d="M3.5 20.5h17M6 20.5V4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16"/><path d="M6 4l8 2.5v14"/><path d="M11.6 12.5v1.2"/>',
	fit: '<path d="M4 5v14M20 5v14"/><rect x="7" y="5.5" width="10" height="3.6" rx="1.2"/><rect x="7" y="11" width="6" height="3.6" rx="1.2"/><path d="M7 18.5h10"/>',
	tidy: '<rect x="3.5" y="13" width="7" height="7.5" rx="1.6"/><rect x="13.5" y="13" width="7" height="7.5" rx="1.6"/><path d="m5.5 4.5 3 1.2-1.2 3M14.6 3.8l3.4.9-.9 3.4"/>',
	link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
	mail: '<rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="m4 8 8 5.5L20 8"/>',
	phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
	folder: '<path d="M3.5 7a2 2 0 0 1 2-2H10l2 2.5h6.5a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
	users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><circle cx="17" cy="9.5" r="2.5"/><path d="M17 14.5c2.2.2 3.7 1.6 4.2 4"/>',
	calc: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
	status: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/>',
	gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
	lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
	bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/>',
	keyboard: '<rect x="3" y="6.5" width="18" height="11" rx="2.5"/><path d="M7 10.5h.01M10 10.5h.01M13 10.5h.01M16 10.5h.01M8 14h8"/>',
	grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
	ban: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
	shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>',
	globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5C9.5 18 8.5 15 8.5 12s1-6 3.5-8.5z"/>',
	ai: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
	macro: '<path d="M9.5 14.5 14.5 9.5"/><path d="M11 6.5h3.5a4 4 0 0 1 0 8H11M13 17.5h-3.5a4 4 0 0 1 0-8H13"/>',
}

const EMOJI: Record<string, string> = {
	'💬': 'talk', '📦': 'unpack', '🧹': 'tidy', '⚖️': 'fit', '🚪': 'doors', '🔗': 'link', '👤': 'person', '👥': 'users', '🧩': 'grid', '🗂️': 'grid', '📝': 'note', '📅': 'event', '📆': 'event',
	'🚫': 'ban', '📞': 'phone', '📜': 'note', '📄': 'file', '📁': 'folder', '📂': 'folder', '✉️': 'mail', '✅': 'task', '🧮': 'calc',
	'🟢': 'status', '🛡️': 'shield', '🔔': 'bell', '🔒': 'lock', '⚙️': 'gear', '⌨️': 'keyboard', '🌍': 'globe', '✨': 'ai',
	'⛓': 'macro', '▶': 'macro',
}

function svg(body: string): string {
	return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
}

/** Line icon for a command: emoji mapping first, then its group, else null (keep the emoji). */
export function iconSvg(group: string, emoji?: string): string | null {
	const key = (emoji && EMOJI[emoji]) || group
	const body = P[key]
	return body ? svg(body) : null
}

export function groupSvg(group: string): string | null {
	const body = P[group]
	if (!body) return null
	return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
}
