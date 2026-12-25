# Test Cases: Seat Hold (Redis) — TASK-04

## Test Information

| Item | Detail |
|---|---|
| Feature | Temporary seat hold (`POST /holds`, `DELETE /holds/{seatID}`) and booking with a hold token (`POST /bookings`) |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-17 |
| Environment | Windows, Go server, PostgreSQL 16 and Redis 7 (Docker) on the same machine |
| Build | branch `feature/TASK-04-redis-lock` |

## Preconditions

1. Open Docker Desktop and run `docker compose up -d`
2. Reset the data:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
3. Run the server with a 20-second TTL: `HOLD_TTL=20s go run .`
4. The log must show `listening on :8080 (lock mode: redis, hold TTL: 20s)`

## Test Cases

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-01 | Hold an available seat | pob holds seat 1 | `201` with `hold_token` and `expires_in_seconds: 20` | `201` with `hold_token` and `expires_in_seconds: 20` | PASS |
| TC-02 | Cannot hold a seat someone else holds | mint holds seat 1 (within 20 seconds of TC-01) | `409` `seat is held by someone else` | `409` `seat is held by someone else` | PASS |
| TC-03 | Seat map shows the held status | View the seat map of event 1 | Seat 1 has `status: "held"` | Seat 1 has `status: "held"` | PASS |
| TC-04 | Cannot book with a wrong token | mint books seat 1 with `hold_token: "wrong"` | `409` `hold expired or invalid` | `409` `hold expired or invalid` | PASS |
| TC-05 | Book with the correct token | pob books seat 1 with the token from TC-01 (within 20 seconds) | `201` with `booking_id` | `201` with `booking_id` | PASS |
| TC-06 | Seat map shows booked after booking | View the seat map of event 1 | Seat 1 has `status: "booked"` | Seat 1 has `status: "booked"` | PASS |
| TC-07 | A hold has an expiry time (TTL) | pob holds seat 2, then checks its TTL in Redis | A countdown from 20 (for example 18) | A countdown from 20 (18) | PASS |
| TC-08 | A hold is released when it expires | Wait 20 seconds after TC-07, then mint holds seat 2 | `201` (pob's hold has expired) | `201` (pob's hold has expired) | PASS |
| TC-09 | Cannot release a hold with a wrong token | pob holds seat 3, then releases it with `X-Hold-Token: wrong` | `409` `hold expired or invalid`, and seat 3 is still `held` | `409` `hold expired or invalid`, and seat 3 is still `held` | PASS |
| TC-10 | Release a hold with the correct token | Release the hold on seat 3 with the token from TC-09, then view the seat map | `204`, and seat 3 is back to `available` | `204`, and seat 3 is back to `available` | PASS |

## Commands

Run every command in Git Bash (terminal 2). `-w` prints the status code at the end.

**TC-01:** pob holds seat 1; copy the `hold_token` value
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":1,"user_id":"pob"}'
```

**TC-02:** mint holds seat 1
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":1,"user_id":"mint"}'
```

**TC-03 and TC-06:** view the seat map (first 3 seats only)
```bash
curl -s localhost:8080/events/1/seats | head -c 200; echo
```

**TC-04:** mint books with a wrong token
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/bookings -d '{"seat_id":1,"user_id":"mint","hold_token":"wrong"}'
```

**TC-05:** pob books with the real token (replace `<TOKEN>` with the value from TC-01)
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/bookings -d '{"seat_id":1,"user_id":"pob","hold_token":"<TOKEN>"}'
```
If more than 20 seconds have passed, start again from TC-01.

**TC-07:** pob holds seat 2, then checks the time left
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":2,"user_id":"pob"}'
docker compose exec -T redis redis-cli TTL hold:seat:2
```

**TC-08:** wait 20 seconds, then mint holds seat 2
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":2,"user_id":"mint"}'
```

