# TixRush

**A high-concurrency ticket booking engine that never sells the same seat twice.**

TixRush is a backend built to answer one question: *what happens when hundreds of people click "book" on the same seat at the same moment?* I first wrote a naive version, proved with load tests that it double-books, then fixed it step by step and measured every change.

![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![k6](https://img.shields.io/badge/k6-load%20testing-7D64FF?logo=k6&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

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

**Testing:** 20 manual API test cases (all pass) and 1 race-condition bug found by load testing, fixed and verified ([BUG-01](docs/bugs/BUG-01-queue-status-404.md)).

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
    U->>API: POST /holds (X-Access-Token)
    API->>R: SET hold:seat:N token NX EX 300
    API-->>U: hold_token (5-minute hold)
    U->>API: POST /bookings (hold_token)
    API->>R: verify hold token
    API->>DB: BEGIN, SELECT ... FOR UPDATE, INSERT, COMMIT
    API-->>U: booking_id
```

1. **Waiting room.** Everyone joins a queue stored in a Redis sorted set. A background goroutine admits a fixed number of users per second, so the booking path never receives more traffic than it can handle.
2. **Temporary seat hold.** Picking a seat creates a Redis key with `SET NX EX`. Only one user can create it, and it expires by itself after 5 minutes if the user does not pay.
3. **Booking.** Confirming payment requires a valid hold token. PostgreSQL row locking and a `UNIQUE` constraint remain as the final guard, so even a bug in the Redis layer cannot create a double booking.

## Key Engineering Decisions

| Problem | Decision | Why |
|---|---|---|
| Check-then-act race | Lock the seat row with `SELECT ... FOR UPDATE` inside a transaction | Later requests wait and then see the seat as booked |
| Last line of defence | `UNIQUE (seat_id)` on `bookings` | The database rejects duplicates even if application code is wrong |
| Slow work while holding a DB lock | Move contention to Redis holds with TTL | Losers get `409` immediately; the database only sees users who already hold a seat |
| Deleting someone else's hold | Random token per hold, released with a compare-and-delete Lua script | A user whose hold expired cannot remove the next user's hold |
| Fair queue order | `INCR` sequence as the sorted-set score | Unique, strictly ordered numbers even when two users join in the same millisecond |
| Traffic spikes | Rate-limited releaser and client retry with jitter | Protects Redis and PostgreSQL; spreads retries so they do not collide again |

## Testing

| Type | What | Where |
|---|---|---|
| Load testing | k6 scripts for the naive booking, Redis holds and the full queue flow | [`loadtest/`](loadtest/) |
| Benchmarks | Raw results, summaries and analysis for every experiment | [`docs/benchmark.md`](docs/benchmark.md) |
| Manual API tests | 20 test cases (seat holds and waiting room) with steps, expected and actual results | [`docs/test-cases.md`](docs/test-cases.md) |
| Defect reports | Steps to reproduce, root cause, fix history, retest and regression | [`docs/bugs/`](docs/bugs/) |

### Bug found by load testing: BUG-01

Load testing showed that `GET /queue/status` occasionally returned `404` for users who were about to be admitted. All 20 manual tests had passed, because the gap only appears when hundreds of users poll at the same moment.

- **Root cause:** two race conditions. The releaser removed a token from the queue and granted access in two separate commands, and the status endpoint checked access and then the queue in two separate reads.
- **First fix** (atomic Lua script for the releaser) **failed retest**: 404 dropped but did not disappear.
- **Second fix** (check the queue before the access key, since a token only moves queue → access) **passed retest** (no 404s) **and regression** (0 failed requests out of 7,719).

Full report: [`docs/bugs/BUG-01-queue-status-404.md`](docs/bugs/BUG-01-queue-status-404.md)

## Getting Started

**Requirements:** Go 1.27+, Docker Desktop, k6

```bash
git clone https://github.com/Sarunpobzaza000/tixrush.git
cd tixrush
docker compose up -d     # PostgreSQL + Redis
go run .                 # API on http://localhost:8080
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
├── docker-compose.yml   # PostgreSQL 16 + Redis 7
├── db/                  # Schema, reset and double-booking check scripts
├── loadtest/            # k6 scripts: booking.js, hold.js, queue.js
└── docs/
    ├── benchmark.md     # All load test results
    ├── test-cases.md    # Manual API test cases
    └── bugs/            # Defect reports
```

## Known Limitations

- **Single machine.** k6, the API, PostgreSQL and Redis share one laptop. Under a 1,000-connection burst Windows refuses some TCP connections before they reach the API; this is documented in the benchmarks and is why the waiting room experiments include retry with jitter.
- **Simulated payment.** Booking includes a 50 ms delay in place of a real payment provider.
- **One queue per deployment.** Users can join the queue more than once, and the Lua scripts build key names internally, which suits a single Redis instance but not Redis Cluster.
- **Polling.** Clients poll `/queue/status` every second, which adds load during spikes. Server-Sent Events are planned.

## Roadmap

- [x] Naive booking and k6 baseline
- [x] PostgreSQL row locking + `UNIQUE` constraint
- [x] Redis seat holds with TTL
- [x] Waiting room with rate-limited release
- [ ] Next.js real-time seat map (Server-Sent Events)
- [ ] Playwright end-to-end tests
- [ ] Mobile app (React Native)

## Author

**Sarunpob Piboontanavanich** · Computer Science, Chulalongkorn University
