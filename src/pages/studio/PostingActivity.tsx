import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getStudio } from "./api";

const dayMs = 86_400_000;
const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const shortDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, count: number) => new Date(asDate(day).getTime() + count * dayMs).toISOString().slice(0, 10);
const monday = (day: string) => shift(day, -((asDate(day).getUTCDay() + 6) % 7));
const shades = ["bg-[#edf1eb] text-[#597062]", "bg-[#cde8d1] text-[#173c28]", "bg-[#82bd93] text-[#123522]", "bg-[#175c3d] text-white"];

export function PostingActivity({ user, revision }: { user: User; revision: number }) {
  const currentWeek = monday(eastern.format(new Date()));
  const [start, setStart] = useState(currentWeek);
  const [activity, setActivity] = useState<{ date: string; count: number }[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setActivity(null);
    setFailed(false);
    getStudio<{ date: string; count: number }[]>(user, "weekly-activity", { start }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setActivity(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [user, start, revision]);

  const counts = activity?.[0]?.date === start ? activity : null;
  const total = counts?.reduce((sum, day) => sum + day.count, 0);
  return <section className="mb-5 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-labelledby="posting-activity">
    <div className="mb-3 flex items-center justify-between gap-2">
      <div>
        <h2 id="posting-activity" className="font-bold">Posting activity</h2>
        <p className="text-sm text-[#597062]">{shortDate.format(asDate(start))} to {shortDate.format(asDate(shift(start, 6)))} · Eastern</p>
      </div>
      <div className="flex gap-1">
        <button type="button" aria-label="Previous week" className="grid size-11 place-items-center rounded-lg border border-[#dce5dc]" onClick={() => setStart(shift(start, -7))}><ChevronLeft size={18} aria-hidden /></button>
        <button type="button" aria-label="Next week" disabled={start >= currentWeek} className="grid size-11 place-items-center rounded-lg border border-[#dce5dc] disabled:opacity-40" onClick={() => setStart(shift(start, 7))}><ChevronRight size={18} aria-hidden /></button>
      </div>
    </div>
    <ul className="grid max-w-md grid-cols-7 gap-1.5 sm:gap-2">
      {Array.from({ length: 7 }, (_, index) => {
        const date = asDate(shift(start, index));
        const count = counts?.[index]?.count;
        return <li key={index} className="min-w-0 text-center">
          <div className="mb-1 text-xs font-medium text-[#597062]">{shortDay.format(date)}</div>
          <div className={`grid min-h-9 place-items-center rounded-lg text-sm font-bold ${shades[Math.min(count ?? 0, 3)]}`}
            aria-label={`${shortDate.format(date)}: ${count ?? "unknown"} photos posted`}>{count ?? "·"}</div>
        </li>;
      })}
    </ul>
    <p className="mt-3 text-sm text-[#597062]" role="status">{failed ? "Posting activity couldn’t be loaded. Use Refresh to try again." :
      total === undefined ? "Loading posting activity…" : `${total} ${total === 1 ? "photo" : "photos"} confirmed published this week`}</p>
  </section>;
}
