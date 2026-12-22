<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Service;

use DateTimeImmutable;
use OCP\Accounts\IAccountManager;
use OCP\App\IAppManager;
use OCP\Calendar\ICalendarIsShared;
use OCP\Calendar\ICalendarQuery;
use OCP\Calendar\IManager as ICalendarManager;
use OCP\Files\FileInfo;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\IURLGenerator;
use OCP\IUser;
use OCP\IUserManager;
use OCP\Profile\IProfileManager;
use OCP\Share\IManager as IShareManager;
use OCP\Share\IShare;
use Throwable;

/**
 * What connects the signed-in user with one other person. Reads only what the
 * caller already has (own calendars, own shares), stores nothing.
 */
class OrbitService {
	/** Shares are read oldest first by the share API, so all pages are walked up to this many rows. */
	private const SHARE_PAGE = 500;
	private const SHARE_MAX = 5000;
	/** Newest matching shares that are resolved to real files. */
	private const RESOLVE_MAX = 80;
	private const FILES_MAX = 24;
	private const TASKS_MAX = 12;
	private const EVENT_LIMIT = 200;

	public function __construct(
		private IUserManager $users,
		private IShareManager $shares,
		private IRootFolder $root,
		private ICalendarManager $calendars,
		private IProfileManager $profiles,
		private IAccountManager $accounts,
		private IAppManager $apps,
		private IURLGenerator $url,
	) {
	}

	/** The other account, or null when it does not exist or the caller is not allowed to find it. */
	public function person(IUser $me, string $uid): ?IUser {
		$user = $uid === '' ? null : $this->users->get($uid);
		if ($user === null || !$user->isEnabled() || $user->getUID() === $me->getUID()) {
			return null;
		}
		return $this->shares->currentUserCanEnumerateTargetUser($me, $user) ? $user : null;
	}

	/**
	 * Addresses of the person that the caller may see on their profile.
	 *
	 * @return list<string>
	 */
	public function visibleEmails(IUser $me, IUser $person): array {
		try {
			if (!$this->profiles->isProfileFieldVisible(IAccountManager::PROPERTY_EMAIL, $person, $me)) {
				return [];
			}
		} catch (Throwable) {
			return [];
		}
		return $this->emails($person);
	}

	/** @return list<string> */
	private function emails(IUser $user): array {
		$out = [(string)$user->getEMailAddress(), (string)$user->getSystemEMailAddress()];
		try {
			$out[] = $this->accounts->getAccount($user)->getProperty(IAccountManager::PROPERTY_EMAIL)->getValue();
		} catch (Throwable) {
			/* no such property */
		}
		return array_values(array_unique(array_filter(array_map([OrbitRules::class, 'address'], $out))));
	}

	/**
	 * @param list<string> $emails
	 * @return array{next:?array<string,mixed>,last:?array<string,mixed>}
	 */
	public function meetings(IUser $me, array $emails, DateTimeImmutable $now): array {
		$next = null;
		$last = null;
		// Small windows first: a busy calendar is only searched far away when nothing is near.
		foreach (['+14 days', '+180 days'] as $until) {
			$next = OrbitRules::nextAndLast($this->sharedEvents($me, $emails, $now, $now->modify($until)), $now->getTimestamp())['next'];
			if ($next !== null) {
				break;
			}
		}
		foreach (['-31 days', '-365 days'] as $since) {
			$last = OrbitRules::nextAndLast($this->sharedEvents($me, $emails, $now->modify($since), $now), $now->getTimestamp())['last'];
			if ($last !== null) {
				break;
			}
		}
		return ['next' => $next, 'last' => $last];
	}

