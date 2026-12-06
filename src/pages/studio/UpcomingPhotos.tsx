import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { Image as ImageIcon } from "lucide-react";
import { studioRequest, type Post } from "./api";

const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
});
const postsPerDay = 3;
const daysAhead = 3;
const stateLabel = (post: Post) => post.pending ? "Revision pending" : post.state === "approved" ? "Approved" : "In review";

function Thumbnail({ user, post }: { user: User; post: Post }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let preview = "";
    studioRequest(user, "image", { id: post.id, version: String(post.version) }, undefined, controller.signal)
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        preview = URL.createObjectURL(blob);
        setUrl(preview);
      })
      .catch(() => { /* The full review view has an image retry control. */ });
    return () => {
      controller.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [user, post.id, post.version]);

  return url
    ? <img src={url} alt="" decoding="async" className="h-full w-full object-contain" />
    : <ImageIcon size={18} aria-hidden className="text-[#789284]" />;
}

export function UpcomingPhotos({ user, posts, selected, select, busy, loading }: {
  user: User; posts: Post[]; selected: string; select: (id: string) => void; busy: boolean; loading: boolean;
}) {
  const upcoming = posts.filter(post => post.state !== "skipped" &&
    Object.values(post.publications).every(delivery => delivery.state === "manual-ready"))
    .slice(0, postsPerDay * daysAhead);
  const midnight = new Date(`${localDay.format(new Date())}T00:00:00Z`).getTime();

  return <section className="mb-5 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-labelledby="upcoming-heading">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="upcoming-heading" className="font-bold">Next 3 days</h2>
      <p className="text-sm text-[#597062]">Up to 3 photos per day · Review plan</p>
    </div>
    {loading ? <p className="text-sm text-[#597062]" role="status">Loading upcoming photos…</p> :
      !upcoming.length ? <p className="text-sm text-[#597062]">No unsent photos in this batch. New drafts appear after Dot imports them.</p> :
      <ol className="grid gap-3 md:grid-cols-3">
        {Array.from({ length: daysAhead }, (_, index) => {
          const day = dateLabel.format(new Date(midnight + index * 86_400_000));
          const items = upcoming.slice(index * postsPerDay, (index + 1) * postsPerDay);
          return <li key={day} className="min-w-0 rounded-xl border border-[#dce5dc] p-2.5">
            <h3 className="mb-2 px-1 text-sm font-semibold">{day}</h3>
            {items.length ? <ul className="space-y-1">
              {items.map(post => <li key={post.id}>
                <button type="button" disabled={busy} aria-current={post.id === selected ? "true" : undefined}
                  className={`flex min-h-14 w-full items-center gap-2 rounded-lg p-1 text-left transition hover:bg-[#edf4ec] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#23764e] ${post.id === selected ? "bg-[#e5efe4]" : ""}`}
                  onClick={() => select(post.id)}>
                  <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-md bg-[#edf1eb]">
                    <Thumbnail key={`${post.id}:${post.version}`} user={user} post={post} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{post.caption}</span>
                    <span className="block text-xs text-[#597062]">{stateLabel(post)}</span>
                  </span>
                </button>
              </li>)}
            </ul> : <p className="px-1 pb-1 text-sm text-[#597062]">No photos loaded</p>}
          </li>;
        })}
      </ol>}
  </section>;
}
