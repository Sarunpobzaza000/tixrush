# Benchmark Results

## Test Environment

- Machine: AMD Ryzen 5 7520U with Radeon Graphics, 16 GB RAM
- OS: Windows
- k6, the Go server and PostgreSQL (Docker) run on the same machine

## Baseline (no locking) — TASK-02

### Experiment A: Hot Seat (burst, 200 VUs, 1 seat)

| Run | Success | Conflict | Error | Double bookings | p95 latency |
|---|---|---|---|---|---|
| 1 | 62 | 138 | 0 | 61 | 460.75 ms |
| 2 | 200 | 0 | 0 | 199 | 621.69 ms |
| 3 | 72 | 128 | 0 | 71 | 195.63 ms |

### Experiment B: Concert Rush (wave, 500 req/s × 2s, 100 seats)

| Run | Success | Conflict | Error | Double bookings | p95 latency |
|---|---|---|---|---|---|
| 1 | 127 | 873 | 0 | 27 | 78.24 ms |
| 2 | 141 | 860 | 0 | 41 | 208.31 ms |
| 3 | 131 | 870 | 0 | 31 | 69.82 ms |

## Test Environment Limitation

- When 1,000 connections open within a fraction of a second (burst, 1000 VUs), Windows refuses
  720–730 of them (`connectex: target machine actively refused it`)
  because its queue of pending connections (listen backlog) is full
- These requests never reach the application, so they are not counted as results of the system
- Experiment B therefore uses a constant arrival rate (500 req/s × 2s) instead

## Baseline Summary

| Experiment | Requests | Double bookings (min–max) | Median | Errors |
|---|---|---|---|---|
| A: Hot Seat | 200 | 61–199 | 71 | 0 |
| B: Concert Rush | ~1,000 | 27–41 | 31 | 0 |

## Pessimistic Locking (SELECT ... FOR UPDATE + UNIQUE) — TASK-03

### Experiment A: Hot Seat (burst, 200 VUs, 1 seat)

| Run | Success | Conflict | Error | Double bookings | p95 latency |
|---|---|---|---|---|---|
| 1 | 1 | 199 | 0 | 0 | 321.36 ms |
| 2 | 1 | 199 | 0 | 0 | 283.26 ms |
| 3 | 1 | 199 | 0 | 0 | 367.62 ms |

### Experiment B: Concert Rush (wave, 500 req/s × 2s, 100 seats)

| Run | Success | Conflict | Error | Double bookings | p95 latency |
|---|---|---|---|---|---|
| 1 | 100 | 900 | 0 | 0 | 592.59 ms |
| 2 | 100 | 901 | 0 | 0 | 364.04 ms |
| 3 | 100 | 901 | 0 | 0 | 542.29 ms |

## Naive + UNIQUE constraint only — TASK-03

| Experiment | Success | Conflict | Error | Double bookings | p95 latency |
|---|---|---|---|---|---|
| A: Hot Seat | 1 | 199 | 0 | 0 | 349.32 ms |
| B: Concert Rush | 100 | 900 | 0 | 0 | 131.37 ms |

## Pessimistic Locking Summary

| Experiment | Requests | Success (expected) | Double bookings | Errors | p95 latency, median (min–max) |
|---|---|---|---|---|---|
| A: Hot Seat | 200 | 1 (1) | 0 | 0 | 321 ms (283–368) |
| B: Concert Rush | ~1,000 | 100 (100) | 0 | 0 | 542 ms (364–593) |

## Baseline vs Pessimistic (median of 3 runs)

| Experiment | Double bookings: Baseline → Pessimistic | p95 latency: Baseline → Pessimistic |
|---|---|---|
| A: Hot Seat | 71 → **0** | 461 ms → 321 ms (lower) |
| B: Concert Rush | 31 → **0** | 78 ms → 542 ms (higher) |

- **A is lower:** with naive booking, 62–200 requests do the slow work (50 ms sleep + UPDATE + INSERT); with pessimistic locking only the first does, and the rest wait for the lock and then get 409 at once
- **B is higher:** each of the 100 bookings on different seats holds a lock and a connection for 50 ms, so the connection pool queue fills up and other requests have to wait
- Conclusion: correctness costs latency, and how much depends on the traffic pattern

## Redis Hold (SET NX EX) — TASK-04

### Experiment A: Hot Seat (burst, 200 VUs, 1 seat)

| Run | Hold success | Conflict | Error | Active holds | p95 latency |
|---|---|---|---|---|---|
| 1 | 1 | 199 | 0 | 1 | 351.88 ms |
| 2 | 1 | 199 | 0 | 1 | 208.81 ms |
| 3 | 1 | 199 | 0 | 1 | 175.95 ms |

### Experiment B: Concert Rush (wave, 500 req/s × 2s, 100 seats)

| Run | Hold success | Conflict | Error | Active holds | p95 latency |
|---|---|---|---|---|---|
| 1 | 100 | 900 | 0 | 100 | 8.46 ms |
| 2 | 100 | 901 | 0 | 100 | 7.11 ms |
| 3 | 100 | 901 | 0 | 100 | 21.27 ms |

## Redis Hold Summary

