import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { onIdTokenChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import {
  ArrowLeft, ArrowRight, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, Download,
  Images, ListVideo, LockKeyhole, LogOut, RefreshCw, Sparkles, Upload, WandSparkles,
} from "lucide-react";
import studioLogo from "@/assets/logo.png";
import { auth, googleProvider } from "@/lib/firebase";
import { encodePhoto, getStudio, studioRequest, type Batch, type Page, type Post, type QueueItem } from "./api";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#23764e] disabled:cursor-not-allowed disabled:opacity-45";
const primary = `${button} bg-[#175c3d] text-white`;
const secondary = `${button} border border-[#dce5dc] bg-white text-[#214a37]`;
const field = "w-full rounded-xl border border-[#dce5dc] bg-[#fbfcf9] px-3.5 py-3 text-base text-[#172f23] focus:border-[#408963] focus:outline-none focus:ring-2 focus:ring-[#408963]/20";
const platformNames: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", threads: "Threads",
  x: "X", bluesky: "Bluesky", tiktok: "TikTok", "youtube-community": "YouTube Community",
};
const labels: Record<string, string> = {
  review: "In review", approved: "Approved", skipped: "Skipped", "manual-ready": "Ready for manual publishing",
  "browser-queued": "Queued for YouTube browser", "browser-claimed": "YouTube browser job claimed", sending: "Send started", published: "Published", processing: "Processing", pending: "Pending",
  submitted: "Submitted", failed: "Failed", cancelled: "Cancelled", scheduled: "Scheduled",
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

function Photo({ user, post }: { user: User; post: Post }) {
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
          {error && <button className={`${secondary} mt-3`} onClick={() => { setError(""); setRetry(retry + 1); }}>Retry</button>}
        </div>}
    </div>
    {image && <div className="flex justify-end border-t border-[#dce5dc] px-3 py-1">
      <a className={`${button} text-[#214a37]`} href={image} download="forevergreen-photo"><Download size={16} aria-hidden /> Download photo</a>
    </div>}
  </div>;
}

type Run = (work: () => Promise<void>, success: string) => Promise<void>;

