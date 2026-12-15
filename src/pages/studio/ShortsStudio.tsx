import { StoryboardStudio } from "./StoryboardStudio";
import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { Check, CircleAlert, Clapperboard, FileText, Mic, Pause, Play, RefreshCw, Sparkles, X } from "lucide-react";
import { getStudio, studioRequest } from "./api";

type Job = { id: string; kind: "catalog" | "write"; state: "queued" | "claimed" | "done" | "failed"; progress: string; error: string };
type Folder = { folderId: string; name: string; started: boolean; cataloged: boolean; job: Job | null; scriptCount: number };
type Segment = { t0: number; t1: number; text: string };
type Beat = { text: string; sourceStart: number; sourceEnd: number };
type Script = {
  id: string; order: number; title: string; hook: string; narration: string; targetSeconds: number; estimatedSeconds: number;
  why: string; beats: Beat[]; state: "draft" | "approved" | "skipped"; version: number;
};
type Project = {
  id: string; name: string; cataloged: boolean; job: Job | null; warnings: string[]; segments: Segment[];
  summary: { duration: number; clipCount: number; shotCount: number; matchedShots: number; wordCount: number; transcriber: string } | null;
  script: { name: string; length: number } | null; scripts: Script[];
};

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#23764e] disabled:cursor-not-allowed disabled:opacity-45";
const primary = `${button} bg-[#175c3d] text-white`;
const secondary = `${button} border border-[#dce5dc] bg-white text-[#214a37]`;
const field = "w-full rounded-xl border border-[#dce5dc] bg-[#fbfcf9] px-3.5 py-2.5 text-base font-normal text-[#172f23] focus:border-[#408963] focus:outline-none focus:ring-2 focus:ring-[#408963]/20";
const panel = "rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-5";
const failure = (error: unknown) => error instanceof Error ? error.message : "Studio could not complete the request.";
const active = (job: Job | null | undefined) => job?.state === "queued" || job?.state === "claimed";
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const jobName = { catalog: "Cataloging", write: "Writing shorts" };

function status(folder: Folder) {
  if (active(folder.job)) return { label: folder.job!.state === "queued" ? "Waiting for Mac mini" : jobName[folder.job!.kind], tone: "bg-[#fff4d6] text-[#6b4d0f]" };
  if (folder.job?.state === "failed") return { label: "Needs attention", tone: "bg-[#fde8e4] text-[#8a2a17]" };
  if (folder.scriptCount) return { label: `${folder.scriptCount} scripts`, tone: "bg-[#e5efe4] text-[#25583c]" };
  if (folder.cataloged) return { label: "Cataloged", tone: "bg-[#e5efe4] text-[#25583c]" };
  return { label: "Not started", tone: "bg-[#eef1ec] text-[#597062]" };
}

function JobBanner({ job, retry, busy }: { job: Job | null; retry: () => void; busy: boolean }) {
  if (!job || job.state === "done") return null;
  if (job.state === "failed") {
    return <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#f1c9bf] bg-[#fdf1ee] p-4 text-sm text-[#7a2a17]">
      <div className="flex gap-3"><CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden />
        <div><p className="font-semibold">{jobName[job.kind]} failed on the Mac mini</p><p className="mt-1">{job.error}</p></div></div>
      <button className={secondary} disabled={busy} onClick={retry}><RefreshCw size={16} aria-hidden /> Try again</button>
    </div>;
  }
  return <div role="status" className="flex items-center gap-3 rounded-xl border border-[#ebdfc2] bg-[#fff9e9] p-4 text-sm text-[#634a20]">
    <RefreshCw size={18} className="shrink-0 animate-spin" aria-hidden />
    <div><p className="font-semibold">{job.state === "queued" ? `${jobName[job.kind]}: waiting for the Mac mini to pick this up` : jobName[job.kind]}</p>
      {job.progress && <p className="mt-0.5">{job.progress}</p>}
      {job.state === "queued" && <p className="mt-0.5">If this doesn’t start within a minute, check that the Mac mini is on and the worker is running.</p>}
    </div>
  </div>;
}