	/**
	 * @param list<string> $emails
	 * @return list<array<string,mixed>>
	 */
	private function sharedEvents(IUser $me, array $emails, DateTimeImmutable $from, DateTimeImmutable $to): array {
		$mine = $this->emails($me);
		$foreign = $this->foreignCalendars($me);
		$out = [];
		$seen = [];
		foreach ($emails as $email) {
			$query = $this->calendars->newQuery('principals/users/' . $me->getUID());
			$query->addType('VEVENT');
			$query->setSearchPattern($email);
			$query->addSearchProperty(ICalendarQuery::SEARCH_PROPERTY_ATTENDEE);
			$query->addSearchProperty(ICalendarQuery::SEARCH_PROPERTY_ORGANIZER);
			$query->setTimerangeStart($from);
			$query->setTimerangeEnd($to);
			$query->setLimit(self::EVENT_LIMIT);
			foreach ($this->calendars->searchForPrincipal($query) as $row) {
				$key = (string)($row['calendar-key'] ?? '');
				$href = $this->eventUrl($me, (string)($row['calendar-uri'] ?? ''), (string)($row['uri'] ?? ''));
				foreach ($row['objects'] ?? [] as $object) {
					if (!is_array($object) || !OrbitRules::isShared($object, $emails, $mine, isset($foreign[$key]))) {
						continue;
					}
					$event = OrbitRules::event($object);
					$id = (string)($row['uid'] ?? $row['uri'] ?? '') . '@' . ($event['start'] ?? 0);
					if ($event === null || isset($seen[$id])) {
						continue;
					}
					$seen[$id] = true;
					$out[] = ['id' => $id, 'href' => $href] + $event;
				}
			}
		}
		return $out;
	}

	/** @return array<string,true> keys of calendars that somebody else shared with the caller */
	private function foreignCalendars(IUser $me): array {
		$out = [];
		foreach ($this->calendars->getCalendarsForPrincipal('principals/users/' . $me->getUID()) as $calendar) {
			if ($calendar instanceof ICalendarIsShared && $calendar->isShared()) {
				$out[$calendar->getKey()] = true;
			}
		}
		return $out;
	}

	/** Same deep link the calendar search of Nextcloud uses. */
	private function eventUrl(IUser $me, string $calendarUri, string $objectUri): string {
		if (!$this->apps->isEnabledForUser('calendar', $me)) {
			return '';
		}
		$dav = $this->url->linkTo('', 'remote.php') . '/dav/calendars/' . $me->getUID() . '/' . $calendarUri . '/' . $objectUri;
		return $this->url->linkToRoute('calendar.view.index') . 'edit/' . base64_encode($dav);
	}

	/**
	 * Open tasks that name the person: with the full name in the text, or with their address.
	 *
	 * @param list<string> $emails
	 * @return list<array<string,mixed>>
	 */
	public function tasks(IUser $me, string $name, array $emails): array {
		if (!$this->apps->isEnabledForUser('tasks', $me)) {
			return [];
		}
		$out = [];
		foreach (array_filter([trim($name), ...$emails]) as $needle) {
			$query = $this->calendars->newQuery('principals/users/' . $me->getUID());
			$query->addType('VTODO');
			$query->setSearchPattern($needle);
			foreach ([ICalendarQuery::SEARCH_PROPERTY_SUMMARY, ICalendarQuery::SEARCH_PROPERTY_DESCRIPTION, ICalendarQuery::SEARCH_PROPERTY_ATTENDEE] as $property) {
				$query->addSearchProperty($property);
			}
			$query->setLimit(self::EVENT_LIMIT);
			foreach ($this->calendars->searchForPrincipal($query) as $row) {
				$object = $row['objects'][0] ?? null;
				if (!is_array($object) || in_array(strtoupper(OrbitRules::text($object, 'STATUS')), ['COMPLETED', 'CANCELLED'], true) || isset($object['COMPLETED'])) {
					continue;
				}
				$text = OrbitRules::text($object, 'SUMMARY') . "\n" . OrbitRules::text($object, 'DESCRIPTION');
				$attends = array_intersect_key(OrbitRules::participants($object), array_flip($emails)) !== [];
				if (!$attends && !OrbitRules::mentions($text, $needle)) {
					continue;
				}
				$uri = (string)($row['uri'] ?? '');
				$due = OrbitRules::value($object, 'DUE');
				$changed = OrbitRules::value($object, 'LAST-MODIFIED') ?? OrbitRules::value($object, 'CREATED') ?? OrbitRules::value($object, 'DTSTAMP');
				$out[$row['calendar-uri'] . '/' . $uri] = [
					'id' => (string)($row['uid'] ?? $uri),
					'title' => OrbitRules::text($object, 'SUMMARY'),
					'due' => $due instanceof \DateTimeInterface ? $due->getTimestamp() : null,
					'changed' => $changed instanceof \DateTimeInterface ? $changed->getTimestamp() : null,
					'href' => $this->url->linkToRoute('tasks.page.index') . 'calendars/' . rawurlencode((string)$row['calendar-uri']) . '/tasks/' . rawurlencode($uri),
				];
			}
		}
		$out = array_values($out);
		usort($out, static fn (array $a, array $b): int => ($a['due'] ?? PHP_INT_MAX) <=> ($b['due'] ?? PHP_INT_MAX) ?: ($b['changed'] ?? 0) <=> ($a['changed'] ?? 0));
		return array_slice($out, 0, self::TASKS_MAX);
	}

