# Ugent admin console: staff guide

The admin console is where Ugent staff help users, pause things that are going wrong and keep track of every change.
It never shows anyone's chats, memory, notes or habits: those live only on the user's phone.

## Signing in

Every staff member has their **own access key**, which looks like `ugk_ab3k9xq2_…` (45 characters).

- A Super Admin creates it for you. It is shown to them **once**; they give it to you privately.
- Paste it on the sign-in page. Your key decides your role, so it decides what you see and can do.
- Never share it, paste it into chat or email, or save it in a shared document. If you think someone else has seen it,
  tell a Super Admin straight away so they can revoke it.
- Sessions end after 12 hours, or after 30 minutes without use. Eight wrong keys from one address in 15 minutes
  locks that address out for a while.

## Roles

| Role | Can |
| --- | --- |
| Super Admin | Everything, including staff, access keys, approvals and the data clean-up policy. |
| Support | Tickets (app, WhatsApp, email), user accounts (suspend, sign out, disconnect, lower trust, notes), privacy requests, shared chat messages (with a reason), clean-up status. Sees masked names and contacts only. |
| AI Quality | Activity, AI usage, errors, and AI prompts and routing (drafts, rollback, routing). No accounts. |
| Trust & Safety | Suspend and ban accounts, lower trust, pause actions and integrations, incidents, audit log, shared chat messages, and asking for emergency access. |
| Integrations & Ops | Pause integrations (Google, WhatsApp Business, cloud chat), incidents, errors (resolve and ignore), read AI prompts and routing. |
| Finance | AI usage and cost, model prices and the naira rate. No users or activity. |
| Growth | Home page numbers and product analytics. |
| Analyst | Home page numbers, AI usage and product analytics, read only. |

The server checks the role on every request. The console only hides buttons a role can't use.

## The screens

- **Home**: whether anything needs you, with an Open button for each item, today's numbers in plain words, and shortcuts for your role.
- **Users**: search by name or user ID. Open someone to see their account, trust level, what is connected and recent activity, and to act.
- **Support**: messages from the app, WhatsApp and email, one conversation per person. Replies go back the same way (WhatsApp only within 24 hours of their last message). Phone numbers, emails, card numbers and codes are removed before you see them. If the person shared recent chat messages, you can open them with a reason; that is logged.
- **Agent controls**: pause any action type (for example "Send a WhatsApp or SMS") or integration for everyone within a minute.
  Money actions (pay a bill, buy airtime, send money) stay off until one Super Admin asks and a different one approves.
- **Activity**: what Ugent suggested and did, and whether it worked. Types and outcomes only, never what anyone wrote.
- **Privacy requests**: copies of data and deletions, due within 30 days.
- **Incidents**: open one when something is broken for many people; keep the timeline; record what users were told; resolve.
- **Approvals**: changes that need a second person.
- **AI usage & cost**: cloud AI requests, tokens and cost in dollars and naira. Finance sets prices here.
- **AI prompts & routing**: the instructions every cloud reply follows, and which model answers. AI Quality writes a draft and compares it with the live one; a Super Admin who didn't write it approves it. Going back to an earlier version is one step. Routing (model, effort, longest reply, time limit, cloud on or off) is saved as versions. A prompt can change how Ugent talks, never which actions exist.
- **Errors**: what broke on the servers or in the app, grouped, with counts. Mark resolved (it reopens if it happens again) or ignore.
- **Alerts**: Ugent checks itself every 5 minutes (error spikes, new app crashes, failing actions, cloud AI failing, SEV-1 incidents,
  the clean-up not running). Serious ones page the on-call phone through PagerDuty; all go to the team chat and email. Press
  **I'm on it** to stop the paging. Ops and Super Admins change the rules and can send a test page.
- **Product analytics**: how many people open Ugent each day, how far they get through onboarding, whether they come back, which
  features they use, and upgrades. Totals only; any group smaller than 5 people is hidden. Growth and Analyst roles see this.
- **Prompt tests**: every new prompt draft is run against 20 made-up conversations (each action, refusing payments, scam warnings,
  five languages). It can only be sent for approval at 90% or more, and not more than 5 points below the live prompt. Open
  **Test results** to see what failed and what Ugent said.
- **Staff & access keys**: add people, change roles, issue and revoke keys, disable accounts.
- **Audit log**: every change, who made it, when, why, and what it was before and after. Nobody can edit or delete it.
- **Data clean-up**: how long each kind of record is kept, and the daily runs. Super Admins can change the policy within fixed limits or run it now.

## Emergency access

On a user's page, Super Admins and Trust & Safety can ask for emergency access when someone may be harmed or the law requires it.
Write what is happening and why (at least 20 characters, with any case or police reference). A different Super Admin must approve
within an hour. You then see everything our servers hold about that person (full name, plans, tasks, WhatsApp Business messages,
support conversations, shared messages) for 2 hours. Every view is logged, you can end it early, and the person sees in their
data export that Ugent staff opened their account, when and why. Chats, memory and notes are on their phone and can't be reached.

## Rules everyone follows

1. **Every change needs a reason.** Write a real one ("Mass messaging, 290 contacts in 2 days"), not "test".
2. **Pausing beats guessing.** If an action may be hurting people, pause it, then investigate. Turning it back on takes one click.
3. **Nobody can make Ugent do more for a user than they chose.** Staff can lower a trust level, never raise it, and can't remove the confirmations people see on their phone.
4. **Don't copy user details out of the console** into chat, email or documents.
5. **Use the smallest role** that lets someone do their job.

## Adding staff and keys (Super Admin)

In the console: **Staff & access keys → Add staff member**. Choose the role and how long the key lasts (90 days is recommended).
Copy the key from the next screen and give it to the person privately (in person, or through a password manager share).

To replace a key (lost laptop, leaked key): **New key** for that person, give them the new key, then **Revoke** the old one.
Revoking signs out anyone using that key on their next click.

When someone leaves: **Disable** them. Their keys stop working at once.

Ugent always keeps at least one Super Admin, and you can't disable yourself.

### The very first Super Admin

The first key is made on the server, because there is no one to sign in yet:

```bash
npm run admin:create-staff -w @ugent/api -- --name "Ope Adeyemi" --role super
```

It prints the key once. Run it again with `--role` set to any role to add more people without the console.

## The demo

`npm run build:demo -w @ugent/admin` makes `apps/admin/dist-demo/index.html`: the same console with made-up data, a pretend
server that follows the same rules, and one demo key per role on the sign-in page. Nothing in it touches real users.