function Teleprompter({ script, close }: { script: Script; close: () => void }) {
  const [size, setSize] = useState(44);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(40);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      if (event.key === " ") { event.preventDefault(); setPlaying(value => !value); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      if (scroller.current) scroller.current.scrollTop += (speed * (now - last)) / 1000;
      last = now;
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);
  return <div role="dialog" aria-modal="true" aria-label={`Teleprompter: ${script.title}`} className="fixed inset-0 z-50 flex flex-col bg-black text-white">
    <div className="flex flex-wrap items-center gap-3 border-b border-white/15 px-4 py-3 text-sm">
      <span className="mr-auto font-semibold">{script.title} · about {script.estimatedSeconds}s</span>
      <button className={`${button} bg-white/10`} onClick={() => setPlaying(value => !value)}>{playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />} {playing ? "Pause" : "Scroll"}</button>
      <label className="flex items-center gap-2">Speed<input type="range" min={10} max={120} value={speed} onChange={event => setSpeed(Number(event.target.value))} /></label>
      <label className="flex items-center gap-2">Size<input type="range" min={28} max={80} value={size} onChange={event => setSize(Number(event.target.value))} /></label>
      <button className={`${button} bg-white/10`} onClick={close} aria-label="Close teleprompter"><X size={18} aria-hidden /></button>
    </div>
    <div ref={scroller} className="flex-1 overflow-y-auto px-[8vw] py-[35vh]">
      <p className="mx-auto max-w-4xl whitespace-pre-wrap font-semibold leading-snug" style={{ fontSize: size }}>{script.narration}</p>
    </div>
  </div>;
}

