# BUG-02: Seat page does not reconnect SSE after a Go server restart until it is refreshed

| Item | Detail |
|---|---|
| ID | BUG-02 |
| GitHub Issue | [#5](https://github.com/Sarunpobzaza000/tixrush/issues/5) (closed by commit `ddd81bb`, merged in [PR #6](https://github.com/Sarunpobzaza000/tixrush/pull/6)) |
| Jira | TASK-11 (Bug, relates to TASK-06 and TASK-08) |
| Regression test | `web/e2e/reconnect.spec.ts` (TASK-08, [PR #7](https://github.com/Sarunpobzaza000/tixrush/pull/7)) |
| Status | **Fixed (Verified)** |
| Severity | Medium |
| Reported | 2026-12-23 |
| Verified | 2026-12-23 |
| Reporter | Sarunpob Piboontanavanich |
| Found by | Manual test TC-33 in [`docs/test-cases.md`](../test-cases.md) (recovery test: stop and restart the Go server while the web page is open) |
| Component | `web/app/page.tsx`: the `EventSource` connection to `GET /api/events/1/stream` |
| Branch | `feature/TASK-06-seat-map` |
| Environment | Windows, Next.js 16.5 dev server (`npm run dev`) proxying `/api/*` to Go on `:8080`, PostgreSQL 16 and Redis 7 (Docker), Chrome 159.0.8154.110 |

## Summary

If the Go server stops and comes back while a user has the seat selection page open, the status badge stays stuck on **Connecting…** and the seat map stops updating until the user refreshes the page.

**Impact:** No data is corrupted. Holds and bookings still go through the API as normal, and the server still prevents double booking. However, users see an outdated seat map (stale UI), so they may click a seat that someone else already holds, get a `409` and have to choose again. After every deploy or server restart, all users with the page open hit this problem at the same time.

## Steps to Reproduce

1. Run the server: `HOLD_TTL=30s go run .`
2. Run the web app in `web/`: `npm run dev`
3. Open http://localhost:3000 and go through the waiting room to the seat page. The badge shows **Live**
4. Press Ctrl+C in the Go terminal
5. Run `HOLD_TTL=30s go run .` again
6. Wait 10 seconds without refreshing the page

## Expected Result

The badge shows **Connecting…** while Go is down and returns to **Live** by itself within a few seconds after Go comes back. The seat map keeps updating without a refresh.

## Actual Result

The badge stays stuck on **Connecting…**. It only returns to **Live** after the page is refreshed manually.

## Root Cause

`EventSource` normally reconnects by itself when the connection drops, but the SSE standard has an exception:

1. When Go stops, the browser tries to reconnect through the Next.js proxy (`/api/*` → `localhost:8080`)
2. The proxy cannot reach Go, so it returns **HTTP 500** (confirmed with `curl` while Go was not running)
3. If the response is not `200` with `Content-Type: text/event-stream`, the browser **stops reconnecting permanently** and sets `readyState` to `CLOSED`
4. The original `onerror` code only set the badge to Connecting… and assumed the browser would always reconnect. Once the browser gave up, no code was left to reconnect

```
Go stops      → connection drops  → browser reconnects (readyState = CONNECTING)
              → proxy returns 500 → browser gives up   (readyState = CLOSED)
Go comes back → nothing reconnects → badge stuck on Connecting…
```

## Fix

In `web/app/page.tsx`, the `EventSource` is now created inside a `connect()` function. On `onerror`:

- If `readyState` is `CONNECTING` (only a temporary drop), let the browser reconnect by itself as before
- If `readyState` is `CLOSED` (the browser has given up), close the old connection, wait 2 seconds (`RETRY_MS`) and call `connect()` again
- When the user leaves the page (`useEffect` cleanup), cancel the timer and close the connection so it does not reconnect after they have left

## Retest and Regression Plan

- [x] **Retest:** repeat the Steps to Reproduce; the badge must return to **Live** by itself after Go comes back, without a refresh → passed
- [x] **Retest (long outage):** stop Go for 30 seconds before restarting it; the badge must also return to **Live** by itself (checks that it can retry many times, not just once) → passed
- [x] **Regression:** repeat TC-29 to TC-32 and TC-34 (both windows Live; hold, release and confirm update instantly; holds expire in both windows together; no `/seats` request every 2 seconds) → all passed

## Follow-up

- [x] Open a GitHub Issue → [#5](https://github.com/Sarunpobzaza000/tixrush/issues/5), opened before the fix commit so the commit could include `fixes #5`; also opened Jira TASK-11, linked to TASK-06
- [x] Add web app test cases (including this one, as TC-33) to [`docs/test-cases.md`](../test-cases.md) (TASK-12, [PR #9](https://github.com/Sarunpobzaza000/tixrush/pull/9))
- [x] Automated regression test: `web/e2e/reconnect.spec.ts` (TASK-08, [PR #7](https://github.com/Sarunpobzaza000/tixrush/pull/7)) makes the stream return 500, then checks that `data-testid="live-status"` returns to `data-live="true"` by itself. Confirmed that the test **fails** when the fix is removed and **passes** when it is restored

## Lessons Learned

- `EventSource` "automatic reconnection" is conditional: if the server returns an error page instead of a stream, the browser gives up. The code has to check `readyState` itself.
- Recovery testing (stopping and restarting a dependency during use) finds bugs that the happy path never will.
- A proxy in the middle can change behavior: if the browser connected to Go directly, it would get connection refused and keep retrying, but through the proxy it gets a 500 instead.
