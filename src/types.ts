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