**TC-09:** pob holds seat 3 (copy the token), then releases it with a wrong token
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":3,"user_id":"pob"}'
curl -s -w "  -> %{http_code}\n" -X DELETE -H "X-Hold-Token: wrong" localhost:8080/holds/3
curl -s localhost:8080/events/1/seats | grep -o '{"id":3[^}]*}'
```

**TC-10:** release with the real token (replace `<TOKEN>` with the value from TC-09), then view the seat map
```bash
curl -s -w "  -> %{http_code}\n" -X DELETE -H "X-Hold-Token: <TOKEN>" localhost:8080/holds/3
curl -s localhost:8080/events/1/seats | head -c 200; echo
```

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 10 | 10 | 0 | 0 | 0 |

- Pass rate: 10/10 (100%)
- TC-09 was re-tested on 2026-12-17 because the first run did not check the status of seat 3. The new run returned `{"id":3,"seat_no":"A3","status":"held"}`, matching the Expected Result.

## Defects Found

No defects were found in this test run.

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| - | - | No defects found | - | - |

---

# Test Cases: Waiting Room (Redis Sorted Set) — TASK-05

## Test Information

| Item | Detail |
|---|---|
| Feature | Queue before the booking page (`POST /queue/join`, `GET /queue/status`) and the access token check on `POST /holds` |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-18 |
| Environment | Windows, Go server, PostgreSQL 16 and Redis 7 (Docker) on the same machine |
| Build | branch `feature/TASK-05-waiting-room` |

## Preconditions

1. Reset the data:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
2. Run the server with a slow release so each step can be observed (1 user every 10 seconds, access pass valid for 40 seconds):
   ```bash
   WAITING_ROOM=on RELEASE_RATE=1 RELEASE_INTERVAL=10s ACCESS_TTL=40s go run .
   ```
3. The log must show `waiting room: on (release 1 every 10s, access TTL 40s)`

## Test Cases

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-11 | Cannot hold without an access token | Hold seat 10 without sending `X-Access-Token` | `403` `access token required, join the queue first` | `403` `access token required, join the queue first` | PASS |
| TC-12 | Cannot hold with a fake access token | Hold seat 10 with `X-Access-Token: fake` | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |
| TC-13 | Join the queue and get a position | pob, mint and ploy join the queue one after another (tokens saved as QT1, QT2, QT3) | `201` for all 3, with positions in order, such as 1, 2, 3 | `201` for all 3, with positions 1, 2, 3 in order | PASS |
| TC-14 | Check status while waiting | Check the status of QT3 right after TC-13 | `200` `status: "waiting"` with `position` greater than 0 | `200` `status: "waiting"` with `position` 2 (greater than 0) | PASS |
| TC-15 | A user still in the queue cannot hold | ploy holds seat 11 with `X-Access-Token: $QT3` right after TC-14 | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |
| TC-16 | Position drops when someone is admitted | Wait 10 seconds, then check the status of QT3 again | `position` is lower than in TC-14 | `position` is lower than in TC-14 (from 2 to 1) | PASS |
| TC-17 | The first user in the queue is admitted | Check the status of QT1 | `200` `status: "admitted"` | `200` `status: "admitted"` | PASS |
| TC-18 | Hold with an admitted access token | pob holds seat 10 with `X-Access-Token: $QT1` | `201` with `hold_token` | `201` with `hold_token` | PASS |
| TC-19 | An unknown token cannot check status | Check status with `X-Queue-Token: unknown` | `404` `unknown or expired queue token` | `404` `unknown or expired queue token` | PASS |
| TC-20 | The access pass expires | Wait 40 seconds after TC-17, then pob holds seat 12 with QT1 | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |

## Commands

Use Git Bash (terminal 2).

**TC-11:**
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":10,"user_id":"pob"}'
```

**TC-12:**
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: fake" localhost:8080/holds -d '{"seat_id":10,"user_id":"pob"}'
```

**TC-13:** 3 users join the queue and the tokens are saved in variables (run these quickly one after another)
```bash
QT1=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"pob"}'  | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
QT2=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"mint"}' | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
QT3=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"ploy"}' | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
```
`tee /dev/stderr` also prints the response on screen (including `position` and the status code) while the token is saved to the variable.

**TC-14 and TC-16:** (run TC-16 after waiting 10 seconds)
```bash
curl -s -w "  -> %{http_code}\n" -H "X-Queue-Token: $QT3" localhost:8080/queue/status
```

**TC-15:** run right after TC-14, because QT3 is admitted within 20–30 seconds of joining
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: $QT3" localhost:8080/holds -d '{"seat_id":11,"user_id":"ploy"}'
```

**TC-17:**
```bash
curl -s -w "  -> %{http_code}\n" -H "X-Queue-Token: $QT1" localhost:8080/queue/status
```