function ScriptCard({ user, script, number, reload, report }: {
  user: User; script: Script; number: number; reload: () => Promise<void>; report: (message: string) => void;
}) {
  const [title, setTitle] = useState(script.title);
  const [narration, setNarration] = useState(script.narration);
  const [busy, setBusy] = useState(false);
  const [prompter, setPrompter] = useState(false);
  const editable = script.state === "draft";
  const dirty = title.trim() !== script.title || narration.trim() !== script.narration;
  const seconds = Math.round(words(narration) / 2.5);
  const hook = narration.trim().split(/(?<=[.!?])\s/)[0] ?? "";
  async function change(operation: "save" | "approve" | "skip" | "reopen") {
    setBusy(true);
    try {
      const edits = editable && (operation === "save" || operation === "approve")
        ? { title: title.trim(), narration: narration.trim(), hook: hook.trim() || script.hook } : {};
      await studioRequest(user, "shorts-script", {}, { id: script.id, version: script.version, operation, ...edits });
      await reload();
      report({ save: "Script saved.", approve: "Script approved. Record it whenever you’re ready.", skip: "Script skipped.", reopen: "Script reopened for edits." }[operation]);
    } catch (error) {
      report(failure(error));
    } finally {
      setBusy(false);
    }
  }
  const badge = { draft: "bg-[#eef1ec] text-[#597062]", approved: "bg-[#e5efe4] text-[#25583c]", skipped: "bg-[#f3efe6] text-[#6d6247]" }[script.state];
  return <article className={`${panel} ${script.state === "skipped" ? "opacity-60" : ""}`}>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold text-[#597062]">Short {number}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge}`}>{{ draft: "Draft", approved: "Approved", skipped: "Skipped" }[script.state]}</span>
      <span className={`ml-auto text-sm ${Math.abs(seconds - script.targetSeconds) > 8 ? "font-semibold text-[#8a5a00]" : "text-[#597062]"}`}>
        {words(narration)} words · about {seconds}s (aiming for {script.targetSeconds}s)
      </span>
    </div>
    <label className="block space-y-1.5 text-sm font-semibold">
      <span>Title</span>
      <input className={field} value={title} maxLength={120} disabled={!editable || busy} onChange={event => setTitle(event.target.value)} />
    </label>
    <label className="mt-3 block space-y-1.5 text-sm font-semibold">
      <span>Narration to record <span className="font-normal text-[#597062]">(the first sentence is the hook)</span></span>
      <textarea className={`${field} min-h-40 leading-relaxed`} value={narration} maxLength={2500} disabled={!editable || busy}
        onChange={event => setNarration(event.target.value)} />
    </label>
    {script.why && <p className="mt-2 text-sm text-[#597062]"><span className="font-semibold">Why it works:</span> {script.why}</p>}
    {script.beats.length > 0 && <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-semibold text-[#25583c]">Footage for each beat ({script.beats.length})</summary>
      <ol className="mt-2 space-y-1.5">
        {script.beats.map((beat, index) => <li key={index} className="flex gap-3">
          <span className="w-24 shrink-0 tabular-nums text-[#597062]">{clock(beat.sourceStart)}–{clock(beat.sourceEnd)}</span><span>{beat.text}</span>
        </li>)}
      </ol>
      <p className="mt-2 text-xs text-[#597062]">Times are in the long video. The Mac mini knows which raw clip is on screen at each moment.</p>
    </details>}
    <div className="mt-4 flex flex-wrap gap-2">
      {editable && <>
        <button className={primary} disabled={busy} onClick={() => void change("approve")}><Check size={16} aria-hidden /> Approve</button>
        <button className={secondary} disabled={busy || !dirty} onClick={() => void change("save")}>Save edits</button>
        <button className={secondary} disabled={busy} onClick={() => void change("skip")}>Skip</button>
      </>}
      {script.state === "approved" && <>
        <button className={primary} onClick={() => setPrompter(true)}><Mic size={16} aria-hidden /> Teleprompter</button>
        <button className={secondary} disabled={busy} onClick={() => void change("reopen")}>Edit again</button>
      </>}
      {script.state === "skipped" && <button className={secondary} disabled={busy} onClick={() => void change("reopen")}>Restore</button>}
    </div>
    {script.state === "approved" && <p className="mt-3 rounded-xl bg-[#f2f6ee] px-3 py-2 text-sm text-[#25583c]">
      After recording, save the file as <code className="font-semibold">shorts/{number} {script.title.replace(/[/\\:]/g, "-")}/narration.wav</code> in this video’s Drive folder.
    </p>}
    {prompter && <Teleprompter script={{ ...script, title, narration, estimatedSeconds: seconds }} close={() => setPrompter(false)} />}
  </article>;
}

function ProjectView({ user, folderId, changed }: { user: User; folderId: string; changed: () => void }) {
  const [project, setProject] = useState<Project>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(3);
  const [notes, setNotes] = useState("");
  const load = useCallback(async () => setProject(await getStudio<Project>(user, "shorts-project", { id: folderId })), [user, folderId]);
  const running = active(project?.job);
  useEffect(() => {
    setProject(undefined);
    void load().catch(error => setMessage(failure(error)));
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void load().then(() => changed()).catch(() => undefined);
    }, 8000);
    return () => clearInterval(timer);
  }, [running, load, changed]);
  async function queue(action: "shorts-start" | "shorts-write") {
    setBusy(true);
    setMessage("");
    try {
      const response = await studioRequest(user, action, {}, action === "shorts-start" ? { folderId } : { projectId: folderId, count, notes });
      const result: { scriptFound?: boolean } = await response.json();
      if (action === "shorts-start" && result.scriptFound === false) setMessage("No script found in the folder. The Mac mini will rely on the transcript alone. Add a Google Doc named “Script” for better spelling.");
      await load();
      changed();
    } catch (error) {
      setMessage(failure(error));
    } finally {
      setBusy(false);
    }
  }
  if (!project) return <div className={panel}><p className="py-8 text-center text-sm text-[#597062]" role="status">{message || "Loading…"}</p></div>;
  const summary = project.summary;
  const visible = project.scripts.filter(script => script.state !== "skipped");
  const skipped = project.scripts.filter(script => script.state === "skipped");
  return <div className="space-y-4">
    <section className={panel}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold">{project.name}</h3>
          <p className="mt-1 text-sm text-[#597062]">{project.script ? `Script: ${project.script.name}` : "No script doc found in the folder"}</p>
        </div>
        <button className={secondary} disabled={busy || running} onClick={() => void queue("shorts-start")}>
          <Clapperboard size={16} aria-hidden /> {project.cataloged ? "Catalog again" : "Catalog video"}
        </button>
      </div>
      <JobBanner job={project.job} busy={busy} retry={() => void queue(project.job?.kind === "write" ? "shorts-write" : "shorts-start")} />
      {summary && <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[["Long video", clock(summary.duration)], ["Words", summary.wordCount.toLocaleString()],
          ["Shots traced to clips", `${summary.matchedShots} of ${summary.shotCount}`], ["Raw clips", summary.clipCount]].map(([label, value]) =>
          <div key={label} className="rounded-xl bg-[#f2f6ee] p-3"><dt className="text-[#597062]">{label}</dt><dd className="mt-0.5 text-lg font-bold">{value}</dd></div>)}
      </dl>}
      {project.warnings.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[#634a20]">{project.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
      {project.segments.length > 0 && <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold text-[#25583c]"><FileText size={14} className="mr-1 inline" aria-hidden />Transcript</summary>
        <div className="mt-2 max-h-80 space-y-1 overflow-y-auto rounded-xl bg-[#fbfcf9] p-3 text-sm">
          {project.segments.map(segment => <p key={segment.t0}><span className="mr-2 tabular-nums text-[#597062]">{clock(segment.t0)}</span>{segment.text}</p>)}
        </div>
      </details>}
    </section>

    {project.cataloged && <section className={panel} aria-label="Write shorts">
      <h3 className="font-bold">Write short scripts</h3>
      <p className="mt-1 text-sm text-[#597062]">Claude writes new narration for each short from the script, the transcript and the footage. Writing again replaces drafts, but approved scripts stay.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="space-y-1.5 text-sm font-semibold"><span className="block">How many</span>
          <select className={`${field} w-24`} value={count} onChange={event => setCount(Number(event.target.value))}>
            {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="min-w-64 flex-1 space-y-1.5 text-sm font-semibold"><span className="block">Notes for Claude <span className="font-normal text-[#597062]">(optional)</span></span>
          <input className={field} value={notes} maxLength={2000} placeholder="e.g. one about the prices, one about the police raids" onChange={event => setNotes(event.target.value)} />
        </label>
        <button className={primary} disabled={busy || running} onClick={() => void queue("shorts-write")}><Sparkles size={16} aria-hidden /> Write shorts</button>
      </div>
    </section>}

    {message && <p role="status" className="rounded-xl bg-[#e4f1e5] px-4 py-3 text-sm text-[#175c3d]">{message}</p>}
    {visible.map(script => <ScriptCard key={`${script.id}-${script.version}`} user={user} script={script}
      number={project.scripts.indexOf(script) + 1} reload={load} report={setMessage} />)}
    {skipped.length > 0 && <details className={panel}>
      <summary className="cursor-pointer text-sm font-semibold">Skipped scripts ({skipped.length})</summary>
      <div className="mt-3 space-y-3">{skipped.map(script => <ScriptCard key={`${script.id}-${script.version}`} user={user} script={script}
        number={project.scripts.indexOf(script) + 1} reload={load} report={setMessage} />)}</div>
    </details>}
  </div>;
}

export function ShortsStudio({ user }: { user: User }) {
  const [legacy,setLegacy]=useState(() => new URLSearchParams(window.location.search).has("video"));
  return <div className="space-y-4">
    <button className={secondary} onClick={()=>setLegacy(!legacy)}>{legacy?"← Voiceover storyboards":"Open long-form script tools"}</button>
    {legacy?<LongFormShorts user={user}/>:<StoryboardStudio user={user}/>}
  </div>;
}

function LongFormShorts({ user }: { user: User }) {
  const [folders, setFolders] = useState<Folder[]>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get("video") ?? "");
  const load = useCallback(() => {
    void getStudio<Folder[]>(user, "shorts-folders").then(list => {
      setFolders(list);
      setError("");
      setSelected(current => current || list[0]?.folderId || "");
    }).catch(failure => setError(failure instanceof Error ? failure.message : "Studio could not list the video folders."));
  }, [user]);
  useEffect(load, [load]);
  function choose(folderId: string) {
    setSelected(folderId);
    const url = new URL(window.location.href);
    url.searchParams.set("video", folderId);
    window.history.replaceState(null, "", url);
  }
  return <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
    <aside className={`${panel} h-fit`} aria-label="Videos">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold">Videos</h2>
        <button className={`${secondary} min-h-9 px-2.5`} onClick={load} aria-label="Refresh videos"><RefreshCw size={15} aria-hidden /></button>
      </div>
      {error && <p role="alert" className="text-sm text-[#8a2a17]">{error}</p>}
      {!folders && !error && <p className="text-sm text-[#597062]" role="status">Loading…</p>}
      {folders?.length === 0 && <p className="text-sm text-[#597062]">No folders yet. Add one folder per long video to FG Shorts in Drive.</p>}
      <ul className="space-y-1.5">
        {folders?.map(folder => {
          const badge = status(folder);
          return <li key={folder.folderId}>
            <button onClick={() => choose(folder.folderId)} aria-current={selected === folder.folderId}
              className={`w-full rounded-xl px-3 py-2.5 text-left text-sm transition ${selected === folder.folderId ? "bg-[#e5efe4]" : "hover:bg-[#f2f6ee]"}`}>
              <span className="block font-semibold">{folder.name}</span>
              <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${badge.tone}`}>{badge.label}</span>
            </button>
          </li>;
        })}
      </ul>
    </aside>
    {selected ? <ProjectOrStart key={selected} user={user} folder={folders?.find(folder => folder.folderId === selected)} folderId={selected} changed={load} />
      : <div className={panel}><p className="py-8 text-center text-sm text-[#597062]">Choose a video.</p></div>}
  </div>;
}

function ProjectOrStart({ user, folder, folderId, changed }: { user: User; folder?: Folder; folderId: string; changed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!folder || folder.started) return <ProjectView user={user} folderId={folderId} changed={changed} />;
  async function start() {
    setBusy(true);
    try {
      await studioRequest(user, "shorts-start", {}, { folderId });
      changed();
    } catch (failed) {
      setError(failure(failed));
      setBusy(false);
    }
  }
  return <section className={panel}>
    <h3 className="text-xl font-bold">{folder.name}</h3>
    <p className="mt-2 max-w-2xl text-sm leading-6 text-[#597062]">
      The Mac mini will transcribe the long video, find every cut, and work out which raw clip each shot came from. Before starting, check the folder has
      the finished long video in <code>master/</code>, the original camera clips in <code>clips/</code>, and the script as a Google Doc named “Script”.
    </p>
    {error && <p role="alert" className="mt-3 text-sm text-[#8a2a17]">{error}</p>}
    <button className={`${primary} mt-4`} disabled={busy} onClick={() => void start()}><Clapperboard size={16} aria-hidden /> Catalog video</button>
  </section>;
}
