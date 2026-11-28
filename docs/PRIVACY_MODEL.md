# Ugent privacy model for staff tools

The rule: **staff can run Ugent without reading what people say to it.** When in doubt, the console shows less.

## What never leaves the phone

Chats, memory ("remember that…"), notes, habits, the people someone calls or messages and the places they go.
The admin API has no endpoint that returns them, so no role can see them.

## What the server keeps, and what staff see of it

| Data | On the server | What staff see |
| --- | --- | --- |
| Account | Name, language, plan, platform, status, trust level, last seen | Short name ("Adaeze O."), never the full name |
| Plans and tasks | Synced for backup | Counts only |
| Connections | Google tokens (encrypted at rest by the provider), WhatsApp Business number | Which services are connected; numbers masked (`+234 803 ••• ••67`) |
| Support tickets (app, WhatsApp, email) | The messages the person sent, and staff replies | Redacted: phone numbers, emails, card and account numbers, codes, PINs, passwords and the user's own name removed |
| Chat messages shared with support | Only if the person switches it on, at most 10, encrypted (AES-256-GCM) | Counts only, until a staff member with the right role opens them with a reason (logged). Deleted when the ticket has been closed 14 days, or after 90 days |
| Errors | Error type, place, code locations; server messages with values removed | The same. Phone reports have no message at all, and people can turn them off |
| Product analytics | Which features each person used on which day (one row per feature per day), how far they got in onboarding | Totals only; groups under 5 hidden. People can turn it off ("Help improve Ugent"). Detailed rows deleted after 90 days |
| Alerts | Counts and places (e.g. "64 errors in 15 minutes at /(tabs)/chat") | The same; nothing about any person goes to PagerDuty, chat or email |
| Prompt tests | Made-up conversations and Ugent's replies to them | The results; no user data is used |
| Agent activity | Action type, outcome, error code, timing, model | Exactly that, with a fixed summary ("Reschedule (traffic) · 2 plans"). Never message text, names or numbers |
| Phone telemetry | Action type, fixed status, error code from a short list | Same. The server rejects any extra field, so free text can't arrive |
| AI usage | Tokens, model, latency, cost | Totals and per-model figures |
| Audit log | Who, when, why, before and after | Super Admin and Trust & Safety |

## Logs

Server logs carry a request ID and the error type, never request bodies, tokens, SQL values or user content.

## Access and accountability

- One personal access key per staff member, stored only as a fingerprint, revocable, expiring.
- Least privilege: 8 roles. Finance, Growth and Analyst never see individual users.
- Every change needs a written reason and is recorded in the same database transaction as the change.
- The audit log is append-only: the database refuses updates and deletes, for everyone.
- Staff can lower a user's trust level but never raise it, and can't remove the confirmations people see before calls,
  messages or payments.
- Money actions need two different Super Admins.

## People's rights (Nigeria Data Protection Act 2023)

- **Copy of their data**: in the app, Settings → Privacy and memory → Copy all my data (from the phone), and
  `GET /api/me/export` for what the server holds.
- **Deletion**: in the app (Delete my account and data), or logged by Support. Deletion removes the account and
  everything it owns; activity totals are kept without the user ID.
- Requests made outside the app are logged in **Privacy requests** and answered within 30 days.

## How long things are kept

A daily clean-up removes detail older than the policy (see Data clean-up in the console), after adding it to daily totals:
agent activity and AI usage 30 days, WhatsApp Business messages 30 days, error reports 30 days, support conversations 14 days
after the ticket closes, the audit log 7 years. The policy can only change within fixed limits, and every change is versioned.

## Emergency access

For a real emergency (someone may be harmed, or a legal order), a Super Admin or Trust & Safety asks with a written reason, a
different Super Admin approves, and the requester alone sees what our servers hold about that one person for 2 hours. Every view
is logged, and the person sees it in their data export. It cannot reach chats, memory or notes, because those never leave the phone.
