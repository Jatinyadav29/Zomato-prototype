# Phase 0 — Test setup, CI and baseline tests

I reviewed AGENTS.md, the SRS v1.1 and server/src. I also confirmed that server/src on the current branch (docs/wa-srs) is identical to local main.

No files edited. No tests or seed scripts run. No .env files read.

Phase 0 should establish a regression suite for existing behaviour before any WhatsApp or order functionality changes.

## 1. Baseline behaviours to test

All source paths below are relative to server/src/.

### A. Checkout — POST /api/orders

Sources: controllers/order.controller.js, routes/order.routes.js, models/order.model.js, models/menuItem.model.js, utils/clearCache.js

| ID  | Behaviour                                                         | Expected                                                     |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------ |
| B01 | Customer places a valid order                                     | 201, { order }, persisted with placed status                 |
| B02 | Customer places an order without phone or consent                 | Checkout succeeds                                            |
| B03 | Client submits manipulated prices or item names                   | Database prices and names are used                           |
| B04 | Multiple items and quantities                                     | Correct totalAmount calculated server-side                   |
| B05 | Menu price or name changes after checkout                         | Existing order retains its original snapshot                 |
| B06 | Payment method omitted                                            | Defaults to cod                                              |
| B07 | Payment methods upi, card, cod                                    | Accepted                                                     |
| B08 | Unsupported payment method                                        | 400                                                          |
| B09 | Missing restaurant ID, missing or empty items                     | 400                                                          |
| B10 | 50 order lines versus 51                                          | 50 accepted, 51 rejected with 400                            |
| B11 | Quantities 1 and 20 versus 0, 21, fractional or string quantities | Boundaries accepted, invalid values return 400               |
| B12 | Restaurant does not exist                                         | 404                                                          |
| B13 | Restaurant is closed                                              | 400                                                          |
| B14 | Missing, unavailable or another restaurant's menu item            | 400                                                          |
| B15 | Rejected checkout                                                 | No order persisted                                           |
| B16 | Redis disabled or cache invalidation fails                        | Checkout still succeeds                                      |
| B17 | Successful checkout                                               | Existing restaurant order-related cache patterns invalidated |

### B. Owner status updates — PATCH /api/orders/:id/status

Sources: controllers/order.controller.js, routes/order.routes.js, utils/ownership.js, models/order.model.js

| ID  | Behaviour                                                         | Expected                                                  |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| B18 | placed → preparing                                                | 200, updated order persisted                              |
| B19 | placed → cancelled                                                | 200                                                       |
| B20 | preparing → delivered                                             | 200                                                       |
| B21 | preparing → cancelled                                             | 200                                                       |
| B22 | placed → delivered                                                | 400                                                       |
| B23 | Transition from delivered or cancelled                            | 400                                                       |
| B24 | Same status, unknown status or missing status                     | 400                                                       |
| B25 | Owner changes another owner's order                               | 403                                                       |
| B26 | Order or associated restaurant does not exist                     | 404                                                       |
| B27 | Status changes between validation and conditional database update | 409                                                       |
| B28 | Rejected update                                                   | Original status remains unchanged by the rejected request |
| B29 | Successful update                                                 | Returns { order } and invalidates order-related cache     |

For B27, I would deliberately control the timing of the competing update. Two ordinary simultaneous HTTP requests do not reliably exercise the 409 branch.

### C. My orders — GET /api/orders/my

Sources: controllers/order.controller.js, routes/order.routes.js, utils/pagination.js

| ID  | Behaviour                               | Expected                                                 |
| --- | --------------------------------------- | -------------------------------------------------------- |
| B30 | Two customers have orders               | Each sees only their own orders                          |
| B31 | Customer has orders in different states | All four statuses are included                           |
| B32 | Multiple orders                         | Newest first by createdAt                                |
| B33 | Restaurant population                   | Restaurant name, city, area and ID returned              |
| B34 | No pagination parameters                | page: 1, limit: 10                                       |
| B35 | Explicit pagination                     | Correct records, total and totalPages                    |
| B36 | Invalid or excessive pagination values  | Existing defaults and bounds preserved, maximum limit 50 |
| B37 | Customer has no orders                  | Empty array, total 0, totalPages 0                       |
| B38 | Response structure                      | { page, limit, total, totalPages, orders }               |

