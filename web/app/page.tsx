"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Header from "@/components/Header";
import { ApiError, api, seatLabel, SEATS_PER_ROW, type Seat } from "@/lib/api";
import { session } from "@/lib/session";

// Server-Sent Events: the Go server pushes the seat list whenever a seat changes
const STREAM_URL = "/api/events/1/stream";
const RETRY_MS = 2000; // wait before reconnecting after the browser gave up

type MyHold = { seatId: number; token: string; expiresAt: number };
type Look = "available" | "held" | "booked" | "mine";

const LOOK_CLASS: Record<Look, string> = {
  available: "border-seat-line bg-white text-ink hover:border-ink cursor-pointer",
  held: "border-held bg-held text-held-ink cursor-not-allowed",
  booked: "border-booked bg-booked text-[#b8bcc6] cursor-not-allowed",
  mine: "border-brand bg-brand text-white",
};
const LOOK_NAME: Record<Look, string> = {
  available: "available",
  held: "held by someone",
  booked: "booked",
  mine: "your seat",
};

// Read once on the client; the server render has no sessionStorage, so it says "no access" there
const noSubscribe = () => () => {};
const readHasAccess = () => session.accessToken() !== null;
const serverHasAccess = () => false;

// Kept outside the component: reading the clock is a side effect, not part of rendering
const nowMs = () => Date.now();

