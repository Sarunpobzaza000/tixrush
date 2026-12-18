import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const MODE = __ENV.MODE || 'wave';
const VUS = Number(__ENV.VUS || 1000);
const SEATS = Number(__ENV.SEATS || 100);
const RATE = Number(__ENV.RATE || 500);
const DURATION = __ENV.DURATION || '2s';
const RETRIES = Number(__ENV.RETRIES || 0);   // ลองเข้าคิวใหม่กี่ครั้งถ้าเชื่อมต่อไม่ได้
const MAX_WAIT = Number(__ENV.MAX_WAIT || 60); // รอคิวได้นานสุดกี่วินาที

const BASE = 'http://localhost:8080';

const joinError = new Counter('join_error');
const admitted = new Counter('admitted');
const notAdmitted = new Counter('not_admitted');
const holdSuccess = new Counter('hold_success');
const holdConflict = new Counter('hold_conflict');
const holdError = new Counter('hold_error');
const queueWait = new Trend('queue_wait_ms', true); // เวลาที่รอคิวจนได้เข้า

http.setResponseCallback(http.expectedStatuses(200, 201, 409));

const scenarios = {
  burst: {
    executor: 'per-vu-iterations',
    vus: VUS,
    iterations: 1,
    maxDuration: '2m',
  },
  wave: {
    executor: 'constant-arrival-rate',
    rate: RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: 1000,
    maxVUs: 1000,
  },
};

export const options = {
  scenarios: { rush: scenarios[MODE] },
};

function joinQueue(userId) {
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const res = http.post(`${BASE}/queue/join`, JSON.stringify({ user_id: userId }), {
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.status === 201) return res.json('queue_token');
    if (attempt < RETRIES) sleep(Math.random()); // รอแบบสุ่ม 0–1 วินาที แล้วลองใหม่ (jitter)
  }
  return null;
}

export default function () {
  const userId = `user-${__VU}-${__ITER}`;

  // 1. เข้าคิว
  const token = joinQueue(userId);
  if (!token) {
    joinError.add(1);
    return;
  }

  // 2. ถามสถานะทุก 1 วินาที จนกว่าจะได้รับอนุญาต
  const start = Date.now();
  let isAdmitted = false;
  while ((Date.now() - start) / 1000 < MAX_WAIT) {
    const st = http.get(`${BASE}/queue/status`, { headers: { 'X-Queue-Token': token } });
    if (st.status !== 200) console.warn(`status_check=${st.status} body=${st.body}`);
    if (st.status === 200 && st.json('status') === 'admitted') {
      isAdmitted = true;
      break;
    }
    sleep(1);
  }
  if (!isAdmitted) {
    notAdmitted.add(1);
    return;
  }
  admitted.add(1);
  queueWait.add(Date.now() - start);

  // 3. hold ที่นั่ง
  const seatId = Math.floor(Math.random() * SEATS) + 1;
  const res = http.post(`${BASE}/holds`, JSON.stringify({ seat_id: seatId, user_id: userId }), {
    headers: { 'Content-Type': 'application/json', 'X-Access-Token': token },
  });

  if (res.status === 201) holdSuccess.add(1);
  else if (res.status === 409) holdConflict.add(1);
  else {
    holdError.add(1);
    console.warn(`hold status=${res.status} error=${res.error}`);
  }

  check(res, { 'hold status is 201 or 409': (r) => r.status === 201 || r.status === 409 });
}