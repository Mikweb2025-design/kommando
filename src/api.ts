import axios from '@nextcloud/axios'
import { generateUrl, generateRemoteUrl } from '@nextcloud/router'
import type { BootInfo } from './types'

export interface OcsEntry {
	title: string
	subline?: string
	resourceUrl?: string
	icon?: string
	rounded?: boolean
	thumbnailUrl?: string
	attributes?: Record<string, unknown>
}

export interface Person {
	id: string
	label: string
	email?: string
	subline?: string
	icon?: string
	source?: string
	status?: string | { status?: string; message?: string | null; icon?: string | null; clearAt?: number | null }
	shareType?: number
}

const appUrl = (path: string) => generateUrl('/apps/kommando' + path)

export async function getBoot(): Promise<BootInfo> {
	const res = await axios.get(appUrl('/api/context-boot'))
	const boot = res.data as BootInfo
	// Nextcloud writes de_DE or sr@latin, Intl only accepts de-DE and throws on the rest.
	boot.user.locale = (boot.user.locale || 'en').split('@')[0].replace(/_/g, '-')
	return boot
}

/** Plain GET on a Nextcloud route. Unlike the list helpers below it lets errors through. */
export async function getJson<T = unknown>(path: string, params: Record<string, unknown> = {}): Promise<T> {
	const res = await axios.get(generateUrl(path), { params, headers: { 'OCS-APIRequest': 'true' } })
	return res.data as T
}

/** OCS GET/POST helper. */
export async function ocs<T = unknown>(
	path: string,
	params: Record<string, unknown> = {},
	method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
	data?: unknown,
): Promise<T> {
	const res = await axios.request({
		url: generateUrl('/ocs/v2.php' + path),
		method,
		params: { ...params, format: 'json' },
		data,
		headers: { 'OCS-APIRequest': 'true' },
	})
	return res.data?.ocs?.data as T
}

export async function appApi<T = unknown>(
	path: string,
	params: Record<string, unknown> = {},
	method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
	data?: unknown,
): Promise<T> {
	const res = await axios.request({ url: appUrl(path), method, params, data })
	return res.data as T
}

export async function searchProviders(): Promise<string[]> {
	try {
		const data = await ocs<Array<{ id: string; enabled?: boolean }>>('/search/providers')
		return (data || []).filter((p) => p.enabled !== false).map((p) => p.id)
	} catch {
		return ['files', 'contacts']
	}
}

export async function searchProvider(provider: string, term: string, limit = 8): Promise<OcsEntry[]> {
	try {
		const data = await ocs<{ entries?: OcsEntry[] }>(
			`/search/providers/${encodeURIComponent(provider)}/search`,
			{ term, limit, from: 0 },
		)
		return data?.entries ?? []
	} catch {
		return []
	}
}

export async function autocomplete(term: string, limit = 8): Promise<Person[]> {
	try {
		const data = await ocs<Array<Record<string, unknown>>>('/core/autocomplete/get', {
			search: term,
			itemType: 'files',
			itemId: 0,
			sorter: '',
			limit,
		})
		return (data || []).map((entry) => ({
			id: String(entry.id ?? entry.label ?? ''),
			label: String(entry.label ?? entry.id ?? ''),
			email: typeof entry.shareWithDisplayNameUnique === 'string' && entry.shareWithDisplayNameUnique.includes('@') ? entry.shareWithDisplayNameUnique : undefined,
			subline: typeof entry.subline === 'string' ? entry.subline : undefined,
			icon: typeof entry.icon === 'string' ? entry.icon : undefined,
			source: typeof entry.source === 'string' ? entry.source : undefined,
			status: (typeof entry.status === 'string' || (entry.status && typeof entry.status === 'object')) ? entry.status as Person['status'] : undefined,
		}))
	} catch {
		return []
	}
}

export async function userStatus(uid: string): Promise<{ status?: string; message?: string; icon?: string; clearAt?: number } | null> {
	try {
		return await ocs(`/apps/user_status/api/v1/statuses/${encodeURIComponent(uid)}`)
	} catch {
		return null
	}
}

