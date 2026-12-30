import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import {
	autocomplete,
	calendarEvents,
	createCalendarEvent,
	createDeckCard,
	createFolder,
	createNote,
	createShare,
	createTalkRoom,
	createTask,
	createTextFile,
	deleteFile,
	deleteShare,
	deckBoards,
	deckStacks,
	freeBusy,
	getShares,
	moveFile,
	notes,
	provisioningAddToGroup,
	provisioningCreateUser,
	provisioningDisableUser,
	provisioningEnableApp,
	searchProvider,
	searchProviders,
	searchProvider as searchProviderEntry,
	sendTalkMessage,
	setFavorite,
	setStatus,
	sharees,
	talkOneToOne,
	talkRooms,
	type CalendarEvent,
	type DeckBoard,
	type DeckStack,
	type Person,
	type ShareEntry,
	type TalkRoom,
} from './api'
import { currentFolder, joinPath, selectedFiles } from './context'
import {
	formatWhen,
	normalize,
	parseCommand,
	parseDurationMinutes,
	parsePeople,
	parseTimeRange,
	type ParsedCommand,
	type ParsedTimeRange,
} from './parser'
import { parseTidy } from './tidy-core'
import { parseFit } from './fit-core'
import { parseDoors } from './doors-core'
import { fuzzyScore, highlight, recentIds } from './ranking'
import { cancelTimer, formatRemaining, loadTimers, parseTimer, startTimer } from './timers'
import type { AppContext, BootInfo, Item, OrbitAction, OrbitContext, ParamSpec, PreviewLine } from './types'

const TALK_APP = 'spreed'
const KNOWN_APPS: Record<string, string> = {
	files: 'Files',
	activity: 'Activity',
	dashboard: 'Dashboard',
	calendar: 'Calendar',
	contacts: 'Contacts',
	deck: 'Deck',
	mail: 'Mail',
	notes: 'Notes',
	tasks: 'Tasks',
	spreed: 'Talk',
	photos: 'Photos',
	settings: 'Settings',
	assistant: 'Assistant',
	companybrain: 'Company Brain',
	paperflow: 'Paperflow',
	recall: 'Recall',
	rewind: 'Rewind',
}

export const GROUP_TITLES: Record<string, string> = {
	macro: 'Macros',
	action: 'Actions',
	file: 'Files',
	person: 'People',
	talk: 'Conversations',
	event: 'Events',
	card: 'Deck',
	note: 'Notes',
	task: 'Tasks',
	app: 'Apps',
	setting: 'Settings',
	ai: 'AI',
}

const GROUP_ORDER = ['macro', 'action', 'event', 'file', 'person', 'talk', 'task', 'note', 'card', 'app', 'setting', 'ai']

/** Keeps items of the same group together so headers never repeat. */
export function groupItems<T extends { group: string }>(items: T[], firstGroup?: string): T[] {
	const rank = (group: string) => {
		if (firstGroup && group === firstGroup) return -1
		const index = GROUP_ORDER.indexOf(group)
		return index === -1 ? GROUP_ORDER.length : index
	}
	return items
		.map((item, index) => ({ item, index }))
		.sort((a, b) => rank(a.item.group) - rank(b.item.group) || a.index - b.index)
		.map((entry) => entry.item)
}

export function appRoot(appId: string): string {
	const roots = (window as unknown as { OC?: { appswebroots?: Record<string, string> } }).OC?.appswebroots ?? {}
	return roots[appId] ?? `/apps/${appId}`
}

export function appNames(): Record<string, string> {
	const out: Record<string, string> = { ...KNOWN_APPS }
	document.querySelectorAll<HTMLAnchorElement>('#appmenu a[href]').forEach((link) => {
		const href = link.getAttribute('href') ?? ''
		const m = href.match(/\/apps\/([A-Za-z0-9_-]+)\//)
		if (!m) return
		const label = link.querySelector('span, .appmenu-entry-text')?.textContent?.trim() || link.textContent?.trim()
		if (label) out[m[1]] = label
	})
	return out
}

export function appItems(boot: BootInfo): Item[] {
	const names = appNames()
	const roots = (window as unknown as { OC?: { appswebroots?: Record<string, string> } }).OC?.appswebroots ?? {}
	const enabled = new Set(Object.keys(roots))
	for (const [id, on] of Object.entries(boot.apps)) if (on) enabled.add(id)
	enabled.add('files')
	const items: Item[] = []
	for (const id of enabled) {
		const name = names[id] ?? id
		items.push({
			id: `app:${id}`,
			group: 'app',
			title: name,
			subtitle: 'Open app',
			icon: iconForApp(id),
			href: appRoot(id) + '/',
			keywords: [id, 'app', 'apri', 'open', 'öffnen', 'ouvrir', 'abrir'],
			source: 'local',
			weight: 30,
		})
	}
	return items
}

function iconForApp(id: string): string {
	const emoji: Record<string, string> = {
		files: '📁', calendar: '📅', contacts: '👥', deck: '🗂️', mail: '✉️', notes: '📝', tasks: '✅',
		spreed: '💬', photos: '🖼️', activity: '📈', dashboard: '🏠', settings: '⚙️', assistant: '✨',
	}
	return emoji[id] ?? '🧭'
}

export function settingsItems(boot: BootInfo): Item[] {
	const items: Item[] = [
		{ id: 'settings:personal', group: 'setting', title: 'Personal settings', icon: '⚙️', href: generateUrl('/settings/user'), keywords: ['impostazioni', 'settings', 'einstellungen', 'parametres', 'ajustes'] },
		{ id: 'settings:security', group: 'setting', title: 'Security settings', icon: '🔒', href: generateUrl('/settings/user/security'), keywords: ['sicurezza', 'security', 'passwords', '2fa'] },
		{ id: 'settings:notifications', group: 'setting', title: 'Notification settings', icon: '🔔', href: generateUrl('/settings/user/notifications'), keywords: ['notifiche', 'benachrichtigungen', 'notifications'] },
		{ id: 'settings:sharing', group: 'setting', title: 'Sharing settings', icon: '🔗', href: generateUrl('/settings/user/sharing'), keywords: ['condivisione', 'sharing', 'teilen', 'partage'] },
		{ id: 'settings:display', group: 'setting', title: 'Appearance and accessibility', icon: '🎨', href: generateUrl('/settings/user/display'), keywords: ['tema', 'dark', 'theme', 'appearance', 'accessibility'] },
		{ id: 'settings:kommando', group: 'setting', title: 'Kommando settings', icon: '⌘', href: generateUrl('/settings/user/kommando'), keywords: ['shortcut', 'scorciatoia', 'tastenkombination', 'raccourci', 'atajo', 'kommando'] },
	]
	if (boot.user.isAdmin) {
		items.push(
			{ id: 'settings:admin-overview', group: 'setting', title: 'Administration overview', icon: '🛡️', href: generateUrl('/settings/admin/overview'), keywords: ['admin', 'amministrazione', 'overview', 'sicurezza'] },
			{ id: 'settings:admin-users', group: 'setting', title: 'Users', icon: '👥', href: generateUrl('/settings/admin/users'), keywords: ['utenti', 'users', 'benutzer', 'utilisateurs', 'usuarios'] },
			{ id: 'settings:admin-apps', group: 'setting', title: 'Apps', icon: '🧩', href: generateUrl('/settings/admin/apps'), keywords: ['app', 'apps', 'store'] },
			{ id: 'settings:admin-logs', group: 'setting', title: 'Logs', icon: '📜', href: generateUrl('/settings/admin/logging'), keywords: ['log', 'logs', 'errori', 'errors', 'fehler'] },
			{ id: 'settings:admin-kommando', group: 'setting', title: 'Kommando administration', icon: '⌘', href: generateUrl('/settings/admin/kommando'), keywords: ['kommando', 'admin'] },
		)
	}
	return items
}

/* ------------------------------------------------------------------ */
/* Context aware quick actions                                         */
/* ------------------------------------------------------------------ */

export function contextItems(boot: BootInfo, ctx: AppContext): Item[] {
	const items: Item[] = []
	if (ctx.app === 'files' && ctx.folder && ctx.folder !== '/') items.push({ ...tidyItem(ctx.folder), weight: 54 })
	const folder = ctx.folder ?? currentFolder()
	const file = ctx.file
	if (file) {
		const name = file.split('/').pop() ?? file
		items.push({
			id: `file:share:${file}`,
			group: 'action',
			title: `Share “${name}”`,
			subtitle: 'With a person, group or link',
			icon: '🔗',
			keywords: ['condividi', 'share', 'teilen', 'partager', 'compartir', name],
			args: { file },
			build: () => shareWizard(boot, file),
			weight: 80,
		})
		items.push({
			id: `file:link:${file}`,
			group: 'action',
			title: `Copy link to “${name}”`,
			icon: '🔗',
			keywords: ['link', 'copia', 'copy', 'clipboard'],
			run: () => copyLink(file),
			weight: 70,
		})
		items.push({
			id: `file:open:${file}`,
			group: 'action',
			title: 'Open containing folder',
			icon: '📂',
			keywords: ['cartella', 'folder', 'parent', 'ordner', 'dossier', 'carpeta'],
			run: async () => {
				const parent = file.split('/').slice(0, -1).join('/') || '/'
				window.location.href = generateUrl('/apps/files/') + '?dir=' + encodeURIComponent(parent)
				return { message: 'Opened folder' }
			},
		})
	}
	const talkToken = ctx.talkToken
	if (talkToken) {
		items.push({
			id: `talk:write:${talkToken}`,
			group: 'action',
			title: 'Write in this conversation',
			icon: '💬',
			keywords: ['scrivi', 'messaggio', 'message', 'nachricht', 'envoyer'],
			build: () => talkMessageWizard(boot, talkToken),
			weight: 80,
		})
		items.push({
			id: `talk:call:${talkToken}`,
			group: 'action',
			title: 'Start a call here',
			icon: '📞',
			keywords: ['chiama', 'call', 'anrufen', 'appeler', 'llamar'],
			href: generateUrl(`/call/${talkToken}`),
		})
	}
	return items
}

export function quickItems(boot: BootInfo, ctx: AppContext): Item[] {
	const items = [...contextItems(boot, ctx), ...catalogItems(boot)]
	const rank = new Map(recentIds(12).map((id, index) => [id, 12 - index]))
	return items
		.filter((item, index, all) => all.findIndex((i) => i.id === item.id) === index)
		.sort((a, b) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0) || (b.weight ?? 0) - (a.weight ?? 0))
		.slice(0, 14)
}