| Experiment | Requests | Hold success (expected) | Active holds | Errors | p95 latency, median (min–max) |
|---|---|---|---|---|---|
| A: Hot Seat | 200 | 1 (1) | 1 | 0 | 209 ms (176–352) |
| B: Concert Rush | ~1,000 | 100 (100) | 100 | 0 | 8 ms (7–21) |

In every run `hold_success` equals the number of hold keys in Redis, so no seat was held twice.

## Comparison of All Strategies (median p95 latency)

| Experiment | Baseline (naive) | Pessimistic booking | Redis hold |
|---|---|---|---|
| A: Hot Seat | 461 ms (double booking 71) | 321 ms | 209 ms |
| B: Concert Rush | 78 ms (double booking 31) | 542 ms | **8 ms** |

- **B is much faster (542 → 8 ms):** `SET NX` in Redis holds no lock and does no slow work; losers get 409 at once, and the database only runs one `SELECT`
- **A stays at about 200 ms:** not because of Redis, but because 200 connections arrive within a fraction of a second and queue for both Windows' connection accept and the PostgreSQL connection pool (every request runs a `SELECT` before the hold)
- **Caveat when comparing:** the Redis hold numbers measure only the hold step, which has no 50 ms payment; pessimistic booking measures the whole booking. Users who win a hold still go through the booking step with `FOR UPDATE`, but now the database only sees those 1 or 100 users instead of everyone

## Waiting Room (Redis Sorted Set) — TASK-05

Server: `WAITING_ROOM=on RELEASE_RATE=100` (admits 100 users per second)

### Experiment C: Queue Wave (wave, 500 req/s × 2s, 100 seats)

| Run | Join error | Admitted | Hold success | Hold error | Active holds | Queue wait p95 | Max released per tick |
|---|---|---|---|---|---|---|---|
| 1 | 0 | 1002 | 100 | 0 | 100 | 8.15 s | 100 |
| 2 | 0 | 1001 | 100 | 0 | 100 | 8.16 s | 100 |
| 3 | 134 | 867 | 100 | 0 | 100 | 7.17 s | 100 |

### Experiment D: Burst + Retry (burst, 1000 VUs, 100 seats)

| Run | Retries | Join error | Admitted | Hold success | Active holds | Queue wait p95 |
|---|---|---|---|---|---|---|
| D1 | 0 | 733 | 267 | 93 | 93 | 3.08 s |
| D2 | 3 | 0 | 1000 | 100 | 100 | 9.09 s |

## Waiting Room Summary

### Experiment C: Queue Wave

| Metric | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Join error | 0 | 0 | 134 |
| Admitted | 1,002 | 1,001 | 867 |
| Hold success = Active holds | 100 | 100 | 100 |
| Queue wait p95 | 8.15 s | 8.16 s | 7.17 s |
| Max released per tick | 100 | 100 | 100 |

- The releaser never admitted more than `RELEASE_RATE` (100 users per second) in any run, and no seat was held twice
- Queue wait p95 of about 8 seconds matches the expectation (1,000 users ÷ 100 users per second = 10 seconds for the last user)
- **The 134 join errors in run 3 are not a defect:** all are `connectex: target machine actively refused it` from Windows (the same limit as in Test Environment Limitation). They happen because VUs stay alive to poll every second (up to 632 VUs at once, 5,845 requests), so the connection load is higher than a single request each. The run is kept as recorded, not rerun

### Experiment D: Burst + Retry

| Metric | D1 (no retry) | D2 (retry ≤ 3, jitter 0–1 s) |
|---|---|---|
| Join error | 733 | **0** |
| Admitted | 267 | 1,000 |
| Hold success = Active holds | 93 | 100 |
| Queue wait p95 | 3.08 s | 9.09 s |
| Connection refused (attempts) | 733 | 798 (all succeeded on retry) |

- **D1:** 733 of 1,000 users could not join, close to the 720–730 refused connections in the baseline (Test Environment Limitation), which confirms it is a Windows limit, not the endpoint
- **D1 hold success of 93 (not 100) is expected:** only 267 users were admitted and they pick seats at random, so they covered 93 different seats, and Active holds matches (93)
- **D2:** Windows still refuses first attempts (798 times), but retry with jitter spreads the new attempts out, so all 1,000 users join the queue
- **D2 queue wait p95 is higher (9.09 s)** because almost 4 times as many users are in the queue, not because the system is slower

### Open Question → Resolved as [BUG-01](bugs/BUG-01-queue-status-404.md)

In D2 `http_req_failed` = 840, but only 798 were connection refused. The other **42 requests got an HTTP status other than 200, 201 or 409**, and which status was not yet known.

Hypothesis: they are `404 unknown or expired queue token` from `GET /queue/status`, in the short gap after the releaser's `ZPOPMIN` takes a token out of the queue but before `SET access:<token>` (a race condition between 2 commands). A log line in `queue.js` is needed to confirm this before drawing a conclusion.

**Result:** confirmed as `404`, with 2 causes: the write side (`releaseBatch`) and the read side (`queueStatus`). Fixed and passed retest on 2026-12-19. Details in [BUG-01](bugs/BUG-01-queue-status-404.md).

