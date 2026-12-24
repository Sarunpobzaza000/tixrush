# BUG-02: หน้าที่นั่งไม่ต่อ SSE ใหม่หลัง Go server รีสตาร์ต ต้อง refresh เอง

| Item | Detail |
|---|---|
| ID | BUG-02 |
| GitHub Issue | [#5](https://github.com/Sarunpobzaza000/tixrush/issues/5) (ปิดเองเมื่อ commit ที่มี `fixes #5` เข้า `main`) |
| Jira | TASK-11 (Bug, relates to TASK-06 และ TASK-08) |
| Regression test | `web/e2e/reconnect.spec.ts` (TASK-08, [PR #7](https://github.com/Sarunpobzaza000/tixrush/pull/7)) |
| Status | **Fixed (Verified)** |
| Severity | Medium |
| Reported | 2026-12-23 |
| Verified | 2026-12-23 |
| Reporter | Sarunpob Piboontanavanich |
| Found by | Manual test ของ Step 6.4 ข้อ 5 (recovery test: ปิดแล้วเปิด Go server ใหม่ระหว่างที่หน้าเว็บเปิดอยู่) |
| Component | `web/app/page.tsx`: การเชื่อมต่อ `EventSource` ไปที่ `GET /api/events/1/stream` |
| Branch | `feature/TASK-06-seat-map` |
| Environment | Windows, Next.js 16.5 dev server (`npm run dev`) ที่ proxy `/api/*` ไป Go บน `:8080`, PostgreSQL 16 และ Redis 7 (Docker), เบราว์เซอร์ Chrome 159.0.8154.110 |

## Summary

ถ้า Go server หยุดทำงานแล้วกลับมาใหม่ระหว่างที่ผู้ใช้เปิดหน้าเลือกที่นั่งอยู่ ป้ายสถานะจะค้างที่ **Connecting…** และผังที่นั่งหยุดอัปเดต จนกว่าผู้ใช้จะ refresh หน้าเอง

**ผลกระทบ:** ไม่มีข้อมูลเสียหาย การ hold และ booking ยังผ่าน API ตามปกติ และฝั่ง server ยังกันจองซ้ำได้ แต่ผู้ใช้จะเห็นผังที่นั่งเก่า (stale UI) อาจกดที่นั่งที่คนอื่น hold ไปแล้ว ได้ `409` และต้องเลือกใหม่ หลัง deploy หรือ server รีสตาร์ตแต่ละครั้ง ผู้ใช้ทุกคนที่เปิดหน้าอยู่จะเจอปัญหานี้พร้อมกัน

## Steps to Reproduce

1. รัน server: `HOLD_TTL=30s go run .`
2. รันหน้าเว็บใน `web/`: `npm run dev`
3. เปิด http://localhost:3000 ผ่าน waiting room จนถึงหน้าที่นั่ง ป้ายขึ้นว่า **Live**
4. กด Ctrl+C ใน terminal ของ Go
5. รัน `HOLD_TTL=30s go run .` ใหม่
6. รอ 10 วินาทีโดยไม่ refresh หน้า

## Expected Result

ป้ายเป็น **Connecting…** ตอน Go หยุด และกลับเป็น **Live** เองภายในไม่กี่วินาทีหลัง Go กลับมา ผังที่นั่งอัปเดตต่อได้โดยไม่ต้อง refresh

## Actual Result

ป้ายค้างที่ **Connecting…** ต้อง refresh หน้าเองป้ายถึงกลับเป็น **Live**

## Root Cause

ปกติ `EventSource` ต่อใหม่เองเมื่อ connection หลุด แต่มีข้อยกเว้นตามมาตรฐาน SSE:

1. ตอน Go หยุด เบราว์เซอร์พยายามต่อใหม่ผ่าน proxy ของ Next.js (`/api/*` → `localhost:8080`)
2. proxy ต่อ Go ไม่ได้ จึงตอบกลับเป็น **HTTP 500** (ยืนยันแล้วด้วย `curl` ตอนที่ Go ไม่ได้รัน)
3. ถ้าคำตอบไม่ใช่ `200` พร้อม `Content-Type: text/event-stream` เบราว์เซอร์จะ **เลิกต่อใหม่ถาวร** และตั้ง `readyState` เป็น `CLOSED`
4. โค้ดเดิมใน `onerror` แค่ตั้งป้ายเป็น Connecting… และคาดว่าเบราว์เซอร์จะต่อใหม่ให้เสมอ พอเบราว์เซอร์เลิก ก็ไม่มีโค้ดส่วนไหนต่อใหม่

```
Go หยุด   → connection หลุด → เบราว์เซอร์ต่อใหม่ (readyState = CONNECTING)
          → proxy ตอบ 500   → เบราว์เซอร์เลิก   (readyState = CLOSED)
Go กลับมา → ไม่มีใครต่อใหม่ → ป้ายค้าง Connecting…
```

## Fix

ใน `web/app/page.tsx` ย้ายการสร้าง `EventSource` ไปไว้ในฟังก์ชัน `connect()` ตอน `onerror`:

- ถ้า `readyState` เป็น `CONNECTING` (แค่หลุดชั่วคราว) ปล่อยให้เบราว์เซอร์ต่อใหม่เองตามเดิม
- ถ้า `readyState` เป็น `CLOSED` (เบราว์เซอร์เลิกแล้ว) ปิดตัวเก่า รอ 2 วินาที (`RETRY_MS`) แล้วเรียก `connect()` ใหม่
- ตอนออกจากหน้า (cleanup ของ `useEffect`) ยกเลิก timer และปิด connection เพื่อไม่ให้ต่อใหม่หลังผู้ใช้ออกไปแล้ว

## Retest and Regression Plan

- [x] **Retest:** ทำ Steps to Reproduce ซ้ำ ป้ายต้องกลับเป็น **Live** เองหลัง Go กลับมา โดยไม่ต้อง refresh → ผ่าน
- [x] **Retest (ปิดนาน):** ปิด Go ไว้ 30 วินาทีแล้วค่อยเปิด ป้ายต้องกลับเป็น **Live** เองเหมือนกัน (เช็กว่าต่อใหม่ซ้ำได้หลายรอบ ไม่ใช่แค่ครั้งเดียว) → ผ่าน
- [x] **Regression:** ทำข้อ 1 ถึง 4 และข้อ 6 ของการทดสอบ 6.4 ซ้ำ (Live ทั้งสองหน้าต่าง, hold, release และ confirm อัปเดตทันที, hold หมดอายุพร้อมกัน, ไม่มี request `/seats` ทุก 2 วินาที) → ผ่านทุกข้อ

## Follow-up

- [x] เปิด GitHub Issue → [#5](https://github.com/Sarunpobzaza000/tixrush/issues/5) ก่อน commit ที่แก้ จึงใส่ `fixes #5` ใน commit ได้ และเปิด Jira TASK-11 ลิงก์กับ TASK-06
- [ ] เพิ่ม test case ของหน้าเว็บ (รวมกรณีนี้) ลงใน `docs/test-cases.md` ตอน Step 6.6
- [x] Automated regression test: `web/e2e/reconnect.spec.ts` (TASK-08, [PR #7](https://github.com/Sarunpobzaza000/tixrush/pull/7)) ให้ stream ตอบ 500 แล้วเช็กว่า `data-testid="live-status"` กลับเป็น `data-live="true"` เอง ยืนยันแล้วว่า test **fail** เมื่อถอดโค้ดที่แก้ออก และ **ผ่าน** เมื่อใส่คืน

## Lessons Learned

- "ต่อใหม่อัตโนมัติ" ของ `EventSource` มีเงื่อนไข: ถ้า server ตอบเป็น error page แทน stream เบราว์เซอร์จะเลิกเลย ต้องเช็ก `readyState` เอง
- Recovery testing (ปิดแล้วเปิด dependency ระหว่างใช้งาน) เจอบั๊กที่ happy path ไม่มีทางเจอ
- Proxy ที่อยู่ตรงกลางเปลี่ยนพฤติกรรมได้: ถ้าเบราว์เซอร์ต่อ Go ตรง ๆ จะได้ connection refused ซึ่งเบราว์เซอร์ยังต่อใหม่ให้ แต่ผ่าน proxy จะได้ 500 แทน