export async function setStatus(status: string, message?: string, clearAt?: number): Promise<void> {
	await ocs('/apps/user_status/api/v1/user_status/status', {}, 'PUT', { statusType: status })
	if (message !== undefined && message !== '') {
		await ocs('/apps/user_status/api/v1/user_status/message/custom', {}, 'PUT', {
			message,
			statusIcon: status === 'dnd' ? '🌙' : undefined,
			clearAt: clearAt ?? null,
		})
	} else {
		try {
			await ocs('/apps/user_status/api/v1/user_status/message', {}, 'DELETE')
		} catch {
			/* nothing to clear */
		}
	}
}

export interface TalkRoom {
	token: string
	name: string
	displayName?: string
	type: number
	unreadMessages?: number
	lastActivity?: number
}

export async function talkRooms(): Promise<TalkRoom[]> {
	try {
		const data = await ocs<TalkRoom[]>('/apps/spreed/api/v4/room')
		return (data || []).filter((r) => r.token)
	} catch {
		return []
	}
}

export async function sendTalkMessage(token: string, message: string): Promise<void> {
	await ocs(`/apps/spreed/api/v1/chat/${encodeURIComponent(token)}`, {}, 'POST', { message })
}

export async function createTalkRoom(name: string): Promise<TalkRoom> {
	return ocs<TalkRoom>('/apps/spreed/api/v4/room', {}, 'POST', { roomType: 3, roomName: name })
}

/** Existing one-to-one conversation with the user, or a new one. */
export async function talkOneToOne(uid: string): Promise<TalkRoom> {
	return ocs<TalkRoom>('/apps/spreed/api/v4/room', {}, 'POST', { roomType: 1, invite: uid })
}

export async function talkAddFile(token: string, fileId: number): Promise<void> {
	await ocs(`/apps/spreed/api/v1/chat/${encodeURIComponent(token)}/share`, {}, 'POST', { shareType: 0, shareWith: String(fileId) })
}

export async function notes(term = ''): Promise<Array<{ id: number; title: string; category?: string; modified?: number; content?: string }>> {
	try {
		const res = await axios.get(generateUrl('/apps/notes/api/v1/notes'), { params: { category: '', pruneBefore: '' } })
		const list = (res.data as Array<Record<string, unknown>>) || []
		return list
			.map((n) => ({
				id: Number(n.id),
				title: String(n.title ?? ''),
				category: String(n.category ?? ''),
				modified: Number(n.modified ?? 0),
				content: String(n.content ?? ''),
			}))
			.filter((n) => term === '' || n.title.toLowerCase().includes(term.toLowerCase()) || (n.content ?? '').toLowerCase().includes(term.toLowerCase()))
	} catch {
		return []
	}
}

export async function createNote(title: string, content: string, category = ''): Promise<{ id: number }> {
	const res = await axios.post(generateUrl('/apps/notes/api/v1/notes'), { title, content, category })
	return res.data as { id: number }
}

export interface DeckBoard {
	id: number
	title: string
	color?: string
}

export interface DeckStack {
	id: number
	title: string
	boardId: number
	cards?: Array<{ id: number; title: string }>
}

export async function deckBoards(): Promise<DeckBoard[]> {
	try {
		const res = await axios.get(generateUrl('/apps/deck/api/v1.0/boards'), { headers: { 'OCS-APIRequest': 'true' } })
		return (res.data as DeckBoard[]) || []
	} catch {
		return []
	}
}

export async function deckStacks(boardId: number): Promise<DeckStack[]> {
	try {
		const res = await axios.get(generateUrl(`/apps/deck/api/v1.0/boards/${boardId}/stacks`), { headers: { 'OCS-APIRequest': 'true' } })
		return (res.data as DeckStack[]) || []
	} catch {
		return []
	}
}

export async function createDeckCard(
	boardId: number,
	stackId: number,
	title: string,
	description = '',
	due?: string,
	assignee?: string,
): Promise<void> {
	await axios.post(
		generateUrl(`/apps/deck/api/v1.0/boards/${boardId}/stacks/${stackId}/cards`),
		{
			title,
			type: 'plain',
			order: 999,
			description,
			duedate: due ?? null,
			assignedUsers: assignee ? [assignee] : [],
		},
		{ headers: { 'OCS-APIRequest': 'true' } },
	)
}

export interface ShareEntry {
	id: number
	share_type: number
	share_with?: string
	file_target?: string
	token?: string
	url?: string
	permissions?: number
}

