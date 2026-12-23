<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use DateTimeInterface;

/**
 * Decides which calendar entries really connect two people. Pure functions on the
 * rows returned by OCP\Calendar\IManager::searchForPrincipal(), no Nextcloud calls,
 * so they can be checked with tests/orbit_rules_test.php.
 */
final class OrbitRules {
	/** First value of a search result property, which is either [value, params] or a list of those. */
	public static function value(array $object, string $name): mixed {
		$property = $object[$name] ?? null;
		if (!is_array($property)) {
			return null;
		}
		$first = $property[0] ?? null;
		return is_array($first) ? ($first[0] ?? null) : $first;
	}

	public static function text(array $object, string $name): string {
		$value = self::value($object, $name);
		return is_scalar($value) ? trim((string)$value) : '';
	}

	/**
	 * Everybody named on an event, as lower-case address => PARTSTAT ('' for the organizer).
	 *
	 * @return array<string,string>
	 */
	public static function participants(array $object): array {
		$out = [];
		foreach (['ORGANIZER', 'ATTENDEE'] as $name) {
			$list = $object[$name] ?? [];
			if (!is_array($list) || $list === []) {
				continue;
			}
			// ORGANIZER exists once ([value, params]), ATTENDEE is a list of those.
			$list = is_array($list[0] ?? null) ? $list : [$list];
			foreach ($list as $entry) {
				$address = is_array($entry) && is_scalar($entry[0] ?? null) ? self::address((string)$entry[0]) : '';
				if ($address === '') {
					continue;
				}
				$params = $entry[1] ?? [];
				$partstat = is_array($params) && isset($params['PARTSTAT']) ? strtoupper((string)$params['PARTSTAT']) : '';
				$out[$address] = $partstat !== '' ? $partstat : ($out[$address] ?? '');
			}
		}
		return $out;
	}

	public static function address(string $value): string {
		return strtolower(trim((string)preg_replace('/^mailto:/i', '', trim($value))));
	}

	/**
	 * True when the event is a meeting of the caller with the person: the person is named on it with an
	 * exact address, nobody of the two declined, it is not cancelled, and the caller takes part (named on
	 * it, or it sits in a calendar of their own).
	 *
	 * @param list<string> $theirs
	 * @param list<string> $mine
	 */
	public static function isShared(array $object, array $theirs, array $mine, bool $foreignCalendar): bool {
		if (strtoupper(self::text($object, 'STATUS')) === 'CANCELLED') {
			return false;
		}
		$participants = self::participants($object);
		$them = array_intersect_key($participants, array_flip(array_map([self::class, 'address'], $theirs)));
		$me = array_intersect_key($participants, array_flip(array_map([self::class, 'address'], $mine)));
		if ($them === [] || in_array('DECLINED', $them, true) || in_array('DECLINED', $me, true)) {
			return false;
		}
		return $me !== [] || !$foreignCalendar;
	}

	/**
	 * Next (or running) and last shared event.
	 *
	 * @param list<array{start:int,end:int}&array<string,mixed>> $events
	 * @return array{next:?array<string,mixed>,last:?array<string,mixed>}
	 */
	public static function nextAndLast(array $events, int $now): array {
		$next = null;
		$last = null;
		foreach ($events as $event) {
			if ($event['end'] > $now) {
				if ($next === null || $event['start'] < $next['start']) {
					$next = $event;
				}
			} elseif ($last === null || $event['end'] > $last['end']) {
				$last = $event;
			}
		}
		return ['next' => $next, 'last' => $last];
	}

	/** Whether an entry takes up time: not cancelled and not marked as free. */
	public static function busy(array $object): bool {
		return strtoupper(self::text($object, 'STATUS')) !== 'CANCELLED'
			&& strtoupper(self::text($object, 'TRANSP')) !== 'TRANSPARENT';
	}

	/** The object of one search result as plain data, or null when it has no usable start. */
	public static function event(array $object, int $defaultMinutes = 60): ?array {
		$start = self::value($object, 'DTSTART');
		if (!$start instanceof DateTimeInterface) {
			return null;
		}
		$params = $object['DTSTART'][1] ?? [];
		$allDay = is_array($params) && isset($params['VALUE']) && strtoupper((string)$params['VALUE']) === 'DATE';
		$end = self::value($object, 'DTEND');
		$from = $start->getTimestamp();
		if ($end instanceof DateTimeInterface) {
			$to = $end->getTimestamp();
		} else {
			$to = $from + ($allDay ? 86400 : self::durationSeconds(self::text($object, 'DURATION'), $defaultMinutes * 60));
		}
		return [
			'title' => self::text($object, 'SUMMARY'),
			'location' => self::text($object, 'LOCATION'),
			'start' => $from,
			'end' => max($from, $to),
			'allDay' => $allDay,
			'day' => $allDay ? $start->format('Y-m-d') : null,
		];
	}

	private static function durationSeconds(string $value, int $fallback): int {
		if ($value === '') {
			return $fallback;
		}
		try {
			$zero = new \DateTimeImmutable('@0');
			return max(0, $zero->add(new \DateInterval(ltrim($value, '+')))->getTimestamp());
		} catch (\Throwable) {
			return $fallback;
		}
	}

	/** True when the full name (or an address) appears as whole words. A first name alone is never enough. */
	public static function mentions(string $text, string $name): bool {
		$name = trim($name);
		if ($name === '' || !preg_match('/\S\s+\S|@/u', $name)) {
			return false;
		}
		$pattern = '/(?<![\p{L}\p{N}])' . preg_replace('/\s+/u', '\s+', preg_quote($name, '/')) . '(?![\p{L}\p{N}])/iu';
		return preg_match($pattern, $text) === 1;
	}
}
