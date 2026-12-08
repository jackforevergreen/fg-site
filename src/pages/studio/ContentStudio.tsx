import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { onIdTokenChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import {
  ArrowLeft, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, Crop, Download,
  Images, LockKeyhole, LogOut, RefreshCw, Sparkles, Upload, WandSparkles,
} from "lucide-react";
import studioLogo from "@/assets/logo.png";
import { auth, googleProvider } from "@/lib/firebase";
import { encodePhoto, getStudio, studioRequest, type Batch, type Page, type Post } from "./api";

import { YoutubeBrowserStatus } from "./YoutubeBrowserStatus";
import { DailyStudio } from "./DailyStudio";
import { ShortsStudio } from "./ShortsStudio";
import { PostingActivity } from "./PostingActivity";
import { UpcomingPhotos } from "./UpcomingPhotos";
import { CropPhoto } from "./CropPhoto";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#23764e] disabled:cursor-not-allowed disabled:opacity-45";
const primary = `${button} bg-[#175c3d] text-white`;
const secondary = `${button} border border-[#dce5dc] bg-white text-[#214a37]`;
const field = "w-full rounded-xl border border-[#dce5dc] bg-[#fbfcf9] px-3.5 py-3 text-base text-[#172f23] focus:border-[#408963] focus:outline-none focus:ring-2 focus:ring-[#408963]/20";
const platformNames: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", threads: "Threads",
  x: "X", tiktok: "TikTok", "youtube-community": "YouTube Community",
};
const labels: Record<string, string> = {
  review: "In review", approved: "Approved", skipped: "Skipped", "manual-ready": "Ready for Post now",
  "browser-queued": "Waiting for Dot’s browser", "browser-claimed": "Claimed by Dot · awaiting confirmation", sending: "Send started", published: "Published", processing: "Processing", pending: "Pending",
  submitted: "Submitted", "needs-attention": "Needs attention", failed: "Failed", cancelled: "Cancelled", scheduled: "Scheduled",
};
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";

function Brand() {
  return <div className="flex items-center gap-3">
    <img src={studioLogo} alt="" className="size-10 shrink-0 object-contain" />
    <div className="leading-tight"><div className="font-bold tracking-tight">Forever<span className="text-[#217e38]">green</span></div><div className="text-xs font-semibold text-[#597062]">Studio</div></div>
  </div>;
}

function Notice({ children }: { children: ReactNode }) {
  return <div role="alert" className="flex items-start gap-3 rounded-xl border border-[#ebdfc2] bg-[#fff9e9] p-4 text-sm text-[#634a20]">
    <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden />{children}
  </div>;
}

