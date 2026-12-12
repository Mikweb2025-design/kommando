<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;
use OCP\Calendar\IAvailabilityResult;
use OCP\Calendar\ICreateFromString;
use OCP\Calendar\IManager;
use OCP\Constants;
use OCP\IConfig;
use OCP\IUserSession;
use Sabre\VObject\Reader;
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
			$data = $row['calendardata'] ?? null;
			if (!is_string($data)) {
				continue;
			}
			try {
				$vcal = Reader::read($data);
				if (!isset($vcal->VEVENT)) {
					continue;
				}
				$events = [];
				try {
					$events = $vcal->expand($start, $end);
				} catch (Throwable) {
					$events = [$vcal];
				}
				foreach ($events as $obj) {
					if (!isset($obj->VEVENT)) {
						continue;
					}
					foreach ($obj->VEVENT as $vevent) {
						$ev = $this->eventToArray($vevent, (string)($row['calendar-key'] ?? ''), (string)($row['uri'] ?? ''));
						if ($ev !== null) {
							$out[] = $ev;
						}
					}
				}
			} catch (Throwable) {
				continue;
			}
		}
		usort($out, static fn (array $a, array $b): int => strcmp($a['start'], $b['start']));
		return array_slice($out, 0, $limit);
	}

	private function eventToArray($vevent, string $calendarKey, string $uri): ?array {
		try {
			$dtstart = $vevent->DTSTART;
			if ($dtstart === null) {
				return null;
			}
			$start = $dtstart->getDateTime();
			$dtend = $vevent->DTEND;
			$end = $dtend !== null ? $dtend->getDateTime() : $start->modify('+1 hour');
			$attendees = [];
			foreach ($vevent->ATTENDEE ?? [] as $attendee) {
				$email = (string)$attendee;
				if (str_starts_with($email, 'mailto:')) {
					$email = substr($email, 7);
				}
				$name = isset($attendee['CN']) ? (string)$attendee['CN'] : $email;
				if ($email !== '') {
					$attendees[] = ['email' => $email, 'name' => $name];
				}
			}
			return [
				'id' => (string)($vevent->UID ?? $uri),
				'uri' => $uri,
				'calendar' => $calendarKey,
				'title' => (string)($vevent->SUMMARY ?? ''),
				'start' => $start->format('c'),
				'end' => $end->format('c'),
				'allDay' => $dtstart->hasTime() === false,
				'location' => (string)($vevent->LOCATION ?? ''),
				'description' => (string)($vevent->DESCRIPTION ?? ''),
				'attendees' => $attendees,
			];
		} catch (Throwable) {
			return null;
		}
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
