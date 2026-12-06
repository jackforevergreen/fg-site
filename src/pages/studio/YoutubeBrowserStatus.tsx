import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { getStudio } from "./api";

type Status = { queued: number; claimed: number; published: number; attention: number; configured: boolean; enabled: boolean };

export function YoutubeBrowserStatus({ user, revision }: { user: User; revision: number }) {
  const [status, setStatus] = useState<Status>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const value = await getStudio<Status>(user, "youtube-status", {}, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(value);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 15_000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [user, revision]);

  const description = failed ? "Could not refresh status. Retrying automatically."
    : !status ? "Checking browser status…"
    : !status.enabled ? "Live publishing is disabled."
    : !status.configured ? "The YouTube browser worker is not configured."
    : status.claimed ? "Dot claimed photos. Studio is waiting for YouTube confirmation."
    : status.queued ? "Waiting for Dot to pick up the queue."
    : status.attention ? "A delivery needs attention."
    : status.published ? "Today’s queued photos are confirmed on YouTube."
    : "No photos queued today.";

  return <section className="mb-5 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="YouTube browser status">
    <h2 className="font-bold">YouTube browser · Today</h2>
    <div role="status">
      <p className="mt-1 text-sm text-[#597062]">{description}</p>
      {status && <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <li className="flex gap-1.5"><strong>{status.queued}</strong><span>Queued</span></li>
        <li className="flex gap-1.5"><strong>{status.claimed}</strong><span>Claimed</span></li>
        <li className="flex gap-1.5"><strong>{status.published}</strong><span>Published</span></li>
        <li className="flex gap-1.5"><strong>{status.attention}</strong><span>Need attention</span></li>
      </ul>}
    </div>
  </section>;
}
