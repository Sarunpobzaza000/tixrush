# TixRush

**A high-concurrency ticket booking engine that never sells the same seat twice.**

TixRush is built to answer one question: *what happens when hundreds of people click "book" on the same seat at the same moment?* I first wrote a naive version, proved with load tests that it double-books, then fixed it step by step and measured every change. A Next.js web app shows the seat map live: when anyone holds, releases or books a seat, every open screen updates within a second.

![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![k6](https://img.shields.io/badge/k6-load%20testing-7D64FF?logo=k6&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-E2E-2EAD33?logo=playwright&logoColor=white)
[![E2E tests](https://github.com/Sarunpobzaza000/tixrush/actions/workflows/e2e.yml/badge.svg)](https://github.com/Sarunpobzaza000/tixrush/actions/workflows/e2e.yml)

| Waiting room | Seat map (live) | Booked |
|---|---|---|
| ![Waiting room](docs/images/queue.png) | ![Seat map](docs/images/seat-map.png) | ![Booking confirmed](docs/images/confirmed.png) |

## Results at a Glance

All numbers are the median of 3 runs on one Windows laptop (AMD Ryzen 5 7520U, 16 GB RAM). Full data: [`docs/benchmark.md`](docs/benchmark.md).

| Strategy | Hot Seat: 200 users, 1 seat | Concert Rush: ~1,000 users, 100 seats |
|---|---|---|
| **Naive** (check-then-act) | **71** double bookings (worst run: 199) | **31** double bookings |
| **PostgreSQL** `SELECT ... FOR UPDATE` + `UNIQUE` | 0 double bookings, p95 321 ms | 0 double bookings, p95 542 ms |
| **Redis hold** (`SET NX EX`) | 0 duplicate holds, p95 209 ms | 0 duplicate holds, **p95 8 ms** |

**Waiting room** (1,000 users clicking within the same instant):

| | Join failures | Admitted |
|---|---|---|
| No retry | 733 | 267 |
| Retry with jitter (≤ 3 attempts) | **0** | **1,000** |

**Testing:** 34 manual test cases (20 API, 14 web), 9 Playwright end-to-end tests (including two users clicking the same seat at once), and 2 bugs found, fixed and verified: a race condition found by load testing ([BUG-01](docs/bugs/BUG-01-queue-status-404.md)) and a reconnect failure found by recovery testing ([BUG-02](docs/bugs/BUG-02-sse-no-reconnect.md)).

## How It Works

```mermaid
sequenceDiagram
    participant U as User
    participant API as Go API
    participant R as Redis
    participant DB as PostgreSQL

    U->>API: POST /queue/join
    API->>R: INCR + ZADD (sorted set queue)
    API-->>U: queue_token, position
    loop every second
        U->>API: GET /queue/status
        API-->>U: waiting (position) / admitted
    end
    Note over API,R: Releaser admits N users per tick (Lua script, atomic)
    U->>API: GET /events/1/stream (SSE, stays open)
    U->>API: POST /holds (X-Access-Token)
    API->>R: SET hold:seat:N token NX EX 300
    API->>R: PUBLISH seats:changed
    API-->>U: hold_token (5-minute hold)
    R-->>API: seats:changed (also when a hold key expires)
    API-->>U: event: seats (every open page)
    U->>API: POST /bookings (hold_token)
    API->>R: verify hold token
    API->>DB: BEGIN, SELECT ... FOR UPDATE, INSERT, COMMIT
    API-->>U: booking_id
```

1. **Waiting room.** Everyone joins a queue stored in a Redis sorted set. A background goroutine admits a fixed number of users per second, so the booking path never receives more traffic than it can handle.
2. **Temporary seat hold.** Picking a seat creates a Redis key with `SET NX EX`. Only one user can create it, and it expires by itself after 5 minutes if the user does not pay.
3. **Booking.** Confirming payment requires a valid hold token. PostgreSQL row locking and a `UNIQUE` constraint remain as the final guard, so even a bug in the Redis layer cannot create a double booking.
4. **Live seat map.** The web page keeps one Server-Sent Events connection open. After every hold, release or booking the API publishes to a Redis channel, and Redis keyspace notifications report holds that time out, so every open page gets the new seat list at once instead of polling.

## Key Engineering Decisions

| Problem | Decision | Why |
|---|---|---|
| Check-then-act race | Lock the seat row with `SELECT ... FOR UPDATE` inside a transaction | Later requests wait and then see the seat as booked |
| Last line of defence | `UNIQUE (seat_id)` on `bookings` | The database rejects duplicates even if application code is wrong |
| Slow work while holding a DB lock | Move contention to Redis holds with TTL | Losers get `409` immediately; the database only sees users who already hold a seat |
| Deleting someone else's hold | Random token per hold, released with a compare-and-delete Lua script | A user whose hold expired cannot remove the next user's hold |
| Fair queue order | `INCR` sequence as the sorted-set score | Unique, strictly ordered numbers even when two users join in the same millisecond |
| Traffic spikes | Rate-limited releaser and client retry with jitter | Protects Redis and PostgreSQL; spreads retries so they do not collide again |
| Live updates | Server-Sent Events, not WebSockets | Updates only flow server → browser; actions stay plain `POST`/`DELETE`. SSE is ordinary HTTP and the browser reconnects by itself |
| Updates across servers | Publish changes through Redis Pub/Sub | Every API instance would hear a change, not only the one that handled the request |
| Holds that time out | Redis keyspace notifications (`notify-keyspace-events Ex`) | An expired hold reaches every screen without anyone clicking |
| Proxy buffering | `Cache-Control: no-cache, no-transform` on the stream | Stops the Next.js proxy from gzipping the stream, which held every event back |

## Testing

| Type | What | Where |
|---|---|---|
| Load testing | k6 scripts for the naive booking, Redis holds and the full queue flow | [`loadtest/`](loadtest/) |
| Benchmarks | Raw results, summaries and analysis for every experiment | [`docs/benchmark.md`](docs/benchmark.md) |
| Manual tests | 34 test cases (20 API: seat holds and waiting room; 14 web: booking flow and SSE) with steps, expected and actual results | [`docs/test-cases.md`](docs/test-cases.md) |
| End-to-end tests | 9 Playwright tests: booking flow, two users at once, hold expiry, BUG-02 regression, phone layout. Every test resets the data first, so they also pass repeated (18/18) | [`web/e2e/`](web/e2e/) |
| Continuous integration | GitHub Actions runs all 9 E2E tests on every push and pull request, with PostgreSQL and Redis in Docker; a failed run keeps the Playwright report and screenshots | [`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) |
| Defect reports | Steps to reproduce, root cause, fix history, retest and regression | [`docs/bugs/`](docs/bugs/) |

### Bug found by load testing: BUG-01

Load testing showed that `GET /queue/status` occasionally returned `404` for users who were about to be admitted. All 20 manual tests had passed, because the gap only appears when hundreds of users poll at the same moment.

- **Root cause:** two race conditions. The releaser removed a token from the queue and granted access in two separate commands, and the status endpoint checked access and then the queue in two separate reads.
- **First fix** (atomic Lua script for the releaser) **failed retest**: 404 dropped but did not disappear.
- **Second fix** (check the queue before the access key, since a token only moves queue → access) **passed retest** (no 404s) **and regression** (0 failed requests out of 7,719).

Full report: [`docs/bugs/BUG-01-queue-status-404.md`](docs/bugs/BUG-01-queue-status-404.md)

### Bug found by recovery testing: BUG-02

Stopping and restarting the Go server while the seat page was open left the page stuck on "Connecting…" until it was refreshed.

- **Root cause:** while Go was down, the Next.js proxy answered the stream with HTTP `500`. By the SSE standard, a browser that gets an error page instead of a stream stops retrying for good (`readyState` = `CLOSED`).
- **Fix:** when the connection is `CLOSED`, the page waits 2 seconds and opens a new one itself.
- **Regression test:** [`web/e2e/reconnect.spec.ts`](web/e2e/reconnect.spec.ts). Checked that it fails with the fix removed and passes with it.

Full report: [`docs/bugs/BUG-02-sse-no-reconnect.md`](docs/bugs/BUG-02-sse-no-reconnect.md)

## Getting Started

**Requirements:** Go 1.27+, Docker Desktop, Node.js 20+, k6 (for load tests)

```bash
git clone https://github.com/Sarunpobzaza000/tixrush.git
cd tixrush
docker compose up -d     # PostgreSQL + Redis
go run .                 # API on http://localhost:8080
```

Open the web app (second terminal):

```bash
cd web
npm install
npm run dev              # http://localhost:3000
```

Open it in a normal window and a private window side by side: they are two different users, and a hold in one shows up in the other right away.

Run the end-to-end tests (stop your own `go run .` and `npm run dev` first; Playwright starts both itself):

```bash
cd web
npx playwright install chromium   # first time only
npm run test:e2e                  # 9 tests; report: npx playwright show-report
```

Try the full flow (Git Bash, macOS or Linux):

```bash
# 1. Join the queue and wait until admitted
QT=$(curl -s -X POST localhost:8080/queue/join -d '{"user_id":"pob"}' | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
curl -s -H "X-Queue-Token: $QT" localhost:8080/queue/status   # repeat until "admitted"

# 2. Hold a seat
HT=$(curl -s -X POST -H "X-Access-Token: $QT" localhost:8080/holds -d '{"seat_id":1,"user_id":"pob"}' | grep -o '"hold_token":"[^"]*"' | cut -d'"' -f4)

# 3. Book it
curl -s -X POST localhost:8080/bookings -d "{\"seat_id\":1,\"user_id\":\"pob\",\"hold_token\":\"$HT\"}"
```

Run a load test:

```bash
docker compose exec -T postgres psql -U tixrush < db/reset.sql
docker compose exec -T redis redis-cli FLUSHALL
k6 run -e MODE=wave -e RATE=500 -e DURATION=2s -e SEATS=100 loadtest/queue.js
docker compose exec -T postgres psql -U tixrush < db/check.sql   # double_bookings must be 0
```

## API

| Method | Path | Header | Success | Errors |
|---|---|---|---|---|
| `GET` | `/events/{id}/seats` | | `200` seats with `available`, `held` or `booked` | `400` |
| `GET` | `/events/{id}/stream` | | `200` Server-Sent Events: `event: seats` with the full seat list on connect and after every change | `400` |
| `POST` | `/queue/join` | | `201` `queue_token`, `position` | `400` |
| `GET` | `/queue/status` | `X-Queue-Token` | `200` `waiting` + `position`, or `admitted` | `400`, `404` |
| `POST` | `/holds` | `X-Access-Token` | `201` `hold_token`, `expires_in_seconds` | `403` no access, `404` seat, `409` held or booked |
| `DELETE` | `/holds/{seatID}` | `X-Hold-Token` | `204` | `409` invalid or expired hold |
| `POST` | `/bookings` | | `201` `booking_id` | `404` seat, `409` booked or invalid hold |

## Configuration

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `postgres://tixrush:tixrush@localhost:5432/tixrush` | PostgreSQL connection |
| `REDIS_ADDR` | `localhost:6379` | Redis address |
| `LOCK_MODE` | `redis` | `naive`, `pessimistic` or `redis` (switch to reproduce each benchmark) |
| `HOLD_TTL` | `5m` | How long a seat hold lasts |
| `WAITING_ROOM` | `on` | `on` or `off` |
| `RELEASE_RATE` | `50` | Users admitted per tick |
| `RELEASE_INTERVAL` | `1s` | Time between ticks |
| `ACCESS_TTL` | `10m` | How long an admitted user may book (minimum `1s`) |

## Project Structure

```
tixrush/
├── main.go              # API server, seat holds and booking strategies
├── queue.go             # Waiting room: queue, releaser, access middleware
├── stream.go            # Server-Sent Events: Redis Pub/Sub and expiry events
├── docker-compose.yml   # PostgreSQL 16 + Redis 7
├── db/                  # Schema, reset and double-booking check scripts
├── loadtest/            # k6 scripts: booking.js, hold.js, queue.js
├── web/                 # Next.js app
│   ├── app/             # Pages: seat map (/), waiting room (/queue), ticket (/confirmed)
│   ├── lib/             # API client and per-tab session
│   └── e2e/             # Playwright tests
└── docs/
    ├── benchmark.md     # All load test results
    ├── test-cases.md    # Manual API and web test cases
    ├── bugs/            # Defect reports
    └── images/          # Screenshots
```

## Known Limitations

- **Single machine.** k6, the API, PostgreSQL and Redis share one laptop. Under a 1,000-connection burst Windows refuses some TCP connections before they reach the API; this is documented in the benchmarks and is why the waiting room experiments include retry with jitter.
- **Simulated payment.** Booking includes a 50 ms delay in place of a real payment provider.
- **One queue per deployment.** Users can join the queue more than once, and the Lua scripts build key names internally, which suits a single Redis instance but not Redis Cluster.
- **Queue polling.** The seat map is live over SSE, but the waiting room still polls `/queue/status` (every 2 seconds in the web app, every second in k6), which adds load during spikes.
- **SSE tested on one server.** Redis Pub/Sub is in place for several API instances, but only one was run. Each change sends the full seat list, which is fine for 100 seats but not for a stadium.
- **Development servers only.** The web app has been run with `npm run dev`, not deployed.

## Roadmap

- [x] Naive booking and k6 baseline
- [x] PostgreSQL row locking + `UNIQUE` constraint
- [x] Redis seat holds with TTL
- [x] Waiting room with rate-limited release
- [x] Next.js real-time seat map (Server-Sent Events)
- [x] Playwright end-to-end tests
- [ ] Mobile app (React Native)

## Author

**Sarunpob Piboontanavanich** · Computer Science, Chulalongkorn University
