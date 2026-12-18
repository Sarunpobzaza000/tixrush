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

## Waiting Room (Redis Sorted Set) — TASK-05

Server: `WAITING_ROOM=on RELEASE_RATE=100` (ปล่อย 100 คนต่อวินาที)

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

- ตัวปล่อยคิวปล่อยไม่เกิน `RELEASE_RATE` (100 คนต่อวินาที) ทุกรอบ และไม่มี hold ซ้ำ
- Queue wait p95 ราว 8 วินาที สอดคล้องกับที่คาดไว้ (1,000 คน ÷ 100 คนต่อวินาที = 10 วินาทีสำหรับคนสุดท้าย)
- **Join error 134 ครั้งในรอบที่ 3 ไม่ใช่ defect:** ทั้งหมดเป็น `connectex: target machine actively refused it` จาก Windows (ข้อจำกัดเดียวกับ Test Environment Limitation) เกิดเพราะ VU อยู่ค้างเพื่อ polling ทุก 1 วินาที (สูงสุด 632 VU พร้อมกัน, 5,845 request) ภาระ connection จึงสูงกว่าการยิงครั้งเดียว ผลรอบนี้เก็บไว้ตามจริง ไม่ได้รันใหม่

### Experiment D: Burst + Retry

| Metric | D1 (no retry) | D2 (retry ≤ 3, jitter 0–1 s) |
|---|---|---|
| Join error | 733 | **0** |
| Admitted | 267 | 1,000 |
| Hold success = Active holds | 93 | 100 |
| Queue wait p95 | 3.08 s | 9.09 s |
| Connection refused (attempts) | 733 | 798 (ทุกครั้งสำเร็จเมื่อลองใหม่) |

- **D1:** 733 จาก 1,000 คนเข้าคิวไม่ได้ ใกล้เคียง 720–730 ใน Step 2 ยืนยันว่าเป็นข้อจำกัดของ Windows ไม่ใช่ของ endpoint
- **D1 hold success 93 (ไม่ใช่ 100):** ไม่ใช่ปัญหา คนที่ได้เข้ามีแค่ 267 คนและสุ่มที่นั่ง จึงได้ที่นั่งไม่ซ้ำกัน 93 ที่ และ Active holds ตรงกัน (93)
- **D2:** Windows ยังปฏิเสธ connection ครั้งแรกเหมือนเดิม (798 ครั้ง) แต่ retry พร้อม jitter กระจายการลองใหม่ออกไป ทุกคนจึงเข้าคิวได้ครบ 1,000 คน
- **D2 queue wait p95 สูงขึ้น (9.09 s):** เพราะมีคนในคิวมากขึ้นเกือบ 4 เท่า ไม่ใช่เพราะระบบช้าลง

### Open Question → Resolved as [BUG-01](bugs/BUG-01-queue-status-404.md)

ใน D2 `http_req_failed` = 840 แต่ connection refused มี 798 ครั้ง อีก **42 request ได้ HTTP status ที่ไม่ใช่ 200, 201 หรือ 409** และยังไม่รู้ว่าเป็น status อะไร

สมมติฐาน: เป็น `404 unknown or expired queue token` จาก `GET /queue/status` ในช่วงสั้นๆ ที่ตัวปล่อยคิว `ZPOPMIN` เอา token ออกจากคิวแล้ว แต่ยังไม่ได้ `SET access:<token>` (race condition ระหว่าง 2 คำสั่ง) ต้องเพิ่ม log ใน `queue.js` เพื่อยืนยันก่อนสรุป

**ผลการตรวจสอบ:** ยืนยันแล้วว่าเป็น `404` จริง และมีสาเหตุ 2 จุด คือฝั่งเขียน (`releaseBatch`) และฝั่งอ่าน (`queueStatus`) แก้แล้วและผ่าน retest เมื่อ 2026-12-19 รายละเอียดใน [BUG-01](bugs/BUG-01-queue-status-404.md)

