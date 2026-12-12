<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use OCA\Kommando\AppInfo\Application;
use OCP\IConfig;

/** App and user preferences. No database table is needed. */
class Prefs {
	public const DEFAULTS = [
		'ai_enabled' => '1',
		'admin_commands' => '1',
		'disabled_groups' => '',
	];

	public function __construct(private IConfig $config) {
	}

	public function app(string $key): string {
		return $this->config->getAppValue(Application::APP_ID, $key, self::DEFAULTS[$key] ?? '');
	}

	public function setApp(string $key, string $value): void {
		$this->config->setAppValue(Application::APP_ID, $key, $value);
	}

	/** @return array{shortcut:string,shortcutAlt:string,ai:bool,syncFrecency:bool} */
	public function personal(string $uid): array {
		$default = [
			'shortcut' => 'ctrl+k',
			'shortcutAlt' => 'ctrl+shift+k',
			'ai' => true,
			'syncFrecency' => false,
		];
		$raw = $this->config->getUserValue($uid, Application::APP_ID, 'prefs', '');
		if ($raw === '') {
			return $default;
		}
		$decoded = json_decode($raw, true);
		if (!is_array($decoded)) {
			return $default;
		}
		return [
			'shortcut' => is_string($decoded['shortcut'] ?? null) ? $decoded['shortcut'] : $default['shortcut'],
			'shortcutAlt' => is_string($decoded['shortcutAlt'] ?? null) ? $decoded['shortcutAlt'] : $default['shortcutAlt'],
			'ai' => (bool)($decoded['ai'] ?? true),
			'syncFrecency' => (bool)($decoded['syncFrecency'] ?? false),
		];
	}

	/** @param array<string,mixed> $prefs */
	public function savePersonal(string $uid, array $prefs): array {
		$current = $this->personal($uid);
		$shortcut = is_string($prefs['shortcut'] ?? null) ? strtolower(trim($prefs['shortcut'])) : $current['shortcut'];
		$alt = is_string($prefs['shortcutAlt'] ?? null) ? strtolower(trim($prefs['shortcutAlt'])) : $current['shortcutAlt'];
		if (!preg_match('/^(ctrl|alt|shift|meta)(\+(ctrl|alt|shift|meta))*\+[a-z0-9]$/', $shortcut)) {
			$shortcut = 'ctrl+k';
		}
		if (!preg_match('/^(ctrl|alt|shift|meta)(\+(ctrl|alt|shift|meta))*\+[a-z0-9]$/', $alt)) {
			$alt = 'ctrl+shift+k';
		}
		$next = [
			'shortcut' => $shortcut,
			'shortcutAlt' => $alt,
			'ai' => (bool)($prefs['ai'] ?? $current['ai']),
			'syncFrecency' => (bool)($prefs['syncFrecency'] ?? $current['syncFrecency']),
		];
		$this->config->setUserValue($uid, Application::APP_ID, 'prefs', json_encode($next));
		return $next;
	}

	public function aiAllowed(string $uid, array $groups): bool {
		if ($this->app('ai_enabled') !== '1') {
			return false;
		}
		$disabled = array_filter(array_map('trim', explode(',', $this->app('disabled_groups'))));
		foreach ($groups as $group) {
			if (in_array($group, $disabled, true)) {
				return false;
			}
		}
		return $this->personal($uid)['ai'];
	}

	public function adminCommandsAllowed(array $groups): bool {
		if ($this->app('admin_commands') !== '1') {
			return false;
		}
		$disabled = array_filter(array_map('trim', explode(',', $this->app('disabled_groups'))));
		foreach ($groups as $group) {
			if (in_array($group, $disabled, true)) {
				return false;
			}
		}
		return true;
	}
}