	/**
	 * Files shared between the two, newest activity first.
	 *
	 * @return array{files:list<array<string,mixed>>,capped:bool}
	 */
	public function files(IUser $me, IUser $person): array {
		$uid = $me->getUID();
		$other = $person->getUID();
		$capped = false;
		/** @var array<int,array{share:IShare,by:string}> $found by file id, the newest share wins */
		$found = [];
		$collect = static function (iterable $shares, string $by) use (&$found): void {
			foreach ($shares as $share) {
				$id = $share->getNodeId();
				if (!isset($found[$id]) || $share->getShareTime() > $found[$id]['share']->getShareTime()) {
					$found[$id] = ['share' => $share, 'by' => $by];
				}
			}
		};
		$collect($this->pages(
			fn (int $offset): array => $this->shares->getSharesBy($uid, IShare::TYPE_USER, null, false, self::SHARE_PAGE, $offset),
			static fn (IShare $share): bool => $share->getSharedWith() === $other,
			$capped,
		), 'me');
		foreach ([IShare::TYPE_USER, IShare::TYPE_GROUP] as $type) {
			$collect($this->pages(
				fn (int $offset): array => $this->shares->getSharedWith($uid, $type, null, self::SHARE_PAGE, $offset),
				static fn (IShare $share): bool => $share->getSharedBy() === $other,
				$capped,
			), 'them');
		}

		uasort($found, static fn (array $a, array $b): int => $b['share']->getShareTime() <=> $a['share']->getShareTime());
		if (count($found) > self::RESOLVE_MAX) {
			$capped = true;
			$found = array_slice($found, 0, self::RESOLVE_MAX, true);
		}

		// Resolved inside the caller's own folder: whatever they cannot reach there is left out.
		$home = $this->root->getUserFolder($uid);
		$files = [];
		foreach ($found as $id => $entry) {
			try {
				$node = $home->getFirstNodeById($id);
				if (!$node instanceof Node) {
					continue;
				}
				$files[] = [
					'id' => $id,
					'name' => $node->getName(),
					'path' => $home->getRelativePath($node->getPath()) ?? '',
					'folder' => $node->getType() === FileInfo::TYPE_FOLDER,
					'changed' => $node->getMTime(),
					'shared' => $entry['share']->getShareTime()?->getTimestamp() ?? 0,
					'by' => $entry['by'],
				];
			} catch (Throwable) {
				continue;
			}
		}
		usort($files, static fn (array $a, array $b): int => max($b['changed'], $b['shared']) <=> max($a['changed'], $a['shared']));
		return ['files' => array_slice($files, 0, self::FILES_MAX), 'capped' => $capped || count($files) > self::FILES_MAX];
	}

	/**
	 * @param callable(int):array<IShare> $load
	 * @param callable(IShare):bool $keep
	 * @return list<IShare>
	 */
	private function pages(callable $load, callable $keep, bool &$capped): array {
		$out = [];
		for ($offset = 0; $offset < self::SHARE_MAX; $offset += self::SHARE_PAGE) {
			$page = $load($offset);
			foreach ($page as $share) {
				if ($keep($share)) {
					$out[] = $share;
				}
			}
			// Expired shares are dropped from a page, so only an empty one is a reliable end.
			if ($page === []) {
				return $out;
			}
		}
		$capped = true;
		return $out;
	}
}
