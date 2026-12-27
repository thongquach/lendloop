# LendLoop

**Borrow what you need. Lend what you don't.** A neighborhood tool-lending board with automated
emails for requests and overdue loans.

Next.js 16 (App Router), Clerk, Convex, n8n and TypeScript.

- **Visitors** see which tools are available: name and category only.
- **Members** list tools, request them for a date range, approve or decline requests, and mark
  loans returned. Each loan shows its recent automation activity, such as "Reminder sent 2 days ago".
- **Admins** can also remove any listing, see all loans, mark Trusted Lenders, and see whether the
  automations are healthy.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|Clerk session token| C[(Convex<br/>data and rules)]
  C -->|"1. signed webhook"| W1[n8n: loan status notification]
  W1 -->|email| M[SMTP / Mailpit]
  W1 -->|"signed result"| C
  W2[n8n: daily overdue reminders] -->|"2. signed claim"| C
  W2 -->|email| M
  W2 -->|"signed result"| C
  W1 -. on failure .-> E[n8n: workflow errors]
  W2 -. on failure .-> E
  E -->|"signed failure report"| C
  E -->|email operator| M
```

| Path                                      | What it holds                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| `app/`, `components/`                     | Pages and UI                                                              |
| `convex/tools.ts`, `loans.ts`, `users.ts` | The rules: who may do what                                                |
| `convex/notifications.ts`                 | Outgoing messages, retries, reminder claims, results                      |
| `convex/http.ts`                          | The three signed endpoints n8n calls                                      |
| `convex/lib/signing.ts`                   | HMAC signing and verification                                             |
| `n8n/workflows/`                          | The three exported workflows                                              |
| `scripts/n8n-setup.mjs`                   | Creates the n8n credentials and imports the workflows                     |
| `tests/`                                  | Access rules and integration tests, run against the real Convex functions |

### Workflows

1. **Loan status notification.** Creating a request or changing its status writes a `notifications`
   row in the same transaction, then calls the n8n webhook. n8n verifies the signature, answers
   202, emails the right person and reports the result back.
2. **Overdue reminders.** Every day at 09:00, n8n claims the overdue loans that have no reminder yet
   today, emails each borrower and reports each result. One bad address does not stop the others.
3. **Workflow errors.** Runs when either of the others fails. It records the failure in Convex, where
   admins see it, and emails the operator.

## Local setup

You need Node 22 or later, pnpm, Docker and a free [Clerk](https://clerk.com) account. Convex runs
locally, so its account is optional.

**1. Install**

```bash
pnpm install
cp .env.example .env.local
cp n8n/.env.example n8n/.env
```

**2. Clerk.** Create an application, put its two keys in `.env.local`, then activate the
[Convex integration](https://dashboard.clerk.com/apps/setup/convex) and copy the Frontend API URL.

Clerk leaves the name and email out of its session token, and LendLoop needs them to send emails.
Open [Sessions](https://dashboard.clerk.com/~/sessions). Under "Customize session token", keep the
`aud` line that the integration added, add the other two, and save:

```json
{
  "aud": "convex",
  "name": "{{user.full_name}}",
  "email": "{{user.primary_email_address}}"
}
```

**3. Convex.** Generate the two shared secrets with `openssl rand -hex 32` and put them in `n8n/.env`,
together with a third value for `N8N_ENCRYPTION_KEY`. Then give Convex its settings.

Choose "Start without an account" when asked. If you are already logged in to Convex, first run
`export CONVEX_AGENT_MODE=anonymous` in this terminal and in the one that runs `pnpm backend`.
Otherwise you get a cloud deployment, which cannot reach n8n on your machine.

```bash
npx convex init
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
npx convex env set N8N_WEBHOOK_URL http://127.0.0.1:5678/webhook/lendloop/loan-status
npx convex env set CONVEX_TO_N8N_SECRET
npx convex env set N8N_TO_CONVEX_SECRET
```

The last two ask for a value: paste the matching secret from `n8n/.env`.

**4. Run,** each in its own terminal:

```bash
pnpm backend
pnpm dev
docker compose --env-file n8n/.env up
```

Open <http://localhost:3000>. Emails arrive in Mailpit at <http://127.0.0.1:8025>.

**5. Make yourself an admin,** after signing in once:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### Try the reminders without waiting

Approve a loan, then move it into the past and run the workflow by hand:

```bash
npx convex run demo:makeOverdue
docker compose --env-file n8n/.env exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=lendloopOverdue1
```

Run the second command again: nothing more is sent that day.

### Settings

| Variable                                                | Where                 | Purpose                            |
| ------------------------------------------------------- | --------------------- | ---------------------------------- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local`          | Clerk                              |
| `NEXT_PUBLIC_CONVEX_URL`                                | `.env.local`          | Written by `convex init`           |
| `CLERK_JWT_ISSUER_DOMAIN`                               | Convex                | Whose sign-in tokens Convex trusts |
| `N8N_WEBHOOK_URL`                                       | Convex                | Where status changes are sent      |
| `CONVEX_TO_N8N_SECRET`                                  | Convex and `n8n/.env` | Signs calls from Convex to n8n     |
| `N8N_TO_CONVEX_SECRET`                                  | Convex and `n8n/.env` | Signs calls from n8n to Convex     |
| `N8N_ENCRYPTION_KEY`                                    | `n8n/.env`            | Encrypts n8n's stored credentials  |

