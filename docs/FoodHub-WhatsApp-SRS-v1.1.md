# FoodHub | WhatsApp order messaging (pilot)

**Software Requirements Specification · v1.1 · 1 January 2027 · Draft for review**

## 0. Changes from v1.0

- Scope reduced to a test pilot: linking, consent, order messages, cancellation, HELP.
- Redis/BullMQ and a separate worker replaced by a MongoDB outbox and in-process poller.
- Routes marked as existing or new, based on a code review of the repository.
- Money stays in whole rupees. Errors keep the existing `{ "message": "..." }` shape.
- Added demo account protection, Git workflow, test-first rules and AI agent limits.

## 1. Goal

A consenting test customer places an order, receives the summary on WhatsApp, receives status updates, opens a secure link to track or cancel, and can send HELP or STOP.

Rules that always hold:

1. A WhatsApp failure never blocks checkout or changes an order.
2. Nothing is sent without a verified number and consent.
3. No customer can see another customer's data.

The pilot uses Meta's test number and at most 5 allowlisted recipients. Production use needs a separate review of sender, cost, privacy and hosting.

## 2. Current system (baseline)

Confirm this against `main` before starting.

| Area | Today |
|---|---|
| Stack | React (Vite) on Vercel, Express 5 and Mongoose 9 on Render, MongoDB Atlas, optional Upstash Redis cache |
| Roles | `customer`, `owner`. No admin or support role |
| Order states | `placed` → `preparing` or `cancelled`; `preparing` → `delivered` or `cancelled` |
| Order routes | `POST /api/orders`, `GET /api/orders/my`, `PATCH /api/orders/:id/status` (owner) |
| Reviews | `POST /api/reviews` |
| Money | Whole rupees |
| Missing | Single order API and page, customer cancellation, order reference, phone number, tests |
| Indexes | `autoIndex: false`, so nothing is indexed automatically |

## 3. Scope

**In:** number linking, two consent choices, STOP, 4 order messages, order detail and cancel pages, webhook, delivery status, HELP reply.

**Out:** ordering or cancelling in chat, payments, AI replies, staff inbox, tickets, feedback, reorder, cart recovery, campaigns, coupons, analytics dashboard. See the appendix.

## 4. Functional requirements

### 4.1 Linking and consent

| ID | Requirement |
|---|---|
| ID-01 | Checkout works without a number or consent. Both consent choices default to off. |
| ID-02 | A signed-in customer enters a number (E.164) and receives a single-use code to send to FoodHub on WhatsApp. The sender must match the number, and the same account confirms on the website. |
| ID-03 | Code expires in 10 minutes. Max 5 failed attempts, 3 new codes per 15 minutes per account and number. Store only a digest. Enforce limits in MongoDB, not memory. |
| ID-04 | Separate unchecked choices for order updates and for offers. Record source, text version and time of each change. Offers are stored but nothing promotional is sent in the pilot. |
| ID-05 | `STOP` or `UNSUBSCRIBE` disables all proactive messages. `STOP OFFERS` disables offers only. Case-insensitive, handled before any other reply. |
| ID-06 | Changing or unlinking a number revokes the old link and cancels pending messages. |
| ID-07 | Demo accounts (`customer@foodhub.com`, `owner@foodhub.com`, configurable) cannot link a number. Their passwords are public. |
| ID-08 | One active account per number. Recheck link and consent just before every send. |

### 4.2 Orders

| ID | Requirement |
|---|---|
| OR-01 | Each committed order event is saved in the same write as the order change. No event for a failed order. |
| OR-02 | Receipt shows reference, restaurant, up to 3 items plus remaining count, total, payment method and link. Never say payment was received. No address or private data. |
| OR-03 | One message each for preparing, delivered and cancelled. Drop outdated updates by rechecking order state before sending. |
| OR-04 | `/orders/:id` shows status, items, total and Help. Refresh every 15 seconds while visible and on focus. Stop at delivered or cancelled. |
| OR-05 | `/orders/:id/cancel` requires an explicit confirm. Opening or refreshing the page never cancels. |
| OR-06 | Customers cancel only while `placed`, using one conditional update on id, owner and status. The loser of a race gets 409. Owner rules stay unchanged. |
| OR-07 | Store `cancelledBy`, reason and time. Update the Orders page text, which currently says every cancellation was by the kitchen. Call the existing order cache clear. Repeating a customer cancellation returns the earlier result. |
| OR-08 | Links require the normal login and return to the order after sign-in. Another customer's order returns 404. |

### 4.3 Help

| ID | Requirement |
|---|---|
| HP-01 | `HELP` or an unrecognized message returns a fixed reply with a My orders link and a configured support contact. No order data in the reply. |
| HP-02 | Free-form replies are sent only within 24 hours of the customer's last message. |

## 5. Interfaces

