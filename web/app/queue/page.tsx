"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Header from "@/components/Header";
import { ApiError, api } from "@/lib/api";
import { session } from "@/lib/session";

const POLL_MS = 2000;

export default function QueuePage() {
  const router = useRouter();
  const [position, setPosition] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // bump to join again after an error
  const [firstPosition, setFirstPosition] = useState<number | null>(null); // for the progress bar

  useEffect(() => {
    // Already admitted in this tab: go straight to the seats
    if (session.accessToken()) {
      router.replace("/");
      return;
    }

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check(token: string) {
      try {
        const res = await api.queueStatus(token);
        if (!alive) return;
        if (res.status === "admitted") {
          session.setAccessToken(res.access_token);
          session.setQueueToken(null);
          router.replace("/");
          return;
        }
        setFirstPosition((first) => first ?? res.position);
        setPosition(res.position);
        timer = setTimeout(() => check(token), POLL_MS);
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 404) {
          // token unknown or expired (for example Redis was reset): start over
          session.setQueueToken(null);
          setError("Your place in line expired. Join again to get a new one.");
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    }

    async function start() {
      let token = session.queueToken();
      if (!token) {
        try {
          const joined = await api.joinQueue(session.userId());
          token = joined.queue_token;
          session.setQueueToken(token);
          if (alive) {
            setFirstPosition(joined.position);
            setPosition(joined.position);
          }
        } catch (e) {
          if (alive) setError(e instanceof Error ? e.message : String(e));
          return;
        }
      }
      check(token);
    }

    start();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [router, attempt]);

  const progress =
    position !== null && firstPosition
      ? Math.round((1 - (position - 1) / firstPosition) * 100)
      : 0;

  return (
    <>
      <Header />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-14">
        <section className="flex flex-col gap-6 rounded-2xl border border-line bg-white p-8 sm:p-10">
          <p className="flex items-center gap-2.5 text-sm font-medium text-muted">
            <span className="size-2.5 rounded-full bg-brand motion-safe:animate-pulse" />
            Demo Concert · Event 1
          </p>
          <div>
            <h1 className="font-display text-4xl font-bold tracking-tight">You&apos;re in the queue</h1>
            <p className="mt-3 leading-relaxed text-muted">
              Lots of people want tickets right now. We let people in a small group at a time so the
              site stays fast and fair for everyone.
            </p>
          </div>

          {error ? (
            <div role="alert" className="flex flex-col items-start gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-800">
              <p>Something went wrong: {error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setAttempt((n) => n + 1);
                }}
                className="h-11 rounded-xl bg-ink px-5 font-medium text-white"
              >
                Join again
              </button>
            </div>
          ) : (
            <>
              <div>
                <p className="text-sm text-muted">Your place in line</p>
                <p
                  data-testid="queue-position"
                  className="mt-1 font-display text-6xl font-bold tabular-nums"
                >
                  {position === null ? "…" : `#${position}`}
                </p>
              </div>
              <div>
                <div
                  role="progressbar"
                  aria-label="Queue progress"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 overflow-hidden rounded-full bg-[#eeece7]"
                >
                  <div
                    className="h-full rounded-full bg-brand transition-[width] duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-2 text-[13px] text-muted">Checking your place every 2 seconds</p>
              </div>
            </>
          )}

          <p className="rounded-xl bg-ground p-4 text-sm">
            Keep this tab open. If you refresh, you keep your place in line.
          </p>
        </section>

        <ol className="grid gap-3 sm:grid-cols-3">
          <li className="rounded-2xl border border-line bg-white p-4">
            <p className="text-[13px] font-semibold text-brand">Step 1 · Now</p>
            <p className="mt-1.5 font-semibold">Wait your turn</p>
          </li>
          <li className="rounded-2xl border border-line bg-white p-4">
            <p className="text-[13px] font-semibold text-muted">Step 2</p>
            <p className="mt-1.5 font-semibold">Pick a seat, held 5 min</p>
          </li>
          <li className="rounded-2xl border border-line bg-white p-4">
            <p className="text-[13px] font-semibold text-muted">Step 3</p>
            <p className="mt-1.5 font-semibold">Confirm your booking</p>
          </li>
        </ol>
      </main>
    </>
  );
}
