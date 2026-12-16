import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { CropPhoto } from "./CropPhoto";
import { encodePhoto, getStudio, studioRequest, type Post } from "./api";

type FolderPost = Post & {
  folderNumber: number; folderName: string; dispatchDay?: string; photosRefreshVersion?: number;
  editedSlides: number[]; slideCount: number; slideOrder: number[]; xOrder: number[];
};
type DriveFolder = { number: number; name: string };
const firstSelectableFolder = 1084;
type Day = {
  day: string; drafts: FolderPost[]; today: FolderPost[]; upcoming: FolderPost[]; numbers: number[]; configured: string[];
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

function Slide({ user, post, index, large = false }: { user: User; post: FolderPost; index: number; large?: boolean }) {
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
    className={large ? "max-h-[65vh] min-h-48 w-full rounded-xl bg-[#e8eee5] object-contain"
      : "h-20 w-full rounded-lg bg-[#e8eee5] object-contain sm:h-28"} />
    : <p className="grid h-28 place-items-center rounded-lg bg-[#e8eee5] text-sm">{error ? "Photo unavailable" : "Loading…"}</p>;
}

function FolderCard({ user, post, day, visible, reload, report }: {
  user: User; post: FolderPost; day: Day; visible: boolean; reload: () => Promise<void>; report: (value: string) => void;
}) {
  const [caption, setCaption] = useState(post.caption);
  const [tags, setTags] = useState(post.hashtags.join(" "));
  const [selected, setSelected] = useState(post.platforms);
  const [feedback, setFeedback] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [slideOrder, setSlideOrder] = useState(post.slideOrder);
  const [x, setX] = useState(post.xOrder);
  const [shown, setShown] = useState(post.slideOrder[0]);
  const [editing, setEditing] = useState(false);
  const dragging = useRef<number>();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const locked = Boolean(post.dispatchDay);
  const flags = [...post.warnings.factual, ...post.warnings.attribution];
  const dirty = caption.trim() !== post.caption || tagsOf(tags).join(" ") !== post.hashtags.join(" ") || [...selected].sort().join() !== [...post.platforms].sort().join();
  const slideDirty = slideOrder.join() !== post.slideOrder.join() || x.join() !== post.xOrder.join();
  const refreshBlocked = post.pending ? "Resolve the pending revision to refresh photos."
    : editing ? "Close the photo editor to refresh photos."
    : busy ? "Wait for the current save to finish."
    : slideDirty ? "Save the photo selection to refresh photos."
    : dirty ? "Save your draft edits to refresh photos."
    : "";
  const oversize = selected.filter(name => (name === "x" ? x.length : slideOrder.length) > day.limits[name]);
  const connected = (name: string) => day.configured.includes(name) &&
    (name !== "youtube-community" || slideOrder.length === 1 || day.youtubeCarousels);
  const unavailable = selected.some(name => !connected(name));
  const payload = { caption, hashtags: tagsOf(tags), platforms: selected };
  const mutate = useCallback(async (operation: string, fields: object) => {
    const response = await studioRequest(user, "mutate", {}, { id: post.id, version: post.version, operation, ...fields });
    await reload();
    return response;
  }, [user, post.id, post.version, reload]);

  useEffect(() => {
    const element = textarea.current;
    if (!element || !visible) return;
    element.style.height = "0px";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [caption, visible]);

  useEffect(() => {
    if (locked || busy || editing || saveFailed || !dirty || slideDirty || !caption.trim() || !selected.length) return;
    const timer = setTimeout(() => {
      setBusy(true);
      void mutate("save", { caption, hashtags: tagsOf(tags), platforms: selected })
        .catch(error => { setSaveFailed(true); report(failure(error)); }).finally(() => setBusy(false));
    }, 850);
    return () => clearTimeout(timer);
  }, [busy, caption, dirty, editing, locked, mutate, report, saveFailed, selected, slideDirty, tags]);

  async function act(operation: string, fields: object = {}) {
    setBusy(true);
    report("");
    try { await mutate(operation, fields); }
    catch (error) { report(failure(error)); }
    finally { setBusy(false); }
  }

  async function saveDraft() {
    setBusy(true);
    report("");
    try {
      await mutate("save", payload);
      setSaveFailed(false);
      report("Draft saved.");
    } catch (error) {
      setSaveFailed(true);
      report(failure(error));
    } finally {
      setBusy(false);
    }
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

  async function refreshPhotos() {
    setBusy(true);
    setRefreshing(true);
    report("");
    try {
      const response = await studioRequest(user, "refresh-folder-photos", {}, { id: post.id, version: post.version });
      const result: { changed: boolean } = await response.json();
      await reload();
      report(result.changed ? "Photos refreshed from Drive. Review the carousel before approving." : "Photos already match Drive.");
    } catch (error) {
      report(failure(error));
    } finally {
      setRefreshing(false);
      setBusy(false);
    }
  }

  function arrange(next: number[]) {
    setSlideOrder(next);
    const kept = x.filter(index => next.includes(index));
    setX(x.join() === slideOrder.slice(0, 4).join() || !kept.length ? next.slice(0, 4) : kept);
  }

  const position = slideOrder.indexOf(shown);
  return <article className="min-w-0 space-y-3">
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="font-bold">Folder {post.folderNumber}</h3>
      <span className="text-sm text-[#597062]">{locked ? "Sent" : post.state === "approved" ? "Approved" : "In review"}</span>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-3">
      <div className={panel}>
        <Slide key={`${shown}:${post.version}`} user={user} post={post} index={shown} large />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {slideOrder.length > 1 && <button className={button} aria-label="Previous photo" disabled={position <= 0}
              onClick={() => setShown(slideOrder[position - 1])}>‹</button>}
            <span className="text-sm">{position < 0 ? "Left out" : position === 0 ? "Cover" : `Photo ${position + 1}`}{position >= 0 && ` · ${slideOrder.length} total`}</span>
            {slideOrder.length > 1 && <button className={button} aria-label="Next photo" disabled={position === slideOrder.length - 1}
              onClick={() => setShown(slideOrder[position + 1])}>›</button>}
          </div>
          {!locked && <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy || Boolean(post.pending)} onClick={() => setEditing(true)}>Edit photo</button>
            <button className={button} disabled={Boolean(refreshBlocked)}
              onClick={() => void refreshPhotos()}>{refreshing ? "Refreshing photos…" : "Refresh photos"}</button>
          </div>}
        </div>
        {!locked && !refreshing && refreshBlocked && <p className="mt-2 text-xs text-[#597062]" role="status">{refreshBlocked}</p>}
      </div>
      {editing && <CropPhoto user={user} slide={shown} post={{ ...post, hasCrop: post.editedSlides?.includes(shown) ?? false }}
        close={() => setEditing(false)}
        save={async file => {
          const response = await mutate("crop-slide", { slide: shown, image: await encodePhoto(file) });
          const result: { savedToDrive: boolean; driveWarning?: string } = await response.json();
          setEditing(false);
          const saved = result.savedToDrive ? "Photo saved to the draft and added to Drive." : "Photo saved to the draft.";
          report(result.driveWarning ? `${saved} ${result.driveWarning}` : saved);
        }}
        restore={async () => { await mutate("restore-slide", { slide: shown }); setEditing(false); }} />}
    {post.slideCount > 1 && <div className={panel}>
    <h4 className="mb-2 font-semibold">Carousel photos</h4>
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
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
          <button type="button" className="block w-full rounded-lg focus-visible:outline focus-visible:outline-[#175c3d]"
            aria-label={position === 0 ? "View cover" : `View photo ${index + 1}`} aria-pressed={shown === index}
            onClick={() => setShown(index)}>
            <Slide key={`${index}:${post.version}`} user={user} post={post} index={index} />
          </button>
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
    </div>}
    {!locked && post.slideCount > 1 && <details className={panel}>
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
    </div>
    <div className={`${panel} min-w-0 space-y-4`}>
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
      <button type="button" className={button}
        disabled={busy || editing || !dirty || !caption.trim() || !selected.length}
        onClick={() => void saveDraft()}>Save draft</button>
      {post.state !== "approved" && <button className={primary}
        disabled={busy || dirty || slideDirty || !selected.length || unavailable || oversize.length > 0 || Boolean(post.pending) || (flags.length > 0 && !checked)}
        onClick={() => void act("approve", { ...payload, warningsChecked: checked })}>Approve</button>}
      <button className={button} disabled={busy} onClick={() => void act("skip")}>Skip</button>
      <span role="status" className="text-xs text-[#597062]">{busy && !refreshing ? "Saving…" : saveFailed ? "Could not autosave" : dirty ? "Unsaved edits" : ""}</span>
    </div>}
    </div>
    </div>
  </article>;
}

export function DailyStudio({ user }: { user: User }) {
  const start = Number(localStorage.getItem("fg-studio-start")) || 1178;
  const [day, setDay] = useState<Day>();
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [activeSlot, setActiveSlot] = useState(0);
  const selectionKey = `fg-studio-lineup-${user.uid}`;
  const [selection, setSelection] = useState<{ day: string; slots: (number | null)[] }>(() => {
    try { return JSON.parse(localStorage.getItem(selectionKey) ?? "null") ?? undefined; }
    catch { return undefined; }
  });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [importing, setImporting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [driveError, setDriveError] = useState("");
  const [auto, setAuto] = useState(true);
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

  const available = [...new Map(folders
    .filter(folder => folder.number >= firstSelectableFolder)
    .map(folder => [folder.number, folder])).values()];
  const drafts = day?.drafts ?? [];
  const defaultSlots = Array.from({ length: Math.max(3, day?.today.length ?? 0) }, (_, index) => day?.today[index]?.folderNumber ?? null);
  if (day?.preview && !defaultSlots.some(Boolean) && drafts.some(post => post.folderNumber === 1176)) defaultSlots[0] = 1176;
  const savedSlots = selection?.day === day?.day ? selection?.slots : undefined;
  const slots = [...(savedSlots ?? defaultSlots)];
  const sent = (day?.today ?? []).filter(post => post.dispatchDay).map(post => post.folderNumber);
  for (const number of sent) {
    if (slots.includes(number)) continue;
    const index = slots.findIndex(item => item === null || !sent.includes(item));
    if (index >= 0) slots[index] = number;
    else slots.push(number);
  }
  const replacements = [...defaultSlots, ...(day?.upcoming ?? []).map(post => post.folderNumber)];
  for (const [index, number] of slots.entries()) {
    if (number && day?.numbers.includes(number) && !drafts.some(post => post.folderNumber === number)) {
      slots[index] = replacements.find(item => item !== null && !slots.includes(item)) ?? null;
    }
  }
  const active = drafts.find(post => post.folderNumber === slots[activeSlot]);
  const requested = slots.find(number => number && !day?.numbers.includes(number) && available.some(folder => folder.number === number));

  useEffect(() => {
    if (!auto || !day || !folders.length || importing) return;
    const candidates = folders.filter(folder => folder.number >= start && !day.numbers.includes(folder.number));
    const number = requested || (!day.preview && day.today.filter(post => !post.dispatchDay).length + day.upcoming.length < 9 ? candidates[0]?.number : undefined);
    if (!number) return;
    setImporting(true);
    void studioRequest(user, "import-folder", {}, { number }).then(response => response.json())
      .then(async result => {
        if (result.used) {
          setFolders(current => current.filter(folder => folder.number !== number));
          setMessage(`Folder ${number} has already been used or skipped.`);
        }
        await reload();
      }).catch(error => { setAuto(false); setMessage(failure(error)); }).finally(() => setImporting(false));
  }, [auto, day, folders, importing, reload, requested, start]);

  function chooseFolder(next: number | null) {
    if (!day) return;
    const previousSlot = slots.findIndex(number => number === next);
    const nextSlots = [...slots];
    if (next !== null && previousSlot >= 0 && previousSlot !== activeSlot) {
      nextSlots[previousSlot] = nextSlots[activeSlot];
    }
    nextSlots[activeSlot] = next;
    const lineup = { day: day.day, slots: nextSlots };
    setSelection(lineup);
    localStorage.setItem(selectionKey, JSON.stringify(lineup));
    setMessage("");
    setAuto(true);
  }

  const approved = slots.flatMap(number => {
    const post = drafts.find(item => item.folderNumber === number);
    return post?.state === "approved" && !post.dispatchDay ? [post] : [];
  });

  async function send() {
    if (!window.confirm(`Send ${approved.length} approved posts to their selected platforms?`)) return;
    setPosting(true);
    try {
      const failed: string[] = [];
      for (let index = 0; index < approved.length; index += 3) {
        const posts = approved.slice(index, index + 3).map(({ id, version }) => ({ id, version }));
        const response = await studioRequest(user, "publish-day", {}, { posts });
        failed.push(...(await response.json()).failed);
      }
      await reload();
      setMessage(failed.length ? `Check these deliveries: ${[...new Set(failed)].join(", ")}.` : approved.some(post => post.platforms.includes("youtube-community"))
        ? "Approved posts sent. YouTube jobs are queued for Dot." : "Approved posts sent.");
    } catch (error) {
      setMessage(failure(error));
      await reload().catch(() => {});
    } finally { setPosting(false); }
  }

  return <div className="space-y-4">
    {day && <p className="text-sm text-[#597062]" role="status">
      Today ET · {day.counts.published} posts published on any platform · YouTube {day.counts.youtubePublished} published, {day.counts.claimed} claimed, {day.counts.queued} queued
    </p>}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="w-full space-y-2 sm:max-w-xl">
        <label className="block text-sm font-semibold">Choose a post for today
          <select value={slots[activeSlot] ?? ""} disabled={!day || importing || !available.length || !!active?.dispatchDay}
            onChange={event => { if (event.target.value) chooseFolder(Number(event.target.value)); }}
            className="mt-1 block min-h-11 w-full rounded-xl border border-[#dce5dc] bg-white px-3">
            <option value="">{catalogLoading ? "Loading Drive posts…" : available.length ? "Select a numbered Drive folder" : "No Drive folders available"}</option>
            {available.filter(folder => !day?.numbers.includes(folder.number) ||
              drafts.some(post => post.folderNumber === folder.number && (!post.dispatchDay || post.id === active?.id)))
              .map(folder => <option key={folder.number} value={folder.number}>{folder.name}</option>)}
          </select>
        </label>
      </div>
      {day?.live && <button className={primary} disabled={posting || !approved.length} onClick={() => void send()}>Post approved{approved.length ? ` (${approved.length})` : ""}</button>}
    </div>
    {day?.preview && <p className="text-sm text-[#597062]">Preview publishing is disabled.</p>}
    {driveError && <p role="alert" className="text-sm text-[#8c3829]">{driveError} <button className={button} onClick={catalog}>Retry Drive</button></p>}
    {message && <p role="status" className="break-words text-sm">{message}</p>}
    {importing && <p role="status" className="text-sm">Preparing the next folder…</p>}
    <section aria-label="Today’s posts">
      <h2 className="mb-2 text-lg font-bold">Today’s posts</h2>
      <div className="grid grid-cols-3 gap-2">
        {slots.map((number, index) => {
          const post = drafts.find(item => item.folderNumber === number);
          return <button key={index} type="button" aria-pressed={index === activeSlot}
            onClick={() => setActiveSlot(index)}
            className={`min-h-16 rounded-xl border px-2 py-2 text-left text-sm ${index === activeSlot ? "border-[#175c3d] bg-[#e4f1e5]" : "border-[#dce5dc] bg-white"}`}>
            <strong className="block">{number ? `Folder ${number}` : `Post ${index + 1}`}</strong>
            <span className="text-xs text-[#597062]">{post?.dispatchDay ? "Sent" : post?.state === "approved" ? "Approved"
              : post ? "In review" : number ? "Preparing" : "Choose a folder"}</span>
          </button>;
        })}
      </div>
      <button className={`${button} mt-2 mr-2`} disabled={!day || posting}
        onClick={() => {
          if (!day) return;
          const lineup = { day: day.day, slots: [...slots, null] };
          setSelection(lineup);
          localStorage.setItem(selectionKey, JSON.stringify(lineup));
          setActiveSlot(slots.length);
        }}>Add another post</button>
      {slots[activeSlot] && !active?.dispatchDay && <button className={`${button} mt-2`}
        disabled={importing} onClick={() => chooseFolder(null)}>Remove from today</button>}
    </section>
    {day && drafts.filter(post => slots.includes(post.folderNumber)).map(post => <div key={post.id} hidden={active?.id !== post.id}>
      <FolderCard key={post.photosRefreshVersion} user={user} post={post} day={day} visible={active?.id === post.id} reload={reload} report={setMessage} />
    </div>)}
    {!active && !importing && <p className="text-sm text-[#597062]">{day ? "Choose a folder for the selected slot to review it here." : "Loading Studio…"}</p>}
    {day && !day.preview && <section>
      <h2 className="mb-2 text-lg font-bold">Next two days</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {[0, 1].map(offset => <div className={panel} key={offset}>
          <h3 className="font-semibold">{offset === 0 ? "Tomorrow" : "Day after tomorrow"}</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {day.upcoming.filter(post => !slots.includes(post.folderNumber)).slice(offset * 3, offset * 3 + 3).map(post =>
              <button key={post.id} className={button} disabled={!!active?.dispatchDay}
                onClick={() => chooseFolder(post.folderNumber)}>Use {post.folderNumber} today</button>)}
          </div>
        </div>)}
      </div>
    </section>}
  </div>;
}
