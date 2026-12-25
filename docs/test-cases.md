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
| [BUG-01](bugs/BUG-01-queue-status-404.md) | Load test D2 | `GET /queue/status` ตอบ `404` ชั่วขณะ กับ token ที่กำลังถูกปล่อยออกจากคิว | Medium | Fixed (Verified) |

รายละเอียดเต็ม (Steps to reproduce, Root cause, Fix history และ Retest plan) อยู่ที่ [`docs/bugs/BUG-01-queue-status-404.md`](bugs/BUG-01-queue-status-404.md)

---

# Test Cases: Web App (Next.js + SSE) — TASK-06 / TASK-08

## Test Information

| Item | Detail |
|---|---|
| Feature | หน้าเว็บ: waiting room, ผังที่นั่ง, hold พร้อมนับถอยหลัง, confirm (Step 6.3) และการอัปเดตแบบ real-time ด้วย SSE `GET /events/{id}/stream` (Step 6.4) |
| Tester | Sarunpob Piboontanavanich |
| Test date | 2026-12-23 (manual), 2026-12-25 (automated E2E) |
| Environment | Windows, Chrome 159.0.8154.110, Next.js 16.5.3 dev server (`npm run dev`), Go server, PostgreSQL 16 และ Redis 7 (Docker) บนเครื่องเดียวกัน |
| Build | branch `feature/TASK-06-seat-map` (manual), `feature/TASK-08-playwright-e2e` (automated) |

## Preconditions

1. เปิด Docker Desktop และรัน `docker compose up -d`
2. Reset ข้อมูล:
   ```bash
   docker compose exec -T postgres psql -U tixrush -d tixrush < db/reset.sql
   docker compose exec -T redis redis-cli FLUSHALL
   ```
3. รัน server (waiting room เปิดอยู่ตามค่าเริ่มต้น): `HOLD_TTL=30s go run .`
   ยกเว้น TC-28 ที่ใช้ `WAITING_ROOM=off HOLD_TTL=20s go run .`
4. รันหน้าเว็บใน `web/`: `npm run dev` แล้วเปิด http://localhost:3000
5. ผู้ใช้คนที่สองใช้หน้าต่าง Incognito (`sessionStorage` แยกกัน จึงเป็นคนละผู้ใช้)

## Test Cases: ขั้นตอนจอง (Step 6.3)

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-21 | ผู้เข้าชมใหม่ต้องผ่าน waiting room ก่อน | เปิด http://localhost:3000 ในแท็บใหม่ | ถูกพาไป `/queue` เห็นลำดับ `#1` แล้วเข้าหน้าที่นั่งเองภายใน 1–2 วินาที | เป็นไปตาม Expected Result | PASS |
| TC-22 | Hold ที่นั่งที่ว่าง | คลิกที่นั่งสีขาว | ที่นั่งเป็นสีส้ม (Your seat) กล่องขวาแสดง "Held for you · 00:30" และนับถอยหลัง | เป็นไปตาม Expected Result | PASS |
| TC-23 | ผู้ใช้อื่นเห็นที่นั่งที่ถูก hold และกดไม่ได้ | เปิดหน้าต่าง Incognito เข้าเว็บเดียวกัน แล้วคลิกที่นั่งจาก TC-22 | ที่นั่งเป็นสีเหลือง (Held by someone) และคลิกแล้วไม่เกิดอะไร | เป็นไปตาม Expected Result | PASS |
| TC-24 | Release คืนที่นั่ง | หน้าต่างแรกกด Release seat | ที่นั่งกลับเป็นสีขาวทั้งสองหน้าต่างภายใน 2 วินาที | เป็นไปตาม Expected Result | PASS |
| TC-25 | Confirm แล้วได้ตั๋ว | Hold ที่นั่งใหม่ แล้วกด Confirm booking | ไปหน้า "You're booked" แถวและเลขที่นั่งถูกต้อง หน้าต่าง Incognito เห็นที่นั่งนั้นเป็นสีเทาเข้ม (Booked) | เป็นไปตาม Expected Result | PASS |
| TC-26 | Hold หมดอายุเอง | Hold ที่นั่ง แล้วรอ 30 วินาทีโดยไม่กดอะไร | ขึ้นข้อความ "Your hold ran out…" และที่นั่งกลับเป็นสีขาว | เป็นไปตาม Expected Result | PASS |
| TC-27 | หน้าจอมือถือ | DevTools (F12) → Ctrl+Shift+M → เลือก iPhone | ผังที่นั่งพอดีจอ กล่อง Your selection ย้ายไปอยู่ใต้ผัง | เป็นไปตาม Expected Result | PASS |

## Test Cases: Real-time ด้วย SSE (Step 6.4)

