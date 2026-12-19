# Capture clients

Both clients call `POST https://tasks.cmdcentral.net/api/v1/items` (spec §9). Capture is deliberately dumb: title, optional note, optional due date. Everything lands in the backlog assigned to the actor.

## Service token

The Access application has a non-identity policy for the service token `Tasks capture clients` (terraform: `cloudflare_zero_trust_access_service_token.tasks_capture`). tf-cloudflare publishes the credentials to OpenBao; read them with:

```sh
export BAO_ADDR=https://openbao.cmdcentral.xyz
bao login -method=oidc
bao kv get -mount=kv cloudflare/access-service-tokens/tasks-capture
```

Service-token requests act as the owner and may only call `POST /items`. The Worker rejects any other route with 403.

## iOS Shortcut (Braxton)

`scripts/shortcut.py` generates the Shortcut with the service token baked in. Run it on a Mac signed into the same iCloud account as the phone, then sign and import; it syncs to the iPhone on its own.

```sh
python3 scripts/shortcut.py "$TMPDIR/Add Task.unsigned.shortcut"
shortcuts sign -m anyone -i "$TMPDIR/Add Task.unsigned.shortcut" -o ~/Downloads/"Add Task.shortcut"
open ~/Downloads/"Add Task.shortcut"    # click Add Shortcut
```

The generated file contains the client secret: keep it out of the repo, and regenerate it if the token is rotated.

What the Shortcut does: takes shared text (or asks for text when run from Siri, the Home Screen, or a keyboard shortcut), uses the first line as the title and any further lines as the note, and posts it with `source: shortcut`. The `Idempotency-Key` is a hash of the text plus the current minute, so a retried run dedupes. It shows an "Added" notification only when the response is a created item. Anything else (an API error, or Access's login page when the token is rejected) shows a "Not added" alert with the response and puts the text on the clipboard. Sharing a big blob is fine on purpose: split it into items later from Review or the item page.

For one-step capture, bind it in the Shortcuts app: on the Mac, the shortcut's details, "Add Keyboard Shortcut"; on the iPhone, Settings, Action Button, Shortcut (or Accessibility, Touch, Back Tap). Both open the text prompt directly.

If an action shows as broken after import, the equivalent hand-built Shortcut is a "Get Contents of URL" action:

| field                            | value                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| URL                              | `https://tasks.cmdcentral.net/api/v1/items`                                                                  |
| Method                           | `POST`                                                                                                       |
| Header `CF-Access-Client-Id`     | client id from above                                                                                         |
| Header `CF-Access-Client-Secret` | client secret from above                                                                                     |
| Header `Idempotency-Key`         | a hash of the input text plus the current time                                                               |
| Header `Content-Type`            | `application/json`                                                                                           |
| Request body (JSON)              | `title` = Shortcut input (or "Ask each time"), optional `note`, optional `due_at` (`YYYY-MM-DD` for all-day) |

Enable "Show in Share Sheet"; any Shortcut can already be run by name from Siri.

## Android (Jackie)

Install the PWA from Chrome (menu, "Add to Home screen"). It registers as a share target: sharing text or a link to "Tasks" opens the quick-add page with the shared title, text, and URL in one capture field. The first nonblank line becomes the title and the rest becomes the note. If that account already has an unfinished draft on the device, the page asks whether to append the shared content, replace the draft, or keep the draft. The quick-add page is also reachable directly at `https://tasks.cmdcentral.net/add`. These requests carry Jackie's Access session, so no service token is involved.

## Fastmail secrets

Set once, from this directory:

```sh
bunx wrangler secret put FASTMAIL_USER
bunx wrangler secret put FASTMAIL_APP_PASSWORD
bunx wrangler secret put FASTMAIL_CALENDAR_URL
```

`FASTMAIL_CALENDAR_URL` is the shared household calendar's collection URL, ending in a slash, e.g. `https://caldav.fastmail.com/dav/calendars/user/<you>@fastmail.com/<calendar-id>/`. Find the calendar id in Fastmail under Settings, Calendars, the calendar's "Export/CalDAV" details. The app password needs calendar access only.

Until these are set, setting a due date saves the item but returns `calendar_failed`, and the UI shows a toast.
