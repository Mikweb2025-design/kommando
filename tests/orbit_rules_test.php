<?php

declare(strict_types=1);
/**
 * Plain checks for the pure Orbit rules: php tests/orbit_rules_test.php
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

require __DIR__ . '/../lib/Service/OrbitRules.php';

use OCA\Kommando\Service\OrbitRules as R;

$count = 0;
$check = static function (string $what, mixed $actual, mixed $expected) use (&$count): void {
	$count++;
	if ($actual !== $expected) {
		fwrite(STDERR, "FAIL $what\n  expected " . var_export($expected, true) . "\n  actual   " . var_export($actual, true) . "\n");
		exit(1);
	}
};

$me = ['me@example.org'];
$anna = ['anna@example.org'];
$event = static fn (array $attendees, array $extra = []): array => $extra + [
	'ORGANIZER' => ['mailto:me@example.org', []],
	'ATTENDEE' => array_map(static fn (array $a): array => ['mailto:' . $a[0], ['PARTSTAT' => $a[1]]], $attendees),
];

$check('participants', R::participants($event([['Anna@Example.org', 'ACCEPTED']])), ['me@example.org' => '', 'anna@example.org' => 'ACCEPTED']);
$check('nobody named', R::participants([]), []);
$check('shared', R::isShared($event([['anna@example.org', 'ACCEPTED']]), $anna, $me, false), true);
$check('longer address is somebody else', R::isShared($event([['joanna@example.org', 'ACCEPTED']]), $anna, $me, false), false);
$check('she declined', R::isShared($event([['anna@example.org', 'DECLINED']]), $anna, $me, false), false);
$check('I declined', R::isShared($event([['anna@example.org', 'ACCEPTED'], ['me@example.org', 'DECLINED']]), $anna, $me, false), false);
$check('cancelled', R::isShared($event([['anna@example.org', 'ACCEPTED']], ['STATUS' => ['CANCELLED', []]]), $anna, $me, false), false);
$other = ['ORGANIZER' => ['mailto:boss@example.org', []], 'ATTENDEE' => [['mailto:anna@example.org', []]]];
$check('meeting of others in a shared calendar', R::isShared($other, $anna, $me, true), false);
$check('entry in my own calendar', R::isShared($other, $anna, $me, false), true);
$check('she organizes', R::isShared(['ORGANIZER' => ['mailto:anna@example.org', []], 'ATTENDEE' => [['mailto:me@example.org', []]]], $anna, $me, true), true);
$check('no address of mine on file', R::isShared($event([['anna@example.org', '']]), $anna, [], false), true);

$row = static fn (string $id, int $start, int $end): array => ['id' => $id, 'start' => $start, 'end' => $end];
$check('empty', R::nextAndLast([], 100), ['next' => null, 'last' => null]);
$pick = R::nextAndLast([$row('later', 300, 400), $row('running', 90, 110), $row('old', 10, 20), $row('justdone', 50, 100)], 100);
$check('running counts as next', $pick['next']['id'], 'running');
$check('ended this second counts as last', $pick['last']['id'], 'justdone');

$berlin = new DateTimeZone('Europe/Berlin');
$dst = R::event(['DTSTART' => [new DateTimeImmutable('2026-10-25 01:30', $berlin), []], 'DURATION' => ['PT2H', []]]);
$check('duration across the end of summer time', $dst['end'] - $dst['start'], 7200);
$day = R::event(['DTSTART' => [new DateTimeImmutable('2026-12-31', $berlin), ['VALUE' => 'DATE']], 'SUMMARY' => [' Party ', []]]);
$check('all day', [$day['allDay'], $day['day'], $day['title'], $day['end'] - $day['start']], [true, '2026-12-31', 'Party', 86400]);
$check('no start', R::event(['SUMMARY' => ['x', []]]), null);

$check('full name', R::mentions("Call Anna  Weber\nfriday", 'Anna Weber'), true);
$check('case', R::mentions('call anna weber', 'Anna Weber'), true);
$check('part of a longer name', R::mentions('Call Anna Weberknecht', 'Anna Weber'), false);
$check('first name alone', R::mentions('Call Anna', 'Anna'), false);
$check('regex characters', R::mentions('Ask A. (Sales) Weber', 'A. (Sales) Weber'), true);
$check('umlaut boundary', R::mentions('Für Jürg Müller!', 'Jürg Müller'), true);

$check('busy entry', R::busy([]), true);
$check('cancelled takes no time', R::busy(['STATUS' => ['CANCELLED', []]]), false);
$check('marked free takes no time', R::busy(['TRANSP' => ['TRANSPARENT', []]]), false);

echo "OK, $count checks\n";