**TC-18:**
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: $QT1" localhost:8080/holds -d '{"seat_id":10,"user_id":"pob"}'
```

**TC-19:**
```bash
curl -s -w "  -> %{http_code}\n" -H "X-Queue-Token: unknown" localhost:8080/queue/status
```

**TC-20:** wait 40 seconds after TC-17
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: $QT1" localhost:8080/holds -d '{"seat_id":12,"user_id":"pob"}'
```

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 10 | 10 | 0 | 0 | 0 |

- Pass rate: 10/10 (100%)
- TC-13 was re-tested on 2026-12-18 because the first run's command did not print the status code, so `201` had not been confirmed. After adding `-w`, the new run returned `201` for all 3 users with positions in order, matching the Expected Result.

## Defects Found

The manual tests (TC-11 to TC-20) found no defects, but the load test (Experiment D2 in `docs/benchmark.md`) found 1 defect.

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| [BUG-01](bugs/BUG-01-queue-status-404.md) | Load test D2 | `GET /queue/status` briefly returns `404` for a token that is being released from the queue | Medium | Fixed (Verified) |

Full details (steps to reproduce, root cause, fix history and retest plan) are in [`docs/bugs/BUG-01-queue-status-404.md`](bugs/BUG-01-queue-status-404.md).

---

# Test Cases: Web App (Next.js + SSE) — TASK-06 / TASK-08

## Test Information

| Item | Detail |
|---|---|
| Feature | Web app: waiting room, seat map, hold with countdown, confirm, and real-time updates over SSE `GET /events/{id}/stream` |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-23 (manual), 2026-12-25 (automated E2E) |
| Environment | Windows, Chrome 159.0.8154.110, Next.js 16.5.3 dev server (`npm run dev`), Go server, PostgreSQL 16 and Redis 7 (Docker) on the same machine |
| Build | branch `feature/TASK-06-seat-map` (manual), `feature/TASK-08-playwright-e2e` (automated) |

## Preconditions

1. Open Docker Desktop and run `docker compose up -d`
2. Reset the data:
   ```bash
   docker compose exec -T postgres psql -U tixrush -d tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
3. Run the server (the waiting room is on by default): `HOLD_TTL=30s go run .`
   Except TC-28, which uses `WAITING_ROOM=off HOLD_TTL=20s go run .`
4. Run the web app in `web/`: `npm run dev`, then open http://localhost:3000
5. The second user uses an Incognito window (it has its own `sessionStorage`, so it is a different user)

## Test Cases: Booking Flow

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-21 | A new visitor must go through the waiting room first | Open http://localhost:3000 in a new tab | Redirected to `/queue`, shows position `#1`, then moves to the seat map by itself within 1–2 seconds | Redirected to `/queue`, shows position `#1`, then moves to the seat map by itself within 1–2 seconds | PASS |
| TC-22 | Hold an available seat | Click a white seat | The seat turns orange (Your seat), and the side panel shows "Held for you · 00:30" counting down | The seat turns orange (Your seat), and the side panel shows "Held for you · 00:30" counting down | PASS |
| TC-23 | Another user sees the held seat and cannot take it | Open the same site in an Incognito window, then click the seat from TC-22 | The seat is yellow (Held by someone), and clicking it does nothing | The seat is yellow (Held by someone), and clicking it does nothing | PASS |
| TC-24 | Release gives the seat back | In the first window, click Release seat | The seat turns white again in both windows within 2 seconds | The seat turns white again in both windows within 2 seconds | PASS |
| TC-25 | Confirm and get a ticket | Hold a new seat, then click Confirm booking | Goes to "You're booked" with the correct row and seat number; the Incognito window shows the seat as dark grey (Booked) | Goes to "You're booked" with the correct row and seat number; the Incognito window shows the seat as dark grey (Booked) | PASS |
| TC-26 | A hold expires by itself | Hold a seat and wait 30 seconds without clicking anything | The message "Your hold ran out…" appears and the seat turns white again | The message "Your hold ran out…" appears and the seat turns white again | PASS |
| TC-27 | Phone screen | DevTools (F12) → Ctrl+Shift+M → choose iPhone | The seat map fits the screen, and the Your selection panel moves below the map | The seat map fits the screen, and the Your selection panel moves below the map | PASS |

