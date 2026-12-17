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