export function catalogItems(boot: BootInfo): Item[] {
	const items: Item[] = [
		newMeetingItem(boot),
		newTaskItem(boot),
		newNoteItem(boot),
		boot.apps.deck ? newCardItem(boot) : null,
		newStatusItem(boot),
		shareWizard(boot),
		talkMessageWizard(boot),
		createFolderItem(boot),
		createDocumentItem(boot),
		orbitItem(),
		unpackItem(),
		tidyItem(),
		fitItem(),
		doorsItem(),
		searchPeopleItem(),
		boot.apps.spreed ? createRoomItem() : null,
		mailComposeItem(),
		newTaskItem(boot, true),
		...(boot.user.isAdmin && boot.settings.adminCommands ? adminItems(boot) : []),
		aiItem(boot),
		macrosItem(),
		helpItem(),
	].filter((i): i is Item => i !== null)
	return items
}

function newMeetingItem(boot: BootInfo): Item {
	return {
		id: 'action:meeting',
		group: 'action',
		title: 'New meeting',
		subtitle: 'With people, room, duration — “meeting with Anna tomorrow at 10”',
		icon: '📅',
		keywords: ['riunione', 'meeting', 'appuntamento', 'besprechung', 'treffen', 'reunion', 'evento', 'calendar', 'calendario', 'termin'],
		params: [
			{ key: 'title', label: 'Title', type: 'text', placeholder: 'Project kickoff' },
			{ key: 'people', label: 'People (comma separated)', type: 'text', placeholder: 'Anna Weber, Marco Rossi' },
			{ key: 'when', label: 'When', type: 'text', placeholder: 'tomorrow at 10 for 1 hour' },
			{ key: 'location', label: 'Location (optional)', type: 'text', placeholder: 'Blue room or a link' },
			{ key: 'talk', label: 'Add a Talk link?', type: 'choice', choices: [{ label: 'No', value: '' }, { label: 'Yes, create a Talk room', value: '1' }] },
		],
		build: (args) => {
			const when = parseTimeRange(args.when || 'tomorrow at 10', new Date()) ?? defaultMeetingRange()
			const parsed: ParsedCommand = {
				intent: 'meeting',
				title: (args.title || 'Meeting').trim(),
				people: (args.people || '').split(/[,;]+/).map((n) => n.trim()).filter(Boolean),
				when,
				durationMin: Math.round((when.end.getTime() - when.start.getTime()) / 60000),
				location: args.location || undefined,
				addTalkLink: args.talk === '1',
				raw: '',
			}
			return buildMeeting(boot, parsed)
		},
		weight: 60,
	}
}

function newTaskItem(_boot: BootInfo, byName = false): Item {
	return {
		id: byName ? 'action:task:quick' : 'action:task',
		group: 'task',
		title: byName ? 'Task: call Bianchi on Friday !high' : 'New task',
		subtitle: byName ? 'Type the sentence directly' : 'With due date and priority',
		icon: '✅',
		keywords: ['compito', 'task', 'attivita', 'aufgabe', 'tarea', 'tache', 'todo'],
		params: [
			{ key: 'title', label: 'Task', type: 'text', placeholder: 'Call Bianchi' },
			{ key: 'due', label: 'Due (optional)', type: 'text', placeholder: 'Friday or 15.03.' },
			{ key: 'priority', label: 'Priority', type: 'choice', choices: [{ label: 'High', value: 'high' }, { label: 'Normal', value: '' }, { label: 'Low', value: 'low' }] },
		],
		build: (args) => {
			const when = parseTimeRange(args.due || '', new Date())
			return buildTask(args.title || 'Task', when, args.priority === 'low' ? 'low' : 'high')
		},
		weight: 50,
	}
}

function newNoteItem(_boot: BootInfo): Item {
	return {
		id: 'action:note',
		group: 'note',
		title: 'New note',
		subtitle: 'Quick note in the Notes app',
		icon: '📝',
		keywords: ['nota', 'note', 'notiz', 'notizen', 'nota', 'memo'],
		params: [
			{ key: 'title', label: 'Title', type: 'text', placeholder: 'Meeting ideas' },
			{ key: 'body', label: 'Text (optional)', type: 'text', placeholder: 'Free text' },
		],
		build: (args) => buildNote(args.title || 'Note', args.body || ''),
		weight: 45,
	}
}

function newCardItem(_boot: BootInfo): Item {
	return {
		id: 'action:card',
		group: 'card',
		title: 'New Deck card',
		subtitle: 'Board, column, due date, assignee',
		icon: '🗂️',
		keywords: ['card', 'karte', 'tarjeta', 'carte', 'deck', 'scheda'],
		params: [
			{
				key: 'board',
				label: 'Board',
				type: 'choice',
				load: async () => (await deckBoards()).map((b) => ({ label: b.title, value: String(b.id) })),
			},
			{
				key: 'stack',
				label: 'Column',
				type: 'choice',
				load: async (args) => (await deckStacks(Number(args.board))).map((s) => ({ label: s.title, value: String(s.id) })),
			},
			{ key: 'title', label: 'Card title', type: 'text', placeholder: 'Offerta Bianchi' },
			{ key: 'due', label: 'Due (optional)', type: 'text', placeholder: 'Friday' },
			{ key: 'assignee', label: 'Assign to (optional)', type: 'text', placeholder: 'marco' },
		],
		build: (args) => {
			const when = parseTimeRange(args.due || '', new Date())
			return buildCard(Number(args.board), Number(args.stack), args.title || 'Card', when, args.assignee)
		},
		weight: 45,
	}
}

function newStatusItem(_boot: BootInfo): Item {
	return {
		id: 'action:status',
		group: 'action',
		title: 'Set my status',
		subtitle: '“in a meeting for 1 hour”, “do not disturb until 14:00”',
		icon: '🟢',
		keywords: ['stato', 'status', 'assente', 'away', 'non disturbare', 'dnd', 'riunione', 'urlaub', 'vacation'],
		params: [{ key: 'text', label: 'Status', type: 'text', placeholder: 'in a meeting for 1 hour' }],
		build: (args) => buildStatus(args.text || 'in a meeting for 1 hour'),
		weight: 40,
	}
}

function shareWizard(boot: BootInfo, presetFile = ''): Item {
	return {
		id: 'action:share',
		group: 'action',
		title: presetFile ? 'Share this file' : 'Share a file',
		subtitle: 'With a person, group or link',
		icon: '🔗',
		keywords: ['condividi', 'share', 'teilen', 'partager', 'compartir', 'link'],
		args: presetFile ? { file: presetFile } : undefined,
		preview: [
			{ label: 'File', value: presetFile || 'Choose a file', tone: presetFile ? 'strong' : undefined },
			{ label: 'With', value: 'A person, group or link' },
			{ label: 'Next', value: 'Pick the recipient and the permission' },
		],
		params: [
			{
				key: 'file',
				label: 'File or folder',
				type: 'text',
				placeholder: presetFile || '/Offerta Bianchi.txt',
				load: async (args) => {
					const term = (args.file || '').trim()
					if (term.length < 2) return []
					const entries = await searchProvider('files', term, 6)
					return entries
						.map((e) => ({ label: String(e.title), value: String((e.attributes as Record<string, unknown> | undefined)?.path ?? e.title) }))
				},
			},
			{
				key: 'person',
				label: 'Share with',
				type: 'text',
				load: async (args) => {
					const term = (args.person || '').trim()
					if (term.length < 2) return [{ label: 'Anyone with the link', value: '__link__' }]
					const people = await sharees(term)
					return [
						...people.map((p) => ({ label: `${p.label}${p.subline ? ' · ' + p.subline : ''}`, value: p.id })),
						{ label: 'Anyone with the link', value: '__link__' },
					]
				},
			},
			{ key: 'permission', label: 'Permission', type: 'choice', choices: [{ label: 'Read only', value: '1' }, { label: 'Can edit', value: '31' }] },
		],
		build: (args) => buildShare(boot, args.file || presetFile, args.person || '', Number(args.permission || 1)),
		weight: 55,
	}
}