| Method and path | Status | Purpose |
|---|---|---|
| `GET /api/orders/:id` | New | Own order with `allowedActions` |
| `PATCH /api/orders/:id/cancel` | New | Customer cancellation with reason |
| `POST /api/whatsapp/link-challenges` | New | Create code |
| `POST /api/whatsapp/link-challenges/:id/confirm` | New | Complete linking |
| `GET, PATCH, DELETE /api/users/me/whatsapp` | New | View, change, unlink |
| `GET, POST /api/webhooks/whatsapp` | New | Meta verification and events |
| `POST /api/orders`, `PATCH /api/orders/:id/status` | Existing | Add event only; request and response unchanged |

Webhook rules:

- Point Meta directly at the Render URL, not the Vercel rewrite.
- Mount the webhook before the global `express.json()` so the signature is checked on raw bytes.
- Reject invalid signatures. Process every event in a batch, save, then acknowledge.
- Deduplicate by provider message ID. A late status never overrides `delivered` or `read`.

Templates (utility): `foodhub_order_placed`, `foodhub_order_preparing`, `foodhub_order_delivered`, `foodhub_order_cancelled`. Variables contain no line breaks. A missing or rejected template blocks the send; never replace it with free text.

## 6. Design

```mermaid
flowchart LR
  W[Website] --> API[Express API]
  API --> DB[(MongoDB: orders with events)]
  DB --> P[In-process poller]
  P --> WA[WhatsApp Cloud API]
  WA --> H[Webhook] --> DB
```

| Data | Contents |
|---|---|
| Order (extended) | `events[]` (id, type, state, attempts, nextAttemptAt, leaseUntil), `cancelledBy`, `cancelReason`, `cancelledAt` |
| `WaBinding` | User, phone, verified time, consents and their history |
| `WaChallenge` | User, phone, code digest, expiry, attempts |
| `WaMessage` | Event, provider ID, template, status history, error |
| `WaInbound` | Provider message ID, sanitized metadata, expiry |

- The display reference is `FH-` plus the last 8 characters of the order ID. It is never used for access.
- The poller claims one event at a time atomically with a lease, so a restart or second instance does not double-claim.
- Retry transient errors 3 times (about 30 s, 2 min, 10 min). If a send result is unknown, mark it `uncertain` and do not resend automatically.
- Create only the new indexes, through an explicit script, after checking for duplicates. Do not add the course's deliberately missing indexes.
- Env settings: `WA_MODE` (`mock` default, `test`), `WA_SEND_ENABLED`, token, phone number ID, app secret, verify token, recipient allowlist.
- Render free services sleep when idle. Use an uptime monitor on `/health`. Delays are still acceptable in the pilot.

## 7. Non-functional requirements

| ID | Requirement |
|---|---|
| NF-01 | No Meta or Redis call is required inside checkout. |
| NF-02 | Logs contain no tokens, codes, full numbers or message bodies. |
| NF-03 | `WA_SEND_ENABLED=false` stops sending while STOP is still processed. |
| NF-04 | Secrets stay server-side. The server starts without WhatsApp settings, in mock mode. |
| NF-05 | New pages work at 360 px and by keyboard. |
| NF-06 | Every message may be billable in production. Check current Meta rates before leaving test mode. |

## 8. Development workflow

### 8.1 Branches and commits

- `main` is always deployable. Nobody commits to it directly.
- One GitHub issue → one branch → one pull request. Example: `feat/wa-02-order-cancel`.
- Each commit does one thing, passes on its own where possible, and can be reverted alone.
- Commit order inside a branch: `test:` (failing) → `feat:` (passing) → `refactor:` (optional).
- Merge with a merge commit, not squash, so small commits survive.
- Roll back a commit with `git revert <sha>`, or a whole merge with `git revert -m 1 <sha>`. Never force-push shared branches.
- New behaviour stays off (`WA_SEND_ENABLED=false`) until its phase passes, because `main` deploys.

### 8.2 Test-first rules

Tools: `node:test`, `supertest`, `mongodb-memory-server`, and a fake WhatsApp adapter. Tests never call Meta or the live database.

1. Before changing anything, write **baseline tests** for current checkout, owner status updates, My orders, reviews and auth. These must pass on untouched code.
2. For each new requirement, write the test first, run it, and confirm it fails for the expected reason.
3. The human reviews the tests against this SRS before code is written.
4. Write the smallest code that passes.
5. Do not delete, skip, weaken or rewrite an approved test to make code pass. If a test is wrong, stop, explain, and get approval in a separate commit.
6. A pull request merges only when the full suite passes in CI.

### 8.3 Limits for AI agents

Each issue carries a task card:

> **Requirement IDs:** …
> **May change:** listed files and folders
> **Must not change:** everything else
> **Done when:** listed tests pass

