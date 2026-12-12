<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Event;

use OCP\EventDispatcher\Event;

/**
 * Fired when Kommando asks for the commands provided by other apps.
 * Apps can add deterministic commands and their descriptors:
 *
 *     $event->addCommand([
 *         'id' => 'paperflow.scan',
 *         'title' => 'Paperflow: scan inbox',
 *         'keywords' => ['scan', 'paperflow'],
 *         'icon' => '📄',
 *         'endpoint' => '/apps/paperflow/api/scan',
 *         'method' => 'POST',
 *     ]);
 */
class RegisterCommandsEvent extends Event {
	/** @var list<array<string,mixed>> */
	private array $commands = [];

	/** @param array<string,mixed> $command */
	public function addCommand(array $command): void {
		if (!isset($command['id'], $command['title'])) {
			return;
		}
		$this->commands[] = $command;
	}

	/** @return list<array<string,mixed>> */
	public function getCommands(): array {
		return $this->commands;
	}
}