### D. Reviews — POST /api/reviews

Sources: controllers/review.controller.js, routes/review.routes.js, models/review.model.js

| ID  | Behaviour                                  | Expected                                                           |
| --- | ------------------------------------------ | ------------------------------------------------------------------ |
| B39 | Customer reviews their delivered order     | 201, { review }, correct customer, restaurant and order references |
| B40 | Ratings 1 through 5                        | Accepted as integers                                               |
| B41 | Rating 0, 6, fractional, string or missing | 400                                                                |
| B42 | Missing order ID                           | 400                                                                |
| B43 | Nonexistent order                          | 404                                                                |
| B44 | Another customer's order                   | 403                                                                |
| B45 | placed, preparing or cancelled order       | 400                                                                |
| B46 | Second review for the same order           | 409                                                                |
| B47 | Comment omitted or padded with whitespace  | Defaults to empty string or is trimmed                             |
| B48 | Comment exceeds 1,000 characters           | 400, schema validation error                                       |
| B49 | Successful review                          | Review and ratings cache patterns invalidated                      |
| B50 | Rejected review                            | No additional review persisted                                     |

B46 covers sequential duplicate submissions. The current implementation does not guarantee concurrent duplicate prevention.

### E. Authentication and authorization

Sources: controllers/auth.controller.js, routes/auth.routes.js, middlewares/auth.middleware.js, middlewares/rateLimit.middleware.js, utils/token.js, models/user.model.js

| ID  | Behaviour                                                              | Expected                                                           |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| B51 | Register valid customer or owner                                       | 201, public user, access token and refresh cookie                  |
| B52 | Registration without role                                              | Defaults to customer                                               |
| B53 | Email contains uppercase or surrounding spaces                         | Normalized before storage and lookup                               |
| B54 | Duplicate normalized email                                             | 409                                                                |
| B55 | Missing credentials, invalid role or password outside 6–128 characters | 400                                                                |
| B56 | Password storage                                                       | Hashed, never returned in API response                             |
| B57 | Valid login                                                            | 200, public user, access token and refresh cookie                  |
| B58 | Wrong password or unknown email                                        | Same 401 error                                                     |
| B59 | Valid bearer token on /api/auth/me                                     | Public user returned without sensitive fields                      |
| B60 | Missing, invalid or expired access token                               | 401 with existing corresponding message                            |
| B61 | /me with valid token for deleted user                                  | 404                                                                |
| B62 | Valid refresh cookie                                                   | New access token and rotated refresh session                       |
| B63 | Missing, invalid, expired or revoked refresh cookie                    | 401, cookie cleared                                                |
| B64 | Reuse of an older rotated token                                        | Rejected, preserving the existing 30-second grace-period behaviour |
| B65 | Logout                                                                 | Refresh session revoked and cookie cleared                         |
| B66 | Logout without valid cookie                                            | Still succeeds                                                     |
| B67 | Refresh cookie configuration                                           | HttpOnly, SameSite=Strict, path /api/auth, secure in production    |
| B68 | Signed-out access to protected order/review routes                     | 401                                                                |
| B69 | Owner attempts checkout, My orders or review creation                  | 403                                                                |
| B70 | Customer attempts owner status update                                  | 403                                                                |
| B71 | Auth rate limits exceeded                                              | 429 under existing login, registration and refresh thresholds      |

Authentication tests should use controlled time for refresh rotation and expiry. JWTs generated within the same second can otherwise be identical.

### F. Shared API behaviour

Sources: app.js, middlewares/error.middleware.js, config/db.js, config/redis.js

