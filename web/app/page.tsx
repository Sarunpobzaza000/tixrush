"use client";

import { useEffect, useState } from "react";

type Status = "available" | "held" | "booked";
type Seat = { id: number; seat_no: string; status: Status };

const COLORS: Record<Status, string> = {
  available: "bg-emerald-500",
  held: "bg-amber-400",
  booked: "bg-zinc-500",
};

export default function Home() {
  const [seats, setSeats] = useState<Seat[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    async function load() {
      try {
        const res = await fetch("/api/events/1/seats", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: Seat[] = await res.json();
        if (alive) {
          setSeats(data);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(String(e));
      }
    }

    load();
    const timer = setInterval(load, 2000); // 6.4 will replace this with SSE
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const count = (s: Status) => seats.filter((x) => x.status === s).length;

  return (
    <main className="mx-auto max-w-3xl p-8">
      <h1 className="text-2xl font-bold">TixRush · Event 1</h1>
      <p className="mt-1 text-sm text-zinc-500" data-testid="seat-summary">
        Available {count("available")} · Held {count("held")} · Booked {count("booked")}
      </p>

      {error && <p className="mt-4 text-red-600">Failed to load seats: {error}</p>}

      <div className="mt-6 grid grid-cols-10 gap-2">
        {seats.map((s) => (
          <div
            key={s.id}
            data-testid={`seat-${s.id}`}
            data-status={s.status}
            className={`flex h-10 items-center justify-center rounded text-xs font-medium text-white ${COLORS[s.status]}`}
          >
            {s.seat_no}
          </div>
        ))}
      </div>
    </main>
  );
}