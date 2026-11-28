# Ugent admin API

Base path `/admin/v1`. JSON in and out. Exists only when `STAFF_AUTH_SECRET` is set (see `ADMIN_CONFIG.md`).

Every route except sign-in needs `Authorization: Bearer <staff session token>`. The server checks the staff member's
roles on every request (permissions in `packages/core/src/admin.ts`). Errors look like
`{ "error": "forbidden", "message": "Your role can't do this." }` with status 400, 401, 403, 404 or 409.

Every change takes a `reason` (at least 5 characters) and writes an audit entry in the same transaction.

## Sign-in

| Method and path | Permission | Body → response |
| --- | --- | --- |
| `POST /auth/login` | none | `{accessKey}` → `{token, staff:{id,name,roles}, expiresAt}`. 8 tries per 15 min per address. |
| `POST /auth/logout` | signed in | → `{signedOut:true}` |
| `GET /me` | signed in | → `{staff, permissions}` |

## Screens

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /overview` | `overview.view` | People, usage, action outcomes (24 h), open counts and an `attention` list `{level,title,detail,go}` |
| `GET /users?q=` | `users.view` | Masked rows |
| `GET /users/:id` | `users.view` | Account, counts, connections (masked), trust levels, notes, activity, privacy requests |
| `POST /users/:id` | per action | `{action, reason, note?}`; `suspend` / `restore` (`users.suspend`; lifting a ban needs Trust & Safety or Super Admin), `ban`, `logout`, `disconnect`, `trust_lower`, `note` |
| `GET /activity?status=&type=&user=` | `activity.view` | Content-free events |
| `GET /controls` | `controls.view` | Action types, integrations, channels, each with `killSwitch` and `affectedUsers`; recent history |
| `POST /controls` | see notes | `{op:'kill', targetType, targetKey, reason}` and `{op:'clear', id, reason}` (`controls.kill_action` for actions, `controls.kill_integration` otherwise); `{op:'request_enable', key, reason}` (`controls.request_high_risk`) |
| `GET /approvals` | `approvals.view` | With requester names and `mine` |
| `POST /approvals/:id` | `approvals.decide` | `{decision:'approve'|'reject', reason}`; your own request is refused (`own_request`) |
| `GET /tickets`, `GET /tickets/:id` | `support.view` | Message and contact are redacted |
| `POST /tickets/:id` | `support.reply` | `{action:'reply', body}`, `{action:'assign_me'}`, `{action:'status', status, reason}`, `{action:'priority', priority, reason}` |
| `GET /privacy` | `privacy.view` | Requests with due dates (30 days) |
| `POST /privacy` | `privacy.process` | `{userId, type:'export'|'deletion'|'correction'|'consent_withdrawal', reason}` |
| `POST /privacy/:id` | `privacy.process` | `{action:'complete'|'run_deletion'|'reject', reason}` |
| `GET /incidents` | `incidents.view` | With timeline |
| `POST /incidents` | `incidents.manage` | `{title, severity:'SEV-1'|'SEV-2'|'SEV-3', components, reason}` → id `INC-n` |
| `POST /incidents/:id` | `incidents.manage` | `{action:'update'|'comms'|'resolve', body}` |
| `GET /usage` | `usage.view` | Daily (14 days) and per model (30 days); cost in USD once prices are set; `ngnPerUsd` |
| `POST /usage` | `usage.configure` | `{prices?:{model:{inUsdPerMTok,outUsdPerMTok}}, ngnPerUsd?, reason}`; stored as new versions |
| `GET /audit?view=users|controls|staff|money&target=` | `audit.view` | Newest first |
| `GET /staff` | `staff.manage` | Keys appear only as `ugk_<prefix>_…`; secrets are never returned |
| `POST /staff` | `staff.manage` | `{name, email?, role, expiresInDays, reason}` → `accessKey`, shown this once |
| `POST /staff/:id` | `staff.manage` | `{action:'issue_key', expiresInDays}` (returns `accessKey` once), `revoke_key {keyId}`, `set_roles {roles}`, `disable`, `enable`; always keeps one Super Admin; you can't disable yourself |

## Phase 2

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /prompts` | `prompts.view` | Live prompt, built-in prompt, versions, routing and its history, allowed models and limits |
| `POST /prompts` | `prompts.edit` | `{op:'draft', text, note}`, `{op:'request_publish', id, reason}` (a different Super Admin approves in Approvals), `{op:'discard', id, reason}`, `{op:'rollback', version, reason}` (only to a version that was live; 0 is built-in), `{op:'routing', routing:{model, effort, maxTokens, timeoutMs, cloudEnabled}, reason}` |
| `GET /tickets/:id` | `support.view` | Now with `channel`, `thread` (incoming messages redacted), `shared` (counts only), `waWindowOpen`, `purged` |
| `POST /tickets/:id` `{action:'reply'}` | `support.reply` | Delivers by the ticket's channel; returns `delivery`: `app`, `sent`, `failed` or `not_configured` |
| `POST /tickets/:id/shared` | `content.view_shared` | `{reason}` → the shared messages (codes, numbers and emails still removed); logged |
| `GET /errors?status=&source=` | `errors.view` | Groups with 24-hour counts and an hourly series |
| `POST /errors/:fingerprint` | `errors.manage` | `{action:'resolve'|'ignore'|'reopen', reason}` |
| `GET /retention` | `retention.view` | Policy, limits, recent runs, whether a scheduler is set |
| `POST /retention` | `retention.configure` | `{op:'set', policy, reason}` or `{op:'run', reason}` |
| `GET /emergency?userId=` | `emergency.request` | Your active grants and pending requests |
| `POST /emergency` | `emergency.request` | `{userId, reason}` (at least 20 characters) → approval request, 1 hour to approve |
| `GET /emergency/:grantId` | `emergency.request` | Server-held data for the user; only the requester, only for 2 hours; logged each time |
| `POST /emergency/:grantId` | `emergency.request` | `{action:'end'}` |