function talkMessageWizard(boot: BootInfo, presetToken = ''): Item {
	return {
		id: 'action:talk-message',
		group: 'talk',
		title: presetToken ? 'Write in this conversation' : 'Write in Talk',
		subtitle: 'Message with preview',
		icon: '💬',
		keywords: ['scrivi', 'messaggio', 'talk', 'message', 'nachricht', 'envoyer', 'invia'],
		args: presetToken ? { room: presetToken } : undefined,
		params: [
			{
				key: 'room',
				label: 'Conversation',
				type: 'text',
				load: async (args) => {
					const rooms = await talkRooms()
					const term = (args.room || '').toLowerCase()
					return rooms
						.filter((r) => term === '' || (r.displayName || r.name || '').toLowerCase().includes(term))
						.slice(0, 8)
						.map((r) => ({ label: r.displayName || r.name, value: r.token }))
				},
			},
			{ key: 'message', label: 'Message', type: 'text', placeholder: 'Hello!' },
		],
		build: (args) => buildTalkMessage(boot, args.room || presetToken, args.message || ''),
		weight: 50,
	}
}

function createFolderItem(_boot: BootInfo): Item {
	return {
		id: 'action:folder',
		group: 'file',
		title: 'Create folder',
		subtitle: 'In the current folder',
		icon: '📁',
		keywords: ['cartella', 'folder', 'mkdir', 'ordner', 'dossier', 'carpeta', 'crea'],
		params: [{ key: 'path', label: 'Name or path', type: 'text', placeholder: 'New folder' }],
		build: (args) => buildFileWrite('folder', args.path || ''),
		weight: 40,
	}
}

function createDocumentItem(_boot: BootInfo): Item {
	return {
		id: 'action:document',
		group: 'file',
		title: 'Create document',
		subtitle: 'Empty Markdown file',
		icon: '📄',
		keywords: ['documento', 'document', 'markdown', 'crea', 'datei', 'fichier', 'documento'],
		params: [{ key: 'path', label: 'Name or path', type: 'text', placeholder: 'Notes.md' }],
		build: (args) => buildFileWrite('document', args.path || ''),
		weight: 40,
	}
}

function searchPeopleItem(): Item {
	return {
		id: 'action:people',
		group: 'person',
		title: 'Search people',
		subtitle: 'Type @name or just a name',
		icon: '👤',
		keywords: ['persone', 'people', 'contatti', 'contacts', 'personen', 'kontakte'],
		params: [{ key: 'name', label: 'Name', type: 'text', placeholder: 'Anna' }],
		build: (args) => buildPeopleSearch(args.name || ''),
		weight: 35,
	}
}

function createRoomItem(): Item {
	return {
		id: 'action:talk-room',
		group: 'talk',
		title: 'Create Talk conversation',
		subtitle: 'Public group conversation',
		icon: '💬',
		keywords: ['conversazione', 'conversation', 'talk', 'gruppo', 'group', 'crea'],
		params: [{ key: 'name', label: 'Name', type: 'text', placeholder: 'Project Bianchi' }],
		build: (args) => {
			const name = args.name || 'Conversation'
			return {
				id: `talk:create:${name}`,
				group: 'talk',
				title: `Create conversation “${name}”`,
				icon: '💬',
				confirm: true,
				preview: [{ label: 'Name', value: name }, { label: 'Type', value: 'Public conversation' }],
				run: async () => {
					const room = await createTalkRoom(name)
					return { message: 'Conversation created', href: generateUrl(`/call/${room.token}`) }
				},
			}
		},
		weight: 30,
	}
}

function mailComposeItem(): Item {
	return {
		id: 'action:mail',
		group: 'person',
		title: 'Compose email',
		subtitle: '“mail to Anna: subject …”',
		icon: '✉️',
		keywords: ['mail', 'email', 'posta', 'scrivi', 'compose', 'schreiben'],
		params: [
			{
				key: 'to',
				label: 'To',
				type: 'text',
				load: async (args) => (await autocomplete(args.to || '', 6)).map((p) => ({ label: `${p.label}${p.email ? ' · ' + p.email : ''}`, value: p.email || p.id })),
			},
			{ key: 'subject', label: 'Subject', type: 'text', placeholder: 'Hello' },
			{ key: 'body', label: 'Message (optional)', type: 'text', placeholder: 'Text' },
		],
		build: (args) => buildMail(args.to || '', args.subject || '', args.body || ''),
		weight: 35,
	}
}

function adminItems(boot: BootInfo): Item[] {
	return [
		{
			id: 'admin:create-user',
			group: 'setting',
			title: 'Admin: create user',
			icon: '👤',
			keywords: ['admin', 'utente', 'user', 'crea', 'create', 'benutzer'],
			params: [
				{ key: 'userid', label: 'User ID', type: 'text', placeholder: 'mario.rossi' },
				{ key: 'displayName', label: 'Display name', type: 'text', placeholder: 'Mario Rossi' },
				{ key: 'password', label: 'Initial password', type: 'text', placeholder: 'minimum 12 characters' },
			],
			build: (args) => ({
				id: `admin:create-user:${args.userid}`,
				group: 'setting',
				title: `Create user “${args.userid}”`,
				icon: '👤',
				confirm: true,
				confirmLabel: 'Press Enter again to create the account',
				preview: [
					{ label: 'User ID', value: args.userid },
					{ label: 'Display name', value: args.displayName || args.userid },
					{ label: 'Password', value: '••••••••' },
					{ label: 'Groups', value: 'everyone' },
				],
				run: async () => {
					await provisioningCreateUser(args.userid, args.password || '', args.displayName || undefined)
					return { message: `User ${args.userid} created` }
				},
			}),
		},
		{
			id: 'admin:add-group',
			group: 'setting',
			title: 'Admin: add user to group',
			icon: '👥',
			keywords: ['gruppo', 'group', 'aggiungi', 'add', 'benutzer', 'gruppe'],
			params: [
				{ key: 'user', label: 'User ID', type: 'text' },
				{ key: 'group', label: 'Group', type: 'text' },
			],
			build: (args) => ({
				id: `admin:group:${args.user}:${args.group}`,
				group: 'setting',
				title: `Add ${args.user} to ${args.group}`,
				icon: '👥',
				confirm: true,
				preview: [{ label: 'User', value: args.user }, { label: 'Group', value: args.group }],
				run: async () => {
					await provisioningAddToGroup(args.user, args.group)
					return { message: 'Group membership updated' }
				},
			}),
		},
		{
			id: 'admin:disable-user',
			group: 'setting',
			title: 'Admin: disable user',
			icon: '🚫',
			keywords: ['disattiva', 'disable', 'utente', 'user', 'sperren'],
			params: [{ key: 'user', label: 'User ID', type: 'text' }],
			build: (args) => ({
				id: `admin:disable:${args.user}`,
				group: 'setting',
				title: `Disable ${args.user}`,
				icon: '🚫',
				confirm: true,
				confirmLabel: 'Press Enter again to disable the account',
				preview: [{ label: 'User', value: args.user, tone: 'danger' }],
				run: async () => {
					await provisioningDisableUser(args.user)
					return { message: `User ${args.user} disabled` }
				},
			}),
		},
		{
			id: 'admin:enable-app',
			group: 'setting',
			title: 'Admin: enable app',
			icon: '🧩',
			keywords: ['app', 'abilita', 'enable', 'attiva', 'aktivieren'],
			params: [{ key: 'app', label: 'App ID', type: 'text', placeholder: 'notes' }],
			build: (args) => ({
				id: `admin:app:${args.app}`,
				group: 'setting',
				title: `Enable app “${args.app}”`,
				icon: '🧩',
				confirm: true,
				preview: [{ label: 'App', value: args.app }],
				run: async () => {
					await provisioningEnableApp(args.app)
					return { message: `App ${args.app} enabled` }
				},
			}),
		},
		{
			id: 'admin:logs',
			group: 'setting',
			title: 'Admin: open the error log',
			icon: '📜',
			keywords: ['log', 'errori', 'errors', 'fehler', 'logs'],
			href: generateUrl('/settings/admin/logging'),
		},
	]
}

function aiItem(boot: BootInfo): Item {
	if (!boot.settings.ai) return helpItem()
	return {
		id: 'action:ai',
		group: 'ai',
		title: 'Ask the AI to find a command',
		subtitle: 'Starts with “!” — you still confirm before anything runs',
		icon: '✨',
		keywords: ['ai', 'chiedi', 'ask', 'assistant', 'intelligenza'],
		weight: 20,
	}
}

/** Opens the macro editor. The palette intercepts this id before running. */
export function macrosItem(): Item {
	return {
		id: 'action:macros',
		group: 'action',
		title: 'Macros…',
		subtitle: 'Personal macros: type a word, run a sequence of commands',
		icon: '⛓',
		keywords: ['macro', 'makro', 'sequenza', 'sequence', 'alias', 'standup', 'routine'],
		run: async () => ({ message: 'Open Kommando and search “macros”' }),
		weight: 35,
	}
}