function formatClock(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export default function SeatMapPage() {
  const router = useRouter();
  const hasAccess = useSyncExternalStore(noSubscribe, readHasAccess, serverHasAccess);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hold, setHold] = useState<MyHold | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(nowMs);
  const [live, setLive] = useState(false); // is the SSE connection open?

  const loadSeats = useCallback(async () => {
    try {
      setSeats(await api.seats());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // 1. No access pass in this tab: go to the waiting room.
  //    Otherwise open one SSE connection and let the server push every change.
  useEffect(() => {
    if (!hasAccess) {
      router.replace("/queue");
      return;
    }
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      const es = new EventSource(STREAM_URL);
      source = es;
      es.onopen = () => setLive(true);
      es.addEventListener("seats", (e) => {
        setSeats(JSON.parse((e as MessageEvent<string>).data) as Seat[]);
        setLoadError(null);
        setLive(true);
      });
      es.onerror = () => {
        setLive(false);
        // If the connection just dropped, the browser retries by itself (readyState CONNECTING).
        // But if the reply was an error page (Go is down, so the Next.js proxy answers 500),
        // the browser gives up for good (readyState CLOSED). Then we reconnect ourselves.
        if (es.readyState === EventSource.CLOSED && !stopped) {
          es.close();
          retryTimer = setTimeout(connect, RETRY_MS);
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      source?.close();
    };
  }, [router, hasAccess]);

  // 2. While a seat is held: tick once a second for the countdown, and drop the hold when it runs out
  useEffect(() => {
    if (!hold) return;
    const timer = setInterval(() => {
      const t = nowMs();
      setNow(t);
      if (t >= hold.expiresAt) {
        setHold(null);
        setNotice("Your hold ran out, so the seat went back to everyone. Pick a seat again.");
        loadSeats();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [hold, loadSeats]);

  const remaining = hold ? hold.expiresAt - now : 0;

  function goBackToQueue() {
    session.setAccessToken(null);
    router.replace("/queue");
  }

  async function pick(seat: Seat) {
    if (busy || seat.status !== "available") return;
    if (hold) {
      setNotice("One seat per person. Release your seat first to pick another.");
      return;
    }
    const accessToken = session.accessToken();
    if (!accessToken) return goBackToQueue();

    setBusy(true);
    setNotice(null);
    try {
      const res = await api.hold(seat.id, session.userId(), accessToken);
      const t = nowMs();
      setNow(t);
      setHold({ seatId: res.seat_id, token: res.hold_token, expiresAt: t + res.expires_in_seconds * 1000 });
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return goBackToQueue(); // access pass expired
      if (e instanceof ApiError && e.status === 409) {
        setNotice(`Someone just took seat ${seatLabel(seat.id).label}. Pick another one.`);
      } else {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
      loadSeats();
    }
  }

  async function release() {
    if (!hold || busy) return;
    setBusy(true);
    try {
      await api.release(hold.seatId, hold.token);
    } catch {
      // 409 = the hold already ended on the server; either way the seat is no longer ours
    } finally {
      setHold(null);
      setBusy(false);
      loadSeats();
    }
  }

  async function confirm() {
    if (!hold || busy) return;
    setBusy(true);
    try {
      const res = await api.book(hold.seatId, session.userId(), hold.token);
      router.push(`/confirmed?seat=${res.seat_id}&booking=${res.booking_id}`);
    } catch (e) {
      setHold(null);
      if (e instanceof ApiError && e.status === 409) {
        setNotice("Your hold is no longer valid, so the booking didn't go through. Pick a seat again.");
      } else {
        setNotice(e instanceof Error ? e.message : String(e));
      }
      setBusy(false);
      loadSeats();
    }
  }

  // No access pass yet: show nothing while we move to the waiting room (no flash of the seat map)
  if (!hasAccess) return null;

  const lookOf = (s: Seat): Look => (hold?.seatId === s.id ? "mine" : s.status);
  const count = (look: Look) => seats.filter((s) => lookOf(s) === look).length;
  const rows: Seat[][] = [];
  for (let i = 0; i < seats.length; i += SEATS_PER_ROW) rows.push(seats.slice(i, i + SEATS_PER_ROW));
  const mine = hold ? seatLabel(hold.seatId) : null;

  return (
    <>
      <Header />
      <div className="bg-ink text-white">
        <p className="mx-auto max-w-6xl px-6 py-3 text-sm">
          You&apos;re through the waiting room. Keep this tab open while you book.
        </p>
      </div>

      <main className="mx-auto w-full max-w-6xl px-6 pt-8 pb-12">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Demo Concert</h1>
            <p className="mt-2 text-muted">Event 1 · 100 seats</p>
          </div>
          {live ? (
            <p data-testid="live-status" data-live="true" className="flex items-center gap-2 rounded-full bg-[#e7f5ec] px-3.5 py-2 text-sm font-medium text-[#166534]">
              <span className="size-2 rounded-full bg-[#16a34a]" />
              Live · seats update in real time
            </p>
          ) : (
            <p data-testid="live-status" data-live="false" className="flex items-center gap-2 rounded-full bg-[#fff4db] px-3.5 py-2 text-sm font-medium text-held-ink">
              <span className="size-2 rounded-full bg-held motion-safe:animate-pulse" />
              Connecting…
            </p>
          )}
        </div>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Seat map */}
          <section aria-label="Seat map" className="min-w-0 flex-1 rounded-2xl border border-line bg-white p-5 sm:p-7">
            <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-[22px] font-semibold">Choose your seat</h2>
              <p data-testid="seat-summary" className="text-sm text-muted">
                Available {count("available")} · Held {count("held")} · Booked {count("booked")}
              </p>
            </div>

            {loadError && (
              <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
                Failed to load seats: {loadError}
              </p>
            )}

            <div className="overflow-x-auto">
              <div className="mx-auto flex w-max flex-col items-center gap-1.5 sm:gap-2">
                <div className="mb-4 flex h-10 w-[85%] items-center justify-center rounded-t-md rounded-b-[40px] bg-ink text-[13px] font-semibold tracking-[0.2em] text-white">
                  STAGE
                </div>
                {rows.map((row) => {
                  const rowName = seatLabel(row[0].id).row;
                  return (
                    <div key={rowName} className="flex items-center gap-1 sm:gap-1.5">
                      <span className="w-5 text-center text-[13px] font-semibold text-muted">{rowName}</span>
                      {row.map((s) => {
                        const look = lookOf(s);
                        const { num, label } = seatLabel(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            data-testid={`seat-${s.id}`}
                            data-status={look}
                            aria-label={`Row ${rowName} seat ${num}, ${LOOK_NAME[look]}`}
                            aria-pressed={look === "mine"}
                            aria-disabled={look === "held" || look === "booked"}
                            onClick={() => pick(s)}
                            title={label}
                            className={`flex size-8 items-center justify-center rounded-t-[10px] rounded-b-md border-[1.5px] text-xs font-medium sm:size-11 ${
                              num === SEATS_PER_ROW / 2 ? "mr-3 sm:mr-4" : ""
                            } ${LOOK_CLASS[look]}`}
                          >
                            {num}
                          </button>
                        );
                      })}
                      <span className="w-5 text-center text-[13px] font-semibold text-muted">{rowName}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <ul className="mt-6 flex flex-wrap gap-5 border-t border-[#eeece7] pt-5 text-sm text-[#3b3f48]">
              <li className="flex items-center gap-2"><span className="size-[18px] rounded-[5px] border-[1.5px] border-seat-line bg-white" />Available</li>
              <li className="flex items-center gap-2"><span className="size-[18px] rounded-[5px] bg-held" />Held by someone</li>
              <li className="flex items-center gap-2"><span className="size-[18px] rounded-[5px] bg-booked" />Booked</li>
              <li className="flex items-center gap-2"><span className="size-[18px] rounded-[5px] bg-brand" />Your seat</li>
            </ul>
          </section>

          {/* Selection panel */}
          <aside aria-label="Your selection" className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-6 sm:p-7 lg:w-[340px]">
            <h2 className="font-display text-[22px] font-semibold">Your selection</h2>

            <p aria-live="polite" className={notice ? "rounded-xl bg-red-50 p-3 text-sm text-red-800" : "sr-only"} data-testid="notice">
              {notice}
            </p>

            {hold && mine ? (
              <div className="flex flex-col gap-5">
                <div className="flex items-center gap-4">
                  <div className="flex size-14 items-center justify-center rounded-t-[14px] rounded-b-lg bg-brand font-display text-xl font-bold text-white">
                    {mine.label}
                  </div>
                  <div>
                    <p className="text-lg font-semibold">Row {mine.row} · Seat {mine.num}</p>
                    <p className="mt-1 text-sm text-muted">1 ticket</p>
                  </div>
                </div>
                <div className="rounded-xl border border-[#f2d58e] bg-[#fff4db] px-4 py-3.5">
                  <p className="font-semibold text-held-ink">
                    Held for you · <span data-testid="hold-timer" className="tabular-nums">{formatClock(remaining)}</span>
                  </p>
                  <p className="mt-1 text-[13px] leading-normal text-[#6b4a06]">
                    Confirm before the timer ends, or the seat goes back to everyone.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={confirm}
                  disabled={busy}
                  className="h-[52px] rounded-xl bg-brand font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                >
                  {busy ? "Working…" : "Confirm booking"}
                </button>
                <button
                  type="button"
                  onClick={release}
                  disabled={busy}
                  className="h-11 rounded-xl border border-[#d6d3cc] bg-white font-medium hover:border-ink"
                >
                  Release seat
                </button>
              </div>
            ) : (
              <div className="rounded-xl border-[1.5px] border-dashed border-[#d6d3cc] p-6 text-center">
                <p className="font-semibold">No seat picked yet</p>
                <p className="mt-2 text-sm leading-normal text-muted">
                  Tap an available seat on the map. We&apos;ll hold it for you while you check out.
                </p>
              </div>
            )}

            <p className="text-[13px] leading-normal text-muted">
              One seat per person. A held seat can&apos;t be taken by anyone else, even if thousands of
              people click at once.
            </p>
          </aside>
        </div>
      </main>
    </>
  );
}
