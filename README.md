# Kommando – Command Palette

[![Donate with PayPal](https://img.shields.io/badge/Donate-PayPal-0070BA?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/donate/?business=info%40daniele-michelin.com&currency_code=EUR&no_recurring=1)

If this project helps you, you can support it with a **one-time donation** via PayPal (info@daniele-michelin.com). No subscription.

Ctrl+K for Nextcloud: search and act on files, people, Talk, Calendar, Deck, Notes and tasks from the keyboard.

![Kommando in action](docs/kommando-demo.gif)

## What it does

Press **Ctrl+K** (⌘K on a Mac) on any Nextcloud page. Type what you want and run it with Enter:

- **Files** – search, open, open the containing folder, share with people/groups/links, copy the link, create folders and documents, move, rename, favorite, tag.
- **People** – find colleagues, see their status, message them in Talk, call, send an email, share a file.
- **Orbit** – type `about Anna` (`über Anna`, `su Anna`): meetings, shared files, Talk, Deck cards and tasks between you and that person on one card, by recency, with “Prepare for the meeting” as a note.
- **Unpack** – paste a mail, a chat or minutes (or type `unpack`): every date and request is highlighted and becomes an event or a task card, with clashes from your calendar; create what you tick, undo in one click. Local rules in five languages, no AI.
- **Will it fit?** – type `fit` (`passt das`, `pianifica settimana`): open tasks poured into the free time between your meetings for the next 5 or 10 working days, with what will be late before it is; reserve the times as events, undo in one click.
- **Tidy up** – type `tidy Downloads` (`aufräumen`, `riordina`): see where every file of a folder would go (identical copies, older versions, screenshots, photos, series, forgotten files), move what you tick, undo in one click. Nothing is deleted or overwritten.
- **Open doors** – type `doors` (`offene Türen`, `porte aperte`) or `who can see Anna`: everything you share on one map, open links without password or end date first; add end dates or passwords, make view only, with undo.
- **Talk** – open a conversation, send a message (with preview), start a call, create a group, share a file.
- **Calendar** – “meeting with Anna tomorrow at 10 for 1 hour in room Blue”: checks availability, creates the event and invites.
- **Tasks, Deck, Notes** – “task: call Bianchi on Friday !high”, “card: Bianchi offer in Sales/To do”, “note: meeting ideas …”.
- **Status** – “in a meeting for 1 hour”, “do not disturb until 14:00”.
- **Navigation and settings** – open any app or settings page.
- **Macros** – your own words for command sequences: type `standup` and Kommando shows every step, asks once, then runs them in order. Create them with “Macros…” in the palette. Admin commands cannot be part of a macro.
- **Utilities** – calculator, unit and date conversions, copy to clipboard, quick timers (`timer 25`, `timer 10 min`, `timer 1h30 focus`) with browser notification.
- **Timers** – type `timer <duration>` to start a countdown that notifies you when it rings; type `timer` to see running timers and cancel one. Timers survive a reload.
- **Admin** – create/disable users, add to groups, enable apps, open the logs, always with a double confirmation.

Natural-language input works in Italian, German, English, French and Spanish.

## Installation

Copy the app folder to `custom_apps/kommando` and enable it:

```bash
cd /var/www/html/custom_apps
tar xzf kommando-0.3.1.tar.gz
chown -R www-data:www-data kommando
php occ app:enable kommando
```

Requirements: Nextcloud 31–35, PHP 8.1+.

## Development

```bash
npm install
npm run build      # js/kommando-boot.js + js/kommando-palette.js + js/kommando-orbit.js + js/kommando-unpack.js + js/kommando-tidy.js + js/kommando-fit.js + js/kommando-doors.js
npm test           # parser tests
bin/pack.sh        # dist/kommando-<version>.tar.gz
bin/deploy.sh root@host
```

The boot script is ~1.7 KB gzipped and is loaded on every authenticated page; the palette (~67 KB gzipped) is loaded on the first Ctrl+K only and is then cached. Orbit (~10 KB gzipped) is loaded when you first open a person, Unpack (~15 KB gzipped) when you first unpack a text, Tidy up (~9 KB gzipped) when you first tidy a folder, Fit (~10 KB gzipped) when you first ask whether your week fits, Open doors (~7 KB gzipped) when you first look at your shares.

Other apps can add commands through `window.OCA.Kommando.registerCommand` and the PHP `RegisterCommandsEvent`; see [`docs/API.md`](docs/API.md) and [`docs/demo-commands.js`](docs/demo-commands.js).

## Security

- Official Nextcloud APIs only, with the permissions of the signed-in user.
- Destructive or external actions show a preview and require a second confirmation.
- Optional AI: if the instance offers a text-generation provider, the `!` prefix suggests a command; nothing runs without confirmation.
- No data leaves your server. See `docs/API.md`.

## License

AGPL-3.0-or-later.
