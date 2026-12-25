# BUG-01: `/queue/status` returns 404 while a token is being released from the queue

| Item | Detail |
|---|---|
| ID | BUG-01 |
| GitHub Issue | [#1](https://github.com/Sarunpobzaza000/tixrush/issues/1) (closed as completed) |
| Status | **Fixed (Verified)** |
| Severity | Medium |
| Reported | 2026-12-19 |
| Verified | 2026-12-19 |
| Reporter | Sarunpob Piboontanavanich |
| Found by | Load test `loadtest/queue.js` (Experiment D2 in [`docs/benchmark.md`](../benchmark.md)) |
| Component | `queue.go`: `releaseBatch()` and `queueStatus()` |
| Branch | `feature/TASK-05-waiting-room` |
| Environment | Windows, Go server, PostgreSQL 16 and Redis 7 (Docker) on the same machine |

## Summary

Users in the queue who are about to be admitted sometimes get `404 unknown or expired queue token` from `GET /queue/status` instead of `waiting` or `admitted`. It only happens when many users check their status at the same time, so the manual tests (TC-11 to TC-20) could not catch it.

**Impact:** No data is corrupted, and users are still admitted the next time they check their status. However, a real web page could show "invalid token" to someone who is about to get in.

## Steps to Reproduce

1. Run the server: `WAITING_ROOM=on RELEASE_RATE=100 go run .`
2. Make sure the status polling loop in `loadtest/queue.js` contains the line `if (st.status !== 200) console.warn(...)`
3. Reset the data:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
4. Run the load test:
   ```bash
   k6 run -e MODE=burst -e VUS=1000 -e SEATS=100 -e RETRIES=3 loadtest/queue.js > k6-output.log 2>&1
   ```
5. Count the results: `grep -o "status_check=[0-9]*" k6-output.log | sort | uniq -c`

## Expected Result

For a token that has joined the queue, `GET /queue/status` always returns `200` with either `waiting` or `admitted`.

## Actual Result

| Run | Code | `status_check=404` | Evidence |
|---|---|---|---|
| D2, first run | Before the fix | Not logged | `http_req_failed` was 840 but only 798 were connection refused, leaving 42 requests with an unknown status |
| D2, confirmation run | Before the fix | 13 | `http_req_failed` 1,123 = 1,110 connection refused + exactly 13 404s |
| Retest 1 | After fix 1 | 49 | The body `unknown or expired queue token` still appeared |
| Retest 2 | After fix 2 | **0** | No `status_check` other than 200 |

## Root Cause

A token can only change state in one direction: **in the queue (Sorted Set) → has an access key (`access:<token>`)**. The code had two gaps in which a token could briefly "disappear":

1. **Write side (`releaseBatch`):** it ran `ZPOPMIN` to take the token out of the queue, then `SET access:<token>` in a pipeline. Between the two commands, the token was no longer in the queue and did not have an access key yet.
2. **Read side (`queueStatus`):** it checked `EXISTS access:<token>` first, then `ZRANK`. If the releaser moved the token between these two commands, the access key was checked before it existed and the queue was checked after the token had left (check-then-act).

```
queueStatus:  1. EXISTS access:<token>  → 0 (no access key yet)
                                           ← the releaser moves the token from the queue to an access key
              2. ZRANK queue <token>     → no longer found → returns 404
```

## Fix History

| Attempt | Change | Retest result |
|---|---|---|
| 1 | Combined `ZPOPMIN` and `SET` into one Lua script (`releaseQueueScript`) to close the write-side gap, and stopped `ACCESS_TTL` from being set below 1 second | **Fail:** 49 404s remained because the read-side gap was still open |
| 2 | Swapped the order in `queueStatus`: check `ZRANK` (the earlier state) first, then `EXISTS access` (the later state). Because the Lua script moves tokens atomically, a token that is no longer in the queue must already have an access key | **Pass** |

## Retest and Regression Plan

- [x] **Retest:** run D2 again; there must be no `status_check` other than 200 → passed, none found
- [x] **Regression (load):** run Experiment C once; max released per tick must not exceed 100, and hold success must equal active holds → passed (admitted 1,002, hold success 100 = active holds, max released 100, `http_req_failed` 0 out of 7,719)
- [x] **Regression (manual):** run TC-14, TC-17 and TC-19 in [`docs/test-cases.md`](../test-cases.md) again, because the fix changed `/queue/status` directly → all 3 passed

## Follow-up

- [x] After pushing the repo to GitHub, open BUG-01 as a GitHub Issue → [#1](https://github.com/Sarunpobzaza000/tixrush/issues/1), closed with a reference to the fix commit (`58d3068`). The fix was pushed before the issue was opened, so `fixes #1` could not be used retroactively

## Lessons Learned

- A race condition can happen on both the write side and the read side. Making the write atomic is not enough if the read checks in several steps.
- When a state can only change in one direction, check the earlier state before the later one.
- Retest after every fix. Without this retest, BUG-01 would have been closed while it was only partly fixed.
