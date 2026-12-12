<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Listener;

use OCA\Kommando\AppInfo\Application;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\AppFramework\Http\PublicTemplateResponse;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IUserSession;
use OCP\Util;

/**
 * Injects the tiny boot script into every logged-in page. The palette itself is
 * loaded lazily on first use, so the cost on a normal page is a few hundred bytes
 * of JavaScript plus one small stylesheet.
 *
 * @template-implements IEventListener<Event>
 */
class BeforeTemplateRenderedListener implements IEventListener {
	public function __construct(private IUserSession $userSession) {
	}

	public function handle(Event $event): void {
		if (!$event instanceof BeforeTemplateRenderedEvent) {
			return;
		}
		if (!$this->userSession->isLoggedIn()) {
			return;
		}
		$response = $event->getResponse();
		if ($response instanceof PublicTemplateResponse) {
			return;
		}

		Util::addStyle(Application::APP_ID, 'kommando');
		Util::addTranslations(Application::APP_ID);
		Util::addScript(Application::APP_ID, 'kommando-boot');
	}
}