/** Starts a people search; the palette intercepts this id. */
export function orbitItem(): Item {
	return {
		id: 'action:orbit',
		group: 'person',
		title: 'Orbit',
		subtitle: t('kommando', 'Everything between you and one person: type “about Anna”'),
		icon: '👤',
		keywords: ['orbit', 'person', 'persona', 'about', 'über', 'su', 'sobre', 'à propos', 'info', '360'],
		preview: [
			{ label: 'Orbit', value: t('kommando', 'Meetings, shared files, Talk, Deck cards and tasks of the two of you on one card'), tone: 'strong' },
			{ label: t('kommando', 'How'), value: t('kommando', 'Pick a person, or type “about” and a name') },
			{ label: t('kommando', 'Privacy'), value: t('kommando', 'Only what you can already see. Nothing is stored.') },
		],
		run: async () => ({ message: t('kommando', 'Pick a person, or type “about” and a name') }),
		weight: 62,
	}
}

export function unpackItem(text = ''): Item {
	return {
		id: 'action:unpack',
		group: 'action',
		title: t('kommando', 'Unpack a text'),
		subtitle: t('kommando', 'Paste a mail, chat or minutes: get meetings and tasks'),
		icon: '📦',
		keywords: ['unpack', 'paste', 'auspacken', 'einfügen', 'spacchetta', 'incolla', 'déballer', 'desempaquetar', 'text', 'mail', 'protokoll', 'verbale'],
		args: text ? { text } : undefined,
		preview: [{ label: t('kommando', 'Unpack'), value: t('kommando', 'Finds dates, requests, links and numbers in the text, shows where each comes from, and creates what you tick'), tone: 'strong' }],
		run: async () => ({ message: 'Open Kommando and type “unpack”' }),
		weight: 55,
	}
}