export async function getShares(path: string): Promise<ShareEntry[]> {
	try {
		return await ocs<ShareEntry[]>('/apps/files_sharing/api/v1/shares', { path, reshares: false, subfiles: false })
	} catch {
		return []
	}
}

export async function createShare(
	path: string,
	shareType: number,
	shareWith = '',
	permissions = 1,
	expireDate = '',
): Promise<ShareEntry> {
	return ocs<ShareEntry>('/apps/files_sharing/api/v1/shares', {}, 'POST', {
		path,
		shareType,
		shareWith,
		permissions,
		expireDate: expireDate || undefined,
	})
}

export async function deleteShare(id: number): Promise<void> {
	await ocs(`/apps/files_sharing/api/v1/shares/${id}`, {}, 'DELETE')
}

export async function sharees(term: string): Promise<Person[]> {
	try {
		const data = await ocs<Record<string, unknown>>('/apps/files_sharing/api/v1/sharees', {
			search: term,
			itemType: 'file',
			perPage: 10,
		})
		const out: Person[] = []
		for (const key of ['users', 'groups', 'remotes', 'emails', 'circles']) {
			const rows = (data?.[key] as Array<Record<string, unknown>>) || []
			for (const row of rows) {
				const rawValue = row.value as unknown
				const value = rawValue && typeof rawValue === 'object' ? (rawValue as Record<string, unknown>) : { shareWith: rawValue, shareType: key === 'groups' ? 1 : 0 }
				const label = String(row.label ?? value.shareWith ?? '')
				if (!label) continue
				const shareWith = String(value.shareWith ?? label)
				out.push({
					id: shareWith,
					label,
					subline: key,
					source: key,
					shareType: Number(value.shareType ?? (key === 'groups' ? 1 : 0)),
					email: key === 'emails' ? shareWith : (String(row.shareWithDisplayNameUnique ?? '').includes('@') ? String(row.shareWithDisplayNameUnique) : undefined),
				})
			}
		}
		return out
	} catch {
		return []
	}
}

export function davUrl(path: string): string {
	return generateRemoteUrl('dav/files') + '/' + encodeURIComponent(getUid()) + normalizePath(path)
}

export function getUid(): string {
	return (window as unknown as { OC?: { currentUser?: string } }).OC?.currentUser ?? ''
}

export function normalizePath(path: string): string {
	if (!path) return ''
	let p = path.trim()
	if (!p.startsWith('/')) p = '/' + p
	return p.split('/').map((s) => encodeURIComponent(s)).join('/')
}

