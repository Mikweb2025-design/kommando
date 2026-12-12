<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Settings;

use OCA\Kommando\AppInfo\Application;
use OCP\IL10N;
use OCP\IURLGenerator;
use OCP\Settings\IIconSection;

class Section implements IIconSection {
	public function __construct(private IURLGenerator $urls, private IL10N $l) {
	}

	public function getID(): string {
		return Application::APP_ID;
	}

	public function getName(): string {
		return 'Kommando';
	}

	public function getPriority(): int {
		return 55;
	}

	public function getIcon(): string {
		return $this->urls->imagePath(Application::APP_ID, 'kommando.svg');
	}
}
