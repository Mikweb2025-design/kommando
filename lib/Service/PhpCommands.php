<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use OCA\Kommando\Event\RegisterCommandsEvent;
use OCP\EventDispatcher\IEventDispatcher;

/** Collects the commands registered by other apps over PHP. */
class PhpCommands {
	public function __construct(private IEventDispatcher $dispatcher) {
	}

	/** @return list<array<string,mixed>> */
	public function all(): array {
		$event = new RegisterCommandsEvent();
		try {
			$this->dispatcher->dispatchTyped($event);
		} catch (\Throwable) {
			return [];
		}
		return $event->getCommands();
	}
}
