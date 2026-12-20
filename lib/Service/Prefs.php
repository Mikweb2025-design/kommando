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

	public const MAX_MACROS = 50;
	public const MAX_STEPS = 20;

	/**
	 * Same rules as src/macros.ts sanitizeMacros(): invalid, duplicate, nested or admin-step macros are dropped,
	 * so the server never stores something the palette would refuse to run.
	 *
	 * @param mixed $input
	 * @return list<array{name:string,steps:list<array{command:string,args?:array<string,string>}>,enabled:bool,example?:bool}>
	 */
	public static function sanitizeMacros($input): array {
		if (!is_array($input)) {
			return [];
		}
		$out = [];
		$seen = [];
		foreach (array_slice(array_values($input), 0, self::MAX_MACROS) as $raw) {
			if (!is_array($raw) || !is_string($raw['name'] ?? null)) {
				continue;
			}
			$name = trim($raw['name']);
			$alias = preg_replace('/\s+/', ' ', strtolower($name));
			if (!is_string($alias) || strlen($alias) < 2 || strlen($alias) > 32 || !preg_match('/^[a-z0-9][a-z0-9 _.-]*$/', $alias) || isset($seen[$alias])) {
				continue;
			}
			$stepsIn = $raw['steps'] ?? null;
			if (!is_array($stepsIn) || $stepsIn === [] || count($stepsIn) > self::MAX_STEPS) {
				continue;
			}
			$steps = [];
			$bad = false;
			foreach ($stepsIn as $step) {
				$command = is_array($step) && is_string($step['command'] ?? null) ? trim($step['command']) : '';
				if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9:._\/-]{0,160}$/', $command) || str_starts_with($command, 'admin:') || str_starts_with($command, 'macro:') || $command === 'action:macros') {
					$bad = true;
					break;
				}
				$args = [];
				if (is_array($step['args'] ?? null)) {
					foreach (array_slice($step['args'], 0, 10, true) as $key => $value) {
						if (is_string($key) && preg_match('/^[A-Za-z0-9_.-]{1,40}$/', $key) && (is_string($value) || is_numeric($value))) {
							$args[$key] = substr((string)$value, 0, 500);
						}
					}
				}
				$steps[] = $args === [] ? ['command' => $command] : ['command' => $command, 'args' => $args];
			}
			if ($bad || $steps === []) {
				continue;
			}
			$seen[$alias] = true;
			$macro = ['name' => $name, 'steps' => $steps, 'enabled' => ($raw['enabled'] ?? true) !== false];
			if (($raw['example'] ?? false) === true) {
				$macro['example'] = true;
			}
			$out[] = $macro;
		}
		return $out;
	}

	/** @return array{shortcut:string,shortcutAlt:string,ai:bool,syncFrecency:bool,macros:list<array<string,mixed>>} */
	public function personal(string $uid): array {
		$default = [
			'shortcut' => 'ctrl+k',
			'shortcutAlt' => 'ctrl+shift+k',
			'ai' => true,
			'syncFrecency' => false,
			'macros' => [],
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
			'macros' => self::sanitizeMacros($decoded['macros'] ?? []),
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
			'macros' => array_key_exists('macros', $prefs) ? self::sanitizeMacros($prefs['macros']) : $current['macros'],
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
