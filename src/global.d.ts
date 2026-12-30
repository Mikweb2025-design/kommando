export interface KommandoParamSpec {
	key: string
	label: string
	type: 'text' | 'person' | 'file' | 'choice'
	required?: boolean
	placeholder?: string
	choices?: Array<{ label: string; value: string }>
}

export interface KommandoCommand {
	id: string
	title: string
	description?: string
	icon?: string
	keywords?: string[]
	group?: string
	confirm?: boolean
	params?: KommandoParamSpec[]
	endpoint?: string
	method?: string
	successMessage?: string
	run?: (args: Record<string, string>) => Promise<{ message?: string } | void>
}

export interface KommandoApi {
	open: () => void
	close: () => void
	registerCommand: (command: KommandoCommand) => void
	refresh: () => void
}

declare global {
	interface Window {
		OC?: {
			requestToken?: string
			currentUser?: string
			generateUrl?: (path: string) => string
			appswebroots?: Record<string, string>
		}
		OCA?: Record<string, unknown> & { Kommando?: KommandoApi }
		KommandoBoot?: { open: () => void; readonly ready: boolean }
		__kommandoPending?: KommandoCommand[]
		/** Set by the Orbit bundle once it is loaded. */
		/** Set by the Unpack bundle once it is loaded. */
		__kommandoUnpack?: (host: import('./types').UnpackHost) => import('./types').UnpackView
		/** Set by the Open doors bundle once it is loaded. */
		__kommandoDoors?: (host: import('./types').DoorsHost) => import('./types').DoorsView
		/** Set by the Fit bundle once it is loaded. */
		__kommandoFit?: (host: import('./types').FitHost) => import('./types').FitView
		/** Set by the Tidy bundle once it is loaded. */
		__kommandoTidy?: (host: import('./types').TidyHost) => import('./types').TidyView
		__kommandoOrbit?: (host: import('./types').OrbitHost) => import('./types').OrbitView
	}
}

export {}