Optional n8n settings (SMTP, sender, operator, timezone) are listed in `n8n/.env.example`.

### Troubleshooting

- **"The server could not confirm your sign-in."** The Clerk Convex integration is not activated, or
  `CLERK_JWT_ISSUER_DOMAIN` is wrong.
- **"Your sign-in has no email address."** The session token claims from step 2 are missing. After
  saving them, sign out and in again.
- **A notice stays "queued" or fails.** Check that n8n is running and that both secrets match.
  Admins see the reason under Automation health.
- **n8n cannot reach Convex on Linux.** A host firewall may be blocking containers from port 3211:
  allow it. Otherwise, use a Convex cloud deployment and set `CONVEX_SITE_URL_FOR_N8N` to
  its `https://<name>.convex.site` URL. Convex then also needs a public URL for the n8n webhook.

### Checks

```bash
pnpm test
pnpm typecheck
pnpm lint
```

## Security decisions

- **Rules live in Convex.** Every function checks the caller itself. Hiding a button is only
  convenience. The tests call the functions directly as the wrong user.
- **Roles cannot be self-assigned.** They are stored in Convex, never read from the client or the
  token, and `users.setRole` is internal, so only someone with deployment access can use it.
- **Both directions are signed** with HMAC-SHA256 over `timestamp.METHOD.path.body`. Including the
  path stops a signed body being replayed to another endpoint, and signatures expire after five
  minutes. Each direction has its own secret, so a leak of one does not open the other.
- **Signatures are checked before the body is parsed,** in constant time.
- **No secrets in the repo.** Workflow exports hold only credential references. The setup script
  creates the credentials from environment variables, and n8n encrypts them.
- **n8n's code nodes cannot read environment variables,** which is its default and stays on.

### Data minimization

- The public query returns the names and categories of available tools: no ids, owners or
  descriptions.
- Members see each other's first name only, never an email address. Admins see both.
- n8n receives the recipient's first name and email, the tool and the dates. It is not told who the
  other person is.
- n8n does not store successful runs. Failed runs are deleted after a week.
- Failure reports have email addresses stripped before they are stored or sent.

## Reliability

- **Nothing is lost if n8n is down.** The message row is saved with the loan change, and delivery is
  tried five times over about 20 minutes. After that it is shown to admins as failed.
- **Retries do not create duplicates.** Each message has a unique key, such as
  `reminder:<loan>:<date>`. Repeating a result changes nothing, and "sent" is final.
- **Reminders are claimed.** A retry of the same run gets the same reminders, a parallel run gets
  none, and a crashed run's claim expires after 15 minutes.
- **Silence is visible.** Admins see when the reminder workflow last ran, with a warning after 26
  hours, any message n8n accepted but never reported on, and any whose sending was cut off.

### Known limits

- Email is delivered _at least_ once. If an email goes out but its result cannot be reported, running
  the workflow again more than 15 minutes later on the same day sends it again.
- One run sends at most 100 reminders, oldest first. A full batch fails the run on purpose, so the
  operator knows to run it again.
- Loan days are calendar days compared in UTC, so a loan can count as overdue a few hours early or
  late depending on where you live.
- Lists show the newest 200 items, and the public page up to 60 available ones of those. There is no pagination.

## What I would change for production

- **Hosting:** Convex cloud and n8n behind HTTPS with its editor on a private network, on Postgres
  instead of the default SQLite.
- **Email:** a provider with an idempotency key, which would close the duplicate case above, plus
  bounce handling and an unsubscribe option.
- **Secrets:** a secret manager, and accepting two secrets at once so they can be rotated without
  downtime.
- **Monitoring:** an alert from outside n8n when the daily run is missed. Today that shows only on the
  admin page.
- **Abuse:** rate limits on listings and requests, and an audit log of admin actions.
- **Privacy:** account deletion that also clears the Convex profile, and a retention period for old
  loans.
- **Scale:** pagination, a time zone per neighborhood, and paged reminder claims.
- **Delivery:** CI, end-to-end tests against a Clerk test instance, and a strict script policy (CSP).