## Test Cases: Real-time Updates (SSE)

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-28 | The SSE endpoint sends an event when a seat changes | Keep `curl -N localhost:8080/events/1/stream` open, hold seat 5 from another terminal, then wait 20 seconds | `event: seats` as soon as the stream opens, a new event right after the hold (seat 5 = `held`), and another event by itself after 20 seconds (seat 5 = `available`) | `event: seats` as soon as the stream opened, a new event right after the hold (seat 5 = `held`), and another event by itself after 20 seconds (seat 5 = `available`) | PASS |
| TC-29 | The web app connects to SSE | Open a normal window and an Incognito window side by side | Both show the **Live** badge | Both show the **Live** badge | PASS |
| TC-30 | A hold appears in the other window instantly | Hold a seat in the first window | The other window shows the seat as yellow in under 1 second, without a refresh | The other window shows the seat as yellow in under 1 second, without a refresh | PASS |
| TC-31 | Release and Confirm appear in the other window instantly | Release, then hold again and Confirm | The other window changes colour at once both times (white, then dark grey) | The other window changes colour at once both times (white, then dark grey) | PASS |
| TC-32 | A hold expires in every window at the same time | Hold a seat and wait 30 seconds | At 30 seconds both windows turn the seat white together (Redis keyspace notification) | At 30 seconds both windows turn the seat white together (Redis keyspace notification) | PASS |
| TC-33 | SSE reconnects by itself after a server restart | Stop Go with Ctrl+C and run it again while the seat page is open | The badge shows Connecting…, then returns to **Live** by itself without a refresh | First run: the badge stayed on Connecting… and only returned to Live after a refresh ([BUG-02](bugs/BUG-02-sse-no-reconnect.md)). Re-test after the fix: returned to Live by itself, for both a short stop and a 30-second stop | PASS (Re-test) |
| TC-34 | No more polling every 2 seconds | F12 → Network → filter `stream`, click `stream` → EventStream tab, then filter `seats` | A new `seats` event appears every time a seat changes, and there is no new `/seats` request every 2 seconds | A new `seats` event appears every time a seat changes, and there is no new `/seats` request every 2 seconds | PASS |

## Automated E2E Tests (Playwright)

The automated tests in `web/e2e/` are based on the manual tests above. Run them with `npm run test:e2e` (Playwright starts Go with `HOLD_TTL=8s` and Next.js itself, and resets the data before every test).

| Spec | Test | Covers | Result |
|---|---|---|---|
| `booking.spec.ts` | a new visitor goes through the waiting room to the seat map | TC-21 | PASS |
| `booking.spec.ts` | hold a seat, then confirm it | TC-22, TC-25 | PASS |
| `booking.spec.ts` | release gives the seat back | TC-24 | PASS |
| `booking.spec.ts` | one seat per person | One seat per user (new) | PASS |
| `concurrency.spec.ts` | a hold shows up on the other user's screen without a refresh | TC-23, TC-30, TC-31 | PASS |
| `concurrency.spec.ts` | both click the same seat at once: exactly one gets it | Simultaneous clicks, exactly one winner (new) | PASS |
| `expiry.spec.ts` | an expired hold goes back to everyone | TC-26, TC-32 | PASS |
| `reconnect.spec.ts` | BUG-02: the seat page reconnects after the stream returned 500 | TC-33 (BUG-02 regression) | PASS |
| `mobile.spec.ts` | the seat map fits a phone screen and the selection sits below it | TC-27 (Pixel 7 screen) | PASS |

- Result: **9/9 passed**, and **18/18** when repeated with `--repeat-each=2` (confirms that no test depends on data from another test)
- `reconnect.spec.ts` was confirmed to **fail** when the BUG-02 fix is removed and to **pass** when it is restored

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 14 | 14 | 0 | 0 | 1 |

- Pass rate: 14/14 (100%)
- TC-33 failed on the first run (BUG-02) and passed the re-test after the fix on 2026-12-23; regression tests TC-29 to TC-32 and TC-34 all passed
- Automated E2E: 9/9 passed (18/18 when repeated twice)

## Defects Found

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| [BUG-02](bugs/BUG-02-sse-no-reconnect.md) | TC-33 | The seat page does not reconnect SSE after a Go server restart until it is refreshed (the proxy's 500 makes the browser stop retrying) | Medium | Fixed (Verified) |

Full details (steps to reproduce, root cause, fix and retest plan) are in [`docs/bugs/BUG-02-sse-no-reconnect.md`](bugs/BUG-02-sse-no-reconnect.md), and the automated regression test is `web/e2e/reconnect.spec.ts`.