| ID | Title | Steps | Expected Result | Actual Result | Pass/Fail |
|---|---|---|---|---|---|
| TC-28 | SSE endpoint ส่ง event เมื่อที่นั่งเปลี่ยน | เปิด `curl -N localhost:8080/events/1/stream` ค้างไว้ แล้ว hold ที่นั่ง 5 จากอีก terminal จากนั้นรอ 20 วินาที | ได้ `event: seats` ทันทีที่เปิด ได้ event ใหม่ทันทีหลัง hold (ที่นั่ง 5 = `held`) และได้ event ใหม่เองหลัง 20 วินาที (ที่นั่ง 5 = `available`) | ได้ `event: seats` ทันทีที่เปิด ได้ event ใหม่ทันทีหลัง hold (ที่นั่ง 5 = `held`) และได้ event ใหม่เองหลัง 20 วินาที (ที่นั่ง 5 = `available`) | PASS |
| TC-29 | หน้าเว็บเชื่อมต่อ SSE ได้ | เปิดหน้าต่างปกติและ Incognito วางคู่กัน | ทั้งคู่ขึ้นป้าย **Live** | เป็นไปตาม Expected Result | PASS |
| TC-30 | Hold ขึ้นอีกหน้าต่างทันที | หน้าต่างแรก hold ที่นั่ง | อีกหน้าต่างเห็นที่นั่งเป็นสีเหลืองภายในไม่ถึง 1 วินาที โดยไม่ต้อง refresh | เป็นไปตาม Expected Result | PASS |
| TC-31 | Release และ Confirm ขึ้นอีกหน้าต่างทันที | Release แล้ว hold ใหม่และ Confirm | อีกหน้าต่างเปลี่ยนสีทันทีทั้งสองครั้ง (ขาว แล้วเทาเข้ม) | เป็นไปตาม Expected Result | PASS |
| TC-32 | Hold หมดอายุพร้อมกันทุกหน้าต่าง | Hold แล้วรอ 30 วินาที | ครบ 30 วินาที ทั้งสองหน้าต่างกลับเป็นสีขาวพร้อมกัน (Redis keyspace notification) | เป็นไปตาม Expected Result | PASS |
| TC-33 | ต่อ SSE ใหม่เองหลัง server รีสตาร์ต | Ctrl+C ปิด Go แล้วรันใหม่ ขณะหน้าที่นั่งเปิดอยู่ | ป้ายเป็น Connecting… แล้วกลับเป็น **Live** เองโดยไม่ต้อง refresh | รอบแรก: ป้ายค้างที่ Connecting… ต้อง refresh ถึงกลับเป็น Live ([BUG-02](bugs/BUG-02-sse-no-reconnect.md)). Re-test หลังแก้: กลับเป็น Live เอง ทั้งแบบปิดสั้นและปิดนาน 30 วินาที | PASS (Re-test) |
| TC-34 | เลิกดึงข้อมูลซ้ำทุก 2 วินาที | F12 → Network → filter `stream` แล้วคลิก `stream` → แท็บ EventStream จากนั้น filter `seats` | เห็น event `seats` เพิ่มทุกครั้งที่ที่นั่งเปลี่ยน และไม่มี request `/seats` ใหม่ทุก 2 วินาที | เป็นไปตาม Expected Result | PASS |

## Automated E2E Tests (Step 6.5, Playwright)

Test อัตโนมัติใน `web/e2e/` แปลงมาจาก manual test ด้านบน รันด้วย `npm run test:e2e` (Playwright เปิด Go ด้วย `HOLD_TTL=8s` และ Next.js เอง และ reset ข้อมูลก่อนทุก test)

| Spec | Test | ครอบคลุม | Result |
|---|---|---|---|
| `booking.spec.ts` | a new visitor goes through the waiting room to the seat map | TC-21 | PASS |
| `booking.spec.ts` | hold a seat, then confirm it | TC-22, TC-25 | PASS |
| `booking.spec.ts` | release gives the seat back | TC-24 | PASS |
| `booking.spec.ts` | one seat per person | กฎจองได้คนละ 1 ที่ (ใหม่) | PASS |
| `concurrency.spec.ts` | a hold shows up on the other user's screen without a refresh | TC-23, TC-30, TC-31 | PASS |
| `concurrency.spec.ts` | both click the same seat at once: exactly one gets it | กดพร้อมกันต้องได้คนเดียว (ใหม่) | PASS |
| `expiry.spec.ts` | an expired hold goes back to everyone | TC-26, TC-32 | PASS |
| `reconnect.spec.ts` | BUG-02: the seat page reconnects after the stream returned 500 | TC-33 (regression ของ BUG-02) | PASS |
| `mobile.spec.ts` | the seat map fits a phone screen and the selection sits below it | TC-27 (จอ Pixel 7) | PASS |

- ผล: **9/9 passed** และรันซ้ำ `--repeat-each=2` ได้ **18/18** (ยืนยันว่าแต่ละ test ไม่พึ่งข้อมูลจาก test อื่น)
- `reconnect.spec.ts` ยืนยันแล้วว่า **fail** เมื่อถอดโค้ดที่แก้ BUG-02 ออก และ **ผ่าน** เมื่อใส่คืน

## Summary

| Total | Pass | Fail | Blocked | Re-test |
|---|---|---|---|---|
| 14 | 14 | 0 | 0 | 1 |

- Pass rate: 14/14 (100%)
- TC-33 fail ในรอบแรก (BUG-02) ทดสอบซ้ำ (re-test) หลังแก้เมื่อ 2026-12-23 ผ่าน และ regression TC-29 ถึง TC-32 และ TC-34 ผ่านทุกข้อ
- Automated E2E: 9/9 passed (18/18 เมื่อรันซ้ำ 2 รอบ)

## Defects Found

| ID | Test Case | Description | Severity | Status |
|---|---|---|---|---|
| [BUG-02](bugs/BUG-02-sse-no-reconnect.md) | TC-33 | หน้าที่นั่งไม่ต่อ SSE ใหม่หลัง Go server รีสตาร์ต ต้อง refresh เอง (proxy ตอบ 500 ทำให้เบราว์เซอร์เลิกต่อใหม่) | Medium | Fixed (Verified) |

รายละเอียดเต็ม (Steps to reproduce, Root cause, Fix และ Retest plan) อยู่ที่ [`docs/bugs/BUG-02-sse-no-reconnect.md`](bugs/BUG-02-sse-no-reconnect.md) และมี automated regression test ที่ `web/e2e/reconnect.spec.ts`