export function tidyItem(folder = ''): Item {
	const name = folder.replace(/^.*\//, '')
	return {
		id: folder ? 'action:tidy:' + folder : 'action:tidy',
		group: 'action',
		title: folder ? t('kommando', 'Tidy up {folder}', { folder: name }, undefined, PLAIN) : t('kommando', 'Tidy up a folder'),
		subtitle: t('kommando', 'Duplicates, old versions, photos, series: see it first, then move'),
		icon: '🧹',
		keywords: ['tidy', 'clean', 'sort', 'duplicates', 'aufräumen', 'sortieren', 'duplikate', 'riordina', 'ordina', 'doppioni', 'ranger', 'ordenar', 'downloads'],
		args: folder ? { folder } : undefined,
		preview: [
			{ label: t('kommando', 'Tidy up'), value: t('kommando', 'Shows where every file of a folder would go: identical copies, older versions, screenshots, photos, series, forgotten files'), tone: 'strong' },
			{ label: t('kommando', 'Safety'), value: t('kommando', 'Nothing is deleted. Files are only moved, and one click brings them back.') },
		],
		run: async () => ({ message: 'Open Kommando and type “tidy”' }),
		weight: 54,
	}
}

export function fitItem(): Item {
	return {
		id: 'action:fit',
		group: 'action',
		title: t('kommando', 'Will my week fit?'),
		subtitle: t('kommando', 'Your open tasks poured into the free time between your meetings'),
		icon: '⚖️',
		keywords: ['fit', 'plan', 'week', 'workload', 'deadline', 'woche', 'planen', 'auslastung', 'settimana', 'pianifica', 'scadenze', 'semaine', 'planifier', 'semana', 'planificar'],
		preview: [
			{ label: t('kommando', 'Will it fit?'), value: t('kommando', 'Shows whether your open tasks can be done before they are due, and when'), tone: 'strong' },
			{ label: t('kommando', 'Safety'), value: t('kommando', 'Only new events in your own calendar. Your tasks and meetings are not changed.') },
		],
		run: async () => ({ message: 'Open Kommando and type “fit”' }),
		weight: 56,
	}
}

export function doorsItem(filter = ''): Item {
	return {
		id: 'action:doors',
		group: 'action',
		title: filter ? t('kommando', 'Who can see “{filter}”?', { filter }) : t('kommando', 'Open doors'),
		subtitle: t('kommando', 'Who can get at what you share: links without password or end date first'),
		icon: '🚪',
		args: { filter },
		keywords: ['doors', 'share', 'shares', 'link', 'public', 'exposure', 'security', 'freigaben', 'türen', 'sicherheit', 'condivisioni', 'porte', 'sicurezza', 'partages', 'sécurité', 'compartidos', 'puertas'],
		preview: [
			{ label: t('kommando', 'Open doors'), value: t('kommando', 'Every share you made on one map, with the risky ones first'), tone: 'strong' },
			{ label: t('kommando', 'Safety'), value: t('kommando', 'Nothing changes until you press a button. Ending dates and passwords can be undone.') },
		],
		run: async () => ({ message: 'Open Kommando and type “doors”' }),
		weight: 55,
	}
}

/** The commands Orbit offers, prefilled for one person and run through the usual preview and confirmation. */
export function orbitActionItem(action: OrbitAction, context: OrbitContext, boot: BootInfo): Item {
	const { person, token, title = '', body = '', preview = [] } = context
	const conversation = async () => token || (await talkOneToOne(person.uid ?? '')).token
	switch (action) {
		case 'message':
			return {
				...talkMessageWizard(boot),
				title: t('kommando', 'Message to {name}', { name: person.label }, undefined, PLAIN),
				params: [{ key: 'message', label: t('kommando', 'Message'), type: 'text' }],
				build: (args) => {
					if (!args.message?.trim()) throw new Error(t('kommando', 'The message is empty'))
					return {
						...buildTalkMessage(boot, '', args.message, person.label),
						run: async () => {
							await sendTalkMessage(await conversation(), args.message)
							return { message: 'Message sent' }
						},
					}
				},
			}
		case 'call':
			return {
				...buildCall(person.label),
				run: async () => {
					window.location.href = generateUrl(`/call/${await conversation()}`)
					return { message: `Calling ${person.label}` }
				},
			}
		case 'mail': {
			const mail = buildMail(person.email ?? '', '', '')
			return boot.apps.mail ? mail : { ...mail, run: async () => { window.location.href = 'mailto:' + (person.email ?? '') } }
		}
		case 'share':
			return { ...shareWizard(boot), args: { person: person.uid ?? '' } }
		case 'schedule':
			return { ...newMeetingItem(boot), args: { people: person.email ?? person.label } }
		case 'note':
			return { ...buildNote(title, body), title, preview, confirmLabel: t('kommando', 'Create this note') }
	}
}

/** The names end up as text in the page, so the translation must not escape them a second time. */
const PLAIN = { escape: false, sanitize: false } as { escape?: boolean }

function helpItem(): Item {
	return {
		id: 'action:help',
		group: 'action',
		title: 'Keyboard help and all commands',
		subtitle: '? for help, > for commands, @ people, about <name>, doors, fit, unpack, tidy <folder>, # Talk, / files, = calculator, ! AI',
		icon: '⌨️',
		keywords: ['aiuto', 'help', 'hilfe', 'aide', 'ayuda', 'tasti', 'shortcut', 'comandi'],
		run: async () => ({ message: 'Type > commands, @ people, about <name> for Orbit, unpack for pasted text, fit for your week, doors for your shares, tidy <folder>, # Talk, / files, = calculator, ! AI' }),
		weight: 10,
	}
}

/* ------------------------------------------------------------------ */
/* Natural language                                                    */
/* ------------------------------------------------------------------ */

export function naturalLanguageItems(term: string, boot: BootInfo, _ctx: AppContext): Item[] {
	const t = term.trim()
	if (t.length < 3) return []
	const unpack = t.match(/^(?:unpack|auspacken|spacchetta|d[ée]baller|desempaquetar)(?:\s+([\s\S]+))?$/i)
	if (unpack) return [unpackItem(unpack[1])]
	if (parseFit(t)) return [fitItem()]
	const doors = parseDoors(t)
	if (doors !== null) return [doorsItem(doors)]
	const tidy = parseTidy(t)
	if (tidy !== null) return [tidyItem(tidy)]
	const parsed = parseCommand(t, new Date())
	const out: Item[] = []
	switch (parsed.intent) {
		case 'about':
			out.push(orbitItem())
			break
		case 'meeting':
			out.push(buildMeeting(boot, parsed))
			break
		case 'task':
			out.push(buildTask(parsed.title, parsed.when, parsed.priority ?? 'normal'))
			break
		case 'note':
			out.push(buildNote(parsed.title, parsed.raw))
			break
		case 'card':
			out.push(buildCardFromParsed(parsed))
			break
		case 'status':
			if (parsed.status) out.push(buildStatus(parsed.status.message ?? parsed.raw, parsed.status))
			break
		case 'mail':
			out.push(buildMail(parsed.people[0] ?? '', parsed.subject ?? '', parsed.body ?? ''))
			break
		case 'message':
			if (parsed.people[0]) out.push(buildTalkMessage(boot, '', parsed.body ?? '', parsed.people[0]))
			break
		case 'call':
			if (parsed.people[0]) out.push(buildCall(parsed.people[0]))
			break
		case 'share': {
			const file = parsed.title || ''
			if (file) out.push(shareWizard(boot, file))
			break
		}
		default:
			break
	}
	return out
}

function buildMeeting(boot: BootInfo, parsed: ParsedCommand): Item {
	const when = parsed.when ?? defaultMeetingRange()
	const locale = boot.user.locale || 'en'
	const people = parsed.people
	const range = formatWhen(when, locale)
	return {
		id: `meeting:${parsed.title}:${when.start.toISOString()}`,
		group: 'event',
		title: /^(meeting|riunione|appuntamento|besprechung|treffen|reunion|rdv)\b/i.test(parsed.title) ? parsed.title : `Meeting: ${parsed.title}`,
		subtitle: `${range}${people.length ? ' · ' + people.join(', ') : ''}`,
		icon: '📅',
		confirm: true,
		confirmLabel: 'Press Enter to create the event',
		preview: async (): Promise<PreviewLine[]> => {
			const lines: PreviewLine[] = [
				{ label: 'Title', value: parsed.title || 'Meeting', tone: 'strong' },
				{ label: 'When', value: range },
				{ label: 'Duration', value: `${Math.round((when.end.getTime() - when.start.getTime()) / 60000)} min` },
			]
			if (parsed.location) lines.push({ label: 'Location', value: parsed.location })
			const resolved = await resolvePeople(people)
			lines.push({
				label: 'Invite',
				value: resolved.length ? resolved.map((p) => p.email).join(', ') : people.length ? people.join(', ') + ' (no email found)' : 'Only me',
			})
			if (parsed.addTalkLink) lines.push({ label: 'Talk', value: 'A Talk room will be created and linked' })
			if (resolved.length) {
				const busy = await freeBusy(when.start.toISOString(), when.end.toISOString(), resolved.map((p) => p.email))
				const unavailable = busy.filter((b) => !b.available)
				lines.push({ label: 'Availability', value: unavailable.length === 0 ? 'Everyone available' : `Busy: ${unavailable.map((u) => u.email).join(', ')}`, tone: unavailable.length ? 'danger' : 'muted' })
			}
			return lines
		},
		run: async () => {
			const resolved = await resolvePeople(people)
			let description = ''
			if (parsed.addTalkLink && boot.apps.spreed) {
				try {
					const room = await createTalkRoom(parsed.title || 'Meeting')
					const link = window.location.origin + generateUrl(`/call/${room.token}`)
					description = `Talk: ${link}`
					parsed = { ...parsed, addTalkLink: true }
				} catch {
					description = 'Talk room could not be created'
				}
			}
			await createCalendarEvent({
				summary: parsed.title || 'Meeting',
				start: when.start.toISOString(),
				end: when.end.toISOString(),
				location: parsed.location ?? '',
				description,
				attendees: resolved,
			})
			return {
				message: `Event created: ${parsed.title} · ${range}`,
				href: generateUrl('/apps/calendar/'),
			}
		},
		weight: 100,
	}
}

function defaultMeetingRange(): ParsedTimeRange {
	const start = new Date()
	start.setMinutes(0, 0, 0)
	start.setHours(start.getHours() + 1)
	return { start, end: new Date(start.getTime() + 3600000), hasTime: true }
}

function buildTask(title: string, when: ParsedTimeRange | undefined, priority: 'high' | 'low' | 'normal'): Item {
	const due = when ? when.start : undefined
	const dueLabel = due ? new Intl.DateTimeFormat(undefined, { weekday: 'short', day: '2-digit', month: 'short' }).format(due) : 'No due date'
	return {
		id: `task:${title}:${due?.toISOString() ?? ''}`,
		group: 'task',
		title: `Task: ${title}`,
		subtitle: `${dueLabel}${priority !== 'normal' ? ' · ' + priority + ' priority' : ''}`,
		icon: '✅',
		confirm: true,
		preview: [
			{ label: 'Task', value: title, tone: 'strong' },
			{ label: 'Due', value: dueLabel },
			{ label: 'Priority', value: priority },
			{ label: 'List', value: 'Tasks (CalDAV)' },
		],
		run: async () => {
			const day = due ? `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}` : undefined
			await createTask(title, day, priority === 'normal' ? undefined : priority)
			return { message: `Task created: ${title}`, href: generateUrl('/apps/tasks/') }
		},
	}
}

function buildNote(title: string, body: string): Item {
	return {
		id: `note:${title}`,
		group: 'note',
		title: `Note: ${title}`,
		subtitle: body.slice(0, 80),
		icon: '📝',
		confirm: true,
		preview: [
			{ label: 'Title', value: title, tone: 'strong' },
			{ label: 'Text', value: body || '—' },
		],
		run: async () => {
			const note = await createNote(title, body)
			return { message: `Note created: ${title}`, href: generateUrl('/apps/notes/note/' + note.id) }
		},
	}
}

function buildCard(boardId: number, stackId: number, title: string, when?: ParsedTimeRange, assignee?: string): Item {
	const dueLabel = when ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(when.start) : 'No due date'
	return {
		id: `card:${boardId}:${stackId}:${title}`,
		group: 'card',
		title: `Card: ${title}`,
		subtitle: dueLabel,
		icon: '🗂️',
		confirm: true,
		preview: [
			{ label: 'Card', value: title, tone: 'strong' },
			{ label: 'Board / column', value: `${boardId} / ${stackId}` },
			{ label: 'Due', value: dueLabel },
			{ label: 'Assignee', value: assignee || 'Nobody' },
		],
		run: async () => {
			await createDeckCard(boardId, stackId, title, '', when ? when.start.toISOString().slice(0, 10) : undefined, assignee)
			return { message: `Card created: ${title}`, href: generateUrl('/apps/deck/') }
		},
	}
}

function buildCardFromParsed(parsed: ParsedCommand): Item {
	return {
		id: `card:nl:${parsed.title}`,
		group: 'card',
		title: `Card: ${parsed.title}`,
		subtitle: [parsed.board, parsed.column, parsed.when ? formatWhen(parsed.when, 'en') : ''].filter(Boolean).join(' / '),
		icon: '🗂️',
		params: [],
		build: async () => {
			const boards = await deckBoards()
			const board = boards.find((b) => parsed.board && b.title.toLowerCase().includes(parsed.board.toLowerCase())) ?? boards[0]
			if (!board) throw new Error('No Deck board found')
			const stacks = await deckStacks(board.id)
			const stack = stacks.find((s) => parsed.column && s.title.toLowerCase().includes(parsed.column.toLowerCase())) ?? stacks[0]
			if (!stack) throw new Error('No Deck column found')
			return buildCard(board.id, stack.id, parsed.title, parsed.when, parsed.people[0])
		},
		weight: 90,
	}
}

function buildStatus(text: string, given?: { status: string; message?: string; clearAt?: number }): Item {
	const status = given ?? parseCommand(`status: ${text}`, new Date()).status ?? { status: 'dnd', message: text }
	const label = status.message || status.status
	const clear = status.clearAt ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(status.clearAt * 1000)) : 'Until I change it'
	return {
		id: `status:${text}`,
		group: 'action',
		title: `Status: ${label}`,
		subtitle: `${status.status} · ${clear}`,
		icon: statusIcon(status.status),
		confirm: true,
		preview: [
			{ label: 'Status', value: status.status, tone: 'strong' },
			{ label: 'Message', value: status.message || '—' },
			{ label: 'Clears', value: clear },
		],
		run: async () => {
			await setStatus(status.status, status.message, status.clearAt)
			return { message: label ? `Status: ${label}` : `Status: ${status.status}`, undo: async () => { await setStatus('online', '') } }
		},
		weight: 95,
	}
}

function statusIcon(status: string): string {
	if (status === 'dnd') return '⛔'
	if (status === 'away') return '🌙'
	if (status === 'offline') return '⚫'
	return '🟢'
}

function buildShare(boot: BootInfo, file: string, person: string, permission: number): Item {
	const isLink = person === '__link__' || person === '' || person.toLowerCase() === 'link'
	const target = isLink ? 'Anyone with the link' : person
	return {
		id: `share:${file}:${person}`,
		group: 'action',
		title: `Share ${file} with ${target}`,
		subtitle: isLink ? `Link · ${permission === 1 ? 'read only' : 'can edit'}` : `Permission: ${permission === 1 ? 'read only' : 'can edit'}`,
		icon: '🔗',
		confirm: true,
		preview: [
			{ label: 'File', value: file, tone: 'strong' },
			{ label: 'Share with', value: target },
			{ label: 'Permission', value: permission === 1 ? 'Read only' : 'Can edit' },
			{ label: 'Expiry', value: 'Never' },
		],
		run: async () => {
			// A natural-language query usually gives a name without extension
			// ("Offerta Bianchi"). Resolve it to a real path before sharing.
			let path = file
			if (path && !path.startsWith('/')) {
				const entries = await searchProvider('files', file, 5)
				const match = entries.find((entry) => String((entry.attributes as Record<string, unknown> | undefined)?.path ?? '').length > 0)
				const found = (match?.attributes as Record<string, unknown> | undefined)?.path
				if (found) path = String(found)
			}
			const share = await createShare(path, isLink ? 3 : 0, isLink ? '' : person, permission)
			const url = share.url ?? (share.token ? window.location.origin + '/s/' + share.token : '')
			return {
				message: isLink && url ? 'Link created and copied' : 'Shared with ' + target,
				undo: async () => { await deleteShare(share.id) },
			}
		},
	}
}

