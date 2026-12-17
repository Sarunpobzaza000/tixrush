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
| A: Hot Seat | 71 → **0** | 461 ms → 321 ms (ลดลง) |
| B: Concert Rush | 31 → **0** | 78 ms → 542 ms (เพิ่มขึ้น) |

- **A ลดลง:** แบบ naive มี 62–200 request ที่ทำงานช้า (sleep 50ms + UPDATE + INSERT) แต่ pessimistic มีแค่คนแรกคนเดียว ที่เหลือรอล็อกแล้วได้ 409 ทันที
- **B เพิ่มขึ้น:** การจอง 100 ที่นั่งที่ต่างกันแต่ละครั้งถือล็อกและ connection ไว้ 50ms ทำให้คิวของ connection pool แน่น request อื่นต้องรอ
- ข้อสรุป: ความถูกต้องมีต้นทุนด้าน latency และต้นทุนนั้นขึ้นกับรูปแบบการใช้งาน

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

ทุกรอบ `hold_success` เท่ากับจำนวน key ใน Redis จึงไม่มีที่นั่งใดถูก hold ซ้ำ

## Comparison of All Strategies (median p95 latency)

| Experiment | Baseline (naive) | Pessimistic booking | Redis hold |
|---|---|---|---|
| A: Hot Seat | 461 ms (double booking 71) | 321 ms | 209 ms |
| B: Concert Rush | 78 ms (double booking 31) | 542 ms | **8 ms** |

- **B เร็วขึ้นมาก (542 → 8 ms):** `SET NX` ใน Redis ไม่ถือล็อกและไม่มีงานช้า คนที่แพ้ได้ 409 ทันที ส่วน database ทำแค่ `SELECT` เดียว
- **A ยังอยู่ที่ราว 200 ms:** ไม่ได้ช้าเพราะ Redis แต่เพราะ 200 connection เข้ามาพร้อมกันในเสี้ยววินาที ต้องต่อคิวทั้งการรับ connection ของ Windows และ connection pool ของ PostgreSQL (ทุก request ต้อง `SELECT` ก่อน hold)
- **ข้อควรระวังในการเปรียบเทียบ:** ตัวเลข Redis hold วัดเฉพาะขั้น hold ซึ่งไม่มีงานจ่ายเงิน 50 ms ส่วน pessimistic booking วัดการจองทั้งหมด คนที่ hold สำเร็จยังต้องผ่านขั้น book ที่ใช้ `FOR UPDATE` อยู่ แต่ตอนนี้ database รับแค่ 1 หรือ 100 คนนั้น แทนที่จะรับทุกคน