function SignIn({ checking, user }: { checking: boolean; user: User | null }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function authenticate() {
    setBusy(true);
    setError("");
    try {
      if (user) await signOut(auth);
      else await signInWithPopup(auth, googleProvider);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <main className="flex min-h-screen flex-col items-center justify-center bg-[#f2f6ee] px-5 py-10 text-[#172f23]">
    <section className="w-full max-w-md rounded-[2rem] border border-[#dce5dc] bg-white p-7 shadow-sm sm:p-10">
      <Brand />
      <div className="mb-7 mt-10">
        <span className="inline-flex items-center gap-2 rounded-full bg-[#edf5eb] px-3 py-1 text-xs font-semibold text-[#25583c]"><LockKeyhole size={13} aria-hidden /> Private workspace</span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Content Studio</h1>
        <p className="mt-2 text-sm leading-6 text-[#597062]">{checking ? "Checking your Studio access…" : user ? "This Google account doesn’t have Studio access. Sign out to switch accounts." : "Sign in with your Forevergreen admin account to review photos and prepare posts."}</p>
      </div>
      {error && <Notice>{error}</Notice>}
      {!checking && <button className={`${primary} mt-4 w-full`} onClick={authenticate} disabled={busy}>{busy ? "Please wait…" : user ? "Sign out" : "Sign in with Google"}</button>}
      <a className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#25583c]" href="/"><ArrowLeft size={16} aria-hidden /> Back to Forevergreen</a>
    </section>
  </main>;
}

function Photo({ user, post, refresh }: { user: User; post: Post; refresh: () => Promise<void> }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let temporaryUrl = "";
    studioRequest(user, "image", { id: post.id, version: String(post.version) }, undefined, controller.signal)
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        temporaryUrl = URL.createObjectURL(blob);
        setImage(temporaryUrl);
      })
      .catch(error => { if (!controller.signal.aborted) setError(errorText(error)); });
    return () => {
      controller.abort();
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
    };
  }, [post.id, post.version, retry, user]);

  return <div className="overflow-hidden rounded-2xl border border-[#dce5dc] bg-white">
    <div className="grid min-h-64 place-items-center bg-[#e8eee5] sm:min-h-80">
      {image ? <img src={image} alt="Photo for the selected Forevergreen post" className="max-h-[68vh] w-full object-contain" /> :
        <div className="p-6 text-center text-sm text-[#597062]">
          <Camera className="mx-auto mb-2" aria-hidden />
          <p>{error || "Loading private photo…"}</p>
          {error && <button className={`${secondary} mt-3`} onClick={() => { setError(""); void refresh().catch(failure => setError(errorText(failure))).finally(() => setRetry(value => value + 1)); }}>Retry</button>}
        </div>}
    </div>
    {image && <div className="flex justify-end border-t border-[#dce5dc] px-3 py-1">
      <a className={`${button} text-[#214a37]`} href={image} download="forevergreen-photo"><Download size={16} aria-hidden /> Download photo</a>
    </div>}
  </div>;
}

type Draft = { caption: string; tags: string; platforms: string[] };
const initialDraft = (post: Post): Draft => ({
  caption: post.caption, tags: post.hashtags.join(" "), platforms: post.platforms.filter(name => Object.prototype.hasOwnProperty.call(platformNames, name)),
});
const hasChanges = (draft: Draft, post: Post) => draft.caption !== post.caption || draft.tags !== post.hashtags.join(" ") ||
  [...draft.platforms].sort().join() !== [...post.platforms].sort().join();

type Run = (work: () => Promise<void>, success: string) => Promise<void>;

