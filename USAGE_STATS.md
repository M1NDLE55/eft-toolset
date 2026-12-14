# Usage stats

EFT Toolset records anonymous usage events: which features, tools, weapons, maps and items people
use, how often, and whether from the website or from AI agents over MCP. They are stored in
Cloudflare Workers Analytics Engine and read on the admin page `/admin/stats` and through a daily
summary endpoint. The code is in `src/app/lib/usage/`; the tests are in `tests/usage-stats.test.ts`.

## What is never collected

- No user ids, email addresses, names, IP addresses or user agents.
- No cookies or local storage of its own, and no fingerprinting.
- No text anyone typed: no search strings, item or plan names, notes, share links or URLs.

This is enforced by construction, not by care at each call site:

- An event is a name from the catalogue below plus a few fields, each from a closed list (game
  mode, outcome, duration bucket, MCP tool name, route pattern, page error kind, sign-in nudge
  placement) or a game id checked against its
  format (a 24-character tarkov.dev id, or a map key from the map list). `checkedEvent` in
  `record.ts` refuses anything else, including any extra field.
- Rows are built column by column from those fields (`usageDataPoint`); there is no column for
  anything else.
- MCP tools report the id they *resolved* (`noteSubject`), never the caller's argument. Text that
  isn't an id is dropped and the call is still counted.
- Pages are named by their route pattern (`/item/$itemName`), never their URL.
- The country is Cloudflare's two-letter `request.cf.country`, never sent by the client.

## Anonymous daily and weekly ids

To count unique visitors and actions per visitor, each row carries two ids made the way Plausible
does it: `HMAC-SHA-256(key, subject)`, cut to 64 bits, where the subject is the WorkOS user id when
signed in (so an account counts once across the website and every AI agent) and otherwise the IP
address and user agent. There is one random key per UTC day and one per ISO week. The keys live only
in the `UsageSaltDO` Durable Object: asking for the current key deletes every older one, and an alarm
at the end of each UTC day deletes it even if no event arrives. Once a key is gone nobody can work out
which subject an id stood for, and the next day's id is unrelated. Keys are never logged; isolates
hold them only as non-extractable signing keys. A `signed_in` column says whether the id came from an
account.

## Opting out

The browser sends nothing when Global Privacy Control (`navigator.globalPrivacyControl`) or Do Not
Track is on. The endpoint also drops beacons carrying `Sec-GPC: 1` or `DNT: 1`. Server-side events
(MCP tool calls, sign-ins) carry no browser signal and are recorded for everyone, anonymously.

## Bots

Some crawlers render pages and run their scripts, so they send beacons like a visitor (Meta's
meta-webindexer did, in bulk, and inflated the visitor count). `isBotRequest` in
`src/app/lib/usage/bots.ts` decides, and the beacon endpoint drops a bot's beacon with a 204, as it
does for an opt-out; server-side website events (`recordRequestUsage`: sign-ins, links, plans,
reports) skip bots the same way. Nothing is written, so visitors, page views and events in the admin
stats and the daily report count only people. A request is a bot when Cloudflare sets
`request.cf.verifiedBotCategory` (for example "Search Engine Crawler" or "Page Preview") or Bot
Management's `verifiedBot`, or when its user agent carries a crawler token: `bot` as a word, a
`…bot/` product token or inside `compatible; …`, `crawler`, `spider`, `meta-webindexer`,
`meta-externalagent`, `meta-externalfetcher`, `facebookexternalhit` or `HeadlessChrome`. A missing
user agent is not treated as a bot. MCP tool calls are not filtered.

## Event catalogue

The source of truth is `USAGE_EVENTS` in `src/app/lib/usage/catalog.ts`.

