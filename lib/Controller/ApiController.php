<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Controller;

use DateTimeImmutable;
use OCA\Kommando\AppInfo\Application;
use OCA\Kommando\Service\AiService;
use OCA\Kommando\Service\CalendarService;
use OCA\Kommando\Service\PhpCommands;
use OCA\Kommando\Service\Prefs;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\App\IAppManager;
use OCP\IConfig;
use OCP\IGroupManager;
use OCP\IRequest;
use OCP\IUserSession;
use Throwable;

class ApiController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private IAppManager $appManager,
		private IConfig $config,
		private IGroupManager $groupManager,
		private Prefs $prefs,
		private CalendarService $calendar,
		private PhpCommands $phpCommands,
		private AiService $ai,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	#[NoAdminRequired]
	public function health(): JSONResponse {
		return new JSONResponse([
			'ok' => true,
			'app' => Application::APP_ID,
			'version' => $this->appManager->getAppVersion(Application::APP_ID),
			'php' => PHP_VERSION,
			'ai' => $this->ai->available(),
		]);
	}

	#[NoAdminRequired]
	public function contextBoot(): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse(['error' => 'unauthenticated'], Http::STATUS_UNAUTHORIZED);
		}
		$uid = $user->getUID();
		$apps = [];
		foreach (['files', 'files_sharing', 'dav', 'spreed', 'calendar', 'deck', 'notes', 'tasks', 'mail', 'contacts', 'user_status', 'systemtags', 'text', 'assistant', 'dashboard'] as $id) {
			try {
				$apps[$id] = $this->appManager->isEnabledForUser($id, $user);
			} catch (Throwable) {
				$apps[$id] = false;
			}
		}
		$groups = $this->groupManager->getUserGroupIds($user);
		$isAdmin = $this->groupManager->isAdmin($uid);
		return new JSONResponse([
			'user' => [
				'uid' => $uid,
				'displayName' => $user->getDisplayName(),
				'email' => $user->getEMailAddress(),
				'isAdmin' => $isAdmin,
				'groups' => array_values($groups),
				'locale' => $this->config->getUserValue($uid, 'core', 'lang', 'en'),
				'timezone' => $this->config->getUserValue($uid, 'core', 'timezone', date_default_timezone_get()),
			],
			'apps' => $apps,
			'calendars' => $this->calendar->calendars(),
			'settings' => [
				'personal' => $this->prefs->personal($uid),
				'ai' => $this->ai->available() && $this->prefs->aiAllowed($uid, $groups),
				'adminCommands' => $isAdmin && $this->prefs->adminCommandsAllowed($groups),
			],
		]);
	}

	#[NoAdminRequired]
	public function events(): JSONResponse {
		$days = (int)$this->request->getParam('days', 14);
		return new JSONResponse(['events' => $this->calendar->upcoming($days)]);
	}

	/** The caller's own events in up to 14 short time ranges, given as "from-to,from-to" (unix seconds). */
	#[NoAdminRequired]
	public function unpackDays(string $ranges = ''): JSONResponse {
		if ($this->uid() === null) {
			return new JSONResponse(['error' => 'unauthenticated'], Http::STATUS_UNAUTHORIZED);
		}
		$out = [];
		foreach (array_slice(explode(',', $ranges), 0, 14) as $range) {
			if (!preg_match('/^(\d{9,11})-(\d{9,11})$/', $range, $m) || (int)$m[2] <= (int)$m[1] || (int)$m[2] - (int)$m[1] > 2 * 86400) {
				return new JSONResponse(['error' => 'bad range'], Http::STATUS_BAD_REQUEST);
			}
			try {
				$out[] = $this->calendar->between((int)$m[1], (int)$m[2]);
			} catch (Throwable) {
				return new JSONResponse(['error' => 'calendar read failed'], Http::STATUS_INTERNAL_SERVER_ERROR);
			}
		}
		return new JSONResponse(['days' => $out]);
	}

	#[NoAdminRequired]
	public function freeBusy(): JSONResponse {
		$start = $this->calendar->parseDate((string)$this->request->getParam('start', ''));
		$end = $this->calendar->parseDate((string)$this->request->getParam('end', ''));
		$attendees = $this->request->getParam('attendees', []);
		if (!is_array($attendees)) {
			$attendees = [];
		}
		if ($end <= $start) {
			return new JSONResponse(['error' => 'bad range'], Http::STATUS_BAD_REQUEST);
		}
		return new JSONResponse(['results' => $this->calendar->freeBusy($start, $end, array_slice($attendees, 0, 20))]);
	}

	#[NoAdminRequired]
	public function createEvent(): JSONResponse {
		$summary = trim((string)$this->request->getParam('summary', ''));
		if ($summary === '' || mb_strlen($summary) > 250) {
			return new JSONResponse(['error' => 'summary required'], Http::STATUS_BAD_REQUEST);
		}
		try {
			$start = $this->calendar->parseDate((string)$this->request->getParam('start', ''));
			$end = $this->calendar->parseDate((string)$this->request->getParam('end', ''));
		} catch (Throwable) {
			return new JSONResponse(['error' => 'bad date'], Http::STATUS_BAD_REQUEST);
		}
		if ($end <= $start) {
			return new JSONResponse(['error' => 'bad range'], Http::STATUS_BAD_REQUEST);
		}
		if ($end->getTimestamp() - $start->getTimestamp() > 60 * 60 * 24 * 31) {
			return new JSONResponse(['error' => 'too long'], Http::STATUS_BAD_REQUEST);
		}
		$attendees = $this->request->getParam('attendees', []);
		if (!is_array($attendees)) {
			$attendees = [];
		}
		try {
			$result = $this->calendar->create(
				$summary,
				$start,
				$end,
				mb_substr((string)$this->request->getParam('description', ''), 0, 3000),
				mb_substr((string)$this->request->getParam('location', ''), 0, 250),
				array_slice($attendees, 0, 20),
				(string)$this->request->getParam('calendar', ''),
			);
			return new JSONResponse($result);
		} catch (Throwable $e) {
			return new JSONResponse(['error' => 'calendar write failed', 'detail' => $e->getMessage()], Http::STATUS_BAD_REQUEST);
		}
	}

	#[NoAdminRequired]
	public function commands(): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse(['commands' => []]);
		}
		$groups = $this->groupManager->getUserGroupIds($user);
		$isAdmin = $this->groupManager->isAdmin($user->getUID());
		$commands = [];
		foreach ($this->phpCommands->all() as $command) {
			if (($command['admin'] ?? false) === true && (!$isAdmin || !$this->prefs->adminCommandsAllowed($groups))) {
				continue;
			}
			$commands[] = $command;
		}
		return new JSONResponse(['commands' => $commands]);
	}

	#[NoAdminRequired]
	public function savePersonal(): JSONResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new JSONResponse(['error' => 'unauthenticated'], Http::STATUS_UNAUTHORIZED);
		}
		return new JSONResponse(['personal' => $this->prefs->savePersonal($uid, $this->request->getParams())]);
	}

	#[NoAdminRequired]
	public function getAdmin(): JSONResponse {
		$uid = $this->uid();
		if ($uid === null || !$this->groupManager->isAdmin($uid)) {
			return new JSONResponse(['error' => 'forbidden'], Http::STATUS_FORBIDDEN);
		}
		return new JSONResponse([
			'ai_enabled' => $this->prefs->app('ai_enabled'),
			'admin_commands' => $this->prefs->app('admin_commands'),
			'disabled_groups' => $this->prefs->app('disabled_groups'),
			'ai_available' => $this->ai->available(),
		]);
	}

	#[NoAdminRequired]
	public function saveAdmin(): JSONResponse {
		$uid = $this->uid();
		if ($uid === null || !$this->groupManager->isAdmin($uid)) {
			return new JSONResponse(['error' => 'forbidden'], Http::STATUS_FORBIDDEN);
		}
		$this->prefs->setApp('ai_enabled', (string)$this->request->getParam('ai_enabled') === '1' ? '1' : '0');
		$this->prefs->setApp('admin_commands', (string)$this->request->getParam('admin_commands') === '1' ? '1' : '0');
		$groups = array_filter(array_map('trim', explode(',', (string)$this->request->getParam('disabled_groups', ''))));
		$this->prefs->setApp('disabled_groups', implode(',', array_slice($groups, 0, 50)));
		return new JSONResponse(['ok' => true]);
	}

	#[NoAdminRequired]
	public function aiParse(): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse(['ok' => false, 'error' => 'unauthenticated'], Http::STATUS_UNAUTHORIZED);
		}
		$groups = $this->groupManager->getUserGroupIds($user);
		if (!$this->prefs->aiAllowed($user->getUID(), $groups)) {
			return new JSONResponse(['ok' => false, 'error' => 'disabled'], Http::STATUS_FORBIDDEN);
		}
		if (!$this->ai->available()) {
			return new JSONResponse(['ok' => false, 'error' => 'unavailable'], Http::STATUS_SERVICE_UNAVAILABLE);
		}
		if ($this->ai->rateLimited($user->getUID())) {
			return new JSONResponse(['ok' => false, 'error' => 'rate limited'], Http::STATUS_TOO_MANY_REQUESTS);
		}
		$text = trim((string)$this->request->getParam('text', ''));
		if ($text === '' || mb_strlen($text) > 500) {
			return new JSONResponse(['ok' => false, 'error' => 'bad text'], Http::STATUS_BAD_REQUEST);
		}
		$commands = $this->request->getParam('commands', []);
		if (!is_array($commands)) {
			$commands = [];
		}
		$locale = $this->config->getUserValue($user->getUID(), 'core', 'lang', 'en');
		return new JSONResponse($this->ai->parse($text, array_slice($commands, 0, 40), $locale));
	}
}
