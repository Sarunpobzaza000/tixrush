# Test Cases: Seat Hold (Redis) — TASK-04

## Test Information

| Item | Detail |
|---|---|
| Feature | Temporary seat hold (`POST /holds`, `DELETE /holds/{seatID}`) และการจองด้วย hold token (`POST /bookings`) |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-17 |
| Environment | Windows, Go server, PostgreSQL 16 และ Redis 7 (Docker) บนเครื่องเดียวกัน |
| Build | branch `feature/TASK-04-redis-lock` |

## Preconditions

1. เปิด Docker Desktop และรัน `docker compose up -d`
2. Reset ข้อมูล:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
3. รัน server ด้วย TTL 20 วินาที: `HOLD_TTL=20s go run .`
4. ต้องเห็น `listening on :8080 (lock mode: redis, hold TTL: 20s)`

## Test Cases

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-01 | Hold ที่นั่งที่ว่างได้ | pob hold ที่นั่ง 1 | `201` และได้ `hold_token`, `expires_in_seconds: 20` | `201` และได้ `hold_token`, `expires_in_seconds: 20` | PASS |
| TC-02 | Hold ที่นั่งที่มีคน hold อยู่ไม่ได้ | mint hold ที่นั่ง 1 (ภายใน 20 วินาทีหลัง TC-01) | `409` `seat is held by someone else` | `409` `seat is held by someone else` | PASS |
| TC-03 | ผังที่นั่งแสดงสถานะ held | ดูผังที่นั่งของ event 1 | ที่นั่ง 1 มี `status: "held"` | ที่นั่ง 1 มี `status: "held"` | PASS |
| TC-04 | จองด้วย token ผิดไม่ได้ | mint จองที่นั่ง 1 ด้วย `hold_token: "wrong"` | `409` `hold expired or invalid` | `409` `hold expired or invalid` | PASS |
| TC-05 | จองด้วย token ที่ถูกต้องได้ | pob จองที่นั่ง 1 ด้วย token จาก TC-01 (ภายใน 20 วินาที) | `201` และได้ `booking_id` | `201` และได้ `booking_id` | PASS |
| TC-06 | ผังที่นั่งแสดงสถานะ booked หลังจอง | ดูผังที่นั่งของ event 1 | ที่นั่ง 1 มี `status: "booked"` | ที่นั่ง 1 มี `status: "booked"` | PASS |
| TC-07 | Hold มีเวลาหมดอายุ (TTL) | pob hold ที่นั่ง 2 แล้วเช็ก TTL ใน Redis | ได้ตัวเลขนับถอยหลังจาก 20 (เช่น 18) | ได้ตัวเลขนับถอยหลังจาก 20 (18) | PASS |
| TC-08 | Hold หลุดเองเมื่อหมดเวลา | รอ 20 วินาทีหลัง TC-07 แล้วให้ mint hold ที่นั่ง 2 | `201` (hold ของ pob หมดอายุแล้ว) | `201` (hold ของ pob หมดอายุแล้ว) | PASS |
| TC-09 | ยกเลิก hold ด้วย token ผิดไม่ได้ | pob hold ที่นั่ง 3 แล้วยกเลิกด้วย `X-Hold-Token: wrong` | `409` `hold expired or invalid` และที่นั่ง 3 ยังเป็น `held` | `409` `hold expired or invalid` และที่นั่ง 3 ยังเป็น `held` | PASS |
| TC-10 | ยกเลิก hold ด้วย token ที่ถูกต้องได้ | ยกเลิก hold ที่นั่ง 3 ด้วย token จาก TC-09 แล้วดูผังที่นั่ง | `204` และที่นั่ง 3 กลับเป็น `available` | `204` และที่นั่ง 3 กลับเป็น `available` | PASS |

## Commands

ทุกคำสั่งรันใน Git Bash (terminal ที่ 2) และใช้ `-w` เพื่อแสดง status code ต่อท้าย

**TC-01:** pob hold ที่นั่ง 1 แล้ว copy ค่า `hold_token` เก็บไว้
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":1,"user_id":"pob"}'
```

**TC-02:** mint hold ที่นั่ง 1
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":1,"user_id":"mint"}'
```

**TC-03 และ TC-06:** ดูผังที่นั่ง (แสดงเฉพาะ 3 ที่นั่งแรก)
```bash
curl -s localhost:8080/events/1/seats | head -c 200; echo
```

**TC-04:** mint จองด้วย token ผิด
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/bookings -d '{"seat_id":1,"user_id":"mint","hold_token":"wrong"}'
```

**TC-05:** pob จองด้วย token จริง (แทน `<TOKEN>` ด้วยค่าจาก TC-01)
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/bookings -d '{"seat_id":1,"user_id":"pob","hold_token":"<TOKEN>"}'
```
ถ้าไม่ทัน 20 วินาที ให้เริ่มจาก TC-01 ใหม่

**TC-07:** pob hold ที่นั่ง 2 แล้วเช็กเวลาที่เหลือ
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":2,"user_id":"pob"}'
docker compose exec -T redis redis-cli TTL hold:seat:2
```

**TC-08:** รอ 20 วินาที แล้วให้ mint hold ที่นั่ง 2
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":2,"user_id":"mint"}'
```

