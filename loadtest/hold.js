import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const MODE = __ENV.MODE || 'burst';
const VUS = Number(__ENV.VUS || 200);
const SEATS = Number(__ENV.SEATS || 1);
const RATE = Number(__ENV.RATE || 500);
const DURATION = __ENV.DURATION || '2s';

const holdSuccess = new Counter('hold_success');
const holdConflict = new Counter('hold_conflict');
const holdError = new Counter('hold_error');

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
    'http://localhost:8080/holds',
    JSON.stringify({ seat_id: seatId, user_id: `user-${__VU}-${__ITER}` }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  if (res.status === 201) holdSuccess.add(1);
  else if (res.status === 409) holdConflict.add(1);
  else {
    holdError.add(1);
    console.warn(`status=${res.status} error=${res.error}`);
  }

  check(res, {
    'status is 201 or 409': (r) => r.status === 201 || r.status === 409,
  });
}