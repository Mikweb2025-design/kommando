/*
 * Kommando – demo commands
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Four realistic integrations built with the public JS API only.
 * Drop this file in another app (or paste it in the browser console) and
 * the commands appear in the palette on the next open. Each one uses `href`
 * so nothing server-side is required; swap `href` for `endpoint` or `run`
 * when the target app exposes a real API.
 */
(function () {
	'use strict'

	const api = window.OCA && window.OCA.Kommando
	if (!api || typeof api.registerCommand !== 'function') {
		return
	}

	const url = (path) => (window.OC && OC.generateUrl ? OC.generateUrl(path) : path)

	api.registerCommand({
		id: 'companybrain.open',
		title: 'Company Brain: apri il dossier',
		description: 'Cerca una società e apri il suo dossier',
		icon: '🧠',
		group: 'app',
		keywords: ['company brain', 'azienda', 'società', 'dossier', 'brain'],
		params: [
			{ key: 'company', label: 'Società', type: 'text', placeholder: 'Mikweb' },
		],
		run: async (args) => {
			const name = (args.company || '').trim()
			if (!name) {
				throw new Error('Scrivi il nome della società')
			}
			window.location.href = url('/apps/companybrain/#/search?q=' + encodeURIComponent(name))
			return { message: 'Dossier di ' + name }
		},
	})

	api.registerCommand({
		id: 'paperflow.pending',
		title: 'Paperflow: documento in attesa',
		description: 'Apri un documento che aspetta una decisione',
		icon: '📄',
		group: 'app',
		keywords: ['paperflow', 'documento', 'firma', 'attesa', 'inbox'],
		params: [
			{ key: 'doc', label: 'Documento', type: 'text', placeholder: 'Offerta Bianchi' },
		],
		run: async (args) => {
			const doc = (args.doc || '').trim()
			window.location.href = url(
				'/apps/paperflow/#/inbox' + (doc ? '?q=' + encodeURIComponent(doc) : ''),
			)
			return { message: doc ? 'Apro ' + doc : 'Apro la inbox di Paperflow' }
		},
	})

	api.registerCommand({
		id: 'recall.search',
		title: 'Recall: cerca un ricordo',
		description: 'Cerca nella memoria condivisa',
		icon: '🪢',
		group: 'app',
		keywords: ['recall', 'memoria', 'ricordo', 'search', 'nota'],
		params: [
			{ key: 'q', label: 'Cerca', type: 'text', placeholder: 'offerta Bianchi' },
		],
		run: async (args) => {
			const q = (args.q || '').trim()
			window.location.href = url('/apps/recall/#/search?q=' + encodeURIComponent(q))
			return { message: q ? 'Cerco “' + q + '”' : 'Apro Recall' }
		},
	})

	api.registerCommand({
		id: 'rewind.timeline',
		title: 'Rewind: vai a una data',
		description: 'Apri la timeline su un giorno preciso',
		icon: '⏪',
		group: 'app',
		keywords: ['rewind', 'timeline', 'data', 'giorno', 'cronologia'],
		params: [
			{ key: 'day', label: 'Data', type: 'text', placeholder: '2026-03-10' },
		],
		run: async (args) => {
			const day = (args.day || '').trim()
			window.location.href = url(
				'/apps/rewind/#/timeline' + (day ? '?date=' + encodeURIComponent(day) : ''),
			)
			return { message: day ? 'Timeline del ' + day : 'Apro la timeline' }
		},
	})
})()