| ID  | Behaviour                                              | Expected                              |
| --- | ------------------------------------------------------ | ------------------------------------- |
| B72 | Malformed MongoDB ObjectId                             | 400 with existing error format        |
| B73 | Malformed JSON                                         | 400, { message: "Invalid JSON body" } |
| B74 | Mongoose validation failure                            | 400, { message, errors }              |
| B75 | Unknown API route                                      | 404 with existing message             |
| B76 | Health check with MongoDB connected and Redis disabled | 200, MongoDB up, Redis disabled       |

These are proposed test cases. None has been executed yet.

## 2. Files to add or change

### Proposed task-card allowlist

.github/
└── workflows/
└── server-tests.yml NEW

server/
├── package.json CHANGE
├── package-lock.json CHANGE
└── tests/
├── helpers/
│ ├── setup.js NEW
│ └── fixtures.js NEW
├── checkout.test.js NEW
├── order-status.test.js NEW
├── my-orders.test.js NEW
├── reviews.test.js NEW
├── auth.test.js NEW
├── auth-rate-limit.test.js NEW
└── api.test.js NEW

12 files total — 10 new, 2 changed.

### Test infrastructure

| File                               | Responsibility                                                            |
| ---------------------------------- | ------------------------------------------------------------------------- |
| server/package.json                | Add test script and test-only dependencies                                |
| server/package-lock.json           | Lock new dependencies without upgrading existing packages                 |
| tests/helpers/setup.js             | Isolated MongoDB lifecycle, test configuration, cleanup and cache doubles |
| tests/helpers/fixtures.js          | Small deterministic users, restaurants, menu items, orders and reviews    |
| tests/\*.test.js                   | HTTP integration tests and database assertions                            |
| .github/workflows/server-tests.yml | Run the complete backend suite in CI                                      |

### Test stack

Following SRS §8.2:

- node:test — test runner.
- node:assert/strict — assertions.
- supertest — HTTP integration tests.
- mongodb-memory-server — disposable MongoDB.

Only supertest and mongodb-memory-server need to be added as development dependencies.

The test harness should:

- Import src/app.js directly, avoiding the listener in src/server.js.
- Prevent dotenv.config() from reading any environment file before importing application modules.
- Use isolated test-only JWT secrets.
- Connect exclusively to the disposable MongoDB instance with autoIndex: false.
- Disable Redis by default and use a controlled fake for cache-specific assertions.
- Preserve real authentication, authorization and rate-limit middleware.
- Isolate rate-limit tests from other suites.
- Clear test data between cases and close all connections afterward.
- Never run the seed or contact Meta, Atlas or Upstash.

The fake WhatsApp adapter can wait until Phase 4 because no WhatsApp integration currently exists.

### CI configuration

The GitHub Actions workflow should run on pull requests targeting main and pushes to main.

1. Check out the repository.
2. Set up a compatible pinned Node.js LTS version.
3. Run npm ci inside server/.
4. Run npm test.
5. Fail the job if any test fails.

Require the CI check and human review through GitHub branch protection, as specified in §8.3. That repository setting is separate from the workflow file.

No changes to server/src/, frontend code, seed scripts, schemas, production configuration or existing API contracts.

## 3. Commits, in order

One issue, one branch, one pull request.

Proposed branch:

test/wa-00-baseline

| Order | Commit                                                 | Scope                                                         |
| ----- | ------------------------------------------------------ | ------------------------------------------------------------- |
| 1     | test: define existing backend behaviour for phase 0    | Baseline test files and expected assertions                   |
| —     | Human approval checkpoint                              | Review tests against SRS and current code                     |
| 2     | feat: configure isolated node test and mongodb harness | Test dependencies, npm script, setup and fixtures             |
| 3     | feat: run backend baseline suite in github actions     | CI workflow                                                   |
| 4     | refactor: simplify shared test fixtures                | Optional, only if needed and without weakening approved tests |

There is a special consideration for Phase 0. The SRS requires baseline tests to pass against untouched application code, while AGENTS.md requires failing tests first.

I would allow the initial test commit to be blocked by the missing test infrastructure, document the actual failure, and obtain approval before implementing the harness. Once the harness exists, every baseline must pass against unchanged application code.