export async function dav(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Response> {
	const res = await fetch(davUrl(path), {
		method,
		headers: { requesttoken: (window as unknown as { OC?: { requestToken?: string } }).OC?.requestToken ?? '', ...headers },
		body,
		credentials: 'same-origin',
	})
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	return res
}

/** DAV below remote.php/dav (calendars); throws "HTTP <status>". */
export async function davRoot(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Response> {
	const res = await fetch(generateRemoteUrl('dav') + '/' + path, {
		method,
		headers: { requesttoken: window.OC?.requestToken ?? '', ...headers },
		body,
		credentials: 'same-origin',
	})
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	return res
}

export async function createFolder(path: string): Promise<void> {
	await dav('MKCOL', path)
}

export async function createTextFile(path: string, content = ''): Promise<void> {
	await dav('PUT', path, content, { 'Content-Type': 'text/markdown; charset=utf-8' })
}

export async function deleteFile(path: string): Promise<void> {
	await dav('DELETE', path)
}

export async function moveFile(from: string, to: string): Promise<void> {
	await dav('MOVE', from, undefined, { Destination: davUrl(to) })
}

export async function setFavorite(path: string, favorite: boolean): Promise<void> {
	const body = `<?xml version="1.0"?><d:propertyupdate xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:set><d:prop><oc:favorite>${favorite ? 1 : 0}</oc:favorite></d:prop></d:set></d:propertyupdate>`
	await dav('PROPPATCH', path, body, { 'Content-Type': 'application/xml' })
}

/** CalDAV VTODO creation: finds a task calendar, creates one on first use. */
export async function createTask(summary: string, due?: string, priority?: string, description = ''): Promise<void> {
	const uid = getUid()
	const base = generateRemoteUrl('dav') + '/calendars/' + encodeURIComponent(uid) + '/'
	const calendars = await propfindCalendars(base)
	let calendar = calendars.find((c) => c.vtodo)
	if (!calendar) {
		const name = 'kommando-tasks'
		const mk = await fetch(base + name, {
			method: 'MKCOL',
			headers: { requesttoken: (window as unknown as { OC?: { requestToken?: string } }).OC?.requestToken ?? '', 'Content-Type': 'application/xml' },
			credentials: 'same-origin',
			body: '<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Tasks</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set></d:prop></d:set></d:mkcol>',
		})
		if (!mk.ok && mk.status !== 405) throw new Error('Cannot create task list: HTTP ' + mk.status)
		calendar = { href: name + '/', vtodo: true, vevent: false, displayName: 'Tasks' }
	}
	const now = new Date()
	const stamp = now.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
	const dueLine = due ? `DUE;VALUE=DATE:${due.replace(/-/g, '')}\r\n` : ''
	const priorityLine = priority === 'high' ? 'PRIORITY:1\r\n' : priority === 'low' ? 'PRIORITY:9\r\n' : ''
	const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Kommando//EN\r\nBEGIN:VTODO\r\nUID:${uid}-${Date.now()}@kommando\r\nDTSTAMP:${stamp}\r\nSUMMARY:${escapeIcs(summary)}\r\n${description ? `DESCRIPTION:${escapeIcs(description)}\r\n` : ''}${dueLine}${priorityLine}STATUS:NEEDS-ACTION\r\nEND:VTODO\r\nEND:VCALENDAR\r\n`
	const file = 'kommando-' + Date.now() + '.ics'
	await fetch(base + calendar.href + encodeURIComponent(file), {
		method: 'PUT',
		headers: { requesttoken: (window as unknown as { OC?: { requestToken?: string } }).OC?.requestToken ?? '', 'Content-Type': 'text/calendar; charset=utf-8' },
		credentials: 'same-origin',
		body: ics,
	}).then((res) => {
		if (!res.ok) throw new Error('HTTP ' + res.status)
	})
}

function escapeIcs(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}

async function propfindCalendars(base: string): Promise<Array<{ href: string; vtodo: boolean; vevent: boolean; displayName: string }>> {
	const body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>'
	const res = await fetch(base, {
		method: 'PROPFIND',
		headers: { Depth: '1', 'Content-Type': 'application/xml', requesttoken: (window as unknown as { OC?: { requestToken?: string } }).OC?.requestToken ?? '' },
		credentials: 'same-origin',
		body,
	})
	if (!res.ok) throw new Error('HTTP ' + res.status)
	const xml = new DOMParser().parseFromString(await res.text(), 'application/xml')
	const out: Array<{ href: string; vtodo: boolean; vevent: boolean; displayName: string }> = []
	const basePath = new URL(base).pathname
	for (const node of Array.from(xml.getElementsByTagNameNS('DAV:', 'response'))) {
		const href = node.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? ''
		if (!href || href.endsWith('/') === false) continue
		const isCalendar = Array.from(node.getElementsByTagNameNS('urn:ietf:params:xml:ns:caldav', 'calendar')).length > 0
		if (!isCalendar) continue
		const comps = Array.from(node.getElementsByTagNameNS('urn:ietf:params:xml:ns:caldav', 'comp')).map((c) => c.getAttribute('name') ?? '')
		const display = node.getElementsByTagNameNS('DAV:', 'displayname')[0]?.textContent ?? ''
		// Nextcloud returns absolute paths such as /remote.php/dav/calendars/user/personal/
		const path = decodeURIComponent(href.startsWith('http') ? new URL(href).pathname : href)
		const rel = path.startsWith(basePath) ? path.slice(basePath.length) : ''
		if (!rel) continue
		out.push({ href: rel.replace(/^\/+/, ''), vtodo: comps.includes('VTODO'), vevent: comps.length === 0 || comps.includes('VEVENT'), displayName: display })
	}
	return out
}

/** Where Unpack writes: the personal calendar and a task list, as DAV addresses with a trailing slash. */
export async function writeTargets(needTasks: boolean): Promise<{ events: { url: string; uri: string } | null; tasks: { url: string; uri: string } | null }> {
	const base = generateRemoteUrl('dav') + '/calendars/' + encodeURIComponent(getUid()) + '/'
	const own = (await propfindCalendars(base)).filter((c) => !/_shared_by_|^contact_birthdays\//.test(c.href))
	const pick = (list: typeof own) => {
		const found = list.find((c) => c.href === 'personal/') ?? list[0]
		return found ? { url: base + found.href.split('/').map(encodeURIComponent).join('/'), uri: found.href.replace(/\/$/, '') } : null
	}
	let tasks = pick(own.filter((c) => c.vtodo))
	if (!tasks && needTasks) {
		const res = await fetch(base + 'kommando-tasks', {
			method: 'MKCOL',
			headers: { requesttoken: window.OC?.requestToken ?? '', 'Content-Type': 'application/xml' },
			credentials: 'same-origin',
			body: '<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Tasks</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set></d:prop></d:set></d:mkcol>',
		})
		if (!res.ok && res.status !== 405) throw new Error('HTTP ' + res.status)
		tasks = { url: base + 'kommando-tasks/', uri: 'kommando-tasks' }
	}
	// Calendars that only hold tasks are listed with VTODO; an event goes to one that is not task-only.
	return { events: pick(own.filter((c) => c.vevent)), tasks }
}

export async function deleteNote(id: number): Promise<void> {
	await axios.delete(generateUrl('/apps/notes/api/v1/notes/' + id))
}

export async function provisioningCreateUser(userid: string, password: string, displayName?: string, email?: string): Promise<void> {
	await ocs('/cloud/users', {}, 'POST', { userid, password, displayName, email })
}

export async function provisioningDisableUser(userid: string): Promise<void> {
	await ocs(`/cloud/users/${encodeURIComponent(userid)}/disable`, {}, 'PUT')
}

export async function provisioningAddToGroup(userid: string, group: string): Promise<void> {
	await ocs(`/cloud/users/${encodeURIComponent(userid)}/groups`, {}, 'POST', { groupid: group })
}

export async function provisioningEnableApp(appId: string): Promise<void> {
	await ocs(`/cloud/apps/${encodeURIComponent(appId)}`, {}, 'POST')
}

export async function aiParse(text: string, commands: unknown[]): Promise<{ ok: boolean; raw?: string; parsed?: { command?: string | null; params?: Record<string, string>; summary?: string } | null; error?: string }> {
	return appApi('/api/ai/parse', {}, 'POST', { text, commands })
}

export function copyToClipboard(text: string): Promise<void> {
	if (navigator.clipboard?.writeText) {
		return navigator.clipboard.writeText(text)
	}
	const ta = document.createElement('textarea')
	ta.value = text
	ta.style.position = 'fixed'
	ta.style.opacity = '0'
	document.body.appendChild(ta)
	ta.select()
	try {
		document.execCommand('copy')
	} finally {
		ta.remove()
	}
	return Promise.resolve()
}

export interface CalendarEvent {
	id: string
	title: string
	start: string
	end: string
	allDay?: boolean
	location?: string
	description?: string
	attendees?: Array<{ email: string; name: string }>
}

export async function calendarEvents(): Promise<CalendarEvent[]> {
	try {
		const data = await appApi<{ events?: CalendarEvent[] }>('/api/events', { days: 21 })
		return data.events ?? []
	} catch {
		return []
	}
}

export async function createCalendarEvent(payload: {
	summary: string
	start: string
	end: string
	description?: string
	location?: string
	attendees?: Array<{ email: string; name?: string }>
}): Promise<{ ok: boolean; file?: string }> {
	return appApi('/api/calendar/event', {}, 'POST', payload)
}

export async function freeBusy(start: string, end: string, attendees: string[]): Promise<Array<{ email: string; available: boolean }>> {
	try {
		const data = await appApi<{ results?: Array<{ email: string; available: boolean }> }>('/api/calendar/freebusy', {}, 'POST', { start, end, attendees })
		return data.results ?? []
	} catch {
		return []
	}
}

export async function phpCommands(): Promise<Array<Record<string, unknown>>> {
	try {
		const data = await appApi<{ commands?: Array<Record<string, unknown>> }>('/api/commands')
		return data.commands ?? []
	} catch {
		return []
	}
}