- Read the relevant files before editing. Never invent an API, field, env variable or Meta parameter; check the code or official docs, or ask.
- Change only listed files. If another file is needed, stop and ask first.
- No unrelated refactoring, renaming, reformatting or dependency upgrades.
- Do not change auth, ownership checks, rate limits, security headers, seed or analytics code unless the task card names it.
- Do not change existing request or response formats.
- Never read or commit `.env` files or secrets, run the seed, touch production data, push to `main` or merge.
- Report what was changed, which tests ran and their real output, and what remains unverified.

Written rules can be ignored, so enforce them: protect `main` on GitHub, require CI and a human review, and check `git diff --name-only main...HEAD` against the task card.

## 9. Execution plan

Each row is one or more small branches.

| Phase | Work | Tests written first |
|---|---|---|
| 0 | Test setup, CI, baseline tests, Meta app and test number | Baseline suite |
| 1 | Order API, cancel API, order and cancel pages | T01–T03 |
| 2 | Webhook verify, signature, inbound storage | T04–T05 |
| 3 | Linking, consent, STOP | T06–T08 |
| 4 | Mock adapter, order events, poller, templates, status updates | T09–T11 |
| 5 | HELP, kill switch, log check, real test-number run | T12–T13 |

## 10. Acceptance tests

| Test | Covers | Expected |
|---|---|---|
| T01 | OR-08 | Owner of the order sees it; stranger gets 404; signed-out user returns after login |
| T02 | OR-05, OR-06 | Cancel races "preparing": one wins, other gets 409; GET never cancels |
| T03 | OR-07 | Actor and reason stored, cache cleared, repeat has no new effect |
| T04 | Webhook | Wrong signature rejected |
| T05 | Webhook | Replayed batch has no second effect; late status does not regress |
| T06 | ID-02, ID-03 | Wrong sender, expired, reused and rate-limited codes fail |
| T07 | ID-07, ID-08 | Demo account and already-linked number rejected |
| T08 | ID-01, ID-04, ID-05, ID-06 | Without consent nothing is sent; STOP and unlink suppress pending work |
| T09 | OR-01, OR-02 | Rejected order creates no event; long order truncates correctly; no "paid" wording |
| T10 | OR-03 | Outdated preparing message suppressed after cancellation |
| T11 | NF-01 | Meta failure, restart and unknown result: checkout succeeds, no blind resend |
| T12 | HP-01, HP-02 | Fixed reply inside window only, no order data |
| T13 | NF-02 to NF-05 | Kill switch works, logs clean, mock start works, 360 px and keyboard pass |

## 11. Release and rollback

Release when T01–T13 and the baseline suite pass, and one real order has been checked end to end on an allowlisted phone. To roll back, set `WA_SEND_ENABLED=false`, then revert the merge. Keep consent and opt-out records.

## 12. Open decisions

- Support contact shown by HELP.
- Retention for inbound events (proposed 30 days) and consent history.
- Cancellation reason choices.

---

## Appendix: deferred requirements (from v1.0, not part of this pilot)

Kept for later reference. Do not implement these. Revise them against sections 2, 6 and 8 before scheduling: they assume minor currency units, queues and roles that do not exist.

### 3.3 WhatsApp help and staff inbox

| ID | Required behaviour |
|---|---|
| HD-01 | HELP opens deterministic choices for order status, payment, missing or wrong items, quality, cancellation help and a human agent. Provide numbered text fallback and accept a direct request for an agent at any point. |
| HD-02 | For a verified sender, identify the order from validated message context or ask the customer to select among their own recent orders. Never silently assume the most recent order. Unknown senders receive general help and a secure sign-in path only. |
| HD-03 | Give tracking and cancellation links for those actions. For complaints ask for a short description, warn against sharing payment secrets, create one ticket and return its reference. Duplicate webhook delivery shall not duplicate a ticket. |
| HD-04 | Staff shall see a scoped queue, status, assigned agent, relevant order summary, chronological conversation, reply composer and delivery state. Support open, assigned, waiting for customer, resolved and reopened states. Log assignment and resolution. |
| HD-05 | Agent claim shall be atomic. During human handoff suspend automated FAQ replies while continuing opt-out processing. Show an honest away response outside configured hours, preserve the queue and provide a configured alternate support contact. |
| HD-06 | Track the last inbound WhatsApp message. Disable free-form replies outside the provider service window. If permitted, use an approved case-specific follow-up template or wait for customer contact. Never claim the agent replied if delivery failed. |
| HD-07 | Escalate after two unrecognized responses. For unsupported media, acknowledge the limitation and ask for text or offer agent assistance. Keep order details out of unauthorized queues. |

### 4. P1 functional requirements

### 4.1 Feedback and repeat orders

