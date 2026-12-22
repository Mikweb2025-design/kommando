<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Kommando\Controller;

use DateTimeImmutable;
use OCA\Kommando\AppInfo\Application;
use OCA\Kommando\Service\OrbitService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;
use Throwable;

/** Read-only data for the Orbit view. An unknown person and one the caller may not find look the same (404). */
class OrbitController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $session,
		private OrbitService $orbit,
		private LoggerInterface $logger,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/** Meetings and open tasks, for an account (uid) or for an address of one of the caller's contacts (email). */
	#[NoAdminRequired]
	public function agenda(string $uid = '', string $email = '', string $name = ''): JSONResponse {
		return $this->guard(function (\OCP\IUser $me) use ($uid, $email, $name): JSONResponse {
			$email = strtolower(trim($email));
			if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
				return new JSONResponse(['error' => 'bad person'], Http::STATUS_BAD_REQUEST);
			}
			// An address the caller already has only filters the caller's own calendar and tasks.
			$emails = $email === '' ? [] : [$email];
			if ($uid !== '') {
				$person = $this->orbit->person($me, $uid);
				if ($person === null) {
					return new JSONResponse(['error' => 'not found'], Http::STATUS_NOT_FOUND);
				}
				$name = $person->getDisplayName();
				$emails = array_values(array_unique([...$this->orbit->visibleEmails($me, $person), ...$emails]));
			} elseif ($emails === [] || mb_strlen($name) > 200) {
				return new JSONResponse(['error' => 'bad person'], Http::STATUS_BAD_REQUEST);
			}
			return new JSONResponse([
				'matched' => $emails !== [],
				'meetings' => $emails === [] ? ['next' => null, 'last' => null] : $this->orbit->meetings($me, $emails, new DateTimeImmutable()),
				'tasks' => $this->orbit->tasks($me, $name, $emails),
			]);
		});
	}

	#[NoAdminRequired]
	public function files(string $uid = ''): JSONResponse {
		return $this->guard(function (\OCP\IUser $me) use ($uid): JSONResponse {
			$person = $this->orbit->person($me, $uid);
			if ($person === null) {
				return new JSONResponse(['error' => 'not found'], Http::STATUS_NOT_FOUND);
			}
			return new JSONResponse($this->orbit->files($me, $person));
		});
	}

	/** @param callable(\OCP\IUser):JSONResponse $work */
	private function guard(callable $work): JSONResponse {
		$me = $this->session->getUser();
		if ($me === null) {
			return new JSONResponse(['error' => 'unauthenticated'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			return $work($me);
		} catch (Throwable $e) {
			$this->logger->error('Orbit could not read its data', ['exception' => $e]);
			return new JSONResponse(['error' => 'failed'], Http::STATUS_INTERNAL_SERVER_ERROR);
		}
	}
}
