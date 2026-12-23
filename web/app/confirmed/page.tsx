import Link from "next/link";
import Header from "@/components/Header";
import { seatLabel } from "@/lib/api";

export default async function ConfirmedPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const seatId = Number(params.seat);
  const bookingId = typeof params.booking === "string" ? params.booking : "";
  const valid = Number.isInteger(seatId) && seatId >= 1 && seatId <= 100 && bookingId !== "";
  const seat = valid ? seatLabel(seatId) : null;

  return (
    <>
      <Header />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-6 py-14">
        {seat ? (
          <>
            <div className="flex flex-col items-center gap-3.5 text-center">
              <div className="flex size-16 items-center justify-center rounded-full bg-[#e7f5ec]">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#166534" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12l5 5L20 7" />
                </svg>
              </div>
              <h1 className="font-display text-4xl font-bold tracking-tight">You&apos;re booked</h1>
              <p className="text-muted">Seat {seat.label} is yours. Nobody else can book it.</p>
            </div>

            <section aria-label="Your ticket" className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white sm:flex-row">
              <div className="flex flex-1 flex-col gap-5 p-8">
                <div>
                  <p className="text-[13px] font-semibold tracking-[0.08em] text-brand">E-TICKET</p>
                  <h2 className="mt-1.5 font-display text-[28px] font-semibold">Demo Concert</h2>
                  <p className="mt-1 text-muted">Event 1</p>
                </div>
                <dl className="grid grid-cols-2 gap-4">
                  <div>
                    <dt className="text-[13px] text-muted">Row</dt>
                    <dd data-testid="ticket-row" className="mt-1 font-display text-2xl font-bold">{seat.row}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-muted">Seat</dt>
                    <dd data-testid="ticket-seat" className="mt-1 font-display text-2xl font-bold">{seat.num}</dd>
                  </div>
                </dl>
                <p className="text-sm text-muted">
                  Booking number{" "}
                  <strong data-testid="booking-id" className="font-mono text-ink">#{bookingId}</strong>
                </p>
              </div>
              <div className="flex flex-col items-center justify-center gap-3 border-t-2 border-dashed border-line bg-[#fbfaf8] p-8 sm:w-56 sm:border-t-0 sm:border-l-2">
                <p className="font-display text-5xl font-bold">{seat.label}</p>
                <p className="text-[13px] font-semibold tracking-[0.08em]">ADMIT ONE</p>
              </div>
            </section>
          </>
        ) : (
          <div className="text-center">
            <h1 className="font-display text-3xl font-bold">No booking to show</h1>
            <p className="mt-2 text-muted">This page needs a booking. Pick a seat first.</p>
          </div>
        )}

        <div className="flex justify-center">
          <Link
            href="/"
            className="flex h-12 items-center rounded-xl border border-[#d6d3cc] bg-white px-6 font-medium hover:border-ink"
          >
            Back to the seat map
          </Link>
        </div>
      </main>
    </>
  );
}
