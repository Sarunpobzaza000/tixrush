# BUG-01: `/queue/status` ตอบ 404 ระหว่างที่ token กำลังถูกปล่อยออกจากคิว

| Item | Detail |
|---|---|
| ID | BUG-01 |
| GitHub Issue | [#1](https://github.com/Sarunpobzaza000/tixrush/issues/1) (closed as completed) |
| Status | **Fixed (Verified)** |
| Severity | Medium |
| Reported | 2026-12-19 |
| Verified | 2026-12-19 |
| Reporter | Sarunpob Piboontanavanich |
| Found by | Load test `loadtest/queue.js` (Experiment D2 ใน [`docs/benchmark.md`](../benchmark.md)) |
| Component | `queue.go`: `releaseBatch()` และ `queueStatus()` |
| Branch | `feature/TASK-05-waiting-room` |
| Environment | Windows, Go server, PostgreSQL 16 และ Redis 7 (Docker) บนเครื่องเดียวกัน |

## Summary

ผู้ใช้ที่อยู่ในคิวและกำลังจะได้รับอนุญาตเข้า บางครั้งได้ `404 unknown or expired queue token` จาก `GET /queue/status` แทน `waiting` หรือ `admitted` เกิดเฉพาะตอนมีผู้ใช้ถามสถานะพร้อมกันจำนวนมาก manual test (TC-11 ถึง TC-20) จึงจับไม่ได้

**ผลกระทบ:** ไม่มีข้อมูลเสียหาย และผู้ใช้ยังได้เข้าในที่สุดเมื่อถามสถานะครั้งถัดไป แต่หน้าเว็บจริงอาจแสดงว่า "token ไม่ถูกต้อง" ให้คนที่กำลังจะได้เข้า

## Steps to Reproduce

1. รัน server: `WAITING_ROOM=on RELEASE_RATE=100 go run .`
2. ใน loop ถามสถานะของ `loadtest/queue.js` มีบรรทัด `if (st.status !== 200) console.warn(...)`
3. Reset ข้อมูล:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
4. รัน load test:
   ```bash
   k6 run -e MODE=burst -e VUS=1000 -e SEATS=100 -e RETRIES=3 loadtest/queue.js > k6-output.log 2>&1
   ```
5. นับผล: `grep -o "status_check=[0-9]*" k6-output.log | sort | uniq -c`

## Expected Result

`GET /queue/status` ของ token ที่เข้าคิวแล้ว ตอบ `200` เสมอ โดยเป็น `waiting` หรือ `admitted`

## Actual Result

| รอบ | โค้ด | `status_check=404` | หลักฐาน |
|---|---|---|---|
| D2 รอบแรก | ก่อนแก้ | ไม่ได้ log ไว้ | `http_req_failed` 840 แต่ connection refused 798 เหลือ 42 request ที่ไม่ทราบ status |
| D2 รอบยืนยัน | ก่อนแก้ | 13 | `http_req_failed` 1,123 = connection refused 1,110 + 404 อีก 13 พอดี |
| Retest ครั้งที่ 1 | หลังแก้ครั้งที่ 1 | 49 | ยังเจอ body `unknown or expired queue token` |
| Retest ครั้งที่ 2 | หลังแก้ครั้งที่ 2 | **0** | ไม่มี `status_check` ที่ไม่ใช่ 200 |

## Root Cause

Token ย้ายสถานะได้ทางเดียว: **อยู่ในคิว (Sorted Set) → มีบัตรผ่าน (`access:<token>`)** แต่โค้ดมีช่องว่าง 2 จุดที่ทำให้ token "หายไป" ชั่วขณะ

1. **ฝั่งเขียน (`releaseBatch`)** ทำ `ZPOPMIN` เอา token ออกจากคิว แล้วค่อย `SET access:<token>` ใน pipeline ช่วงระหว่าง 2 คำสั่ง token ไม่อยู่ทั้งในคิวและยังไม่มีบัตรผ่าน
2. **ฝั่งอ่าน (`queueStatus`)** เช็ก `EXISTS access:<token>` ก่อน แล้วค่อย `ZRANK` ถ้าตัวปล่อยคิวย้าย token ในช่วงระหว่าง 2 คำสั่งนี้ จะเช็กบัตรผ่านตอนที่ยังไม่มี และเช็กคิวตอนที่ไม่อยู่แล้ว (check-then-act)

```
queueStatus:  1. EXISTS access:<token>  → 0 (ยังไม่ได้บัตรผ่าน)
                                           ← ตัวปล่อยคิวย้าย token จากคิวไปเป็นบัตรผ่าน
              2. ZRANK queue <token>     → ไม่เจอแล้ว → ตอบ 404
```

## Fix History

| ครั้งที่ | การแก้ | ผล retest |
|---|---|---|
| 1 | รวม `ZPOPMIN` และ `SET` เป็น Lua script เดียว (`releaseQueueScript`) ปิดช่องว่างฝั่งเขียน และกันไม่ให้ `ACCESS_TTL` ต่ำกว่า 1 วินาที | **Fail:** ยังเจอ 404 อยู่ 49 ครั้ง เพราะช่องว่างฝั่งอ่านยังอยู่ |
| 2 | สลับลำดับใน `queueStatus`: เช็ก `ZRANK` (สถานะก่อนหน้า) ก่อน แล้วค่อยเช็ก `EXISTS access` (สถานะถัดไป) เมื่อรวมกับ Lua script ที่ย้าย token แบบ atomic ถ้า token ไม่อยู่ในคิวแล้ว ก็ต้องมีบัตรผ่านแน่นอน | **Pass** |

## Retest and Regression Plan

- [x] **Retest:** รัน D2 ซ้ำ ต้องไม่มี `status_check` ที่ไม่ใช่ 200 → ผ่าน ไม่มีเลย
- [x] **Regression (load):** รัน Experiment C 1 รอบ Max released per tick ต้องไม่เกิน 100 และ hold success ต้องเท่ากับ Active holds → ผ่าน (admitted 1,002, hold success 100 = Active holds, max released 100, `http_req_failed` 0 จาก 7,719)
- [x] **Regression (manual):** รัน TC-14, TC-17, TC-19 ใน [`docs/test-cases.md`](../test-cases.md) ซ้ำ เพราะแก้ `/queue/status` โดยตรง → ผ่านทั้ง 3 ข้อ

## Follow-up

- [x] หลัง push repo ขึ้น GitHub: ย้าย BUG-01 ไปเปิดเป็น GitHub Issue → [#1](https://github.com/Sarunpobzaza000/tixrush/issues/1) ปิดพร้อมอ้างอิง commit ที่แก้ (`58d3068`) เพราะ commit แก้ถูก push ไปก่อนเปิด Issue จึงใช้ `fixes #1` ย้อนหลังไม่ได้

## Lessons Learned

- Race condition เกิดได้ทั้งฝั่งเขียนและฝั่งอ่าน การทำให้ฝั่งเขียน atomic ยังไม่พอ ถ้าฝั่งอ่านเช็กหลายขั้น
- เมื่อสถานะเปลี่ยนได้ทางเดียว ให้เช็กสถานะก่อนหน้าก่อนสถานะถัดไป
- Retest หลังแก้ทุกครั้ง ถ้าไม่ retest ครั้งนี้ BUG-01 จะถูกปิดทั้งที่แก้ไม่หมด
