# Benchmark Results

## Test Environment

- Machine: AMD Ryzen 5 7520U with Radeon Graphics, 16 GB RAM
- OS: Windows
- k6, Go server และ PostgreSQL (Docker) รันบนเครื่องเดียวกัน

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

- เมื่อยิง 1,000 connection พร้อมกันในเสี้ยววินาที (burst, 1000 VUs) Windows ปฏิเสธ
  720–730 connection (`connectex: target machine actively refused it`)
  เพราะคิวรอรับ connection (listen backlog) เต็ม
- request เหล่านี้ไปไม่ถึง application จึงไม่นับเป็นผลของระบบ
- การทดลอง B จึงเปลี่ยนไปใช้ constant-arrival-rate (500 req/s × 2s) แทน

## Baseline Summary

| Experiment | Requests | Double bookings (min–max) | Median | Errors |
|---|---|---|---|---|
| A: Hot Seat | 200 | 61–199 | 71 | 0 |
| B: Concert Rush | ~1,000 | 27–41 | 31 | 0 |