function Review({ user, post, draft, updateDraft, busy, run, reload, refresh }: {
  user: User; post: Post; draft: Draft; updateDraft: (draft: Draft) => void;
  busy: boolean; run: Run; reload: (advance?: boolean) => Promise<void>; refresh: () => Promise<void>;
}) {
  const [revision, setRevision] = useState<"caption" | "image" | null>(null);
  const [instructions, setInstructions] = useState("");
  const [branding, setBranding] = useState(false);
  const [cropping, setCropping] = useState(false);
  const dirty = hasChanges(draft, post);
  const ready = initialDraft(post).platforms.filter(name => {
    const status = post.publications[name];
    if (name === "youtube-community") return post.youtubeBrowser && status?.state === "manual-ready";
    return !status?.remoteId && !["published", "failed", "skipped", "cancelled"].includes(status?.state);
  });
  const locked = Object.values(post.publications).some(item => item.state !== "manual-ready");
  const disabled = busy || locked || post.state === "skipped";
  const identity = { id: post.id, version: post.version };
  const payload = { caption: draft.caption, hashtags: draft.tags.trim().split(/\s+/).filter(Boolean), platforms: draft.platforms };

  function mutate(operation: string, fields: object, message: string, advance = false) {
    return run(async () => {
      await studioRequest(user, "mutate", {}, { ...identity, operation, ...fields });
      await reload(advance);
    }, message);
  }

  function requestRevision(event: FormEvent) {
    event.preventDefault();
    if (revision === "image") {
      void mutate("request", { kind: revision, instructions, brandingAuthorized: branding }, "Revision requested from Dot.");
    } else if (revision === "caption") {
      void run(async () => {
        const response = await studioRequest(user, "rewrite-caption", {}, {
          ...identity, caption: payload.caption, hashtags: payload.hashtags, instructions,
        });
        const suggestion: { caption: string; hashtags: string[] } = await response.json();
        updateDraft({ ...draft, caption: suggestion.caption, tags: suggestion.hashtags.join(" ") });
      }, "Caption draft updated. Review it before saving.");
    }
  }

  function postNow() {
    if (!window.confirm(`Start publishing this approved post to ${ready.map(name => platformNames[name] || name).join(", ")}?`)) return;
    void run(async () => {
      const response = await studioRequest(user, "publish-now", {}, identity);
      const result: { failed: string[] } = await response.json();
      await reload();
      if (result.failed.length) {
        throw new Error(`These PostOnce destinations need attention: ${result.failed.map(name => platformNames[name] || name).join(", ")}.`);
      }
    }, "Publishing started. Check delivery status below.");
  }

  function delivery(platform: string, refresh: boolean) {
    if (!refresh && !window.confirm(`Send this approved post to ${platformNames[platform]} if live publishing is enabled?`)) return;
    void run(async () => {
      await studioRequest(user, "publish", {}, { ...identity, platform, refresh });
      await reload();
    }, refresh ? "Delivery status refreshed." : "Delivery submitted to PostOnce.");
  }

  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <Photo key={`${post.id}-${post.version}`} user={user} post={post} refresh={refresh} />
    <div className="space-y-4">
      <div role="status" aria-live="polite" className="empty:hidden">
        {post.pending?.kind === "image" ? <Notice>
          <div>
            <p className="font-semibold">Image edit queued for Dot</p>
            <p className="mt-1 text-sm">Studio checks for the revised image while this post is open.</p>
            {post.pending.requestedAt && <p className="mt-1 text-sm">Requested {new Date(post.pending.requestedAt).toLocaleString()}</p>}
            <p className="mt-1 break-words">{post.pending.instructions}</p>
            <button className="mt-2 min-h-11 underline" disabled={busy} onClick={() => void mutate("cancel-revision", {}, "Revision cancelled.")}>Cancel request</button>
          </div>
        </Notice> : post.lastImageEdit && <p className="rounded-xl border border-[#dce5dc] bg-white px-4 py-3 text-sm">
          <strong>{post.lastImageEdit.state === "completed" ? "Dot image edit delivered" : "Dot image edit cancelled"}</strong>
          {" · "}{new Date(post.lastImageEdit.updatedAt).toLocaleString()}
        </p>}
      </div>
      {(post.warnings.factual.length > 0 || post.warnings.attribution.length > 0) && <Notice>
        <div>
          <h2 className="font-bold">Review warnings</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {post.warnings.factual.map((warning, index) => <li key={`fact-${index}`}><strong>Factual accuracy</strong> · {warning}</li>)}
            {post.warnings.attribution.map((warning, index) => <li key={`credit-${index}`}><strong>Attribution</strong> · {warning}</li>)}
          </ul>
        </div>
      </Notice>}
      {post.pending?.kind === "caption" && <Notice>
        <div><p className="font-semibold">Caption regeneration requested from Dot</p>
          {post.pending.instructions && <p className="mt-1 break-words">{post.pending.instructions}</p>}
          <button className="mt-2 min-h-11 underline" disabled={busy} onClick={() => void mutate("cancel-revision", {}, "Revision cancelled.")}>Cancel request</button>
        </div>
      </Notice>}
      <section className="space-y-4 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Post copy">
        <div className="space-y-2 text-sm font-semibold">
          <label htmlFor="studio-caption">Caption</label>
          <textarea id="studio-caption" className={`${field} min-h-36 resize-y font-normal`} value={draft.caption} maxLength={5000} disabled={disabled}
            onChange={event => updateDraft({ ...draft, caption: event.target.value })} />
        </div>
        <div className="space-y-2 text-sm font-semibold">
          <label htmlFor="studio-hashtags">Hashtags</label>
          <textarea id="studio-hashtags" className={`${field} resize-y font-normal`} rows={2} value={draft.tags} disabled={disabled} placeholder="#Forevergreen #Sustainability"
            onChange={event => updateDraft({ ...draft, tags: event.target.value })} />
        </div>
        {post.state !== "skipped" && !locked && !post.pending && <fieldset className="mb-3">
          <legend className="mb-2 text-sm font-semibold">Destinations</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(platformNames).map(([name, label]) => <label key={name} className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.platforms.includes(name)} disabled={busy}
                onChange={event => updateDraft({ ...draft, platforms: event.target.checked
                  ? [...draft.platforms, name] : draft.platforms.filter(value => value !== name) })} />
              {label}
            </label>)}
          </div>
          {!draft.platforms.length && <p className="mt-1 text-sm text-[#634a20]">Select at least one destination.</p>}
        </fieldset>}
        {dirty && <p className="text-sm text-[#597062]">Save edits or approve to keep your changes.</p>}
        {post.state === "skipped" ? <button className={secondary} disabled={busy} onClick={() => void mutate("restore", {}, "Post returned to review.")}>Return to review</button> :
          <div className="flex flex-wrap gap-2">
            <button className={secondary} disabled={disabled || !dirty || !draft.caption.trim() || !draft.platforms.length} onClick={() => void mutate("save", payload, "Edits saved.")}>Save edits</button>
            <button className={primary} disabled={disabled || (!dirty && post.state === "approved") || !!post.pending || !draft.caption.trim() || !draft.platforms.length}
              onClick={() => void mutate("approve", payload, "Post approved.", true)}><Check size={17} aria-hidden /> Approve & next</button>
            <button className={`${button} text-[#597062]`} disabled={disabled || dirty} onClick={() => void mutate("skip", {}, "Post skipped.", true)}>Skip post</button>
          </div>}
      </section>
      <section className="rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Revisions">
        <h2 className="mb-3 font-bold">Revisions</h2>
        <div className="flex flex-wrap gap-2">
          <button className={secondary} disabled={disabled || post.pending?.kind === "image"} aria-expanded={revision === "caption"}
            onClick={() => { setRevision(revision === "caption" ? null : "caption"); setInstructions(post.pending?.kind === "caption" ? post.pending.instructions : ""); setBranding(false); }}><Sparkles size={16} aria-hidden /> Regenerate caption</button>
          <button className={secondary} disabled={disabled || dirty || !!post.pending} aria-expanded={revision === "image"}
            onClick={() => { setRevision(revision === "image" ? null : "image"); setInstructions(""); setBranding(false); }}><WandSparkles size={16} aria-hidden /> Request image edit</button>
          <button type="button" className={secondary} disabled={disabled || dirty || !!post.pending} onClick={() => setCropping(true)}>
            <Crop size={16} aria-hidden /> Edit photo
          </button>
          <label className={`${secondary} relative ${disabled || dirty ? "opacity-45" : "cursor-pointer"}`}>
            <Upload size={16} aria-hidden /> Replace photo
            <input type="file" aria-label="Upload replacement image" accept="image/jpeg,image/png,image/webp" disabled={disabled || dirty}
              className="absolute inset-0 w-full cursor-pointer opacity-0 focus-visible:opacity-100"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void run(async () => {
                  const image = await encodePhoto(file);
                  await studioRequest(user, "mutate", {}, { ...identity, operation: "replace", image });
                  await reload();
                }, "Replacement uploaded for review.");
              }} />
          </label>
        </div>
        {cropping && <CropPhoto user={user} post={post} close={() => setCropping(false)}
          save={async file => {
            const image = await encodePhoto(file);
            await studioRequest(user, "mutate", {}, { ...identity, operation: "crop", image });
            setCropping(false);
            await reload();
          }}
          restore={async () => {
            await studioRequest(user, "mutate", {}, { ...identity, operation: "restore-original" });
            setCropping(false);
            await reload();
          }} />}
        {revision && (revision === "caption" ? post.pending?.kind !== "image" : !post.pending) && <form className="mt-4 space-y-3" onSubmit={requestRevision}>
          <label className="block space-y-2 text-sm font-semibold">
            <span>{revision === "caption" ? "Regeneration instructions (optional)" : "Image edit instructions"}</span>
            <textarea className={field} value={instructions} onChange={event => setInstructions(event.target.value)}
              rows={3} required={revision === "image"} maxLength={3000} />
          </label>
          {revision === "image" && <label className="flex min-h-11 items-center gap-2.5 text-sm">
            <input type="checkbox" className="size-4 accent-[#175c3d]" checked={branding} onChange={event => setBranding(event.target.checked)} />
            I authorize the branding changes described above.
          </label>}
          <button className={primary} disabled={disabled || (revision === "image" && dirty)}>
            {revision === "caption" ? (busy ? "Rewriting…" : "Rewrite draft") : "Send request to Dot"}
          </button>
        </form>}
      </section>
      <section className="rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Publication status">
        <h2 className="mb-2 font-bold">Publishing</h2>
        {post.state === "approved" && <button className={`${primary} mb-3`}
          disabled={busy || dirty || !post.livePublishing || !ready.length} onClick={postNow}>Post now</button>}
        {!post.livePublishing && <p className="mb-1 text-sm text-[#597062]">Live publishing is disabled.</p>}
        {post.platforms.includes("youtube-community") && post.livePublishing && !post.youtubeBrowser &&
          <p className="mb-2 text-sm text-[#597062]">YouTube’s browser worker is disconnected.</p>}
        <ul className="divide-y divide-[#edf1eb]">
          {initialDraft(post).platforms.map(platform => {
            const status = post.publications[platform];
            const youtube = platform === "youtube-community";
            const complete = status && ["published", "failed", "skipped", "cancelled"].includes(status.state);
            return <li key={platform} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div><p className="font-semibold">{platformNames[platform] || platform}</p><p className="text-[#597062]">{labels[status?.state] || status?.state || (post.state === "approved" ? "Ready" : "Awaiting approval")}</p></div>
              {status?.url && <a className={secondary} href={status.url} target="_blank" rel="noreferrer">View post</a>}
              {youtube && (status?.state === "browser-queued" || status?.state === "browser-claimed") &&
                <button className={secondary} disabled={busy} onClick={() => void run(() => reload(), "YouTube status refreshed.")}>Check status</button>}
              {!youtube && post.state === "approved" && (!complete || (status?.state === "published" && status.remoteId && !status.url)) && <button className={secondary} disabled={busy || dirty || (!post.livePublishing && !status?.remoteId)}
                onClick={() => delivery(platform, !!status?.remoteId)}>{status?.remoteId ? "Check status" : status ? "Resume send" : "Send to PostOnce"}</button>}
            </li>;
          })}
        </ul>
      </section>
    </div>
  </div>;
}