**TC-09:** pob hold ที่นั่ง 3 (copy token เก็บไว้) แล้วยกเลิกด้วย token ผิด
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":3,"user_id":"pob"}'
curl -s -w "  -> %{http_code}\n" -X DELETE -H "X-Hold-Token: wrong" localhost:8080/holds/3
curl -s localhost:8080/events/1/seats | grep -o '{"id":3[^}]*}'
```

**TC-10:** ยกเลิกด้วย token จริง (แทน `<TOKEN>` ด้วยค่าจาก TC-09) แล้วดูผังที่นั่ง
```bash
curl -s -w "  -> %{http_code}\n" -X DELETE -H "X-Hold-Token: <TOKEN>" localhost:8080/holds/3
curl -s localhost:8080/events/1/seats | head -c 200; echo
```

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 10 | 10 | 0 | 0 | 0 |

- Pass rate: 10/10 (100%)
- TC-09 ทดสอบซ้ำ (re-test) เมื่อ 2026-12-17 เพราะรอบแรกยังไม่ได้ตรวจสถานะที่นั่ง 3 ผลรอบใหม่ได้ `{"id":3,"seat_no":"A3","status":"held"}` ตรงกับ Expected Result

## Defects Found

ไม่พบ defect ในการทดสอบรอบนี้

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| - | - | ไม่พบ defect | - | - |

---

# Test Cases: Waiting Room (Redis Sorted Set) — TASK-05

## Test Information

| Item | Detail |
|---|---|
| Feature | คิวรอเข้าหน้าจอง (`POST /queue/join`, `GET /queue/status`) และการบังคับใช้ access token ที่ `POST /holds` |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-18 |
| Environment | Windows, Go server, PostgreSQL 16 และ Redis 7 (Docker) บนเครื่องเดียวกัน |
| Build | branch `feature/TASK-05-waiting-room` |

## Preconditions

1. Reset ข้อมูล:
   ```bash
   docker compose exec -T postgres psql -U tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
2. รัน server ให้ปล่อยคิวช้าๆ เพื่อให้สังเกตได้ทัน (ปล่อย 1 คนทุก 10 วินาที, บัตรผ่านอายุ 40 วินาที):
   ```bash
   WAITING_ROOM=on RELEASE_RATE=1 RELEASE_INTERVAL=10s ACCESS_TTL=40s go run .
   ```
3. ต้องเห็น `waiting room: on (release 1 every 10s, access TTL 40s)`

## Test Cases

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-11 | Hold โดยไม่มี access token ไม่ได้ | hold ที่นั่ง 10 โดยไม่ส่ง `X-Access-Token` | `403` `access token required, join the queue first` | `403` `access token required, join the queue first` | PASS |
| TC-12 | Hold ด้วย access token ปลอมไม่ได้ | hold ที่นั่ง 10 ด้วย `X-Access-Token: fake` | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |
| TC-13 | เข้าคิวได้และได้ลำดับคิว | pob, mint, ploy เข้าคิวต่อกันทันที (เก็บ token เป็น QT1, QT2, QT3) | `201` ทั้ง 3 คน ได้ `position` เรียงกัน เช่น 1, 2, 3 | `201` ทั้ง 3 คน ได้ `position` เรียงกัน 1, 2, 3 | PASS |
| TC-14 | ดูสถานะขณะรอคิว | เช็กสถานะของ QT3 ทันทีหลัง TC-13 | `200` `status: "waiting"` และ `position` มากกว่า 0 | `200` `status: "waiting"` และ `position` เท่ากับ 2 (มากกว่า 0) | PASS |
| TC-15 | คนที่ยังรอคิวอยู่ hold ไม่ได้ | ploy hold ที่นั่ง 11 ด้วย `X-Access-Token: $QT3` ทันทีหลัง TC-14 | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |
| TC-16 | ลำดับคิวลดลงเมื่อมีคนถูกปล่อย | รอ 10 วินาที แล้วเช็กสถานะ QT3 อีกครั้ง | `position` ลดลงจาก TC-14 | `position` ลดลงจาก TC-14 (จาก 2 เหลือ 1) | PASS |
| TC-17 | คนแรกในคิวได้รับอนุญาตเข้า | เช็กสถานะ QT1 | `200` `status: "admitted"` | `200` `status: "admitted"` | PASS |
| TC-18 | Hold ด้วย access token ที่ได้รับอนุญาตได้ | pob hold ที่นั่ง 10 ด้วย `X-Access-Token: $QT1` | `201` และได้ `hold_token` | `201` และได้ `hold_token` | PASS |
| TC-19 | Token ที่ไม่รู้จักเช็กสถานะไม่ได้ | เช็กสถานะด้วย `X-Queue-Token: unknown` | `404` `unknown or expired queue token` | `404` `unknown or expired queue token` | PASS |
| TC-20 | บัตรผ่านหมดอายุ | รอ 40 วินาทีหลัง TC-17 แล้วให้ pob hold ที่นั่ง 12 ด้วย QT1 | `403` `access token invalid or expired` | `403` `access token invalid or expired` | PASS |

