<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use OCP\AppFramework\Utility\ITimeFactory;
use OCP\ICache;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\Task;
use Throwable;

/**
 * Optional AI step. The model never executes anything: it only proposes a command
 * and its slots as JSON; the user still sees the preview and confirms.
 */
class AiService {
	private ICache $cache;

	public function __construct(
		private IManager $taskProcessing,
		private ICacheFactory $cacheFactory,
		private IConfig $config,
		private ITimeFactory $time,
	) {
		$this->cache = $this->cacheFactory->createDistributed('kommando-ai');
	}

	public function available(): bool {
		try {
			return in_array('core:text2text', $this->taskProcessing->getAvailableTaskTypeIds(), true);
		} catch (Throwable) {
			return false;
		}
	}

	public function rateLimited(string $uid): bool {
		$key = 'rl-' . $uid . '-' . floor($this->time->getTime() / 60);
		$count = (int)($this->cache->get($key) ?? 0);
		if ($count >= 12) {
			return true;
		}
		$this->cache->set($key, (string)($count + 1), 120);
		return false;
	}

	/**
	 * @param list<array<string,mixed>> $commands descriptors with their params
	 * @return array<string,mixed>
	 */
	public function parse(string $text, array $commands, string $locale): array {
		$schema = [];
		foreach ($commands as $command) {
			$schema[] = [
				'command' => $command['id'],
				'params' => $command['params'] ?? [],
			];
		}
		$prompt = "You are Kommando, a command palette for Nextcloud. Map the user request to exactly one command from the list.\n"
			. "Answer with a single JSON object and nothing else: {\"command\":\"<id>\",\"params\":{...},\"summary\":\"one line in the user language\"}.\n"
			. "Use ISO 8601 dates with timezone offset. Never invent command ids. If nothing fits answer {\"command\":null}.\n"
			. "Language of the user: $locale.\n"
			. "Commands: " . json_encode($schema, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n"
			. "Request: " . $text;

		try {
			$task = new Task('core:text2text', ['input' => $prompt]);
			$this->taskProcessing->scheduleTask($task);
			$id = $task->getId();
			if ($id === null) {
				return ['ok' => false, 'error' => 'no task'];
			}
			$deadline = microtime(true) + 8.0;
			do {
				usleep(250000);
				$current = $this->taskProcessing->getTask($id);
				$status = $current->getStatus();
				if ($status === Task::STATUS_SUCCESSFUL) {
					$output = $current->getOutput();
					$raw = is_array($output) ? (string)($output['output'] ?? reset($output) ?: '') : '';
					return ['ok' => true, 'raw' => $raw, 'parsed' => $this->extractJson($raw)];
				}
				if (in_array($status, [Task::STATUS_FAILED, Task::STATUS_CANCELLED], true)) {
					return ['ok' => false, 'error' => 'ai failed'];
				}
			} while (microtime(true) < $deadline);
			try {
				$this->taskProcessing->cancelTask($id);
			} catch (Throwable) {
			}
			return ['ok' => false, 'error' => 'timeout'];
		} catch (Throwable $e) {
			return ['ok' => false, 'error' => 'unavailable'];
		}
	}

	/** @return array<string,mixed>|null */
	private function extractJson(string $raw): ?array {
		$raw = trim($raw);
		$raw = preg_replace('/^```(?:json)?/i', '', $raw) ?? $raw;
		$raw = preg_replace('/```$/', '', $raw) ?? $raw;
		$start = strpos($raw, '{');
		$end = strrpos($raw, '}');
		if ($start === false || $end === false || $end <= $start) {
			return null;
		}
		$decoded = json_decode(substr($raw, $start, $end - $start + 1), true);
		return is_array($decoded) ? $decoded : null;
	}
}
