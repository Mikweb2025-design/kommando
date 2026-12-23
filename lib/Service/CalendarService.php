<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use DateTimeImmutable;
use DateTimeZone;
use OCP\Calendar\IAvailabilityResult;
use OCP\Calendar\ICreateFromString;
use OCP\Calendar\IManager;
use OCP\Constants;
use OCP\IConfig;
use OCP\IUserSession;
use Throwable;

/** Thin helpers around the official calendar API. */
class CalendarService {
	public function __construct(private IManager $manager, private IUserSession $session, private IConfig $config) {
	}

	private function user(): \OCP\IUser {
		$user = $this->session->getUser();
		if ($user === null) {
			throw new \RuntimeException('Not logged in');
		}
		return $user;
	}

	/** @return list<array<string,mixed>> */
	public function upcoming(int $days = 14, int $limit = 40): array {
		$start = new DateTimeImmutable('now');
		$end = $start->modify('+' . max(1, min(90, $days)) . ' days');
		$query = $this->manager->newQuery('principals/users/' . $this->user()->getUID());
		$query->addType('VEVENT');
		$query->setTimerangeStart($start);
		$query->setTimerangeEnd($end);
		$query->setLimit($limit);
		$out = [];
		try {
			$results = $this->manager->searchForPrincipal($query);
		} catch (Throwable) {
			return [];
		}
		foreach ($results as $row) {
			// The calendar API already expands recurring events inside the time range.
			foreach ($row['objects'] ?? [] as $object) {
				$ev = is_array($object) ? $this->eventToArray($object, (string)($row['calendar-key'] ?? ''), (string)($row['uri'] ?? '')) : null;
				if ($ev !== null) {
					$out[] = $ev;
				}
			}
		}
		usort($out, static fn (array $a, array $b): int => strcmp($a['start'], $b['start']));
		return array_slice($out, 0, $limit);
	}

	/**
	 * What is in the caller's calendars between two moments, for the Unpack day view.
	 *
	 * @return list<array{title:string,start:int,end:int,allDay:bool,day:?string,endDay:?string}>
	 */
	public function between(int $from, int $to, int $limit = 60): array {
		$query = $this->manager->newQuery('principals/users/' . $this->user()->getUID());
		$query->addType('VEVENT');
		$query->setTimerangeStart(new DateTimeImmutable('@' . $from));
		$query->setTimerangeEnd(new DateTimeImmutable('@' . $to));
		$query->setLimit($limit);
		$out = [];
		foreach ($this->manager->searchForPrincipal($query) as $row) {
			foreach ($row['objects'] ?? [] as $object) {
				$event = is_array($object) && OrbitRules::busy($object) ? OrbitRules::event($object) : null;
				if ($event === null) {
					continue;
				}
				$end = $event['allDay'] ? OrbitRules::value($object, 'DTEND') : null;
				$out[] = [
					'title' => $event['title'],
					'start' => $event['start'],
					'end' => $event['end'],
					'allDay' => $event['allDay'],
					'day' => $event['day'],
					'endDay' => $end instanceof \DateTimeInterface ? $end->format('Y-m-d') : null,
				];
			}
		}
		return array_slice($out, 0, $limit);
	}

	private function eventToArray(array $object, string $calendarKey, string $uri): ?array {
		$event = OrbitRules::event($object);
		if ($event === null) {
			return null;
		}
		$zone = $this->timezone();
		$iso = static fn (int $time): string => $event['allDay']
			? gmdate('Y-m-d\TH:i:s', $time)
			: (new DateTimeImmutable('@' . $time))->setTimezone($zone)->format('c');
		$attendees = [];
		foreach ($object['ATTENDEE'] ?? [] as $attendee) {
			$email = is_array($attendee) && is_scalar($attendee[0] ?? null) ? OrbitRules::address((string)$attendee[0]) : '';
			if ($email !== '') {
				$attendees[] = ['email' => $email, 'name' => (string)($attendee[1]['CN'] ?? $email)];
			}
		}
		return [
			'id' => OrbitRules::text($object, 'UID') ?: $uri,
			'uri' => $uri,
			'calendar' => $calendarKey,
			'title' => $event['title'],
			'start' => $iso($event['start']),
			'end' => $iso($event['end']),
			'allDay' => $event['allDay'],
			'location' => $event['location'],
			'description' => OrbitRules::text($object, 'DESCRIPTION'),
			'attendees' => $attendees,
		];
	}