## Commands

ใช้ Git Bash (terminal ที่ 2)

**TC-11:**
```bash
curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/holds -d '{"seat_id":10,"user_id":"pob"}'
```

**TC-12:**
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: fake" localhost:8080/holds -d '{"seat_id":10,"user_id":"pob"}'
```

**TC-13:** เข้าคิว 3 คนและเก็บ token ไว้ในตัวแปร (รันต่อกันให้เร็ว)
```bash
QT1=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"pob"}'  | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
QT2=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"mint"}' | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
QT3=$(curl -s -w "  -> %{http_code}\n" -X POST localhost:8080/queue/join -d '{"user_id":"ploy"}' | tee /dev/stderr | grep -o '"queue_token":"[^"]*"' | cut -d'"' -f4)
```
`tee /dev/stderr` ทำให้เห็นผลบนหน้าจอด้วย (รวม `position` และ status code) ระหว่างที่เก็บ token ลงตัวแปร

**TC-14 และ TC-16:** (TC-16 รันหลังรอ 10 วินาที)
```bash
curl -s -w "  -> %{http_code}\n" -H "X-Queue-Token: $QT3" localhost:8080/queue/status
```

**TC-15:** รันทันทีหลัง TC-14 เพราะ QT3 จะถูกปล่อยภายใน 20–30 วินาทีหลังเข้าคิว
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

**TC-20:** รอ 40 วินาทีหลัง TC-17
```bash
curl -s -w "  -> %{http_code}\n" -X POST -H "X-Access-Token: $QT1" localhost:8080/holds -d '{"seat_id":12,"user_id":"pob"}'
```

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 10 | 10 | 0 | 0 | 0 |

- Pass rate: 10/10 (100%)
- TC-13 ทดสอบซ้ำ (re-test) เมื่อ 2026-12-18 เพราะคำสั่งรอบแรกไม่ได้แสดง status code จึงยังไม่ได้ยืนยันว่าได้ `201` หลังเพิ่ม `-w` ในคำสั่ง ผลรอบใหม่ได้ `201` ครบทั้ง 3 คน และลำดับคิวเรียงกัน ตรงกับ Expected Result

## Defects Found

Manual test (TC-11 ถึง TC-20) ไม่พบ defect แต่ load test (Experiment D2 ใน `docs/benchmark.md`) พบ 1 defect

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| BUG-01 | Load test D2 | `GET /queue/status` ตอบ `404` ชั่วขณะ กับ token ที่กำลังถูกปล่อยออกจากคิว | Medium | Open |

### BUG-01: `/queue/status` ตอบ 404 ระหว่างที่ token กำลังถูกปล่อยออกจากคิว

| Item | Detail |
|---|---|
| Reported | 2026-12-19 |
| Found by | Load test `loadtest/queue.js` (Experiment D2: burst, 1000 VUs, `RETRIES=3`) |
| Component | `releaseBatch()` ใน `queue.go` |
| Severity | Medium: ไม่มีข้อมูลเสียหายและผู้ใช้ยังได้เข้าในที่สุด แต่หน้าเว็บจริงอาจแสดง "token ไม่ถูกต้อง" ให้คนที่กำลังจะได้เข้า |
| Frequency | 13 ครั้งจาก 1,000 ผู้ใช้ในรอบที่ตรวจ (ขึ้นกับจังหวะเวลา) |

**Steps to reproduce**
1. รัน server: `WAITING_ROOM=on RELEASE_RATE=100 go run .`
2. เพิ่มบรรทัด `if (st.status !== 200) console.warn(...)` ใน loop ถามสถานะของ `queue.js`
3. รัน `k6 run -e MODE=burst -e VUS=1000 -e SEATS=100 -e RETRIES=3 loadtest/queue.js > k6-output.log 2>&1`
4. นับผล: `grep -o "status_check=[0-9]*" k6-output.log | sort | uniq -c`

**Expected result:** `GET /queue/status` ของ token ที่เข้าคิวแล้ว ตอบ `200` เสมอ เป็น `waiting` หรือ `admitted`

**Actual result:** ได้ `status_check=404` 13 ครั้ง body เป็น `unknown or expired queue token` จำนวน `http_req_failed` (1,123) เท่ากับ connection refused (1,110) + 404 (13) พอดี

**Root cause:** `releaseBatch()` ทำ 2 ขั้นแยกกัน คือ `ZPOPMIN` เอา token ออกจากคิว แล้วค่อย `SET access:<token>` ใน pipeline ถ้า client ถามสถานะในช่วงระหว่าง 2 ขั้นนี้ token จะไม่อยู่ทั้งในคิวและยังไม่มีบัตรผ่าน จึงได้ 404

**Proposed fix:** รวม `ZPOPMIN` และ `SET` เป็น Lua script เดียว ให้ทำงานแบบ atomic ภายใน Redis

**Retest:** รัน D2 ซ้ำหลังแก้ ต้องได้ `status_check=404` เป็น 0
