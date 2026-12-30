# Changelog

## 0.10.0 – 2026-12-30

### Added
- **Open doors: who can get at what you share.** Type `doors` (`offene Türen`, `porte aperte`, `portes ouvertes`, `puertas abiertas`) or `who can see Anna` (`wer sieht`, `chi vede`). Every share you made appears on one map with you in the middle: people here inside, email and other servers further out, anyone with the link on the outer ring. Links without password and end date are red and listed first.
- Each share says what is missing (password, end date), what a visitor may do, and whether the content **changed after you shared it**.
- **Close the doors from there:** end date for one link or for all endless ones at once, password, view only, all with undo. Stopping a share asks twice and cannot be undone. Nothing changes without a click.
- Filter by person, group or file. Only your own shares are listed; members of a shared group or team are not looked up, and reshares by others are not shown.
- German and Italian translations. New `js/kommando-doors.js`, loaded on first use. Only the official sharing API with your own permissions; no new server route, no database migration.

## 0.9.0 – 2026-12-26

### Added
- **Will it fit?** Type `fit` (`passt das`, `plan week`, `wochenplan`, `pianifica settimana`, `ci sta`, `planifier`, `planificar`) or pick “Will my week fit?”. The next 5 or 10 working days appear as lanes: your meetings, and your open tasks poured into the free gaps, earliest due date first, long ones split into pieces of at least 30 minutes. The answer comes first: it fits, it is full, or it will not fit, with exactly how much work has no place before its due date and a red mark at that moment.
- A task's length is its estimated duration or what its title says (`2h`, `45m`, `1h30`); otherwise an assumed value you choose, marked as such. Change single lengths, leave tasks out, move the working hours or the lunch break and the plan reflows.
- **Reserve the times** as events in your own calendar, and remove them again with one click, also from another device for the times still ahead. Asking again counts reserved time, so nothing is planned twice. Tasks and existing meetings are never changed.
- Weekends stay free; all-day entries leave their day free unless you say otherwise; free, cancelled and declined entries do not count; calendars shared with you are not counted.
- German and Italian translations. New `js/kommando-fit.js`, loaded on first use. Only CalDAV with your own permissions; no new server route, no database migration.

## 0.8.0 – 2026-12-23

### Added
- **Tidy up a folder.** Type `tidy Downloads` (`aufräumen`, `riordina`, `ranger`, `ordenar`), or pick “Tidy up” in the palette; in Files the open folder is offered directly. Every file appears as a small sheet, scattered, and walks to where it would go: identical copies, older versions, screenshots, photos by month (or year), numbered series, installers and archives, files untouched for over a year. Each decision names its reason and links to the file.
- Copies are only called identical after their content was compared in your browser (SHA-256, files up to 25 MB, 150 MB in total; what was not compared is said).
- Nothing moves before you press the button. Untick a group or rename its folder first. Nothing is deleted or overwritten: a taken name gets a number. “Undo all” puts every file back and removes the folders made for it, and is still offered the next time you open Tidy up.
- Only the files directly in the folder are looked at (the first 1500), subfolders stay. Files you may not move stay.
- German and Italian translations. New `js/kommando-tidy.js`, loaded on first use. Only WebDAV with your own permissions; no new server route, no database migration.

## 0.7.0 – 2026-12-23

### Added
- **Unpack a text.** Paste a mail, a chat or the minutes of a meeting into the palette (or type `unpack`). Dates, times and the sentences that ask for something light up in the text, and a thread leads from each to its card: an event or a task, with title, day and time you can change. Links, amounts, phone numbers and IBANs (with their check digits verified) are listed to copy.
- Each event shows that day of your calendar: what overlaps, and what is already there (then it is left unticked). Invitations are off until you switch them on, and only go to people matched without doubt.
- Nothing is created before you press the button; “Undo all” removes it again. The text can be kept as a note (a Markdown file without the Notes app).
- Local rules for English, German, Italian, French and Spanish: no AI, the text stays in your browser. “Tomorrow” and weekdays count from the day the text was written (read from a Date header, or set by you).
- German and Italian translations. New `js/kommando-unpack.js`, loaded on first use, and `GET /api/unpack/days` (your own calendar, read only). No database migration.

## 0.6.0 – 2026-12-22