| `GET /alerts` | `alerts.view` | Alerts (firing and recent), rules, channels, last check |
| `POST /alerts` | `alerts.manage` | `{op:'rules', rules:{<rule>:{on, threshold, minVolume, page}}, reason}`, `{op:'test', reason}`, `{op:'check', reason}` |
| `POST /alerts/:id` | `alerts.view` | `{action:'ack'}`: "I'm on it" (also acknowledges in PagerDuty) |
| `GET /analytics` | `analytics.view` | Active people, onboarding funnel, weekly cohorts, feature use, plans, aha rate; groups under 5 hidden |
| `POST /prompts` `{op:'test', version}` | `prompts.edit` | Runs the 20 automatic tests on a version (drafts are tested automatically); `request_publish` fails with `tests_not_passed` until they pass |

Other new routes: `GET|POST /api/cron/alerts` (Bearer `CRON_SECRET`), `POST /api/telemetry/events` (product analytics from the app: fixed names and values only), `POST /api/webhooks/support-email?token=` (Postmark inbound), `GET|POST /api/cron/retention` (Bearer `CRON_SECRET`).

## For the phone (user API)

| Method and path | Notes |
| --- | --- |
| `GET /api/config` | `{policy:{version, disabledActions, disabledIntegrations, cloudChat, trustLevel, status}}` |
| `POST /api/me/trust` | `{level:0|1|2}`, the user's own choice → `{policy}` |
| `POST /api/telemetry/actions` | `{events:[{type, status, errorCode?, latencyMs?}]}`, strict: anything else is rejected |
| `POST /api/privacy/requests` | The user asks for a copy or deletion |
| `GET /api/me/export` | What the server holds about the user, including any emergency access by Ugent staff |
| `POST /api/support` | `{topic, message, contact?, shared?:{consent:true, messages:[{role, text}]}}`; shared messages are encrypted |
| `GET /api/support` | The user's requests and support's replies |
| `POST /api/support/:id` | `{text}`: the user answers support |
| `POST /api/telemetry/errors` | `{errors:[{name, screen, frames, fatal, appVersion, platform}]}`, strict: no message text |

## Checks

`npm run smoke:admin -w @ugent/api` with `SUPER_KEY` and `SUPER2_KEY` set to two Super Admin keys runs 23 end-to-end checks
against a running API.