| Event | Source | Feature | Fields | Recorded when |
| --- | --- | --- | --- | --- |
| `mcp.tool_call` | mcp | mcp | tool, weapon/item/map id, game mode, outcome, duration | Every MCP tool call (`runTool`) |
| `account.sign_in` | server | account | outcome, placement | Website sign-in finishes or fails. The placement is the sign-in nudge the visitor started from, carried in the sealed sign-in state; empty for a plain sign-in |
| `account.delete` | server | account | outcome | An account is deleted |
| `link.create` | server | sharing | | A view, copy or invite link is made on the website |
| `link.copy` | server | sharing | | Something is copied into an account from a link (also after signing in to copy) |
| `link.join` | server | sharing | | An invite adds a new member to a raid plan (not a repeat accept) |
| `sketch.host` | server | sharing | map id | A sketch is created in an account (a signed-in save or copy) |
| `briefing.host` | server | sharing | map id | A briefing is created in an account (a signed-in save, or going live from this browser) |
| `report.file` | server | sharing | | Shared content is reported (never the reason's text) |
| `knight.feedback_up` | server | knight | | A Knight reply is rated helpful for the first time (a flip, a note or an undo isn't counted; the rating's snapshot is kept apart, see the disclaimer page) |
| `knight.feedback_down` | server | knight | | A Knight reply is rated unhelpful for the first time (never the reason or note) |
| `page.view` | web | site | route pattern | Each page navigation |
| `page.error` | web | site | route pattern, error kind | A page fails: its error screen shows, it first tries once by itself to recover, or a part of it (the map) can't load. Or (kinds `stale_build` and `chunk_reload`) a page reloads by itself: from an earlier deploy onto the current one, or to fetch a code chunk that didn't download. Once per page load per URL and kind |
| `build.create` | web | gun-builder | weapon id, game mode | A build is created from the weapon picker |
| `build.optimize` | web | gun-builder | weapon id, game mode, outcome, duration | The optimiser finishes or fails |
| `build.share` | web | gun-builder | weapon id | A build's share link is copied or shared |
| `build.import` | web | gun-builder | weapon id | A shared or imported build is saved |
| `map.view` | web | maps | map key | An interactive map is opened on `/maps/$map` |
| `sketch.save` | web | maps | map key | A map's draft is saved as a sketch |
| `sketch.copy` | web | maps | map key | A copy of a shared sketch (an old `/maps/share/` link) is saved |
| `sketch.open` | web | maps | map key | A saved sketch, or a view link to one, is opened in the editor |
| `sketch.share` | web | maps | map key | A sketch's share link is copied or shared |
| `briefing.start` | web | raid-briefing | map key | A briefing is started: a map is picked on `/briefing` and its draft opens |
| `briefing.save` | web | raid-briefing | map key | A draft briefing is saved. One briefing is one start and at most one save |
| `briefing.open` | web | raid-briefing | map key | A saved briefing, or a view link to one, is opened (not the draft, counted as the start) |
| `briefing.share` | web | raid-briefing | map key | A briefing's share link is copied or shared |
| `group.create` | web | item-groups | | An item group is created |
| `group.copy_list` | web | item-groups | game mode | A group's price list is copied |
| `item.view` | web | item-scanner | item id, game mode | An item page shows an item |
| `quest.complete` | web | quests | | A quest is marked complete |
| `data.export` | web | data | | A backup is downloaded |
| `data.import` | web | data | outcome | A backup is restored |
| `mode.switch` | web | game-mode | game mode | The PVP/PVE switch is used |
| `mcp.setup_copy` | web | mcp | | An MCP setup snippet is copied |
| `nudge.shown` | web | account | route pattern, placement | A sign-in nudge is shown to a signed-out visitor. At most once per placement per page view |
| `nudge.click` | web | account | route pattern, placement | A sign-in nudge's sign-in link or button is clicked |
| `nudge.dismiss` | web | account | route pattern, placement | A sign-in nudge is dismissed |

Sketches and briefings are one kind of document, so the editor, the Share dialog and the account
save pick the event from the document's kind (`DOCUMENT_EVENTS` in `catalog.ts`). Before December
2026 both were one feature, `raid-planner`, with the events `plan.create` (both a briefing's start
and its save, so one briefing could count twice), `plan.open`, `plan.share` and `plan.host`. Those
rows keep their names and feature until they age out; the dashboard and the daily summary label the
feature `maps-and-briefing (legacy)` (`LEGACY_FEATURE_LABELS`), and the endpoint refuses the old
names from pages still running earlier code.

The sharing events count website requests only; the same actions over MCP (`share_link`,
`copy_from_link`, `join_raid_plan`, `report_content`) are counted once, as `mcp.tool_call`.

Field values: game mode `regular`, `pve` or `pvp-season`; outcome `ok`, `error`, `cancelled`, `input_error`,
`upstream_error`, `timeout`, `crash` or `refused` (an MCP call the account's library or plan turned
down: not allowed, over a limit, or an edit conflict); duration `<100ms`, `100ms-1s`, `1-5s`, `5-20s` or `20s+`;
error kind `unavailable` (the server couldn't load or work out the page's data in time), `chunk_load`
(a piece of the site's code didn't download), `network` (a request to the server got no answer),
`crash` (anything else, including anything thrown that isn't an error), `stale_build` or
`chunk_reload`. A `stale_build` page was running an earlier deploy's code, its chunk was gone from
the site, and it reloaded onto the current version by itself, so the visitor saw no error (see "New
deploys and open pages" in DATA_ARCHITECTURE.md). Such a page records no `chunk_load` as well. If it
is still the same build after the reload, that failure shows and is recorded as `chunk_load`. A
`chunk_reload` page's code chunk didn't download (the file is still on the site, so most likely the
visitor's connection) and the page reloaded once by itself to fetch it again, showing only its
loading state. It reloads once the site answers again (asked every so often, up to ten seconds),
so the reload isn't spent inside the same dropped connection; if the chunk fails again after that
reload, the error shows and is recorded as `chunk_load`. So `chunk_load` counts only the times a visitor saw "couldn't load". The dashboard and
the daily summary list `stale_build` and `chunk_reload` with the other kinds, labelled as not seen,
and leave them out of errors by page, the daily error total and the error spike check. The kind is worked out in
the browser from the error's type and name (`page-error.ts`); the error's message is never sent.
A `crash` beacon also carries two values that aren't recorded in the stats, only written to the
Worker's logs as `Page crash` with the route pattern, so a crash that doesn't happen again can be
found: the error's type from a closed list (`CRASH_NAMES` in `crash-detail.ts`: `TypeError`,
`NotFoundError` and the like, `other` or `unnamed`), and where it was thrown, the first frame of its
stack as `<script>.js:<line>:<column>` when that is one of this build's own `/assets/` scripts, or else
`extension` (a browser extension's script), `other` or `none`. Both are worked out in the browser and
checked again by the server against that list and shape, so no text from the error or the page gets
through. To find the line, build the deploy's commit (the log's script version names the deploy) with
source maps and look the position up in the named script's map.
Every page built since kinds were added sends one, so a `page.error` row with layout version `2`
or later and no kind came from a page still running code from before then (an open tab, or a page the
service worker served from its cache), and the dashboard shows it as `unknown`. A code chunk that
doesn't download is first fetched again by itself, once the site answers: a part of a page (the map)
by a fresh URL, which records nothing, and a page's own code by reloading the page, which records
`chunk_reload`. Only a
failure after that is recorded as `chunk_load`. A chunk that downloads but throws while it starts (a
bug in it, or code the browser can't run) rejects with that error, not a download failure, and is
recorded as `crash`.

Sign-in nudge placements (`NUDGE_PLACEMENTS` in `catalog.ts`): `plan-share` (the "Plan it together,
live" box in the raid plan Share dialog), `builds-list`, `plans-list` and `groups-list` (the "Saved in
this browser · Sign in…" line on the builds, raid plans and item groups lists), `quests` (the quest
tracker's line), `group-share` (the sign-in gate in the item group Share dialog), `settings` (the
account section's sign-in button), `data` (the sign-in link on `/data`) and `knight` (the "Sign in to
talk to Knight" button on `/knight`, Knight's sign-in gate). A nudge's sign-in link
passes its placement as `/auth/sign-in?placement=…`; anything outside the list is ignored. Nudges show
only to signed-out visitors, so the three nudge events come from signed-out ids; the `account.sign_in`
that follows tells how many of those clicks became sign-ins.

Adding an event: add it to `USAGE_EVENTS` with the fields it may carry, call `trackUsage` (browser)
or `recordUsage` (server), and add a row here. A new page route also needs adding to `USAGE_ROUTES`;
a test fails until it is.

## Storage layout

One dataset, `eft_toolset_usage` (binding `USAGE`). `index1` is the event name: Analytics Engine
samples per index value, so a low-cardinality index keeps rare events while common ones are sampled.

| Column | Holds |
| --- | --- |
| `blob1` | event |
| `blob2` | source: `web`, `mcp` or `server` |
| `blob3` | feature |
| `blob4` | MCP tool name |
| `blob5`, `blob6` | subject kind (`weapon`, `item`, `map`) and id |
| `blob7` | game mode |
| `blob8` | outcome |
| `blob9` | duration bucket |
| `blob10` | country |
| `blob11` | layout version: `3`; `2` for rows from before `blob17` was added, `1` from before `blob16` |
| `blob12`, `blob13` | anonymous daily and weekly ids |
| `blob14` | signed in: `1`, `0`, or empty when unknown |
| `blob15` | route pattern |
| `blob16` | page error kind (empty on rows from layout version `1`) |
| `blob17` | sign-in nudge placement (empty on rows from layout versions `1` and `2`) |

Counts use `SUM(_sample_interval)`, which stays right under sampling. Unique counts use
`count(DISTINCT blob12)`, which is exact while nothing is sampled and slightly low if Analytics
Engine ever samples (it samples only at volumes far beyond this site's). Rows are kept for three
months (https://developers.cloudflare.com/analytics/analytics-engine/limits/).

## Endpoints

- `POST /api/usage`: one website event, sent by `navigator.sendBeacon` (`track.ts`). Same-origin
  only (403 otherwise), at most 512 bytes, strictly validated (400), rate limited per IP in each
  isolate (a burst of 60, then one every two seconds), per IP across isolates (`WEB_IP_LIMITER`) and
  per isolate overall (429). Answers 204 with no body. The IP is used for the rate limit and the
  hashed id only.
- `GET /api/admin/stats?days=7|30|90`: the dashboard's data, including sign-in nudges by placement. Needs a website session whose WorkOS
  user id is in `STATS_ADMIN_USER_IDS` (401 signed out, 403 not listed, 404 when the list is empty).
- `GET /api/admin/stats/daily?date=YYYY-MM-DD` (default yesterday, UTC): one day's summary for
  scripts. Needs `Authorization: Bearer <STATS_READ_TOKEN>`, compared in constant time (401
  otherwise, 404 when the token isn't set). Returns visitors (signed in and out), page views, active
  accounts, new and total accounts, events, the web/MCP/server split, top features, pages, MCP tools,
  weapons, maps and items, sign-in nudges by placement (shown, clicks, dismissals and the sign-ins
  that started from each), errors by MCP tool, by page and by kind (`stale_build`, an old version's page that
  reloaded by itself, is listed by kind only, not in the total), and a spike check (value, seven-day
  average, ratio, flag) for visitors, page views, events, MCP calls and errors. A spike is at least
  twice the average and at least 20 more.

Both readers are read-only, rate limited per IP (a burst of 20, then one every five seconds) and
across isolates, and cache each answer for five minutes per isolate. Account totals come from
WorkOS's user list (creation dates only, counted at most hourly) and are never joined to events.

## Setting it up

1. Deploy: the binding and the Durable Object migration are in `wrangler.jsonc`; events start
   flowing with no other setup.
2. Create a Cloudflare API token with only **Account › Account Analytics › Read** for this account,
   then `wrangler secret put STATS_CF_API_TOKEN` and `wrangler secret put STATS_CF_ACCOUNT_ID`.
3. `wrangler secret put STATS_ADMIN_USER_IDS` with your WorkOS user id(s), comma separated.
4. For the daily summary, `wrangler secret put STATS_READ_TOKEN` with a random value of 32+
   characters (for example `openssl rand -hex 32`).

Pricing for Analytics Engine writes and SQL API reads is at
https://developers.cloudflare.com/analytics/analytics-engine/pricing/. Each event is one row; a
dashboard load is eleven queries and a daily summary seven, each cached for five minutes.

## Local development

Analytics Engine can't be queried locally. `scripts/usage-sql-mock.mjs` stands in for the SQL API:
it runs a command, collects the rows the Worker logs when `USAGE_LOG_EVENTS=1`, and answers the
queries `stats.ts` sends from them (only those; it is not a SQL engine).

```bash
npm run build
node scripts/usage-sql-mock.mjs --port 8790 -- npx wrangler dev --config dist/server/wrangler.json \
  --var USAGE_LOG_EVENTS:1 --var USAGE_SQL_API_URL:http://127.0.0.1:8790/sql \
  --var STATS_READ_TOKEN:<32+ characters>
```

`USAGE_SQL_API_URL` is honoured only for localhost. `npm run dev` logs rows without the setting.