function Review({ user, post, draft, updateDraft, busy, run, reload }: {
  user: User; post: Post; draft: { caption: string; tags: string }; updateDraft: (draft: { caption: string; tags: string }) => void;
  busy: boolean; run: Run; reload: (advance?: boolean) => Promise<void>;
}) {
  const [revision, setRevision] = useState<"caption" | "image" | null>(null);
  const [instructions, setInstructions] = useState("");
  const [branding, setBranding] = useState(false);
  const [destinations, setDestinations] = useState(post.platforms);
  const dirty = draft.caption !== post.caption || draft.tags !== post.hashtags.join(" ");
  const destinationDirty = [...destinations].sort().join() !== [...post.platforms].sort().join();
  const ready = post.platforms.filter(name => {
    const status = post.publications[name];
    if (name === "youtube-community") return post.youtubeBrowser && status?.state === "manual-ready";
    return !status?.remoteId && !["published", "failed", "skipped", "cancelled"].includes(status?.state);
  });
  const locked = Object.values(post.publications).some(item => item.state !== "manual-ready");
  const disabled = busy || locked || post.state === "skipped";
  const identity = { id: post.id, version: post.version };
  const payload = { caption: draft.caption, hashtags: draft.tags.trim().split(/\s+/).filter(Boolean) };

  function mutate(operation: string, fields: object, message: string, advance = false) {
    return run(async () => {
      await studioRequest(user, "mutate", {}, { ...identity, operation, ...fields });
      await reload(advance);
    }, message);
  }

  function requestRevision(event: FormEvent) {
    event.preventDefault();
    if (revision) void mutate("request", { kind: revision, instructions, brandingAuthorized: branding }, "Revision requested from Dot.");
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
    <Photo key={`${post.id}-${post.version}`} user={user} post={post} />
    <div className="space-y-4">
      {(post.warnings.factual.length > 0 || post.warnings.attribution.length > 0) && <Notice>
        <div>
          <h2 className="font-bold">Review warnings</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {post.warnings.factual.map((warning, index) => <li key={`fact-${index}`}><strong>Factual accuracy</strong> · {warning}</li>)}
            {post.warnings.attribution.map((warning, index) => <li key={`credit-${index}`}><strong>Attribution</strong> · {warning}</li>)}
          </ul>
        </div>
      </Notice>}
      {post.pending && <Notice>
        <div><p className="font-semibold">{post.pending.kind === "caption" ? "Caption regeneration" : "Image edit"} requested from Dot</p>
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
        {dirty && <p className="text-sm text-[#597062]">Save your edits before requesting a revision or replacing the photo.</p>}
        {post.state === "skipped" ? <button className={secondary} disabled={busy} onClick={() => void mutate("restore", {}, "Post returned to review.")}>Return to review</button> :
          <div className="flex flex-wrap gap-2">
            <button className={secondary} disabled={disabled || !dirty || !draft.caption.trim()} onClick={() => void mutate("save", payload, "Edits saved.")}>Save edits</button>
            <button className={primary} disabled={disabled || (!dirty && post.state === "approved") || !!post.pending || !draft.caption.trim()}
              onClick={() => void mutate("approve", payload, "Post approved.", true)}><Check size={17} aria-hidden /> Approve & next</button>
            <button className={`${button} text-[#597062]`} disabled={disabled || dirty} onClick={() => void mutate("skip", {}, "Post skipped.", true)}>Skip post</button>
          </div>}
      </section>
      <section className="rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Revisions">
        <h2 className="mb-3 font-bold">Revisions</h2>
        <div className="flex flex-wrap gap-2">
          <button className={secondary} disabled={disabled || dirty || !!post.pending} aria-expanded={revision === "caption"}
            onClick={() => { setRevision(revision === "caption" ? null : "caption"); setInstructions(""); setBranding(false); }}><Sparkles size={16} aria-hidden /> Regenerate caption</button>
          <button className={secondary} disabled={disabled || dirty || !!post.pending} aria-expanded={revision === "image"}
            onClick={() => { setRevision(revision === "image" ? null : "image"); setInstructions(""); setBranding(false); }}><WandSparkles size={16} aria-hidden /> Request image edit</button>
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
        {revision && !post.pending && <form className="mt-4 space-y-3" onSubmit={requestRevision}>
          <label className="block space-y-2 text-sm font-semibold">
            <span>{revision === "caption" ? "Regeneration instructions (optional)" : "Image edit instructions"}</span>
            <textarea className={field} value={instructions} onChange={event => setInstructions(event.target.value)}
              rows={3} required={revision === "image"} maxLength={3000} />
          </label>
          {revision === "image" && <label className="flex min-h-11 items-center gap-2.5 text-sm">
            <input type="checkbox" className="size-4 accent-[#175c3d]" checked={branding} onChange={event => setBranding(event.target.checked)} />
            I authorize the branding changes described above.
          </label>}
          <button className={primary} disabled={disabled || dirty}>Send request to Dot</button>
        </form>}
      </section>
      <section className="rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5" aria-label="Publication status">
        <h2 className="mb-2 font-bold">Publishing</h2>
        {post.state !== "skipped" && !locked && !post.pending && <fieldset className="mb-3">
          <legend className="mb-2 text-sm font-semibold">Destinations</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(platformNames).map(([name, label]) => <label key={name} className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked={destinations.includes(name)} disabled={busy || dirty}
                onChange={event => setDestinations(event.target.checked
                  ? [...destinations, name] : destinations.filter(value => value !== name))} />
              {label}
            </label>)}
          </div>
          {destinationDirty && <button className={secondary} disabled={busy || dirty || !destinations.length}
            onClick={() => void mutate("destinations", { platforms: destinations }, "Destinations saved. Review and approve the updated post.")}>Save destinations</button>}
        </fieldset>}
        {post.state === "approved" && <button className={`${primary} mb-3`}
          disabled={busy || dirty || destinationDirty || !post.livePublishing || !ready.length} onClick={postNow}>Post now</button>}
        {!post.livePublishing && <p className="mb-1 text-sm text-[#597062]">Live publishing is disabled.</p>}
        {post.publications["youtube-community"]?.state === "manual-ready" &&
          <button className={`${secondary} my-2`} disabled={busy || dirty} onClick={() => void run(
            () => navigator.clipboard.writeText([post.caption, post.hashtags.join(" ")].filter(Boolean).join("\n\n")),
            "Caption and hashtags copied.",
          )}>Copy caption and hashtags</button>}
        <ul className="divide-y divide-[#edf1eb]">
          {post.platforms.map(platform => {
            const status = post.publications[platform];
            const manual = platform === "youtube-community";
            const complete = status && ["published", "failed", "skipped", "cancelled"].includes(status.state);
            return <li key={platform} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div><p className="font-semibold">{platformNames[platform] || platform}</p><p className="text-[#597062]">{labels[status?.state] || status?.state || (post.state === "approved" ? "Ready" : "Awaiting approval")}</p></div>
              {status?.url && <a className={secondary} href={status.url} target="_blank" rel="noreferrer">View post</a>}
              {manual && status?.state === "manual-ready" && <button className={secondary} disabled={busy || dirty} onClick={() => {
                if (window.confirm("Confirm that you have published this photo and copy in YouTube Community.")) void mutate("manual-published", {}, "Marked published on YouTube Community.");
              }}>Mark published</button>}
              {!manual && post.state === "approved" && !complete && <button className={secondary} disabled={busy || dirty || destinationDirty || (!post.livePublishing && !status?.remoteId)}
                onClick={() => delivery(platform, !!status?.remoteId)}>{status?.remoteId ? "Check status" : status ? "Resume send" : "Send to PostOnce"}</button>}
            </li>;
          })}
        </ul>
      </section>
    </div>
  </div>;
}

function Workspace({ user }: { user: User }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchCursor, setBatchCursor] = useState<string | null>(null);
  const [batchId, setBatchId] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [selected, setSelected] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { caption: string; tags: string }>>({});
  const [tab, setTab] = useState<"review" | "manual">("review");
  const [manual, setManual] = useState<QueueItem[]>([]);
  const [manualCursor, setManualCursor] = useState<string | null>(null);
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

  const loadManual = useCallback(async (after?: string, signal?: AbortSignal) => {
    const page = await getStudio<Page<QueueItem>>(user, "manual-queue", after ? { after } : {}, signal);
    setManual(previous => after ? [...previous, ...page.items] : page.items);
    setManualCursor(page.next);
  }, [user]);

  useEffect(() => {
    const controller = new AbortController();
    loadBatches(undefined, controller.signal).catch(failure => {
      if (!controller.signal.aborted) setError(errorText(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadBatches]);

  useEffect(() => {
    if (tab !== "manual") return;
    const controller = new AbortController();
    loadManual(undefined, controller.signal).catch(failure => {
      if (!controller.signal.aborted) setError(errorText(failure));
    });
    return () => controller.abort();
  }, [loadManual, tab]);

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

  const index = posts.findIndex(post => post.id === selected);
  const post = posts[index];
  const reviewable = posts.filter(post => post.state === "review" && !post.pending);
  const reviewed = posts.filter(post => post.state === "approved").length;
  const draftKey = post && `${post.id}:${post.version}`;
  const dirty = posts.some(item => {
    const draft = drafts[`${item.id}:${item.version}`];
    return draft && (draft.caption !== item.caption || draft.tags !== item.hashtags.join(" "));
  });

  async function refreshPosts(advance = false) {
    if (!batchId) return;
    const next = await getStudio<Post[]>(user, "posts", { batchId });
    setPosts(next);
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
      if (tab === "review") await refreshPosts().catch(() => undefined);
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

  function changeBatch(id: string, postId = "") {
    if (id !== batchId) {
      setPosts([]);
      setLoading(true);
    }
    setBatchId(id);
    setSelected(postId);
  }

  return <div className="min-h-screen bg-[#f3f6f0] text-[#172f23]">
    <header className="border-b border-[#dce5dc] bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <Brand />
        <button className={secondary} disabled={busy} onClick={() => void run(() => signOut(auth), "Signed out.")}><LogOut size={16} aria-hidden /> Sign out</button>
      </div>
    </header>
    <div className="mx-auto max-w-7xl px-4 pb-12 pt-5 sm:px-8 sm:pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Content Studio</h1>
          <p className="mt-1.5 text-sm text-[#597062]">Review photos, refine copy and prepare posts for publishing.</p>
        </div>
        <button className={secondary} disabled={busy || loading} onClick={() => void run(async () => {
          await loadBatches();
          if (tab === "review") await refreshPosts();
          else await loadManual();
        }, "Studio refreshed.")}><RefreshCw size={16} aria-hidden /> Refresh</button>
      </div>
      <nav className="mb-5 flex gap-2" aria-label="Studio views">
        <button className={tab === "review" ? primary : secondary} aria-current={tab === "review" ? "page" : undefined} disabled={busy}
          onClick={() => setTab("review")}><Images size={17} aria-hidden /> Photo review</button>
        <button className={tab === "manual" ? primary : secondary} aria-current={tab === "manual" ? "page" : undefined} disabled={busy}
          onClick={() => setTab("manual")}><ListVideo size={17} aria-hidden /> Manual queue</button>
      </nav>
      {error && <div className="mb-4"><Notice>{error}</Notice></div>}
      <p role="status" className={status ? "mb-4 rounded-xl bg-[#e4f1e5] px-4 py-3 text-sm text-[#175c3d]" : "sr-only"}>{status}</p>
      {tab === "manual" ? <section aria-labelledby="manual-heading" className="rounded-2xl border border-[#dce5dc] bg-white p-5">
        <h2 id="manual-heading" className="text-lg font-bold">YouTube Community queue</h2>
        <p className="mt-1 text-sm text-[#597062]">Open an approved post to download the photo and copy its caption and hashtags. Mark it published after posting in YouTube.</p>
        <ul className="mt-4 divide-y divide-[#edf1eb]">
          {manual.map(item => <li key={item.id}>
            <button className="flex w-full items-center justify-between gap-4 rounded-xl px-2 py-3 text-left text-sm hover:bg-[#f3f6f0]" disabled={busy}
              onClick={() => { changeBatch(item.batchId, item.id); setTab("review"); }}>
              <span className="line-clamp-2">{item.caption}</span><ArrowRight className="shrink-0" size={18} aria-hidden />
            </button>
          </li>)}
        </ul>
        {!manual.length && <p className="mt-5 text-sm text-[#597062]">No approved YouTube Community posts in the queue.</p>}
        {manualCursor && <button className={secondary} disabled={busy} onClick={() => void run(() => loadManual(manualCursor), "More queue entries loaded.")}>Load more</button>}
      </section> : <>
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
            <button className={secondary} disabled={busy || loading || !reviewable.length || dirty} onClick={approveAll}><Check size={16} aria-hidden /> Approve batch</button>
          </div>
        </section>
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
          <Review key={draftKey} user={user} post={post} draft={drafts[draftKey] || { caption: post.caption, tags: post.hashtags.join(" ") }}
            updateDraft={draft => setDrafts(previous => ({ ...previous, [draftKey]: draft }))} busy={busy} run={run} reload={reload} />
        </> : <div className="rounded-2xl border border-dashed border-[#c5d4c7] bg-white px-6 py-12 text-center">
          <Images className="mx-auto mb-2 text-[#408963]" aria-hidden />
          <h2 className="font-bold">No photos to review</h2>
          <p className="mt-1 text-sm text-[#597062]">Posts submitted by Dot will appear here in batches.</p>
        </div>}
      </>}
    </div>
  </div>;
}

export default function ContentStudio() {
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
  return <Workspace key={session.user.uid} user={session.user} />;
}
