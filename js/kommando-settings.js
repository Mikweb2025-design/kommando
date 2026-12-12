/* Kommando settings – plain JS, no build step. */
(function () {
	'use strict'

	const token = (window.OC && OC.requestToken) || ''
	const url = (p) => ((window.OC && OC.generateUrl) ? OC.generateUrl(p) : '/index.php' + p)

	async function api(method, path, body) {
		const res = await fetch(url(path), {
			method,
			headers: {
				requesttoken: token,
				'Content-Type': 'application/json',
				Accept: 'application/json',
			},
			body: body ? JSON.stringify(body) : undefined,
			credentials: 'same-origin',
		})
		if (!res.ok) throw new Error('HTTP ' + res.status)
		return res.json()
	}

	function status(el, text, error) {
		if (!el) return
		el.textContent = text
		el.className = 'kommando-settings__status' + (error ? ' is-error' : ' is-ok')
	}

	function normaliseShortcut(value) {
		if (!value) return ''
		return value
			.toLowerCase()
			.replace(/\s+/g, '')
			.replace('cmd', 'meta')
			.replace('command', 'meta')
			.replace('control', 'ctrl')
			.replace('option', 'alt')
			.replace('⌘', 'meta+')
			.replace('⌥', 'alt+')
			.replace('⇧', 'shift+')
	}

	function bindPersonal() {
		const form = document.getElementById('kommando-personal-form')
		if (!form) return
		const out = document.getElementById('kommando-personal-status')
		api('GET', '/apps/kommando/api/context-boot')
			.then((data) => {
				const p = (data.settings && data.settings.personal) || {}
				document.getElementById('kommando-shortcut').value = p.shortcut || 'ctrl+k'
				document.getElementById('kommando-shortcut-alt').value = p.shortcutAlt || 'ctrl+shift+k'
				document.getElementById('kommando-ai-personal').checked = p.ai !== false
				document.getElementById('kommando-sync').checked = !!p.syncFrecency
			})
			.catch(() => status(out, '—', true))
		form.addEventListener('submit', async (e) => {
			e.preventDefault()
			const payload = {
				shortcut: normaliseShortcut(document.getElementById('kommando-shortcut').value),
				shortcutAlt: normaliseShortcut(document.getElementById('kommando-shortcut-alt').value),
				ai: document.getElementById('kommando-ai-personal').checked ? 1 : 0,
				syncFrecency: document.getElementById('kommando-sync').checked ? 1 : 0,
			}
			try {
				const data = await api('POST', '/apps/kommando/api/settings/personal', payload)
				const prefs = data.personal || {}
				document.getElementById('kommando-shortcut').value = prefs.shortcut || 'ctrl+k'
				document.getElementById('kommando-shortcut-alt').value = prefs.shortcutAlt || 'ctrl+shift+k'
				try {
					localStorage.setItem('kommando.prefs', JSON.stringify(prefs))
				} catch (err) { /* private mode */ }
				status(out, '✓ ' + (window.t ? t('kommando', 'Saved') : 'Saved'), false)
			} catch (err) {
				status(out, '✗ ' + err.message, true)
			}
		})
	}

	function bindAdmin() {
		const form = document.getElementById('kommando-admin-form')
		if (!form) return
		const out = document.getElementById('kommando-admin-status')
		api('GET', '/apps/kommando/api/settings/admin')
			.then((data) => {
				document.getElementById('kommando-ai-enabled').checked = data.ai_enabled === '1'
				document.getElementById('kommando-admin-commands').checked = data.admin_commands === '1'
				document.getElementById('kommando-disabled-groups').value = data.disabled_groups || ''
				if (!data.ai_available) {
					status(out, 'No text-generation provider is configured in this instance yet.', true)
				}
			})
			.catch(() => status(out, '—', true))
		form.addEventListener('submit', async (e) => {
			e.preventDefault()
			try {
				await api('POST', '/apps/kommando/api/settings/admin', {
					ai_enabled: document.getElementById('kommando-ai-enabled').checked ? 1 : 0,
					admin_commands: document.getElementById('kommando-admin-commands').checked ? 1 : 0,
					disabled_groups: document.getElementById('kommando-disabled-groups').value,
				})
				status(out, '✓ ' + (window.t ? t('kommando', 'Saved') : 'Saved'), false)
			} catch (err) {
				status(out, '✗ ' + err.message, true)
			}
		})
	}

	function start() {
		bindPersonal()
		bindAdmin()
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start)
	} else {
		start()
	}
})()
