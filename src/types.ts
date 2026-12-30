export type Group =
	| 'macro'
	| 'action'
	| 'file'
	| 'person'
	| 'talk'
	| 'event'
	| 'card'
	| 'note'
	| 'task'
	| 'app'
	| 'setting'
	| 'ai'

export interface ParamSpec {
	key: string
	label: string
	type: 'text' | 'person' | 'file' | 'choice'
	required?: boolean
	placeholder?: string
	choices?: Array<{ label: string; value: string }>
	/** Dynamic choices, can depend on the arguments collected so far. */
	load?: (args: Record<string, string>) => Promise<Array<{ label: string; value: string }>>
}

export interface PreviewLine {
	label?: string
	value: string
	tone?: 'muted' | 'strong' | 'danger'
}

export interface ActionResult {
	message: string
	undo?: () => Promise<void>
	href?: string
}

export interface Item {
	id: string
	group: Group
	title: string
	subtitle?: string
	icon?: string
	badge?: string
	keywords?: string[]
	/** Long lines shown in the preview pane. */
	preview?: PreviewLine[] | (() => Promise<PreviewLine[]>)
	/** Runs the item. Only called after the user confirms, when confirm is true. */
	run?: (args: Record<string, string>) => Promise<ActionResult | void>
	href?: string
	newTab?: boolean
	confirm?: boolean
	confirmLabel?: string
	params?: ParamSpec[]
	/** Factory used by step-by-step commands to build the final runnable item. */
	build?: (args: Record<string, string>) => Item | Promise<Item>
	/** Alternative action for ⌘Enter (e.g. open in new tab). */
	alt?: () => Promise<ActionResult | void>
	source?: 'local' | 'api' | 'php' | 'app' | 'ai'
	appId?: string
	/** Higher is better. */
	weight?: number
	/** Pre-filled arguments (from natural language or AI). */
	args?: Record<string, string>
	/** Enter opens Orbit for this person. */
	orbit?: OrbitPerson
}

/** An account (uid) or a contact with an email address. */
export interface OrbitPerson {
	uid?: string
	label: string
	email?: string
	phone?: string
	href?: string
}

export type OrbitAction = 'message' | 'call' | 'mail' | 'share' | 'schedule' | 'note'

export interface OrbitContext {
	person: OrbitPerson
	/** Token of the one-to-one conversation, empty when there is none yet. */
	token: string
	title?: string
	body?: string
	/** What the note will contain, without the link markup. */
	preview?: PreviewLine[]
}

/** What the palette lends to the Orbit bundle. */
export interface OrbitHost {
	person: OrbitPerson
	boot: BootInfo
	mount: HTMLElement
	input: HTMLInputElement
	locale: string
	t: (text: string, vars?: Record<string, string | number>) => string
	icon: (name: string) => string
	url: (path: string) => string
	ocs: <T>(path: string, params?: Record<string, unknown>) => Promise<T>
	api: <T>(path: string, params?: Record<string, unknown>) => Promise<T>
	get: <T>(path: string) => Promise<T>
	act: (action: OrbitAction, context: OrbitContext) => void
	navigate: (href: string) => void
	leave: () => void
}

export interface OrbitView {
	/** True when Orbit used the key. */
	key: (event: KeyboardEvent) => boolean
	filter: (query: string) => void
	refresh: () => void
	destroy: () => void
}

/** What the palette lends to the Unpack bundle. */
export interface UnpackHost {
	mount: HTMLElement
	text: string
	boot: BootInfo
	locale: string
	t: (text: string, vars?: Record<string, string | number>) => string
	icon: (name: string) => string
	url: (path: string) => string
	api: <T>(path: string, params?: Record<string, unknown>) => Promise<T>
	people: (term: string) => Promise<Array<{ id: string; label: string; email?: string }>>
	/** The calendar and task list new entries go to. */
	targets: (needTasks: boolean) => Promise<{ events: { url: string; uri: string } | null; tasks: { url: string; uri: string } | null }>
	/** Keeps the original: a note, or a Markdown file without the Notes app. */
	saveNote: (title: string, content: string) => Promise<{ href: string; undo: () => Promise<void> }>
	/** Keeps the pasted text while the page lives, so leaving does not lose it. */
	keep: (text: string) => void
	leave: () => void
	close: () => void
}

export interface UnpackView {
	focus: () => void
	destroy: () => void
}

export interface TidyHost {
	mount: HTMLElement
	/** Folder to open at once, "" to let the person choose. */
	folder: string
	uid: string
	locale: string
	t: (text: string, vars?: Record<string, string | number>) => string
	icon: (name: string) => string
	url: (path: string) => string
	/** WebDAV inside the person's own files; throws "HTTP <status>". */
	dav: (method: string, path: string, body?: string, headers?: Record<string, string>) => Promise<Response>
	davUrl: (path: string) => string
	leave: () => void
	close: () => void
}

export interface FitHost {
	mount: HTMLElement
	uid: string
	email: string
	tasksApp: boolean
	locale: string
	t: (text: string, vars?: Record<string, string | number>) => string
	icon: (name: string) => string
	url: (path: string) => string
	/** DAV below remote.php/dav, with the person's own permissions; throws "HTTP <status>". */
	dav: (method: string, path: string, body?: string, headers?: Record<string, string>) => Promise<Response>
	leave: () => void
}

export interface FitView {
	focus: () => void
	escape: () => void
	destroy: () => void
}

export interface DoorsHost {
	mount: HTMLElement
	/** Prefilled "who can see" filter. */
	filter: string
	locale: string
	t: (text: string, vars?: Record<string, string | number>) => string
	icon: (name: string) => string
	url: (path: string) => string
	/** The OCS API with the person's own permissions; rejects on an error answer. */
	ocs: (path: string, method?: 'GET' | 'PUT' | 'DELETE', data?: Record<string, unknown>) => Promise<unknown>
	leave: () => void
}

export interface DoorsView {
	focus: () => void
	escape: () => void
	destroy: () => void
}

export interface TidyView {
	focus: () => void
	/** Escape pressed while the focus was outside the card. */
	escape: () => void
	destroy: () => void
}

/** One step of a personal macro: an existing palette command id plus optional arguments. */
export interface MacroStep {
	command: string
	args?: Record<string, string>
}

/** A personal macro: typing its name runs its steps in order. */
export interface Macro {
	name: string
	steps: MacroStep[]
	/** Macros without this field are enabled. Bundled examples ship disabled. */
	enabled?: boolean
	/** True for the shipped examples until the user enables/adopts them. */
	example?: boolean
}

export interface BootInfo {
	user: {
		uid: string
		displayName: string
		email: string | null
		isAdmin: boolean
		groups: string[]
		locale: string
		timezone: string
	}
	apps: Record<string, boolean>
	calendars: string[]
	settings: {
		personal: {
			shortcut: string
			shortcutAlt: string
			ai: boolean
			syncFrecency: boolean
			/** Personal macros stored server-side (older servers omit this field). */
			macros?: Macro[]
		}
		ai: boolean
		adminCommands: boolean
	}
}

export interface AppContext {
	app: string
	file?: string
	folder?: string
	talkToken?: string
	deckBoard?: string
	eventTitle?: string
}
