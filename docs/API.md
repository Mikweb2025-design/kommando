# Kommando – API

Kommando exposes two extension points: a JavaScript API for the browser and a PHP event for apps that already ship server-side commands. Both are additive: the core commands keep working and every registered command inherits the same permission model, preview and confirmation rules.

- App id: `kommando`
- Namespace: `OCA\Kommando`
- License: AGPL-3.0-or-later

---

## JavaScript API

The API is available as `window.OCA.Kommando` as soon as the boot script has run (every logged-in page). The palette itself loads lazily; registering commands does not force it to load.

```js
window.OCA.Kommando.registerCommand({
	id: 'paperflow.open',           // unique, namespaced
	title: 'Paperflow: open inbox', // shown in the list
	description: 'Documents waiting for a decision',
	icon: '📄',                     // emoji or short text
	keywords: ['paperflow', 'inbox', 'documenti'],
	group: 'app',                   // action | file | person | talk | event | card | note | task | app | setting | ai
	confirm: false,                 // true = preview + second Enter
	href: '/apps/paperflow/',       // optional: navigate instead of run()
	run: async (args) => {
		const res = await fetch(OC.generateUrl('/apps/paperflow/api/inbox'), {
			headers: { requesttoken: OC.requestToken },
		})
		if (!res.ok) throw new Error('Paperflow non raggiungibile')
		return { message: 'Paperflow aperto' }
	},
})
```

### `registerCommand(command)`

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | yes | Stable identifier, use `app.something`. |
| `title` | `string` | yes | Main line in the palette. |
| `description` | `string` | no | Secondary line. |
| `icon` | `string` | no | Emoji or one or two characters. |
| `keywords` | `string[]` | no | Extra search terms, any language. |
| `group` | `string` | no | Section header. Defaults to `app`. |
| `confirm` | `boolean` | no | Shows the preview and requires Enter twice. Use it for destructive or external actions. |
| `params` | `ParamSpec[]` | no | Step-by-step form; see below. |
| `href` | `string` | no | Navigates instead of running code. |
| `endpoint` / `method` | `string` | no | If no `run` is given, Kommando POSTs to this URL with the collected arguments and the request token. |
| `successMessage` | `string` | no | Toast shown after an endpoint call. |
| `run` | `(args) => Promise<{ message?: string } \| void>` | no | Runs after confirmation. Throw to show an error toast. |

### Parameters

```js
params: [
	{ key: 'board', label: 'Board', type: 'text', placeholder: 'Sales' },
	{
		key: 'person',
		label: 'Person',
		type: 'person',
		load: async (args) => {
			const res = await fetch(OC.generateUrl('/ocs/v2.php/core/autocomplete/get?format=json&search=' + encodeURIComponent(args.person || '')), {
				headers: { 'OCS-APIRequest': 'true', requesttoken: OC.requestToken },
			})
			const data = await res.json()
			return data.ocs.data.map((p) => ({ label: p.label, value: p.id }))
		},
	},
	{ key: 'permission', label: 'Permission', type: 'choice', choices: [{ label: 'Read', value: '1' }, { label: 'Edit', value: '31' }] },
]
```

Supported types: `text`, `person`, `file`, `choice`. `load(args)` returns `{ label, value }[]` and is called while typing. Forms are submitted with Enter; Escape goes back.

### Other methods

| Method | Description |
| --- | --- |
| `open()` | Opens the palette. |
| `close()` | Closes the palette. |
| `refresh()` | Rebuilds the local command index (useful after registering several commands). |
| `registerCommand()` | Adds a command; can be called before Kommando loads. |

Commands registered before the palette script is loaded are queued in `window.__kommandoPending` and flushed automatically. There is no ordering requirement: register from an app's main script, a webpack chunk, or a `DOMContentLoaded` handler.

### Security rules

- `run()` is always executed in the page of the signed-in user, with the user's cookies and request token. Never bypass Nextcloud permissions inside the handler.
- `confirm: true` is mandatory for destructive operations and for anything that leaves the server (mail, Talk messages, shares).
- The JS API cannot escalate: it has exactly the permissions of `OC.getCurrentUser()`.

---

## PHP event

Server-side commands are collected through `OCA\Kommando\Event\RegisterCommandsEvent`. Register a listener in your app's `Application::boot()`:

```php
use OCA\Kommando\Event\RegisterCommandsEvent;
use OCP\EventDispatcher\IEventDispatcher;

$dispatcher = $container->get(IEventDispatcher::class);
$dispatcher->addListener(RegisterCommandsEvent::class, function (RegisterCommandsEvent $event): void {
	$event->addCommand([
		'id' => 'paperflow.scan',
		'title' => 'Paperflow: scan the inbox',
		'keywords' => ['scan', 'paperflow', 'inbox'],
		'icon' => '📄',
		'endpoint' => '/apps/paperflow/api/scan',
		'method' => 'POST',
		'confirm' => true,
	]);
});
```

Accepted keys: `id` (required), `title` (required), `keywords`, `icon`, `group`, `endpoint`, `method`, `confirm`, `successMessage`. The endpoint is called by the browser with the user's session; it must therefore be a normal authenticated Nextcloud route of your app. Kommando never calls it with elevated privileges.

Commands without an `endpoint` are shown with a "not available" note: use the JS API for client-side logic.

---

## Demo commands

`docs/demo-commands.js` registers four realistic integrations. Include it from the target app (or paste it in the browser console) to see how little code is needed:

- **Company Brain** – open the dossier of a company by name.
- **Paperflow** – jump to a pending document.
- **Recall** – search memories.
- **Rewind** – open the timeline at a date.

Each demo uses `href` only, so it works without touching the other apps' APIs. Replace `href` with an `endpoint` or `run` once the integration is real.

---

## Compatibility

- Nextcloud 31–35, PHP 8.1+.
- Browser API: `window.OCA.Kommando` is stable from 0.1.0.
- The PHP event class is stable from 0.1.0; new optional keys may be added, existing keys will not change meaning.

## Personal macros

`POST /apps/kommando/api/settings/personal` accepts an optional `macros` list next to the other personal settings; `GET /api/context-boot` returns it as `settings.personal.macros`.

```json
{ "macros": [ { "name": "standup", "enabled": true,
  "steps": [ { "command": "action:status", "args": { "text": "do not disturb until 14:00" } }, { "command": "app:calendar" } ] } ] }
```

- `name`: 2–32 characters (letters, digits, space, `-`, `_`, `.`), unique ignoring case. Typing the name (exact, prefix or fuzzy) shows the macro first in the results.
- `steps`: 1–20 palette command ids with optional text arguments (up to 10, 500 characters each). Commands registered through `OCA.Kommando.registerCommand` and PHP commands can be used too.
- Rejected on save and dropped by the server: `admin:*` commands, `action:macros`, `macro:*` (no nesting), invalid ids, duplicates; at most 50 macros. Running a macro always shows a confirmation with every step first; steps run in order and the run stops at the first error. A step that needs an argument which the macro does not provide fails with a clear message.
- A field that is left out keeps the stored macros; `"macros": []` clears them.