A genuine behavioural failure should be reported for review. It should never be hidden by changing production code or weakening an approved assertion.

## 4. SRS and code disagreements

### Confirmed differences and qualifications

| SRS                                            | Current code                                                                                                                                                                  | Phase 0 decision                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| §2 — Money is whole rupees                     | menuItem.model.js and order.model.js use Number without integer-only validation. menu.controller.js permits fractional prices.                                                | Preserve current arithmetic. Flag integer enforcement as a separate decision.      |
| §0 — Errors use { message }                    | error.middleware.js returns { message, errors } for schema validation failures.                                                                                               | Test both existing response shapes.                                                |
| §2 — Order routes listed                       | restaurant.routes.js also exposes GET /api/restaurants/:id/orders for owners.                                                                                                 | Record the additional existing endpoint.                                           |
| §2 — Reviews lists only POST /api/reviews      | restaurant.routes.js also exposes public GET /api/restaurants/:id/reviews.                                                                                                    | Record the additional existing endpoint.                                           |
| §2 — Nothing indexed automatically             | db.js correctly disables automatic index creation, but order.model.js and menuItem.model.js declare index: true on restaurant. MongoDB also maintains its default \_id index. | Preserve autoIndex: false. Do not create indexes.                                  |
| NF-01 — No Redis call required inside checkout | order.controller.js awaits clearOrderCache(). When Redis is ready, clearCache.js performs Redis commands. Failures are caught, but Redis can still add latency.               | Test successful checkout without Redis and during cache failure.                   |
| OR-02 — Never say payment was received         | client/src/pages/Checkout.jsx currently displays “paid by” even though the backend records only the payment method.                                                           | Ensure future WhatsApp receipts do not copy that wording. No frontend changes now. |

The additional routes are omissions in the SRS baseline inventory, rather than incompatible API definitions.

### Existing behaviours that need careful interpretation

| Area                    | Finding                                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cancellation conflicts  | Owner updates already use conditional writes. A stale write returns 409, while a request that reads an already-invalid state returns 400. Phase 1 must account for that distinction. |
| Review uniqueness       | review.controller.js checks for an existing review before creation. There is no unique order index enforcing concurrency safety.                                                     |
| Checkout line limits    | The controller limits array length to 50. Duplicate menu item IDs are neither rejected nor combined.                                                                                 |
| Authentication rotation | Refresh JWTs have second-level timestamps and no unique token identifier. Immediate rotation can produce identical tokens.                                                           |
| Order privacy           | Existing review and owner-ownership failures return 403. The new customer order-detail requirement specifies 404. Existing routes should retain their current behaviour.             |

### SRS items that match the code

- Express 5 and Mongoose 9.
- customer and owner roles only.
- All four order states and documented owner transitions.
- Existing checkout, My orders and owner status endpoints.
- Optional Redis caching.
- Missing customer order-detail and cancellation APIs.
- Missing WhatsApp bindings, consent, phone numbers and order events.
- Missing backend test script and GitHub Actions workflow.
- Existing cancellation text attributing cancellation to the kitchen.

The missing WhatsApp functionality is expected future work.

## 5. Phase 0 completion criteria

- [ ] Task card approved with the exact file allowlist.
- [ ] Baseline tests reviewed and approved before harness implementation.
- [ ] All baseline tests pass against unchanged application code.
- [ ] Tests pass repeatedly without depending on execution order.
- [ ] CI passes from a clean dependency installation.
- [ ] No production database, Redis, Meta, environment files or seed access.
- [ ] Git diff contains only approved files.
- [ ] Required CI check and human review configured on GitHub.
- [ ] Actual test output recorded.

The SRS also lists Meta app and test-number setup under Phase 0. I have excluded that administrative work from this plan because you explicitly scoped this request to test setup, CI and baseline tests.

Recommendation: Make this a dedicated baseline PR. Do not include WhatsApp implementation, customer cancellation, schema fixes or existing bug fixes in it.