function buildTalkMessage(boot: BootInfo, token: string, message: string, person = ''): Item {
	const roomLabel = token || person || 'conversation'
	return {
		id: `talk:msg:${roomLabel}:${message.slice(0, 40)}`,
		group: 'talk',
		title: `Send “${message.slice(0, 60)}”`,
		subtitle: token ? 'In the selected conversation' : `To ${person}`,
		icon: '💬',
		confirm: true,
		preview: [
			{ label: 'Conversation', value: roomLabel },
			{ label: 'Message', value: message || '(empty)', tone: 'strong' },
		],
		run: async () => {
			const roomToken = token || (await roomForPerson(person))?.token
			if (!roomToken) throw new Error('Conversation not found')
			await sendTalkMessage(roomToken, message)
			return { message: 'Message sent', undo: async () => { /* messages cannot be deleted reliably */ } }
		},
	}
}

function buildCall(person: string): Item {
	return {
		id: `call:${person}`,
		group: 'talk',
		title: `Call ${person}`,
		icon: '📞',
		confirm: true,
		preview: [{ label: 'Person', value: person, tone: 'strong' }, { label: 'Action', value: 'Open the Talk call' }],
		run: async () => {
			const room = await roomForPerson(person)
			if (!room) throw new Error('Conversation not found')
			window.location.href = generateUrl(`/call/${room.token}`)
			return { message: `Calling ${person}` }
		},
	}
}

function buildPeopleSearch(name: string): Item {
	return {
		id: `person:browse:${name}`,
		group: 'person',
		title: `Search “${name}”`,
		icon: '👤',
		params: [{ key: 'q', label: 'Name', type: 'text' }],
		build: async () => {
			const people = await autocomplete(name, 8)
			const first = people[0]
			if (!first) return helpItem()
			return personActionItem(first)
		},
	}
}

function personActionItem(person: Person): Item {
	return {
		id: `person:${person.id}`,
		group: 'person',
		title: person.label,
		subtitle: person.email ?? person.subline ?? '',
		icon: '👤',
		preview: async (): Promise<PreviewLine[]> => {
			const status = typeof person.status === 'object' ? person.status : null
			const lines: PreviewLine[] = [
				{ label: 'User', value: person.id, tone: 'strong' },
				{ label: 'Email', value: person.email || '—' },
				{ label: 'Status', value: status?.message || status?.status || 'Unknown' },
			]
			return lines
		},
		orbit: { uid: person.id, label: person.label, email: person.email },
	}
}

function buildMail(to: string, subject: string, body: string): Item {
	return {
		id: `mail:${to}:${subject}`,
		group: 'person',
		title: `Mail to ${to || '…'}`,
		subtitle: subject,
		icon: '✉️',
		confirm: true,
		preview: [
			{ label: 'To', value: to || '—', tone: 'strong' },
			{ label: 'Subject', value: subject || '—' },
			{ label: 'Message', value: body || '—' },
			{ label: 'Note', value: 'Opens the Mail composer, nothing is sent automatically', tone: 'muted' },
		],
		run: async () => {
			const params = new URLSearchParams()
			if (to) params.set('to', to)
			if (subject) params.set('subject', subject)
			if (body) params.set('body', body)
			window.location.href = generateUrl('/apps/mail/mailto') + '?' + params.toString()
			return { message: 'Mail composer opened' }
		},
	}
}

function buildFileWrite(kind: 'folder' | 'document', rawPath: string): Item {
	const folder = currentFolder()
	const path = rawPath.startsWith('/') ? rawPath : joinPath(folder, rawPath)
	const name = path.split('/').pop() || rawPath
	if (kind === 'folder') {
		return {
			id: `folder:${path}`,
			group: 'file',
			title: `Create folder ${name}`,
			subtitle: path,
			icon: '📁',
			confirm: true,
			preview: [{ label: 'Folder', value: path, tone: 'strong' }, { label: 'In', value: folder }],
			run: async () => {
				await createFolder(path)
				return { message: `Folder created: ${name}`, href: generateUrl('/apps/files/') + '?dir=' + encodeURIComponent(path) }
			},
		}
	}
	const finalPath = name.includes('.') ? path : path + '.md'
	return {
		id: `document:${finalPath}`,
		group: 'file',
		title: `Create document ${finalPath.split('/').pop()}`,
		subtitle: finalPath,
		icon: '📄',
		confirm: true,
		preview: [{ label: 'Document', value: finalPath, tone: 'strong' }, { label: 'Type', value: 'Markdown' }],
		run: async () => {
			await createTextFile(finalPath, '')
			return { message: `Document created: ${finalPath.split('/').pop()}`, href: generateUrl('/apps/files/') + '?dir=' + encodeURIComponent(finalPath.split('/').slice(0, -1).join('/') || '/') }
		},
	}
}

async function copyLink(file: string): Promise<{ message: string }> {
	const shares = await getShares(file)
	let link = shares.find((s) => s.share_type === 3)
	if (!link) link = await createShare(file, 3, '', 1)
	const url = link.url ?? (link.token ? window.location.origin + '/s/' + link.token : '')
	if (!url) throw new Error('No link available')
	await copyToClipboardSafe(url)
	return { message: 'Link copied: ' + url }
}

async function copyToClipboardSafe(text: string): Promise<void> {
	const { copyToClipboard } = await import('./api')
	await copyToClipboard(text)
}

/* ------------------------------------------------------------------ */
/* Live search                                                         */
/* ------------------------------------------------------------------ */

let providersCache: string[] | null = null

export async function liveItems(term: string, boot: BootInfo, ctx: AppContext): Promise<Item[]> {
	const query = term.trim()
	if (query.length < 2) return []
	if (!providersCache) providersCache = await searchProviders()
	const providers = providersCache.filter((p) => {
		if (p === 'spreed' || p === 'talk') return boot.apps.spreed
		if (p === 'deck') return boot.apps.deck
		if (p === 'notes') return boot.apps.notes
		if (p === 'calendar') return boot.apps.calendar
		return true
	})
	const results = await Promise.all(providers.map(async (provider) => {
		const entries = await searchProviderEntry(provider, query, 5)
		return entries.map((entry) => providerItem(provider, entry, boot, ctx))
	}))
	return results.flat()
}

function providerItem(provider: string, entry: { title: string; subline?: string; resourceUrl?: string; icon?: string; thumbnailUrl?: string; attributes?: Record<string, unknown> }, boot: BootInfo, ctx: AppContext): Item {
	const attrs = entry.attributes ?? {}
	const path = typeof attrs.path === 'string' ? attrs.path : ''
	const fileId = attrs.fileId ?? attrs.fileid
	const group = providerGroup(provider)
	const href = entry.resourceUrl ? absolute(entry.resourceUrl) : path ? generateUrl('/apps/files/') + '?dir=' + encodeURIComponent(path.split('/').slice(0, -1).join('/') || '/') + '&scrollto=' + encodeURIComponent(path.split('/').pop() ?? '') : ''
	const item: Item = {
		id: `${provider}:${fileId ?? entry.title}:${path}`,
		group,
		title: entry.title,
		subtitle: entry.subline || path || provider,
		icon: iconForProvider(provider),
		href,
		keywords: [entry.title, path],
		weight: 20,
		source: 'api',
		preview: [
			{ label: 'Title', value: entry.title, tone: 'strong' },
			{ label: 'Source', value: provider },
			...(path ? [{ label: 'Path', value: path }] : []),
			...(entry.subline ? [{ label: 'Details', value: entry.subline }] : []),
		],
	}
	if (provider === 'files' && path) {
		item.args = { file: path }
		item.alt = async () => {
			await copyLink(path)
			return { message: 'Link copied' }
		}
	}
	if (provider === 'calendar') {
		const start = typeof attrs.start === 'string' ? attrs.start : ''
		if (start) {
			const d = new Date(start)
			item.subtitle = new Intl.DateTimeFormat(boot.user.locale || 'en', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d)
		}
	}
	if (provider === 'contacts') {
		const email = typeof attrs.email === 'string' ? attrs.email : undefined
		if (email) {
			item.preview = [{ label: 'Contact', value: entry.title, tone: 'strong' }, { label: 'Email', value: email }]
			item.orbit = { label: entry.title, email, phone: typeof attrs.phoneNumber === 'string' ? attrs.phoneNumber : undefined, href }
		}
	}
	return item
}

function providerGroup(provider: string): Item['group'] {
	if (provider === 'files') return 'file'
	if (provider === 'contacts') return 'person'
	if (provider === 'calendar') return 'event'
	if (provider === 'talk' || provider === 'spreed') return 'talk'
	if (provider === 'notes') return 'note'
	if (provider === 'deck') return 'card'
	return 'app'
}

function iconForProvider(provider: string): string {
	const map: Record<string, string> = { files: '📄', contacts: '👤', calendar: '📅', talk: '💬', spreed: '💬', notes: '📝', deck: '🗂️', mail: '✉️', appstore: '🧩' }
	return map[provider] ?? '🔎'
}

