import { FormEvent, useState } from "react";
import { ArrowRight, Play } from "lucide-react";
import logo from "@/assets/logo.png";

const examples = ["tm0dJsj9Q8M", "mLUYRsG0e0I", "7deix_AwQcQ", "z4MCf677mI0"];
const field = "mt-2 w-full rounded-xl border border-stone-300 p-3 font-normal focus:outline-emerald-700";

export default function Editors() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/editor-applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videos: data.getAll("video"), note: data.get("note") }),
      });
      if (response.status === 400) {
        setError("Enter three different http or https links and a short note.");
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!result.code) throw new Error();
      setCode(result.code);
    } catch {
      setError("We couldn’t confirm your submission. Try again or send your samples through Upwork.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f4f6ef] text-[#133e32]">
      <div className="mx-auto max-w-6xl px-5 py-8 md:px-10">
        <a href="/" className="inline-flex items-center gap-2 text-xl font-bold">
          <img src={logo} alt="" className="h-10 w-10" />Forevergreen
        </a>
        <div className="mt-10 grid items-start gap-10 lg:grid-cols-[1.2fr_1fr] lg:gap-16">
          <section>
            <h1 className="text-5xl font-bold tracking-tight md:text-6xl">Edit for Forevergreen</h1>
            <p className="mt-5 text-lg">Help 520,000 subscribers understand nature, climate and sustainability. Turn our scripts and voiceovers into 1–2 YouTube videos a week, each 4–10 minutes long.</p>
            <p className="mt-4 text-sm font-semibold">★ 5.0 on Upwork · 23 reviews · $25K spent</p>
            <h2 className="mt-9 text-2xl font-semibold">Watch our work</h2>
            <p className="mb-4 mt-2">Only apply if your pacing, b-roll, sound design and motion graphics match or exceed these examples.</p>
            <div className="grid grid-cols-2 gap-3">
              {examples.map((id, i) => (
                <a key={id} href={`https://youtu.be/${id}`} target="_blank" rel="noopener noreferrer"
                  aria-label={`Watch example ${i + 1} on YouTube`}
                  className="group relative grid aspect-video place-items-center overflow-hidden rounded-xl bg-emerald-950">
                  <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" className="absolute h-full w-full object-cover" />
                  <Play className="relative h-10 w-10 rounded-full bg-black/70 fill-white p-3 text-white group-hover:bg-emerald-700" />
                </a>
              ))}
            </div>
          </section>
          <section className="rounded-3xl bg-white p-6 shadow-sm md:p-9">
            {code ? <div role="status">
              <h2 className="text-2xl font-bold">Samples received</h2>
              <p className="my-4">Include this code in your Upwork proposal or message so we can find you.</p>
              <strong className="select-all font-mono text-2xl">{code}</strong>
            </div> : <>
              <h2 className="text-2xl font-bold">Apply with your best work</h2>
              <p className="mt-3"><strong>We judge applications solely on these three videos.</strong> Make sure each link opens without a sign-in.</p>
              <form onSubmit={submit} className="mt-6 space-y-4">
                {[1, 2, 3].map(n => <label key={n} className="block font-semibold">Video {n}
                  <input className={field} name="video" type="url" maxLength={2048} required placeholder="https://" />
                </label>)}
                <label className="block font-semibold">Why do you want to edit for Forevergreen?
                  <textarea className={field} name="note" required maxLength={1000} rows={3} placeholder="A sentence or two is plenty." />
                </label>
                {error && <p role="alert" className="text-red-800">{error}</p>}
                <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-900 p-4 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
                  {busy ? "Submitting…" : "Submit samples"} <ArrowRight size={18} />
                </button>
                <p className="text-sm">You’ll get a code to share on Upwork. Shortlisted editors will be invited to a paid test.</p>
              </form>
            </>}
          </section>
        </div>
      </div>
    </main>
  );
}
