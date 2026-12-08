import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { getStudio, studioRequest } from "./api";

const platforms = { instagram: "Instagram", facebook: "Facebook", threads: "Threads", x: "X", tiktok: "TikTok", "youtube-community": "YouTube" };
const labels: Record<string, string> = { published: "Published", "browser-queued": "Queued for Dot", "browser-claimed": "Claimed by Dot",
  pending: "Pending", "needs-attention": "Send unconfirmed", sending: "Sending", processing: "Processing", failed: "Failed", "manual-ready": "Ready", skipped: "Skipped" };
type Delivery = { state: string; url?: string; refreshable?: boolean; resumable?: boolean; captionEditable?: boolean; resumeCaption?: string | null; diagnostic?: string | null };
type Row = {
  id: string; version: number; day: string; number: number | null; order: number; caption: string; platforms: string[];
  statuses: Record<string, Delivery>;
};
type HistoryPage = { items: Row[]; before: string };
const dateLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });

export function StudioPostingHistory({ user }: { user: User }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [before, setBefore] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getStudio<HistoryPage>(user, "posting-history", page ? { before: page } : {}, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setRows(previous => page ? [...previous, ...result.items] : result.items);
        setBefore(result.before);
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "History could not load."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [user, page]);

  const [checking, setChecking] = useState("");
  const [captionEdits, setCaptionEdits] = useState<Record<string, string>>({});
  const [statusError, setStatusError] = useState("");

  async function checkStatus(post: Row, platform: string, resume = false) {
    if (resume && !window.confirm(`Resume the original send to ${platforms[platform as keyof typeof platforms]}? Confirm the post is absent from that account before continuing.`)) return;
    setChecking(`${post.id}:${platform}`);
    setStatusError("");
    try {
      const response = await studioRequest(user, "publish", {}, { id: post.id, version: post.version, platform, refresh: !resume, resume,
        ...(resume && { resumeCaption: captionEdits[`${post.id}:${platform}`] }) });
      const { delivery }: { delivery: Delivery } = await response.json();
      if (resume) setCaptionEdits(previous => {
        const updated = { ...previous };
        delete updated[`${post.id}:${platform}`];
        return updated;
      });
      setRows(previous => previous.map(row => row.id === post.id && row.version === post.version
        ? { ...row, statuses: { ...row.statuses, [platform]: delivery } } : row));
    } catch (failure) {
      setStatusError(failure instanceof Error ? failure.message : "Could not check PostOnce.");
    } finally {
      setChecking("");
    }
  }

  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.day) ?? [];
    group.push(row);
    groups.set(row.day, group);
  }
  return <div className="mt-4 space-y-3">
    {statusError && <p role="alert" className="text-sm text-[#8c3829]">{statusError}</p>}
    {error && <p role="alert" className="text-sm text-[#8c3829]">{error}</p>}
    {!rows.length && !loading && !error && <p className="text-sm">No posts found in the loaded dates.</p>}
    <div className="max-h-[65vh] space-y-4 overflow-y-auto">
      {[...groups].map(([day, posts]) => <section key={day} className="overflow-hidden rounded-xl border border-[#dce5dc]">
        <h3 className="bg-[#edf3eb] px-3 py-2 font-semibold">{dateLabel.format(new Date(`${day}T00:00:00Z`))} · ET</h3>
        <div className="overflow-x-auto" tabIndex={0} aria-label={`Posts for ${day}`}>
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead className="border-b border-[#dce5dc]">
              <tr><th className="px-3 py-2" scope="col">Post</th>
                {Object.entries(platforms).map(([name, label]) => <th scope="col" key={name} className="px-3 py-2">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#dce5dc]">
              {posts.map(post => <tr key={post.id}>
                <th scope="row" className="max-w-52 px-3 py-3 align-top">
                  {post.number ? `Folder ${post.number}` : `Photo ${post.order + 1}`}
                  <span className="mt-1 line-clamp-2 block font-normal text-[#597062]">{post.caption}</span>
                </th>
                {Object.keys(platforms).map(name => {
                  const delivery = post.statuses[name];
                  const editKey = `${post.id}:${name}`;
                  const captionEdit = captionEdits[editKey];
                  return <td className="px-3 py-3 align-top" key={name}>
                    {delivery?.url ? <a href={delivery.url} target="_blank" rel="noreferrer" className="font-semibold text-[#175c3d] underline">{labels[delivery.state] || delivery.state} ↗</a>
                      : delivery ? labels[delivery.state] || delivery.state : post.platforms.includes(name) ? "Not sent" : "—"}
                    {delivery?.diagnostic && <p className="mt-1 max-w-48 text-xs text-[#8c3829]">{delivery.diagnostic}</p>}
                    {delivery?.resumeCaption && <p className="mt-1 max-w-56 text-xs">Delivery caption: {delivery.resumeCaption}</p>}
                    {delivery?.captionEditable && <details className="mt-1">
                      <summary className="cursor-pointer text-sm font-semibold">Edit caption before sending</summary>
                      <textarea aria-label={`Caption for ${platforms[name as keyof typeof platforms]}`}
                        className="mt-1 w-56 rounded-lg border border-[#dce5dc] p-2 text-sm" rows={5} maxLength={5000}
                        disabled={Boolean(checking)} value={captionEdit ?? delivery.resumeCaption ?? post.caption}
                        onChange={event => setCaptionEdits(previous => ({ ...previous, [editKey]: event.target.value }))} />
                    </details>}
                    {(delivery?.refreshable || delivery?.resumable) && <button type="button" className="block min-h-11 text-sm font-semibold text-[#175c3d] underline disabled:opacity-50"
                      aria-label={`${delivery.resumable ? "Resume send to" : "Check"} ${platforms[name as keyof typeof platforms]} for ${post.number ? `folder ${post.number}` : `photo ${post.order + 1}`}`}
                      disabled={Boolean(checking) || (delivery.resumable && captionEdit !== undefined && !captionEdit.trim())} onClick={() => void checkStatus(post, name, delivery.resumable)}>
                      {checking === `${post.id}:${name}` ? "Working…" : delivery.resumable ? "Resume send" : "Check status"}
                    </button>}
                  </td>;
                })}
              </tr>)}
            </tbody>
          </table>
        </div>
      </section>)}
    </div>
    {loading ? <p role="status" className="text-sm">Loading history…</p> : before && <button type="button"
      className="min-h-11 rounded-xl border border-[#dce5dc] px-3 text-sm font-semibold" onClick={() => setPage(before)}>Load earlier dates</button>}
  </div>;
}