| ID | Required behaviour |
|---|---|
| FB-01 | Schedule one invitation 30 minutes after delivery. Require order messaging consent, delivered state and no existing review. Check eligibility again at dispatch. Expire the invitation job after 24 hours. |
| FB-02 | The website shall accept one owner-authenticated review per delivered order. Require an integer overall score of 1–5. Allow optional food and packaging scores of 1–5 and a plain-text comment up to 1,000 characters. Reuse existing review logic where compatible. |
| FB-03 | Show a web acknowledgment for every submission. Scores 4–5 qualify for a single non-promotional thank-you when permitted. Score 3 allows optional improvement notes. Scores 1–2 open or attach to a complaint and alert the assigned team. Never condition review visibility or rewards on a positive score. |
| FB-04 | Suppress promotions while a complaint is unresolved. A ticket resolution shall not automatically resend old offers. A missing review shall not trigger repeated reminders. |
| RE-01 | Reorder opens a website preview of the customer's delivered order. Recheck restaurant, item availability, quantities and current prices. Show unavailable lines and price changes. Do not add substitutes automatically. |
| RE-02 | Require confirmation before modifying the cart, especially when switching restaurants. Keep the original cart if declined. No available items means no mutation. Checkout always requires a separate action. |

### 4.2 Cart recovery and campaigns

| ID | Required behaviour |
|---|---|
| CT-01 | Synchronize signed-in carts to the server using restaurant, item IDs, quantities, version and last meaningful change. Enforce the one-restaurant rule. Preserve guest checkout behaviour and never message anonymous carts. |
| CT-02 | After 45 minutes without a cart change, consider one reminder per abandonment episode. Edits reset the timer. Viewing a page does not reset it. A sent reminder blocks another for that cart until checkout or clearing, with an additional 24-hour customer cooldown. |
| CT-03 | Suppress on checkout, empty cart, stale version, unavailable restaurant, no purchasable items, withdrawal or expiry. Expire after 24 hours. Opening an old reminder loads the current cart and never resurrects purchased items. |
| MK-01 | A delivered order starts a retention cycle. Schedule at most one return invitation after seven days and one comeback offer after 30 days without a newer order. New orders cancel the old cycle. Users with no delivered orders do not qualify. |
| MK-02 | Campaign managers shall select an authorized audience, approved template, language, destination, coupon, start and end, recipient ceiling and spend cap. Show estimated eligible count, exclusions, sample rendering and estimated cost before explicit launch. |
| MK-03 | Support draft, scheduled, running, paused, completed and cancelled states. Pause stops new submissions. Resume rechecks current eligibility and avoids duplicates. Cancellation is terminal. Audit edits and launches. |
| MK-04 | The server shall enforce coupon dates, minimum spend, restaurant, account eligibility, usage limits and stacking rules at checkout. A link may preselect an offer. Opening it does not redeem it. Explain invalid or expired offers without clearing the cart. |
| MK-05 | Allow at most two marketing deliveries or pending reservations per customer in a rolling seven-day period. Use a shared atomic limit across cart, retention and bulk jobs. Defer marketing during 21:00–10:00 Asia/Kolkata. Drop expired messages. |
| MK-06 | Exclude unverified, opted-out, blocked and unresolved-complaint recipients. Suppress return campaigns during active orders. Prioritize cart recovery over general offers when jobs compete. Never convert suppressed marketing into a utility message. |
| MK-07 | Require a configured rate and budget before paid campaigns. Reserve estimated cost before dispatch, reconcile with billing data when available and halt on exhaustion. Failed or unknown cost estimates block launch. |

### 7. Measurement and reporting

**AN-01 · P0** Operations shall see queue age, failed jobs, webhook failures, delivery counts, pending tickets and first human response time. Filter by date, purpose and authorized restaurant.

**AN-02 · P1** Campaign managers shall see aggregate campaign performance and suppression reasons. Exclude tests and duplicates. Show unknown or unavailable data separately. A zero denominator displays “No data”.

| Metric | Definition |
|---|---|
| Delivery rate | Unique delivered or read messages divided by provider-accepted messages |
| Observed read rate | Unique read receipts divided by delivered messages, subject to receipt availability |
| Feedback response | Unique invited orders reviewed within seven days divided by orders with delivered invitations |
| Customer satisfaction | Reviews scoring 4 or 5 divided by all valid overall scores. Show sample size |
| Cart recovery | Reminded carts purchased within 24 hours of delivered reminder divided by reminded carts with delivered messages |
| Campaign conversion | Unique recipients completing a qualifying order within seven days of a delivered campaign divided by unique delivered recipients |
| Repeat purchase | Customers with a further delivered order within 30 days divided by first-time customers with a complete 30-day observation period |
| Spend | Estimated delivered charges by category and currency alongside reconciled charges when available |

Use the most recent eligible delivered campaign for single-campaign attribution. Label these associations as observational. Do not count link previews as conversions. Compare satisfaction, complaints and opt-outs with the pre-launch baseline before widening the pilot.