type RunPhoto = { id: string; version: number; order: number; caption: string; platforms: string[] };
type PublishingRun = {
  id: string; day: string; startedAt: number;
  items: (RunPhoto & { statuses: Record<string, string>; links: Record<string, string> })[];
};
const runDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

function PublishingLog({ runs, open, busy }: { runs: PublishingRun[]; open: (id: string) => void; busy: boolean }) {
  if (!runs.length) return null;
  return <details className="mb-5 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5">
    <summary className="cursor-pointer font-bold">Posting run log</summary>
    <ul className="mt-3 space-y-4">
      {runs.map(run => {
        const fullyPublished = (item: PublishingRun["items"][number]) =>
          item.platforms.every(name => item.statuses[name] === "published");
        const gap = run.items.findIndex(item => !fullyPublished(item));
        const completedThrough = gap === -1 ? run.items[run.items.length - 1] : run.items[gap - 1];
        return <li key={run.id} className="rounded-xl border border-[#dce5dc] p-3">
          <p className="font-semibold">{runDate.format(run.startedAt)} ET</p>
          <p className="mt-1 text-sm text-[#597062]">
            Last selected: Photo {run.items[run.items.length - 1].order + 1} · {completedThrough
              ? `Published through photo ${completedThrough.order + 1}` : "First photo still incomplete"}
          </p>
          <ul className="mt-2 space-y-2 text-sm">
            {run.items.map(item => <li key={item.id}>
              <button className="text-left font-semibold text-[#175c3d] underline" disabled={busy} onClick={() => open(item.id)}>
                Photo {item.order + 1}
              </button>
              <ul className="ml-2 inline-flex flex-wrap gap-x-3 gap-y-1 text-[#597062]">
                {item.platforms.map(name => {
                  const label = `${platformNames[name] || name}: ${labels[item.statuses[name]] || item.statuses[name]}`;
                  const link = item.links?.[name];
                  return <li key={name}>{link ? <a href={link} target="_blank" rel="noreferrer"
                    className="text-[#175c3d] underline">{label}</a> : label}</li>;
                })}
              </ul>
            </li>)}
          </ul>
        </li>;
      })}
    </ul>
  </details>;
}

