// All calls go to /api/... which next.config.ts forwards to the Go server on :8080

export type SeatStatus = "available" | "held" | "booked";
export type Seat = { id: number; seat_no: string; status: SeatStatus };

export type QueueStatus =
  | { status: "waiting"; position: number }
  | { status: "admitted"; access_token: string };

export type Hold = { seat_id: number; hold_token: string; expires_in_seconds: number };
export type Booking = { booking_id: number; seat_id: number };

// The database numbers seats 1-100. The UI shows them as rows A-J with 10 seats each.
const ROWS = "ABCDEFGHIJ";
export const SEATS_PER_ROW = 10;

export function seatLabel(id: number) {
  const row = ROWS[Math.floor((id - 1) / SEATS_PER_ROW)] ?? "?";
  const num = ((id - 1) % SEATS_PER_ROW) + 1;
  return { row, num, label: `${row}${num}` };
}

// An error that keeps the HTTP status, so pages can react to 403 / 404 / 409
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // body was not JSON; keep the HTTP status as the message
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  seats: () => request<Seat[]>("/events/1/seats"),

  joinQueue: (userId: string) =>
    request<{ queue_token: string; position: number }>("/queue/join", {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),

  queueStatus: (queueToken: string) =>
    request<QueueStatus>("/queue/status", {
      headers: { "X-Queue-Token": queueToken },
    }),

  hold: (seatId: number, userId: string, accessToken: string) =>
    request<Hold>("/holds", {
      method: "POST",
      headers: { "X-Access-Token": accessToken },
      body: JSON.stringify({ seat_id: seatId, user_id: userId }),
    }),

  release: (seatId: number, holdToken: string) =>
    request<void>(`/holds/${seatId}`, {
      method: "DELETE",
      headers: { "X-Hold-Token": holdToken },
    }),

  book: (seatId: number, userId: string, holdToken: string) =>
    request<Booking>("/bookings", {
      method: "POST",
      body: JSON.stringify({ seat_id: seatId, user_id: userId, hold_token: holdToken }),
    }),
};