function absolute(url: string): string {
	if (url.startsWith('http')) return url
	return window.location.origin + url
}

export function peopleItems(term: string, limit = 8): Promise<Item[]> {
	return autocomplete(term, limit).then((people) => people.map(personActionItem))
}

/** Accounts first; an address book entry of the same person is not listed again. */
export function mergePeople(accounts: Item[], found: Item[]): Item[] {
	const same = (contact: Item) => accounts.some((a) => a.orbit?.email && contact.orbit?.email
		? a.orbit.email.toLowerCase() === contact.orbit.email.toLowerCase()
		: a.title === contact.title)
	return [...accounts, ...found.filter((item) => !(item.group === 'person' && item.orbit && same(item)))]
}

/** People for “about Anna”: accounts and contacts with an address, otherwise an honest answer. */
export async function aboutItems(name: string, boot: BootInfo, ctx: AppContext): Promise<Item[]> {
	const contacts = boot.apps.contacts ? searchProvider('contacts', name, 6) : Promise.resolve([])
	const [accounts, entries] = await Promise.all([peopleItems(name), contacts])
	const people = mergePeople(accounts, entries.map((entry) => providerItem('contacts', entry, boot, ctx)).filter((item) => item.orbit))
	return people.length ? people : [{
		id: 'orbit:none',
		group: 'person',
		title: t('kommando', 'No person found for “{name}”', { name }, undefined, PLAIN),
		subtitle: t('kommando', 'Accounts you can share with and contacts with an email address'),
		icon: '👤',
	}]
}

export async function talkRoomItems(term: string): Promise<Item[]> {
	const rooms = await talkRooms()
	const q = term.toLowerCase()
	return rooms
		.filter((r) => q === '' || (r.displayName || r.name || '').toLowerCase().includes(q))
		.slice(0, 10)
		.map((room) => ({
			id: `talk:room:${room.token}`,
			group: 'talk',
			title: room.displayName || room.name,
			subtitle: room.type === 1 ? 'One-to-one' : 'Conversation',
			icon: '💬',
			href: generateUrl(`/call/${room.token}`),
			preview: [
				{ label: 'Conversation', value: room.displayName || room.name, tone: 'strong' },
				{ label: 'Unread', value: String(room.unreadMessages ?? 0) },
			],
		}))
}

export async function eventItems(boot: BootInfo): Promise<Item[]> {
	const events = await calendarEvents()
	const locale = boot.user.locale || 'en'
	return events.map((event) => eventItem(event, locale))
}

function eventItem(event: CalendarEvent, locale: string): Item {
	const start = new Date(event.start)
	const end = new Date(event.end)
	const when = event.allDay
		? new Intl.DateTimeFormat(locale, { weekday: 'short', day: '2-digit', month: 'short' }).format(start)
		: `${new Intl.DateTimeFormat(locale, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(start)}–${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(end)}`
	return {
		id: `event:${event.id}`,
		group: 'event',
		title: event.title,
		subtitle: when + (event.location ? ' · ' + event.location : ''),
		icon: '📅',
		href: generateUrl('/apps/calendar/'),
		preview: [
			{ label: 'Event', value: event.title, tone: 'strong' },
			{ label: 'When', value: when },
			{ label: 'Location', value: event.location || '—' },
			{ label: 'Attendees', value: (event.attendees ?? []).map((a) => a.name || a.email).join(', ') || '—' },
			...(event.description ? [{ label: 'Description', value: event.description }] : []),
		],
	}
}

export async function noteSearchItems(term: string): Promise<Item[]> {
	const list = await notes(term)
	return list.slice(0, 8).map((note) => ({
		id: `note:${note.id}`,
		group: 'note',
		title: note.title,
		subtitle: note.category || 'Note',
		icon: '📝',
		href: generateUrl('/apps/notes/note/' + note.id),
		preview: [
			{ label: 'Title', value: note.title, tone: 'strong' },
			{ label: 'Category', value: note.category || '—' },
			{ label: 'Text', value: (note.content ?? '').replace(/<[^>]+>/g, ' ').slice(0, 400) },
		],
	}))
}

/* ------------------------------------------------------------------ */
/* Utilities                                                           */
/* ------------------------------------------------------------------ */

const UNIT_RATES: Record<string, number> = {
	eur: 1, usd: 0.92, gbp: 1.17, chf: 1.05, cad: 0.67,
}

export function utilityItems(term: string): Item[] {
	const t = term.trim()
	if (!t) return []
	const out: Item[] = []
	const calc = t.startsWith('=') || /^[\d\s+\-*/^().,%]+$/.test(t) && /[+\-*/^]/.test(t)
	if (calc) {
		const expression = t.replace(/^=/, '').replace(/,/g, '.')
		try {
			const value = evaluate(expression)
			const formatted = Number.isInteger(value) ? String(value) : String(Math.round(value * 1e8) / 1e8)
			out.push({
				id: `calc:${expression}`,
				group: 'action',
				title: `= ${formatted}`,
				subtitle: expression,
				icon: '🧮',
				run: async () => {
					await copyToClipboardSafe(formatted)
					return { message: `${formatted} copied to the clipboard` }
				},
				preview: [
					{ label: 'Result', value: formatted, tone: 'strong' },
					{ label: 'Expression', value: expression },
					{ label: 'Enter', value: 'Copies the result' },
				],
			})
		} catch {
			/* not a valid expression */
		}
	}
	const conversion = t.match(/^(\d+(?:[.,]\d+)?)\s*([a-z°]+)\s*(?:in|to|a|->)\s*([a-z°]+)$/i)
	if (conversion) {
		const value = Number(conversion[1].replace(',', '.'))
		const from = conversion[2].toLowerCase()
		const to = conversion[3].toLowerCase()
		const result = convert(value, from, to)
		if (result !== null) {
			out.push({
				id: `convert:${t}`,
				group: 'action',
				title: `${value} ${from} = ${result} ${to}`,
				icon: '🔁',
				run: async () => {
					await copyToClipboardSafe(String(result))
					return { message: 'Result copied' }
				},
				preview: [{ label: 'Result', value: `${result} ${to}`, tone: 'strong' }, { label: 'Rates', value: from in UNIT_RATES || to in UNIT_RATES ? 'Offline reference table, approximate' : 'Exact unit conversion' }],
			})
		}
	}
	const dayQuestion = t.match(/(?:che giorno|which day|welcher tag|quel jour|que dia)(?:\s+(?:e|è|is|ist|est|es))?\s*(?:il|the|der|le|el)?\s*(.+)$/i)
	if (dayQuestion) {
		const when = parseTimeRange(dayQuestion[1], new Date())
		if (when) {
			const label = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).format(when.start)
			out.push({
				id: `day:${when.start.toISOString()}`,
				group: 'action',
				title: label,
				subtitle: dayQuestion[1],
				icon: '📆',
				run: async () => {
					await copyToClipboardSafe(label)
					return { message: label }
				},
				preview: [{ label: 'Date', value: label, tone: 'strong' }],
			})
		}
	}
	const timeQuestion = t.match(/(?:che ore sono|what time is it|wie viel uhr|quelle heure est-il|que hora es)\s*(?:a|in|a|en)?\s*(.+)$/i)
	if (timeQuestion) {
		const city = timeQuestion[1].trim()
		const zone = CITY_ZONES[normalize(city)]
		if (zone) {
			const label = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: zone }).format(new Date())
			out.push({
				id: `tz:${zone}`,
				group: 'action',
				title: `${city}: ${label}`,
				icon: '🌍',
				run: async () => {
					await copyToClipboardSafe(label)
					return { message: label }
				},
				preview: [{ label: 'Time', value: label, tone: 'strong' }, { label: 'Time zone', value: zone }],
			})
		}
	}
	const timer = parseTimer(t)
	if (timer) {
		const formatted = formatRemaining(timer.ms)
		out.push({
			id: `timer:start:${t}`,
			group: 'action',
			title: `⏱️ ${formatted}${timer.label ? ' · ' + timer.label : ''}`,
			subtitle: 'Start a timer — notifies you when it rings',
			icon: '⏱️',
			keywords: ['timer', 'countdown', 'pomodoro', 'promemoria'],
			run: async () => {
				if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
					try { await Notification.requestPermission() } catch { /* ignore */ }
				}
				startTimer(timer.label, timer.ms)
				return { message: `Timer started: ${formatted}${timer.label ? ' · ' + timer.label : ''}` }
			},
			preview: [
				{ label: 'Timer', value: formatted, tone: 'strong' },
				...(timer.label ? [{ label: 'Label', value: timer.label }] : []),
				{ label: 'Enter', value: 'Starts the countdown; you get a browser notification when it rings' },
			],
		})
	} else if (/^(?:timer|timers|countdown|countdowns|temporizzer|timer\s+list)$/i.test(t)) {
		for (const active of loadTimers()) {
			const left = formatRemaining(active.endAt - Date.now())
			out.push({
				id: `timer:active:${active.id}`,
				group: 'action',
				title: `⏱️ ${left}${active.label ? ' · ' + active.label : ''}`,
				subtitle: 'Timer running — Enter cancels it',
				icon: '⏱️',
				run: async () => {
					cancelTimer(active.id)
					return { message: 'Timer cancelled' }
				},
				preview: [{ label: 'Remaining', value: left, tone: 'strong' }, { label: 'Enter', value: 'Cancels this timer' }],
			})
		}
		out.push({
			id: 'timer:help',
			group: 'action',
			title: 'Timer: “timer 25” or “timer 10 min”',
			subtitle: 'Type a duration in minutes (default), hours, seconds or with a label',
			icon: '⏱️',
			keywords: ['timer', 'countdown', 'pomodoro'],
		})
	}
	if (/^(?:help|aiuto|hilfe|aide|ayuda|\?)$/i.test(t)) out.push(helpItem())
	return out
}