	/** @return list<array{email:string,available:bool}> */
	public function freeBusy(DateTimeImmutable $start, DateTimeImmutable $end, array $attendees): array {
		$emails = array_values(array_filter(array_map(static fn ($a): string => trim((string)$a), $attendees)));
		/** @var IAvailabilityResult[] $results */
		$results = $this->manager->checkAvailability($start, $end, $this->user(), $emails);
		return array_map(static fn (IAvailabilityResult $r): array => [
			'email' => $r->getAttendeeEmail(),
			'available' => $r->isAvailable(),
		], $results);
	}

	public function defaultCalendar(): ?ICreateFromString {
		$calendars = $this->manager->getCalendarsForPrincipal('principals/users/' . $this->user()->getUID());
		foreach ($calendars as $cal) {
			if ($cal instanceof ICreateFromString
				&& ($cal->getPermissions() & Constants::PERMISSION_CREATE) !== 0
				&& !$cal->isDeleted()) {
				return $cal;
			}
		}
		return null;
	}

	public function create(
		string $summary,
		DateTimeImmutable $start,
		DateTimeImmutable $end,
		string $description = '',
		string $location = '',
		array $attendees = [],
		?string $calendarKey = null,
	): array {
		$calendar = null;
		if ($calendarKey !== null && $calendarKey !== '') {
			foreach ($this->manager->getCalendarsForPrincipal('principals/users/' . $this->user()->getUID()) as $cal) {
				if ($cal instanceof ICreateFromString && $cal->getKey() === $calendarKey
					&& ($cal->getPermissions() & Constants::PERMISSION_CREATE) !== 0) {
					$calendar = $cal;
					break;
				}
			}
		}
		$calendar ??= $this->defaultCalendar();
		if (!$calendar instanceof ICreateFromString) {
			throw new \RuntimeException('No writable calendar found');
		}

		$builder = $this->manager->createEventBuilder()
			->setSummary($summary)
			->setStartDate($start)
			->setEndDate($end);
		if ($description !== '') {
			$builder->setDescription($description);
		}
		if ($location !== '') {
			$builder->setLocation($location);
		}
		$email = $this->user()->getEMailAddress();
		if ($email !== null && $email !== '') {
			$builder->setOrganizer($email, $this->user()->getDisplayName());
			foreach ($attendees as $attendee) {
				$address = trim((string)($attendee['email'] ?? ''));
				if ($address === '') {
					continue;
				}
				$builder->addAttendee($address, isset($attendee['name']) ? (string)$attendee['name'] : null);
			}
		}

		$fileName = $builder->createInCalendar($calendar);
		return ['ok' => true, 'calendar' => $calendar->getKey(), 'file' => $fileName];
	}

	public function timezone(): DateTimeZone {
		$uid = $this->user()->getUID();
		$zone = (string)$this->config->getUserValue($uid, 'core', 'timezone', '');
		try {
			return new DateTimeZone($zone !== '' ? $zone : date_default_timezone_get());
		} catch (\Throwable) {
			return new DateTimeZone(date_default_timezone_get());
		}
	}

	public function parseDate(string $value): DateTimeImmutable {
		$zone = $this->timezone();
		if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
			return new DateTimeImmutable($value . ' 00:00:00', $zone);
		}
		$dt = new DateTimeImmutable($value, $zone);
		return $dt->setTimezone($zone);
	}

	/** @return list<string> */
	public function calendars(): array {
		$out = [];
		foreach ($this->manager->getCalendarsForPrincipal('principals/users/' . $this->user()->getUID()) as $cal) {
			if ($cal instanceof ICreateFromString && ($cal->getPermissions() & Constants::PERMISSION_CREATE) !== 0) {
				$out[] = $cal->getKey();
			}
		}
		return $out;
	}
}