### Added
- **Orbit: everything between you and one person.** Pick a person or type `about Anna` (`über Anna`, `su Anna`, `à propos de Anna`, `sobre Anna`). The card opens at once and every source fills in on its own: status and local time, contact details, your next and last meeting together, files shared in either direction or sent in Talk, the conversation with its unread count, open Deck cards you are both on, and your open tasks that name the person. They circle on three rings: today, this week, earlier.
- Arrow keys travel between the things, Tab steps through all of them, Enter opens, typing filters. Message, call, mail, share and schedule start from the same card. A missing app leaves no gap.
- **Prepare for the meeting** (Ctrl/⌘+Enter): gathers the files since your last meeting and the open points into a note, with preview and confirmation.
- Plain list view, used automatically on small screens. Reduced motion is respected. German and Italian translations.
- Orbit reads with your own permissions only and stores nothing. Its script and styles load the first time you open it.
- People now also appear in the normal search, without the `@` prefix.

### Fixed
- Upcoming meetings were always missing from the palette: the calendar search result was read in a format Nextcloud does not return.
- Error messages were hidden behind the open palette.
- Escape did nothing while the focus was on a form field or a confirmation button.
- “in Blue room” is now understood as the place of a meeting.
- The macro list was hard to read in the light theme.
- The link to a new note opened the Notes start page instead of the note.
- Dates failed in accounts with a regional language such as `de_DE`.

## 0.5.0 - 2026-12-20

### Added
- **Quick timers.** Type `timer 25`, `timer 10 min`, `timer 1h30` or `timer 90s focus` in the palette: Enter starts a
  countdown and the browser notifies you when it rings. Type `timer` to see running timers (Enter cancels one).
  Timers survive a reload. New `src/timers.ts`, `tests/timers.test.ts`.


## 0.4.0 – 2026-12-20

- **Macros.** Type a word, run a sequence of commands. A macro is a name plus steps (any palette command, with optional `key=value` arguments), e.g. `standup` = set status → open Calendar. Matching macros show up first in the results; running one opens a confirmation that lists every step, then runs them in order and stops at the first error.
- **Macro editor.** Search for “Macros…”: create, edit, switch on/off and delete macros, pick commands from a list, start from templates. Stored per user on the server (`POST /api/settings/personal`, field `macros`) with a local copy as fallback.
- **Safe by design.** Admin commands and macros inside macros are refused when saving and again when running; the server drops them too. Italian and German translations.

## 0.3.3 – 2026-12-20

- New headline picture for the Nextcloud App Store ("Press Ctrl+K. Done."). No code changes.

## 0.3.2 – 2026-12-15

- Demo animation lightened (640 px, 10 fps, 96 colours, under 2 MiB) and shown as screenshot on the Nextcloud App Store.
- App Store release metadata and signing.

## 0.3.1 – 2026-12-12

- Header button redesigned: gradient tile with a crisp ⌘ glyph (the old icon rendered as a tiny dark blob on a pale square), hover lift, visible focus ring.

## 0.3.0 – 2026-12-12

- New "midnight neon" design: dark glass surface with an animated gradient rim, coloured per-group icon tiles with line icons, larger search field, keycaps, glowing selection and cleaner preview cards.
- Form controls (selects, inputs) restyled and no longer clipped by Nextcloud's global styles.

## 0.2.0 – 2026-12-12

- New glass/aurora design (light and dark), keycaps, animated selection.
- Fixes found testing on a live server: tasks (CalDAV VTODO, first-run list creation now checked), share form submit, user status (`statusType`), calendar event creation, time zone and group lookups on Nextcloud 35.
- Italian and German translations, 161 parser tests, `docs/API.md` and demo integrations (Company Brain, Paperflow, Recall, Rewind).
- `window.OCA.Kommando` available from the boot script before the palette is first opened.

## 0.1.0 – 2026-12-11

- First release.
- Command palette with Ctrl+K / ⌘K and Ctrl+Shift+K, header button and mobile full-screen layout.
- Search across files, people, Talk, Calendar, Deck, Notes, apps and settings.
- Deterministic commands: new meeting (with free/busy), task, note, Deck card, status, share, Talk message and call, mail composer, folder and document creation.
- Local natural-language parser for Italian, German, English, French and Spanish.
- Optional AI step through the Nextcloud text-generation provider, with confirmation and rate limiting.
- Public JS and PHP APIs for other apps (`window.OCA.Kommando.registerCommand`, `RegisterCommandsEvent`).
- Admin and personal settings, group gating, undo toast.