const CITY_ZONES: Record<string, string> = {
	'new york': 'America/New_York', london: 'Europe/London', berlin: 'Europe/Berlin', rome: 'Europe/Rome', roma: 'Europe/Rome',
	tokyo: 'Asia/Tokyo', sydney: 'Australia/Sydney', 'los angeles': 'America/Los_Angeles', paris: 'Europe/Paris', madrid: 'Europe/Madrid',
	dubai: 'Asia/Dubai', singapore: 'Asia/Singapore', mumbai: 'Asia/Kolkata', 'san francisco': 'America/Los_Angeles',
}

function convert(value: number, from: string, to: string): number | null {
	const units: Record<string, number> = {
		m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, mile: 1609.344, miles: 1609.344, ft: 0.3048, feet: 0.3048, in: 0.0254, inch: 0.0254,
		g: 1, kg: 1000, mg: 0.001, lb: 453.59237, lbs: 453.59237, oz: 28.3495,
		kb: 1, mb: 1024, gb: 1024 ** 2, tb: 1024 ** 3,
	}
	const temperature: Record<string, string> = { c: 'c', '°c': 'c', f: 'f', '°f': 'f', k: 'k' }
	if (temperature[from] && temperature[to]) return convertTemperature(value, temperature[from], temperature[to])
	if (UNIT_RATES[from] && UNIT_RATES[to]) return Math.round(value * UNIT_RATES[from] / UNIT_RATES[to] * 100) / 100
	if (units[from] && units[to]) {
		const result = value * units[from] / units[to]
		return Math.round(result * 1e6) / 1e6
	}
	return null
}

function convertTemperature(value: number, from: string, to: string): number {
	let c = value
	if (from === 'f') c = (value - 32) * 5 / 9
	if (from === 'k') c = value - 273.15
	let out = c
	if (to === 'f') out = c * 9 / 5 + 32
	if (to === 'k') out = c + 273.15
	return Math.round(out * 100) / 100
}

export function evaluate(expression: string): number {
	let pos = 0
	const input = expression.replace(/\s+/g, '')
	function parseExpression(): number {
		let value = parseTerm()
		while (input[pos] === '+' || input[pos] === '-') {
			const op = input[pos++]
			const rhs = parseTerm()
			value = op === '+' ? value + rhs : value - rhs
		}
		return value
	}
	function parseTerm(): number {
		let value = parseFactor()
		while (input[pos] === '*' || input[pos] === '/' || input[pos] === '%') {
			const op = input[pos++]
			const rhs = parseFactor()
			if (op === '*') value *= rhs
			else if (op === '/') value /= rhs
			else value %= rhs
		}
		return value
	}
	function parseFactor(): number {
		if (input[pos] === '+') { pos++; return parseFactor() }
		if (input[pos] === '-') { pos++; return -parseFactor() }
		if (input[pos] === '(') {
			pos++
			const value = parseExpression()
			if (input[pos] !== ')') throw new Error('missing )')
			pos++
			return value
		}
		const start = pos
		while (pos < input.length && /[0-9.]/.test(input[pos])) pos++
		if (start === pos) throw new Error('number expected')
		let value = Number(input.slice(start, pos))
		if (input[pos] === '^') {
			pos++
			value = Math.pow(value, parseFactor())
		}
		return value
	}
	const result = parseExpression()
	if (pos !== input.length || !Number.isFinite(result)) throw new Error('bad expression')
	return result
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export async function resolvePeople(names: string[]): Promise<Array<{ email: string; name: string }>> {
	const out: Array<{ email: string; name: string }> = []
	const seen = new Set<string>()
	for (const name of names) {
		if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) {
			if (!seen.has(name)) out.push({ email: name, name })
			seen.add(name)
			continue
		}
		const people = await autocomplete(name, 5)
		const match = people.find((p) => p.email) ?? null
		if (match?.email && !seen.has(match.email)) {
			seen.add(match.email)
			out.push({ email: match.email, name: match.label })
		}
	}
	return out
}

async function roomForPerson(name: string): Promise<TalkRoom | null> {
	const rooms = await talkRooms()
	const direct = rooms.find((r) => (r.displayName || r.name || '').toLowerCase().includes(name.toLowerCase()))
	if (direct) return direct
	return null
}

/** Resolves an AI or parser command descriptor to a runnable item. */
export async function itemFromAction(id: string, args: Record<string, string>, boot: BootInfo, ctx: AppContext): Promise<Item | null> {
	const catalog = [...catalogItems(boot), ...appItems(boot), ...settingsItems(boot)]
	const command = catalog.find((item) => item.id === id)
	if (!command) return null
	if (command.build) return command.build(args)
	return { ...command, args: { ...(command.args ?? {}), ...args } }
}

/**
 * Every command a macro step may reference: the built-in catalog, apps,
 * settings, context actions, plus caller-supplied extras (commands registered
 * by other apps and PHP commands, which only exist inside the palette).
 * Admin commands are part of the pool so validation can name and refuse them.
 */
export function commandPool(boot: BootInfo, ctx: AppContext, extras: Item[] = []): Item[] {
	const seen = new Set<string>()
	const out: Item[] = []
	for (const item of [...catalogItems(boot), ...appItems(boot), ...settingsItems(boot), ...contextItems(boot, ctx), ...extras]) {
		if (seen.has(item.id)) continue
		seen.add(item.id)
		out.push(item)
	}
	return out
}

/** `{id, title}` for every pool command — used by the macro editor's picker. */
export function knownCommandEntries(boot: BootInfo, ctx: AppContext, extras: Item[] = []): Array<{ id: string; title: string }> {
	return commandPool(boot, ctx, extras).map((item) => ({ id: item.id, title: item.title }))
}

/**
 * Resolves one macro step to the item the palette would run, applying the
 * step's arguments through the command's own `build()` when it has one —
 * i.e. exactly the existing execution path, no reimplementation.
 */
export async function resolveStepItem(
	commandId: string,
	args: Record<string, string>,
	boot: BootInfo,
	ctx: AppContext,
	extras: Item[] = [],
): Promise<Item | null> {
	const command = commandPool(boot, ctx, extras).find((item) => item.id === commandId)
	if (!command) return null
	if (command.build) return command.build(args)
	return { ...command, args: { ...(command.args ?? {}), ...args } }
}

export function localMatches(term: string, boot: BootInfo, ctx: AppContext): Item[] {
	const q = term.trim()
	const commandsOnly = q.startsWith('>')
	const query = commandsOnly ? q.slice(1).trim() : q
	const items = [...catalogItems(boot), ...appItems(boot), ...settingsItems(boot), ...contextItems(boot, ctx)]
	const scored = items
		.map((item) => {
			const haystack = [item.title, item.subtitle, ...(item.keywords ?? [])].join(' ')
			const score = fuzzyScore(query, item.title) * 1.4 + fuzzyScore(query, haystack)
			return { item, score: score + (item.weight ?? 0) * 0.1 }
		})
		.filter((row) => row.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 12)
		.map((row) => ({ ...row.item, title: row.item.title }))
	return scored
}

export function highlightTitle(item: Item, query: string): string {
	return highlight(item.title, query)
}

export async function phpCommandItems(): Promise<Item[]> {
	const commands = await phpCommandItemsRaw()
	return commands.map((command) => {
		const id = String(command.id)
		const endpoint = typeof command.endpoint === 'string' ? command.endpoint : ''
		const method = typeof command.method === 'string' ? command.method : 'POST'
		return {
			id: 'php:' + id,
			group: 'app',
			title: String(command.title),
			subtitle: typeof command.description === 'string' ? command.description : 'Registered by an app',
			icon: typeof command.icon === 'string' ? command.icon : '🧩',
			keywords: Array.isArray(command.keywords) ? command.keywords.map(String) : [],
			confirm: true,
			source: 'php',
			preview: [
				{ label: 'Command', value: String(command.title), tone: 'strong' },
				{ label: 'Provided by', value: String(command.appId ?? 'app') },
				...(endpoint ? [{ label: 'Endpoint', value: method + ' ' + endpoint }] : []),
			],
			run: async () => {
				if (!endpoint) return { message: 'This command has no endpoint' }
				const { default: axios } = await import('@nextcloud/axios')
				await axios.request({ url: endpoint, method: method as 'GET' | 'POST' | 'PUT' | 'DELETE', headers: { 'OCS-APIRequest': 'true' } })
				return { message: String(command.successMessage ?? 'Command executed') }
			},
		}
	})
}

async function phpCommandItemsRaw(): Promise<Array<Record<string, unknown>>> {
	const { phpCommands } = await import('./api')
	return phpCommands()
}
