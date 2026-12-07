import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { getStudio, studioRequest, type Post } from "./api";

type FolderPost = Post & {
  folderNumber: number; folderName: string; dispatchDay?: string;
  slideCount: number; slideOrder: number[]; xOrder: number[];
};
type DriveFolder = { number: number; name: string };
type Day = {
  today: FolderPost[]; upcoming: FolderPost[]; numbers: number[]; configured: string[];
  limits: Record<string, number>; live: boolean; preview: boolean; youtubeCarousels: boolean;
  counts: { published: number; youtubePublished: number; claimed: number; queued: number };
};
const platforms = { instagram: "Instagram", facebook: "Facebook", threads: "Threads", x: "X", tiktok: "TikTok", "youtube-community": "YouTube Community" };
const button = "min-h-11 rounded-xl border border-[#dce5dc] px-3 text-sm font-semibold disabled:opacity-45";
const primary = `${button} bg-[#175c3d] text-white`;
const panel = "rounded-2xl border border-[#dce5dc] bg-white p-4";
const failure = (error: unknown) => error instanceof Error ? error.message : "Studio could not complete the request.";
const tagsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);
const ordered = (items: number[], from: number, to: number) => {
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
};

function Slide({ user, post, index }: { user: User; post: FolderPost; index: number }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    studioRequest(user, "image", { id: post.id, version: String(post.version), slide: String(index) }, undefined, controller.signal)
      .then(response => response.blob()).then(blob => {
        if (!controller.signal.aborted) setUrl(objectUrl = URL.createObjectURL(blob));
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [user, post.id, post.version, index]);
  return url ? <img src={url} alt={`Folder ${post.folderNumber}, photo ${index + 1}`} draggable={false}
    className="h-28 w-full rounded-lg bg-[#e8eee5] object-contain sm:h-36" />
    : <p className="grid h-28 place-items-center rounded-lg bg-[#e8eee5] text-sm">{error ? "Photo unavailable" : "Loading…"}</p>;
}

function FolderCard({ user, post, day, reload, report }: {
  user: User; post: FolderPost; day: Day; reload: () => Promise<void>; report: (value: string) => void;
}) {
  const [caption, setCaption] = useState(post.caption);
  const [tags, setTags] = useState(post.hashtags.join(" "));
  const [selected, setSelected] = useState(post.platforms);
  const [feedback, setFeedback] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [slideOrder, setSlideOrder] = useState(post.slideOrder);
  const [x, setX] = useState(post.xOrder);
  const dragging = useRef<number>();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const locked = Boolean(post.dispatchDay);
  const flags = [...post.warnings.factual, ...post.warnings.attribution];
  const dirty = caption.trim() !== post.caption || tagsOf(tags).join(" ") !== post.hashtags.join(" ") || [...selected].sort().join() !== [...post.platforms].sort().join();
  const slideDirty = slideOrder.join() !== post.slideOrder.join() || x.join() !== post.xOrder.join();
  const oversize = selected.filter(name => (name === "x" ? x.length : slideOrder.length) > day.limits[name]);
  const connected = (name: string) => day.configured.includes(name) &&
    (name !== "youtube-community" || slideOrder.length === 1 || day.youtubeCarousels);
  const unavailable = selected.some(name => !connected(name));
  const payload = { caption, hashtags: tagsOf(tags), platforms: selected };
  const mutate = useCallback(async (operation: string, fields: object) => {
    await studioRequest(user, "mutate", {}, { id: post.id, version: post.version, operation, ...fields });
    await reload();
  }, [user, post.id, post.version, reload]);

  useEffect(() => {
    const element = textarea.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [caption]);

  useEffect(() => {
    if (locked || busy || saveFailed || !dirty || slideDirty || !caption.trim() || !selected.length) return;
    const timer = setTimeout(() => {
      setBusy(true);
      void mutate("save", { caption, hashtags: tagsOf(tags), platforms: selected })
        .catch(error => { setSaveFailed(true); report(failure(error)); }).finally(() => setBusy(false));
    }, 850);
    return () => clearTimeout(timer);
  }, [busy, caption, dirty, locked, mutate, report, saveFailed, selected, slideDirty, tags]);

  async function act(operation: string, fields: object = {}) {
    setBusy(true);
    report("");
    try { await mutate(operation, fields); }
    catch (error) { report(failure(error)); }
    finally { setBusy(false); }
  }

  async function rewrite() {
    setBusy(true);
    report("");
    try {
      const response = await studioRequest(user, "rewrite-caption", {}, { id: post.id, version: post.version,
        caption, hashtags: tagsOf(tags), instructions: feedback });
      const result: { caption: string; hashtags: string[] } = await response.json();
      setCaption(result.caption); setTags(result.hashtags.join(" ")); setSaveFailed(false);
    } catch (error) { report(failure(error)); }
    finally { setBusy(false); }
  }

  function arrange(next: number[]) {
    setSlideOrder(next);
    const kept = x.filter(index => next.includes(index));
    setX(x.join() === slideOrder.slice(0, 4).join() || !kept.length ? next.slice(0, 4) : kept);
  }

  return <article className={`${panel} min-w-0 space-y-3`}>
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="font-bold">Folder {post.folderNumber}</h3>
      <span className="text-sm text-[#597062]">{locked ? "Sent" : post.state === "approved" ? "Approved" : "In review"}</span>
    </div>
    <ul className="grid grid-cols-2 gap-2">
      {[...slideOrder, ...Array.from({ length: post.slideCount }, (_, index) => index).filter(index => !slideOrder.includes(index))].map(index => {
        const position = slideOrder.indexOf(index);
        return <li key={index} draggable={!locked && !busy && position >= 0 && post.slideCount > 1}
          onDragStart={() => { dragging.current = position; }}
          onDragOver={event => { if (!locked && !busy && position >= 0) event.preventDefault(); }}
          onDragEnd={() => { dragging.current = undefined; }}
          onDrop={event => {
            event.preventDefault();
            if (!locked && !busy && dragging.current !== undefined && position >= 0) arrange(ordered(slideOrder, dragging.current, position));
            dragging.current = undefined;
          }}>
          <Slide key={`${index}:${post.version}`} user={user} post={post} index={index} />
          <p className="mt-1 text-xs">{position === 0 ? "Cover" : position < 0 ? "Left out" : `Slide ${position + 1}`}</p>
          {!locked && post.slideCount > 1 && <div className="flex flex-wrap gap-1">
            {position > 0 && <button className={button} disabled={busy} onClick={() => arrange(ordered(slideOrder, position, position - 1))}
              aria-label={`Move slide ${position + 1} earlier`}>↑</button>}
            <button className={button} disabled={busy || (position >= 0 && slideOrder.length === 1)}
              onClick={() => arrange(position < 0 ? [...slideOrder, index] : slideOrder.filter(value => value !== index))}>
              {position < 0 ? "Include" : "Leave out"}
            </button>
          </div>}
        </li>;
      })}
    </ul>
    {!locked && selected.includes("x") && post.slideCount > 1 && <details>
      <summary className="cursor-pointer text-sm font-semibold">X photos · {x.length} of 4 selected</summary>
      {slideOrder.map((index, position) => <div key={index} className="flex items-center gap-2">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={x.includes(index)} disabled={busy || (x.includes(index) ? x.length === 1 : x.length === 4)}
            onChange={() => setX(x.includes(index) ? x.filter(value => value !== index) : [...x, index])} />
          Slide {position + 1}{x.includes(index) ? ` · X position ${x.indexOf(index) + 1}` : ""}
        </label>
        {x.indexOf(index) > 0 && <button className={button} disabled={busy} aria-label={`Move slide ${position + 1} earlier on X`}
          onClick={() => setX(ordered(x, x.indexOf(index), x.indexOf(index) - 1))}>↑</button>}
      </div>)}
    </details>}
    {slideDirty && <button className={button} disabled={busy} onClick={() => void act("slides", { order: slideOrder, x })}>Save photo selection</button>}
    <label className="block text-sm font-semibold">Caption
      <textarea ref={textarea} className="mt-1 block w-full resize-none overflow-hidden rounded-lg border border-[#dce5dc] p-2 font-normal"
        value={caption} readOnly={locked || busy} maxLength={5000} onChange={event => { setSaveFailed(false); setCaption(event.target.value); }} />
    </label>
    <label className="block text-sm font-semibold">Hashtags
      <input className="mt-1 w-full rounded-lg border border-[#dce5dc] p-2 font-normal" value={tags}
        readOnly={locked || busy} onChange={event => { setSaveFailed(false); setTags(event.target.value); }} />
    </label>
    {!locked && !post.pending && <details>
      <summary className="cursor-pointer text-sm font-semibold">Rewrite caption</summary>
      <label className="block text-sm">Feedback
        <input className="my-2 w-full rounded-lg border border-[#dce5dc] p-2" value={feedback} maxLength={3000}
          onChange={event => setFeedback(event.target.value)} />
      </label>
      <button className={button} disabled={busy || !caption.trim()} onClick={() => void rewrite()}>Rewrite draft</button>
    </details>}
    {!locked && <fieldset disabled={busy} className="flex flex-wrap gap-x-3">
      <legend className="text-sm font-semibold">Platforms</legend>
      {Object.entries(platforms).map(([name, label]) => <label key={name} className={`flex min-h-11 items-center gap-1 text-sm ${connected(name) ? "" : "text-[#69766e]"}`}>
        <input type="checkbox" checked={selected.includes(name)} disabled={!connected(name) && !selected.includes(name)}
          onChange={() => { setSaveFailed(false); setSelected(selected.includes(name) ? selected.filter(value => value !== name) : [...selected, name]); }} />
        {label}{!connected(name) && (name === "youtube-community" && day.configured.includes(name)
          ? " · carousel worker unavailable" : " · not connected")}
      </label>)}
    </fieldset>}
    {oversize.length > 0 && <p className="text-sm text-[#8c3829]">{oversize.map(name => `${platforms[name]} allows ${day.limits[name]} photos`).join(" · ")}</p>}
    {!!flags.length && <details className="rounded-lg bg-[#fbf5e5] p-2 text-sm">
      <summary className="cursor-pointer font-semibold">{flags.length} fact and image-rights warnings</summary>
      <ul className="ml-4 list-disc break-words">{flags.map((line, index) => <li key={index}>{line}</li>)}</ul>
      {!locked && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={checked}
        onChange={event => setChecked(event.target.checked)} />I checked these warnings</label>}
    </details>}
    {locked ? <ul className="text-sm">{Object.entries(post.publications).map(([name, delivery]) => <li key={name}>
      {platforms[name]} · {delivery.url ? <a className="underline" href={delivery.url} target="_blank" rel="noreferrer">View post</a>
        : delivery.state === "browser-queued" ? "Waiting for Dot" : delivery.state === "browser-claimed" ? "Claimed by Dot" : delivery.state}
      {name !== "youtube-community" && delivery.remoteId && (!delivery.url || delivery.state !== "published") &&
        <button className={`${button} ml-2`} disabled={busy} onClick={async () => {
          setBusy(true);
          try { await studioRequest(user, "publish", {}, { id: post.id, version: post.version, platform: name, refresh: true }); await reload(); }
          catch (error) { report(failure(error)); }
          finally { setBusy(false); }
        }}>Check status</button>}
    </li>)}</ul> : <div className="flex flex-wrap items-center gap-2">
      {post.state !== "approved" && <button className={primary}
        disabled={busy || dirty || slideDirty || !selected.length || unavailable || oversize.length > 0 || Boolean(post.pending) || (flags.length > 0 && !checked)}
        onClick={() => void act("approve", { ...payload, warningsChecked: checked })}>Approve</button>}
      <button className={button} disabled={busy} onClick={() => void act("skip")}>Skip</button>
      <span role="status" className="text-xs text-[#597062]">{busy ? "Saving…" : saveFailed ? "Could not autosave" : dirty ? "Unsaved edits" : ""}</span>
    </div>}
  </article>;
}

export function DailyStudio({ user }: { user: User }) {
  const [start, setStart] = useState(() => Number(localStorage.getItem("fg-studio-start")) || 1178);
  const [day, setDay] = useState<Day>();
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [selected, setSelected] = useState<number>();
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [importing, setImporting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [driveError, setDriveError] = useState("");
  const [auto, setAuto] = useState(true);
  const [previewFolder, setPreviewFolder] = useState<number>();
  const reload = useCallback(async () => {
    setDay(await getStudio<Day>(user, "daily", { start: String(start) }));
  }, [user, start]);
  const catalog = useCallback(() => {
    setDriveError("");
    setCatalogLoading(true);
    void getStudio<DriveFolder[]>(user, "drive-folders").then(setFolders)
      .catch(error => setDriveError(failure(error))).finally(() => setCatalogLoading(false));
  }, [user]);
  useEffect(catalog, [catalog]);
  useEffect(() => {
    void reload().catch(error => setMessage(failure(error)));
    const timer = setInterval(() => { void reload().catch(error => setMessage(failure(error))); }, 15000);
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    if (!auto || !day || !folders.length || importing || day.today.length + day.upcoming.length >= 9) return;
    const known = new Set(day.numbers);
    const candidates = folders.filter(folder => folder.number >= start && !known.has(folder.number));
    const candidate = day.preview ? candidates.find(folder => folder.number === previewFolder) : candidates[0];
    if (!candidate) return;
    setImporting(true);
    void studioRequest(user, "import-folder", {}, { number: candidate.number }).then(response => response.json())
      .then(async result => {
        if (result.used) {
          setFolders(current => current.filter(folder => folder.number !== candidate.number));
          if (day.preview) setMessage(`Folder ${candidate.number} has already been used or skipped.`);
        }
        await reload();
      }).catch(error => { setAuto(false); setMessage(failure(error)); }).finally(() => setImporting(false));
  }, [auto, day, folders, importing, previewFolder, reload, start]);

  const visible = day?.preview ? day.today.filter(post => post.folderNumber === previewFolder) : day?.today ?? [];
  const available = [...new Map(folders.map(folder => [folder.number, folder])).values()];
  const suggested = day?.preview
    ? available.filter(folder => folder.number === 1176)
    : available.filter(folder => folder.number >= start && !day?.numbers.includes(folder.number)).slice(0, 3);

  function chooseFolder(next: number) {
    setSelected(next);
    setMessage("");
    setAuto(true);
    setPreviewFolder(next);
    if (!day?.preview) localStorage.setItem("fg-studio-start", String(next));
    if (next !== start) { setDay(undefined); setStart(next); }
  }

  const approved = day?.today.filter(post => post.state === "approved" && !post.dispatchDay) ?? [];

  async function send() {
    if (!window.confirm(`Send ${approved.length} approved posts to their selected platforms?`)) return;
    setPosting(true);
    try {
      const response = await studioRequest(user, "publish-day", {}, { posts: approved.map(({ id, version }) => ({ id, version })) });
      const { failed } = await response.json();
      await reload();
      setMessage(failed.length ? `Check these deliveries: ${[...new Set(failed)].join(", ")}.` : "Approved posts sent. YouTube jobs are queued for Dot.");
    } catch (error) { setMessage(failure(error)); }
    finally { setPosting(false); }
  }

  return <div className="space-y-4">
    {day && <p className="text-sm text-[#597062]" role="status">
      Today ET · {day.counts.published} posts published on any platform · YouTube {day.counts.youtubePublished} published, {day.counts.claimed} claimed, {day.counts.queued} queued
    </p>}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="w-full space-y-2 sm:max-w-xl">
        <label className="block text-sm font-semibold">Choose a post
          <select value={selected ?? ""} disabled={!day || importing || !available.length}
            onChange={event => { if (event.target.value) chooseFolder(Number(event.target.value)); }}
            className="mt-1 block min-h-11 w-full rounded-xl border border-[#dce5dc] bg-white px-3">
            <option value="">{catalogLoading ? "Loading Drive posts…" : available.length ? "Select a numbered Drive folder" : "No Drive folders available"}</option>
            {available.map(folder => <option key={folder.number} value={folder.number}>{folder.name}</option>)}
          </select>
        </label>
        {!!suggested.length && <div className="flex flex-wrap gap-2" aria-label={day?.preview ? "Test post" : "Next folders"}>
          {suggested.map(folder => <button key={folder.number} type="button" className={button}
            disabled={importing} aria-pressed={selected === folder.number} onClick={() => chooseFolder(folder.number)}>
            {day?.preview ? `Try ${folder.number} · Sunfish carousel` : `Folder ${folder.number}`}
          </button>)}
        </div>}
      </div>
      {day?.live && <button className={primary} disabled={posting || !approved.length} onClick={() => void send()}>Post approved{approved.length ? ` (${approved.length})` : ""}</button>}
    </div>
    {day?.preview && <p className="text-sm text-[#597062]">Preview publishing is disabled.</p>}
    {driveError && <p role="alert" className="text-sm text-[#8c3829]">{driveError} <button className={button} onClick={catalog}>Retry Drive</button></p>}
    {message && <p role="status" className="break-words text-sm">{message}</p>}
    {importing && <p role="status" className="text-sm">Preparing the next folder…</p>}
    <section>
      <h2 className="mb-2 text-lg font-bold">{day?.preview ? "Post review" : "Today’s posts"}</h2>
      <div className="grid gap-3 lg:grid-cols-3">
        {day && visible.map(post => <FolderCard key={post.id} user={user} post={post} day={day} reload={reload} report={setMessage} />)}
      </div>
      {!visible.length && !importing && <p className="text-sm text-[#597062]">{!day ? "Loading Studio…" : day.preview && !selected ? "Choose a post above to see its photos and caption here." : "This folder has no draft ready for review."}</p>}
    </section>
    {day && !day.preview && <section>
      <h2 className="mb-2 text-lg font-bold">Next two days</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {[0, 1].map(offset => <details className={panel} key={offset}>
          <summary className="cursor-pointer font-semibold">{offset === 0 ? "Tomorrow" : "Day after tomorrow"}
            {day.upcoming.slice(offset * 3, offset * 3 + 3).map(post => ` · ${post.folderNumber}`)}</summary>
          <div className="mt-3 space-y-3">
            {day.upcoming.slice(offset * 3, offset * 3 + 3).map(post =>
              <FolderCard key={post.id} user={user} post={post} day={day} reload={reload} report={setMessage} />)}
          </div>
        </details>)}
      </div>
    </section>}
  </div>;
}
