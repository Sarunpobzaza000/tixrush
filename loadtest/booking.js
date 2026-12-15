import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

// ปรับค่าได้ตอนรัน: จำนวนผู้ใช้พร้อมกัน และจำนวนที่นั่งที่ให้สุ่มแย่งกัน
const MODE = __ENV.MODE || 'burst';            // burst = กดพร้อมกันทั้งหมด, wave = ทยอยเข้ามา
const VUS = Number(__ENV.VUS || 200);
const SEATS = Number(__ENV.SEATS || 1);
const RATE = Number(__ENV.RATE || 500);         // request ต่อวินาที (ใช้กับ wave)
const DURATION = __ENV.DURATION || '2s';        // ระยะเวลาที่ยิง (ใช้กับ wave)

// ตัวนับผลลัพธ์ที่เราสร้างเอง
const bookingSuccess = new Counter('booking_success');
const bookingConflict = new Counter('booking_conflict');
const bookingError = new Counter('booking_error');

// บอก k6 ว่า 409 (ที่นั่งถูกจองแล้ว) เป็นผลปกติ ไม่ใช่ request ที่ล้มเหลว
http.setResponseCallback(http.expectedStatuses(201, 409));

const scenarios = {
  burst: {
    executor: 'per-vu-iterations',
    vus: VUS,
    iterations: 1,
    maxDuration: '30s',
  },
  wave: {
    executor: 'constant-arrival-rate',
    rate: RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: 500,
    maxVUs: 1000,
  },
};

export const options = {
  scenarios: { rush: scenarios[MODE] },
};

export default function () {
  const seatId = Math.floor(Math.random() * SEATS) + 1;

  const res = http.post(
    'http://localhost:8080/bookings',
    JSON.stringify({ seat_id: seatId, user_id: `user-${__VU}` }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  if (res.status === 201) bookingSuccess.add(1);
  else if (res.status === 409) bookingConflict.add(1);
  else bookingError.add(1);

  check(res, {
    'status is 201 or 409': (r) => r.status === 201 || r.status === 409,
  });
}