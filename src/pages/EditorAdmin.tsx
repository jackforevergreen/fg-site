import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";

type Entry = { submitted: string; code: string; videos: string[]; note: string; hourlyRate?: number; myScore: number | null; reviewCount: number };

function download(entries: Entry[]) {
  const rows = [
    ["Submitted (UTC)", "Upwork code", "Video 1", "Video 2", "Video 3", "Why Forevergreen?", "Expected hourly wage (USD)"],
    ...entries.map(entry => [entry.submitted, entry.code, ...[0, 1, 2].map(i => entry.videos[i] ?? ""), entry.note, entry.hourlyRate?.toFixed(2) ?? ""]),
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

function EditorScore({ entry, save }: { entry: Entry; save: (score: number) => Promise<void> }) {
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit() {
    setSaving(true);
    setFailed(false);
    try {
      await save(Number(selected));
      setSelected("");
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return <div className="mt-4 flex flex-wrap items-center gap-3">
    <label>Your score out of 10
      <select className="ml-2 rounded border p-2" disabled={saving}
        value={selected || entry.myScore?.toString() || ""} onChange={event => setSelected(event.target.value)}>
        <option value="" disabled>Choose score</option>
        {Array.from({ length: 10 }, (_, index) => index + 1).map(score =>
          <option key={score} value={score}>{score}</option>
        )}
      </select>
    </label>
    <button className={button} disabled={saving || !selected || Number(selected) === entry.myScore}
      onClick={submit}>{saving ? "Saving…" : "Save score"}</button>
    <span>{entry.reviewCount} of 3 reviews</span>
    {failed && <p role="alert">Couldn’t save your score. Please try again.</p>}
  </div>;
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

  const input = "block w-full rounded-lg border p-3";
  return <section className="mb-6">
    <div className="flex flex-wrap gap-3">
      {(manager ? ["add", "team"] : ["add"]).map(id =>
        <button key={id} className={button} disabled={busy} aria-expanded={panel === id}
          onClick={() => { setPanel(panel === id ? "" : id); setMessage(""); }}>
          {id === "add" ? "Add applicant" : "Manage reviewers"}
        </button>)}
    </div>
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
  const shown = entries.filter(entry => entry.code.includes(search.trim().toUpperCase()));

  async function saveScore(code: string, score: number) {
    if (!user) throw new Error("Sign-in required");
    const token = await user.getIdToken();
    const response = await fetch("/api/editor-applications", {
      method: "PATCH",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ code, score }),
    });
    if (!response.ok) throw new Error("Couldn’t save score");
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
              <input type="search" aria-label="Search by Upwork code" placeholder="Search by Upwork code"
                className="rounded-xl border p-3" value={search} onChange={event => setSearch(event.target.value)} />
              <span>{shown.length} of {entries.length}</span>
              <button className="underline" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh</button>
              <button className={button} disabled={!entries.length} onClick={() => download(entries)}>Download all CSV</button>
            </div>
            {!shown.length && <p>{entries.length ? "No matching applications." : "No applications yet."}</p>}
            {shown.map(entry => <article key={entry.code} className="mb-4 rounded-2xl bg-white p-6 shadow-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <h2 className="font-mono font-bold">{entry.code}</h2>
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
              <EditorScore key={user.uid} entry={entry} save={score => saveScore(entry.code, score)} />
            </article>)}
          </>}
      </div>
    </main>
  );
}
