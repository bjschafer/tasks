# Capture clients

Both clients call `POST https://tasks.cmdcentral.net/api/v1/items` (spec §9). Capture is deliberately dumb: title, optional note, optional due date. Everything lands in the backlog assigned to the actor.

## Service token

The Access application has a non-identity policy for the service token `Tasks capture clients` (terraform: `cloudflare_zero_trust_access_service_token.tasks_capture`). Read the credentials with:

```sh
cd ~/development/infrastructure/tf-cloudflare
tofu output -raw tasks_capture_client_id
tofu output -raw tasks_capture_client_secret
```

Service-token requests may only call `POST /items` and must name the actor. The Worker rejects any other route with 403.

## iOS Shortcut (Braxton)

Create a Shortcut with a "Get Contents of URL" action:

| field                            | value                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| URL                              | `https://tasks.cmdcentral.net/api/v1/items`                                                                  |
| Method                           | `POST`                                                                                                       |
| Header `CF-Access-Client-Id`     | client id from above                                                                                         |
| Header `CF-Access-Client-Secret` | client secret from above                                                                                     |
| Header `X-Actor`                 | `braxton@cmdcentral.xyz`                                                                                     |
| Header `Idempotency-Key`         | a UUID (use a "Generate UUID" action, or `Shortcut Input` hashed)                                            |
| Header `Content-Type`            | `application/json`                                                                                           |
| Request body (JSON)              | `title` = Shortcut input (or "Ask each time"), optional `note`, optional `due_at` (`YYYY-MM-DD` for all-day) |

Enable "Show in Share Sheet" and "Use with Siri". The same key sent twice within 24 hours creates one item, so a retried Shortcut is safe.

## Android (Jackie)

Install the PWA from Chrome (menu, "Add to Home screen"). It registers as a share target: sharing text or a link to "Tasks" opens the quick-add page with the title prefilled. The quick-add page is also reachable directly at `https://tasks.cmdcentral.net/add`. These requests carry Jackie's Access session, so no service token is involved.

## Fastmail secrets

Set once, from this directory:

```sh
bunx wrangler secret put FASTMAIL_USER
bunx wrangler secret put FASTMAIL_APP_PASSWORD
bunx wrangler secret put FASTMAIL_CALENDAR_URL
```

`FASTMAIL_CALENDAR_URL` is the shared household calendar's collection URL, ending in a slash, e.g. `https://caldav.fastmail.com/dav/calendars/user/<you>@fastmail.com/<calendar-id>/`. Find the calendar id in Fastmail under Settings, Calendars, the calendar's "Export/CalDAV" details. The app password needs calendar access only.

Until these are set, setting a due date saves the item but returns `calendar_failed`, and the UI shows a toast.
