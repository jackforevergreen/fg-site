import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";

type Entry = { label?: string; submitted: string; code: string; videos: string[]; note: string; hourlyRate?: number; myScore: number | null; reviewCount: number;
  noShot: boolean; myComment: string; shortlisted: boolean; peers: { name: string; score: number; comment: string }[];
};
type Change = { action: "noShot" } | { score: number; comment: string } | { action: "shortlist"; shortlisted: boolean };

function download(entries: Entry[]) {
  const rows = [
    ["Submitted (UTC)", "Upwork code", "Video 1", "Video 2", "Video 3", "Video 4", "Video 5", "Note", "Expected hourly wage (USD)", "Editor", "Work trial shortlist", "No shot"],
    ...entries.map(entry => [entry.submitted, entry.code, ...[0, 1, 2, 3, 4].map(i => entry.videos[i] ?? ""), entry.note, entry.hourlyRate?.toFixed(2) ?? "", entry.label ?? "", entry.shortlisted ? "Yes" : "No", entry.noShot ? "Yes" : "No"]),
  ];
  function quote(value: string) {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const csv = rows.map(row => row.map(quote).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "editor-applications.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const button = "rounded-full bg-emerald-900 px-5 py-3 font-semibold text-white disabled:opacity-50";

function EditorScore({ entry, save }: { entry: Entry; save: (change: Change) => Promise<void> }) {
  const [selected, setSelected] = useState<number>();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const score = selected ?? entry.myScore;
  const comment = draft ?? entry.myComment;
  const scores = entry.myScore ? [entry.myScore, ...entry.peers.map(peer => peer.score)] : [];

  async function submit(change: Change) {
    setSaving(true);
    setMessage("");
    try {
      await save(change);
      if ("score" in change) {
        setSelected(undefined);
        setDraft(undefined);
        setMessage("Review saved.");
      } else if ("shortlisted" in change) setMessage(change.shortlisted ? "Added to the work trial shortlist." : "Removed from the shortlist.");
    } catch {
      setMessage("Couldn’t save the change. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="mt-5 space-y-4 border-t pt-4">
    {entry.noShot ? <p className="font-semibold text-red-800">No shot · Out of consideration</p> : <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label>Your score out of 10
        <select className="ml-2 rounded border p-2" disabled={saving}
          value={score ?? ""} onChange={event => setSelected(Number(event.target.value))}>
          <option value="" disabled>Choose score</option>
          {Array.from({ length: 10 }, (_, index) => index + 1).map(n => <option key={n}>{n}</option>)}
        </select>
      </label>
      <button disabled={saving} aria-pressed={entry.shortlisted}
        className="rounded-full border border-emerald-800 px-4 py-2 font-semibold aria-pressed:bg-emerald-100"
        onClick={() => submit({ action: "shortlist", shortlisted: !entry.shortlisted })}>
        {entry.shortlisted ? "Shortlisted for work trial · Remove" : "Shortlist for work trial"}
      </button>
    </div>
    <label className="block">Your comment (optional)
      <textarea className="mt-1 block w-full rounded-lg border p-3" rows={2} maxLength={2000}
        placeholder="What stood out about the editing?" value={comment} disabled={saving}
        onChange={event => setDraft(event.target.value)} />
    </label>
    <div className="flex flex-wrap items-center gap-3">
      <button className={button} disabled={saving || !score || (score === entry.myScore && comment === entry.myComment)}
        onClick={() => score && submit({ score, comment })}>Save review</button>
      <span role="status">{message}</span>
    </div>
    </>}
    <div className="rounded-xl bg-emerald-50 p-4">
      <h3 className="font-bold">Team reviews · {entry.reviewCount}</h3>
      {!entry.myScore ? <p>{entry.noShot ? "Peer reviews remain hidden." : "Save your score to see other reviewers’ scores and comments."}</p> : <>
        {scores.length > 1 && <p>Average { (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) }/10</p>}
        <p className="mt-2 font-semibold">You · {entry.myScore}/10</p>
        {entry.myComment && <p className="whitespace-pre-wrap break-words">{entry.myComment}</p>}
        {!entry.peers.length && <p>Waiting for another reviewer.</p>}
        {entry.peers.map((peer, i) => <div className="mt-3 border-t pt-2" key={i}>
          <p className="font-semibold">{peer.name} · {peer.score}/10</p>
          <p className="whitespace-pre-wrap break-words">{peer.comment}</p>
        </div>)}
      </>}
    </div>
    {!entry.noShot && <button disabled={saving}
      className="rounded-full border border-red-300 px-5 py-2 font-semibold text-red-800 hover:bg-red-50"
      onClick={() => {
        if (window.confirm(`Mark ${entry.label || entry.code} as No shot? This ends review for everyone and removes them from the work trial shortlist. Unsaved edits will be lost.`)) {
          submit({ action: "noShot" });
        }
      }}>No shot</button>}
  </section>;
}

function TrackerTools({ manager, refresh }: { manager: boolean; refresh: () => Promise<unknown> }) {
  const [panel, setPanel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function request(body?: object) {
    const token = await auth.currentUser?.getIdToken();
    const response = await fetch("/api/editor-applications" + (body ? "" : "?team"), {
      method: body ? "PATCH" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(response.status === 409 ? "That account is already a manager." :
      response.status === 400 ? "Check the fields. Use distinct video links and leave out contact details." : "Couldn’t complete the request. Check your access and try again.");
    return response;
  }
  const team = useQuery({
    queryKey: ["editor-reviewers", auth.currentUser?.uid],
    enabled: manager && panel === "team",
    gcTime: 0, retry: false,
    queryFn: async (): Promise<string[]> => (await request()).json(),
  });

  async function update(action: string, form?: HTMLFormElement, address?: string) {
    const data = new FormData(form);
    const email = address || String(data.get("email")).trim();
    if (action !== "add" && !window.confirm(action === "grant"
      ? `Allow ${email} to view, download, add and score editor applications?`
      : `Remove reviewer access for ${email}?`)) return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "add") {
        const response = await request({
          action, videos: data.getAll("video").filter(Boolean),
          note: String(data.get("note")).trim() || undefined,
          hourlyRate: Number(data.get("rate")) || undefined,
        });
        setMessage("Applicant added. Upwork code " + (await response.json()).code);
        await refresh();
      } else {
        await request({ action, email });
        setMessage(action === "grant" ? "Access granted. Share the tracker link with the reviewer." : "Access removed.");
        await team.refetch();
      }
      form?.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    setBusy(true);
    setMessage("");
    try {
      const rows = JSON.parse(await file.text());
      if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw new Error("Choose a file with 1–50 editors.");
      if (!window.confirm(`Import ${rows.length} editors? Entries with matching sample links will be skipped.`)) return;
      const { added, skipped } = await (await request({ action: "import", rows })).json();
      setMessage(`Added ${added} editors.` + (skipped.length ? " Already matched " + skipped.join(", ") : ""));
      await refresh();
    } catch {
      setMessage("Couldn’t confirm the import. Refresh and check your file before retrying.");
    } finally {
      setBusy(false);
    }
  }

  const input = "block w-full rounded-lg border p-3";
  return <section className="mb-6">
    <div className="flex flex-wrap gap-3">
      {(manager ? ["add", "team"] : ["add"]).map(id =>
        <button key={id} className={button} disabled={busy} aria-expanded={panel === id}
          onClick={() => { setPanel(panel === id ? "" : id); setMessage(""); }}>
          {id === "add" ? "Add applicant" : "Manage reviewers"}
        </button>)}
    </div>
    {manager && <label className="mt-4 block">Import editors
      <input className="ml-3 max-w-full" type="file" accept=".json" disabled={busy}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) importFile(file);
        }} />
    </label>}
    {panel === "add" && <form className="mt-4 space-y-3 rounded-xl bg-white p-5"
      onSubmit={event => { event.preventDefault(); update("add", event.currentTarget); }}>
      <p>Add one to three video samples. Leave out contact details.</p>
      {[1, 2, 3].map(n => <label className="block" key={n}>Video {n}{n > 1 && " (optional)"}
        <input className={input} name="video" type="url" placeholder="https://" required={n === 1} maxLength={2048} />
      </label>)}
      <label className="block">Hourly rate in USD (optional)<input className={input} name="rate" type="number" min="0.01" step="0.01" /></label>
      <label className="block">Note (optional)<textarea name="note" className={input} maxLength={1000} /></label>
      <button disabled={busy} className={button}>Save applicant</button>
    </form>}
    {manager && panel === "team" && <div className="mt-4 space-y-4 rounded-xl bg-white p-5">
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); update("grant", event.currentTarget); }}>
        <label className="block">Reviewer’s Google email<input className={input} name="email" type="email" required maxLength={254} /></label>
        <button disabled={busy} className={button}>Grant access</button>
      </form>
      <h2 className="font-bold">Additional reviewers</h2>
      <p>The four managers keep access. Only managers can change this list.</p>
      {team.isError ? <button onClick={() => team.refetch()}>Reload reviewer list</button> :
        team.isPending ? "Loading…" : !team.data.length ? "No additional reviewers." :
        team.data.map(email => <div key={email} className="flex flex-wrap justify-between gap-3">
          <span className="break-all">{email}</span>
          <button disabled={busy} className="text-red-800 underline" onClick={() => update("revoke", undefined, email)}>Remove access</button>
        </div>)}
    </div>}
    {message && <p role="status" className="mt-3 font-semibold">{message}</p>}
  </section>;
}

export default function EditorAdmin() {
  const { user, loading } = useAuth();
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);
  const query = useQuery({
    queryKey: ["editor-applications", user?.uid],
    enabled: !!user,
    retry: false,
    gcTime: 0,
    refetchInterval: 60000,
    queryFn: async ({ signal }): Promise<{ entries: Entry[]; manager: boolean }> => {
      const token = await user!.getIdToken();
      const response = await fetch("/api/editor-applications", {
        signal, headers: { Authorization: "Bearer " + token },
      });
      if (response.status === 403) throw new Error("forbidden");
      if (!response.ok) throw new Error("unavailable");
      return { entries: await response.json(), manager: response.headers.get("X-Manage-Reviewers") === "true" };
    },
  });
  const entries = query.data?.entries ?? [];
  const [trials, setTrials] = useState(false);
  const shown = entries.filter(entry => (!trials || entry.shortlisted) && [entry.code, entry.label].some(value => value?.toUpperCase().includes(search.trim().toUpperCase())));

  const outCount = shown.filter(entry => entry.noShot).length;

  async function saveReview(code: string, change: Change) {
    if (!user) throw new Error("Sign-in required");
    const token = await user.getIdToken();
    const response = await fetch("/api/editor-applications", {
      method: "PATCH",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ code, ...change }),
    });
    if (response.status !== 409 && !response.ok) throw new Error("Couldn’t save review");
    await query.refetch();
  }

  async function session() {
    setFailed(false);
    try {
      if (user) await signOut(auth);
      else await signInWithPopup(auth, googleProvider);
    } catch {
      setFailed(true);
    }
  }

  return (
    <main className="min-h-screen bg-[#f4f6ef] px-5 py-12 text-emerald-950">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-2 font-semibold">Forevergreen Studio</p>
            <h1 className="text-4xl font-bold">Editor applications</h1>
          </div>
          {!loading && <button className={button} onClick={session}>{user ? "Sign out" : "Sign in with Google"}</button>}
        </header>
        {failed && <p role="alert">Couldn’t update your sign-in. Please try again.</p>}
        {loading ? "Checking access…" : !user ? "Sign in with an approved Google account." :
          query.isError ? <div role="alert">
            {query.error.message === "forbidden" ? "This account doesn’t have editor reviewer access." : "Couldn’t load applications."}
            <button className="ml-3 underline" onClick={() => query.refetch()}>Retry</button>
          </div> : query.isPending ? "Loading applications…" : <>
            <TrackerTools key={user.uid} manager={query.data.manager} refresh={() => { setSearch(""); return query.refetch(); }} />
            <div className="mb-6 flex flex-wrap items-center gap-4">
              <input type="search" aria-label="Search name or code" placeholder="Search name or code"
                className="rounded-xl border p-3" value={search} onChange={event => setSearch(event.target.value)} />
              <label><input type="checkbox" checked={trials} onChange={event => setTrials(event.target.checked)} /> Work trial shortlist ({entries.filter(entry => entry.shortlisted).length})</label>
              <span>{shown.length} of {entries.length}</span>
              <button className="underline" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh</button>
              <button className={button} disabled={!entries.length} onClick={() => download(entries)}>Download all CSV</button>
            </div>
            {!shown.length && <p>{entries.length ? "No matching applications." : "No applications yet."}</p>}
            {shown.map((entry, index) => <Fragment key={entry.code}>
              {entry.noShot && !shown[index - 1]?.noShot &&
                <h2 className="mb-4 mt-10 border-t pt-6 text-2xl font-bold text-red-900">No shot ({outCount})</h2>}
              <article className="mb-4 rounded-2xl bg-white p-6 shadow-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <h2 className="font-bold">{entry.label && entry.label + " · "}<span className="font-mono">{entry.code}</span></h2>
                <time className="text-sm" dateTime={entry.submitted}>{new Date(entry.submitted).toLocaleString()}</time>
              </div>
              <p className="mt-2">Expected hourly wage {entry.hourlyRate == null ? "—" : `${entry.hourlyRate.toFixed(2)} USD/hr`}</p>
              <div className="my-4 flex flex-wrap gap-4">
                {entry.videos.map((url, i) => <a key={url} href={url} target="_blank" rel="noopener noreferrer"
                  className="font-semibold underline underline-offset-4">Video {i + 1} ↗</a>)}
              </div>
              <details>
                <summary className="cursor-pointer">Application note</summary>
                <p className="mt-3 whitespace-pre-wrap break-words">{entry.note}</p>
              </details>
              <EditorScore key={user.uid} entry={entry} save={change => saveReview(entry.code, change)} />
            </article></Fragment>)}
          </>}
      </div>
    </main>
  );
}
