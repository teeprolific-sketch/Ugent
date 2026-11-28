# Launching Ugent: where the admin lives and how staff get in

## The short version

- **The admin is not in the Ugent app.** Not in onboarding, not in Settings, not behind a hidden tap. The app on people's
  phones has no admin screens and no admin code. It only talks to the user API (`/api/...`).
- **Staff use a separate website:** `https://admin.ugent.app` (the console), which talks to `https://admin-api.ugent.app`
  (the admin API). Neither is linked from the app, the website or the app stores, and both tell search engines not to list them.
- **Only staff devices can even open it** (Cloudflare Access in front of both addresses), and then each person signs in
  with **their own access key**. Their role decides what they see and can do. Every change is in the audit log.

```
 People's phones ──► api.ugent.app ──────────► /api/*      (the app; /admin/* answers "not found" here)
 Staff laptops ──► Cloudflare Access ──► admin.ugent.app        (the console: three static files)
                                    └─► admin-api.ugent.app ──► /admin/v1/*  (staff only; nothing else answers here)
```

## Where to put it

| Address | What | Where to host |
| --- | --- | --- |
| `admin.ugent.app` | The console (`apps/admin/dist`: `index.html`, `app.js`, `styles.css`, plus `_headers` and `robots.txt`) | Cloudflare Pages (recommended, free), Netlify, or any static host |
| `admin-api.ugent.app` | The same API server as the app, under a second hostname | Wherever the API runs; point a second DNS name at it |

Set on the API server:

```
STAFF_AUTH_SECRET=<openssl rand -base64 48>
ADMIN_API_HOST=admin-api.ugent.app
ADMIN_ALLOWED_ORIGINS=https://admin.ugent.app
ADMIN_CONSOLE_URL=https://admin.ugent.app
```

With `ADMIN_API_HOST` set, the app's hostname (`api.ugent.app`) answers "not found" for every admin address, and
`admin-api.ugent.app` answers nothing except the admin API. If `STAFF_AUTH_SECRET` is missing, the admin API does not exist at all.

Build the console against the admin API and upload `apps/admin/dist`:

```bash
ADMIN_API_URL=https://admin-api.ugent.app npm run build -w @ugent/admin
```

The `_headers` file (read by Cloudflare Pages and Netlify) stops the console being shown inside other sites, lets it talk only
to the admin API, and turns off caching and search indexing. On another host, copy those headers into its configuration.

### Lock the door with Cloudflare Access (recommended)

1. Put `ugent.app` on Cloudflare (free plan is enough).
2. Zero Trust → Access → Applications → add a **self-hosted** application for `admin.ugent.app` **and** `admin-api.ugent.app`.
3. Policy: allow only Me AI staff emails (for example, emails ending in `@meai.africa`), with a one-time PIN or Google sign-in,
   and require a managed device if you have them.
4. In the application's CORS settings, allow the origin `https://admin.ugent.app`, allow credentials, and allow the
   `authorization` and `content-type` headers. The console sends the Access cookie with every call to the admin API.

Without Access, set `ADMIN_IP_ALLOWLIST` to your office or VPN addresses instead. Either way, staff still need their key.

## How staff get in

1. **First Super Admin (once, on the server):**
   ```bash
   npm run admin:create-staff -w @ugent/api -- --name "Founder Name" --role super
   ```
   It prints that person's access key once. Do the same for a second founder: some changes need two different Super Admins.
2. **Everyone else:** a Super Admin opens Staff & access keys → Add staff member, picks the smallest role that fits
   (Support, AI Quality, Trust & Safety, Integrations & Ops, Finance, Growth, Analyst), and passes the key to the person privately.
3. **Signing in:** open `https://admin.ugent.app`, pass Cloudflare Access, paste the key. Sessions last up to 12 hours,
   or 30 minutes without use.
4. **Keys expire** (90 days by default). Issue a new one before then. **When someone leaves:** Disable them; their keys stop at once.
5. **Lost laptop or leaked key:** Revoke it. Anyone using it is signed out on their next click.

## Launch-day checklist

- [ ] Migrations run (`npm run db:migrate -w @ugent/api`).
- [ ] `STAFF_AUTH_SECRET`, `ADMIN_API_HOST`, `ADMIN_ALLOWED_ORIGINS`, `ADMIN_CONSOLE_URL` set; `admin-api.ugent.app` DNS points at the API.
- [ ] Console built with `ADMIN_API_URL` and uploaded to `admin.ugent.app`; Cloudflare Access protects both addresses.
- [ ] Two Super Admins created; their keys stored in a password manager, not chat.
- [ ] Staff added with the right roles.
- [ ] `DATA_ENCRYPTION_KEY` and `CRON_SECRET` set. Scheduler calls `/api/cron/retention` daily and `/api/cron/alerts` every 5 minutes
      (both with `Authorization: Bearer <CRON_SECRET>`).
- [ ] Alerts: PagerDuty integration key in `ALERT_PAGERDUTY_ROUTING_KEY` with an on-call rota; team chat webhook in `ALERT_WEBHOOK_URL`;
      `ALERT_EMAIL_TO`. In Alerts, **Send a test page** and check the phone rings.
- [ ] Support inboxes: support WhatsApp number and Postmark set (see `ADMIN_CONFIG.md`); send a test message to each.
- [ ] AI usage & cost: set model prices and the naira rate.
- [ ] AI prompts & routing: **Test it** on the live prompt so new drafts have a score to beat.
- [ ] Home shows "Everything is running normally".

## What people using the app see

Nothing of this. Their onboarding is: welcome, language, daily rhythm, hustle, privacy choices, done. The app counts how far people
get through those steps and which features they use each day (no content, and they can switch it off in Privacy and memory),
and it sends crash reports without any message text. Staff see those only as totals.
