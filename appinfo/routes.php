<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

return [
	'routes' => [
		['name' => 'api#contextBoot', 'url' => '/api/context-boot', 'verb' => 'GET'],
		['name' => 'api#events', 'url' => '/api/events', 'verb' => 'GET'],
		['name' => 'api#unpackDays', 'url' => '/api/unpack/days', 'verb' => 'GET'],
		['name' => 'api#createEvent', 'url' => '/api/calendar/event', 'verb' => 'POST'],
		['name' => 'api#freeBusy', 'url' => '/api/calendar/freebusy', 'verb' => 'POST'],
		['name' => 'api#aiParse', 'url' => '/api/ai/parse', 'verb' => 'POST'],
		['name' => 'api#commands', 'url' => '/api/commands', 'verb' => 'GET'],
		['name' => 'api#health', 'url' => '/api/health', 'verb' => 'GET'],
		['name' => 'orbit#agenda', 'url' => '/api/orbit/agenda', 'verb' => 'GET'],
		['name' => 'orbit#files', 'url' => '/api/orbit/files', 'verb' => 'GET'],
		['name' => 'api#savePersonal', 'url' => '/api/settings/personal', 'verb' => 'POST'],
		['name' => 'api#getAdmin', 'url' => '/api/settings/admin', 'verb' => 'GET'],
		['name' => 'api#saveAdmin', 'url' => '/api/settings/admin', 'verb' => 'POST'],
	],
];