function Workspace({ user }: { user: User }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchCursor, setBatchCursor] = useState<string | null>(null);
  const [batchId, setBatchId] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [selected, setSelected] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [activityRevision, setActivityRevision] = useState(0);
  const [runLog, setRunLog] = useState<{ batchId: string; runs: PublishingRun[] }>({ batchId: "", runs: [] });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const loadBatches = useCallback(async (after?: string, signal?: AbortSignal) => {
    const page = await getStudio<Page<Batch>>(user, "batches", after ? { after } : {}, signal);
    setBatches(previous => after ? [...previous, ...page.items] : page.items);
    setBatchCursor(page.next);
    setBatchId(previous => previous || page.items[0]?.id || "");
  }, [user]);

  useEffect(() => {
    const controller = new AbortController();
    loadBatches(undefined, controller.signal).catch(failure => {
      if (!controller.signal.aborted) setError(errorText(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadBatches]);

  useEffect(() => {
    if (!batchId) return;
    const controller = new AbortController();
    setLoading(true);
    getStudio<Post[]>(user, "posts", { batchId }, controller.signal)
      .then(value => {
        setPosts(value);
        setSelected(previous => value.some(post => post.id === previous) ? previous :
          (value.find(post => post.state === "review" && !post.pending) || value[0])?.id || "");
      })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [batchId, user]);

  useEffect(() => {
    if (!batchId) return;
    const controller = new AbortController();
    getStudio<PublishingRun[]>(user, "publishing-runs", { batchId }, controller.signal)
      .then(runs => { if (!controller.signal.aborted) setRunLog({ batchId, runs }); })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [user, batchId, activityRevision]);

  const index = posts.findIndex(post => post.id === selected);
  const post = posts[index];
  const pendingImagePostId = post?.pending?.kind === "image" ? post.id : undefined;
  const pendingImageVersion = post?.version;
  useEffect(() => {
    if (!batchId || !pendingImagePostId || pendingImageVersion === undefined || busy || loading) return;
    const controller = new AbortController();
    const version = pendingImageVersion;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await getStudio<Post[]>(user, "posts", { batchId }, controller.signal);
        const updated = next.find(item => item.id === pendingImagePostId);
        if (!controller.signal.aborted && updated && updated.version > version) {
          setPosts(current => current.map(item =>
            item.id === updated.id && item.version === version ? updated : item));
        }
      } finally {
        if (!controller.signal.aborted) schedule();
      }
    }
    function schedule() {
      timer = setTimeout(() => { void poll().catch(() => {}); }, 15_000);
    }
    schedule();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [batchId, busy, loading, pendingImagePostId, pendingImageVersion, user]);

  const reviewable = posts.filter(post => post.state === "review" && !post.pending);
  const reviewed = posts.filter(post => post.state === "approved").length;
  const draftKey = post && `${post.id}:${post.version}`;
  const dirty = posts.some(item => {
    const draft = drafts[`${item.id}:${item.version}`];
    return draft && hasChanges(draft, item);
  });

  async function refreshPosts(advance = false) {
    if (!batchId) return;
    const next = await getStudio<Post[]>(user, "posts", { batchId });
    setPosts(next);
    setActivityRevision(value => value + 1);
    if (advance) {
      const remaining = [...next.slice(index + 1), ...next.slice(0, index)];
      const nextReview = remaining.find(item => item.state === "review" && !item.pending);
      setSelected(nextReview?.id || next[index + 1]?.id || selected);
    }
  }

  const run: Run = async (work, success) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
      setStatus(success);
    } catch (failure) {
      setError(errorText(failure));
      // A send can reserve a delivery before the provider responds.
      await refreshPosts().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  function reload(advance?: boolean) {
    return refreshPosts(advance).then(() => {
      setDrafts(previous => {
        const remaining = { ...previous };
        delete remaining[draftKey];
        return remaining;
      });
    });
  }

  function approveAll() {
    if (!window.confirm(`Approve ${reviewable.length} posts ready for review in this batch?`)) return;
    void run(async () => {
      await studioRequest(user, "approve-batch", {}, { batchId, posts: reviewable.map(({ id, version }) => ({ id, version })) });
      await refreshPosts();
    }, "Batch approved.");
  }

  async function postNext() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const candidates = await getStudio<RunPhoto[]>(user, "next-posts", { batchId });
      if (!candidates.length) {
        setStatus("No approved, unsent photos in this batch.");
        return;
      }
      const preview = candidates.map(item =>
        `Photo ${item.order + 1}: ${item.platforms.map(name => platformNames[name] || name).join(", ")}`).join("\n");
      if (!window.confirm(`Start live publishing for these ${candidates.length} photos?\n\n${preview}`)) return;
      const response = await studioRequest(user, "publish-next", {}, {
        batchId, runId: crypto.randomUUID(), posts: candidates.map(({ id, version }) => ({ id, version })),
      });
      const result: { failed: { id: string; platform: string }[] } = await response.json();
      await refreshPosts();
      setStatus(result.failed.length ? "Run recorded. Some deliveries need attention." : "Run recorded. Check the log for delivery progress.");
    } catch (failure) {
      setError(errorText(failure));
      await refreshPosts().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  function changeBatch(id: string) {
    if (id !== batchId) {
      setPosts([]);
      setLoading(true);
    }
    setBatchId(id);
    setSelected("");
  }

  return <div className="text-[#172f23]">
    <div className="mx-auto max-w-7xl px-4 pb-12 pt-5 sm:px-8 sm:pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">Past batches</h2>
        </div>
        <button className={secondary} disabled={busy || loading} onClick={() => void run(async () => {
          await loadBatches();
          if (batchId) await refreshPosts();
          else setActivityRevision(value => value + 1);
        }, "Studio refreshed.")}><RefreshCw size={16} aria-hidden /> Refresh</button>
      </div>
      <PostingActivity user={user} revision={activityRevision} />
      <YoutubeBrowserStatus user={user} revision={activityRevision} />
      {error && <div className="mb-4"><Notice>{error}</Notice></div>}
      <p role="status" className={status ? "mb-4 rounded-xl bg-[#e4f1e5] px-4 py-3 text-sm text-[#175c3d]" : "sr-only"}>{status}</p>
        <section className="mb-5 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Batch controls">
          <div className="min-w-0 flex-1 basis-56">
            <label className="block max-w-sm space-y-2 text-sm font-semibold">
              <span>Batch</span>
              <select className={field} value={batchId} disabled={busy || !batchId} onChange={event => changeBatch(event.target.value)}>
                {!batchId && <option value="">No batches available</option>}
                {batchId && !batches.some(batch => batch.id === batchId) && <option value={batchId}>{batchId}</option>}
                {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.name}</option>)}
              </select>
            </label>
            {batchCursor && <button className={`${button} mt-1 px-0 text-[#25583c]`} disabled={busy}
              onClick={() => void run(() => loadBatches(batchCursor), "More batches loaded.")}>Load more batches</button>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-medium text-[#597062]">{reviewed} of {posts.length} approved</p>
            <button className={primary} disabled={busy || loading || dirty || !posts.some(item => item.livePublishing && item.state === "approved" &&
              Object.values(item.publications).every(delivery => delivery.state === "manual-ready"))}
              onClick={() => void postNext()}>Post next 3</button>
            <button className={secondary} disabled={busy || loading || !reviewable.length || dirty} onClick={approveAll}><Check size={16} aria-hidden /> Approve batch</button>
          </div>
        </section>
        <UpcomingPhotos user={user} posts={posts} selected={selected} select={setSelected} busy={busy} loading={loading} />
        <PublishingLog runs={runLog.batchId === batchId ? runLog.runs : []} open={setSelected} busy={busy} />
        {loading ? <p className="py-10 text-center text-sm text-[#597062]" role="status">Loading photos…</p> : post ? <>
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold">Photo {index + 1} of {posts.length}</h2>
              <span className="rounded-full bg-[#e5efe4] px-2.5 py-1 text-xs font-semibold text-[#25583c]">{labels[post.state]}</span>
            </div>
            <div className="flex gap-2">
              <button className={`${secondary} px-3`} disabled={busy || index === 0} aria-label="Previous photo" onClick={() => setSelected(posts[index - 1].id)}><ChevronLeft size={20} aria-hidden /></button>
              <button className={`${secondary} px-3`} disabled={busy || index >= posts.length - 1} aria-label="Next photo" onClick={() => setSelected(posts[index + 1].id)}><ChevronRight size={20} aria-hidden /></button>
            </div>
          </div>
          <Review key={draftKey} user={user} post={post} draft={drafts[draftKey] || initialDraft(post)}
            updateDraft={draft => setDrafts(previous => ({ ...previous, [draftKey]: draft }))} busy={busy} run={run} reload={reload} refresh={() => refreshPosts()} />
        </> : <div className="rounded-2xl border border-dashed border-[#c5d4c7] bg-white px-6 py-12 text-center">
          <Images className="mx-auto mb-2 text-[#408963]" aria-hidden />
          <h2 className="font-bold">No photos to review</h2>
          <p className="mt-1 text-sm text-[#597062]">Posts submitted by Dot will appear here in batches.</p>
        </div>}
    </div>
  </div>;
}

export default function ContentStudio() {
  const [history, setHistory] = useState(() => new URLSearchParams(window.location.search).has("history"));
  const [tab, setTab] = useState<"posts" | "shorts">(() => new URLSearchParams(window.location.search).get("tab") === "shorts" ? "shorts" : "posts");
  function switchTab(next: "posts" | "shorts") {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "shorts") url.searchParams.set("tab", "shorts");
    else { url.searchParams.delete("tab"); url.searchParams.delete("video"); }
    window.history.replaceState(null, "", url);
  }
  const [session, setSession] = useState<{ user: User | null; admin: boolean } | null>(null);
  useEffect(() => {
    let generation = 0;
    const unsubscribe = onIdTokenChanged(auth, async user => {
      const current = ++generation;
      const claims = await user?.getIdTokenResult().catch(() => null);
      if (current === generation) setSession({ user, admin: claims?.claims.studioAdmin === true });
    });
    return () => { generation += 1; unsubscribe(); };
  }, []);
  if (!session?.admin || !session.user) return <SignIn checking={!session} user={session?.user ?? null} />;
  return <div className="min-h-screen bg-[#f2f5ee] text-[#172f23]">
    <header className="flex items-center justify-between border-b border-[#dce5dc] bg-white px-5 py-3">
      <Brand />
      <button className={secondary} onClick={() => void signOut(auth)}><LogOut size={16} aria-hidden /> Sign out</button>
    </header>
    <main className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Content Studio</h1>
        <div role="tablist" aria-label="Studio sections" className="inline-flex rounded-xl border border-[#dce5dc] bg-white p-1">
          {([["posts", "Daily posts"], ["shorts", "Shorts"]] as const).map(([value, label]) =>
            <button key={value} role="tab" aria-selected={tab === value} onClick={() => switchTab(value)}
              className={`min-h-9 rounded-lg px-4 text-sm font-semibold ${tab === value ? "bg-[#175c3d] text-white" : "text-[#214a37] hover:bg-[#f2f6ee]"}`}>{label}</button>)}
        </div>
      </div>
      {tab === "shorts" ? <ShortsStudio key={session.user.uid} user={session.user} /> : <>
        <DailyStudio key={session.user.uid} user={session.user} />
        <details open={history} onToggle={event => setHistory(event.currentTarget.open)}
          className="mt-6 rounded-2xl border border-[#dce5dc] bg-white p-4">
          <summary className="cursor-pointer font-semibold">Posting history and past drafts</summary>
          {history && <Workspace key={session.user.uid} user={session.user} />}
        </details>
      </>}
    </main>
  </div>;
}
