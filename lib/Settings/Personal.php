<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Settings;

use OCA\Kommando\AppInfo\Application;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\Settings\ISettings;
use OCP\Util;

class Personal implements ISettings {
	public function getForm(): TemplateResponse {
		Util::addScript(Application::APP_ID, 'kommando-settings');
		Util::addStyle(Application::APP_ID, 'kommando');
		return new TemplateResponse(Application::APP_ID, 'personal', [], '');
	}

	public function getSection(): string {
		return Application::APP_ID;
	}

	public function getPriority(): int {
		return 10;
	}
}
