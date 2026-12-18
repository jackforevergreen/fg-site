import { FormEvent, useState } from "react";
import { ArrowRight, BadgeCheck, Play } from "lucide-react";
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
        body: JSON.stringify({ videos: data.getAll("video"), note: data.get("note"), name: data.get("name"), email: data.get("email") }),
      });
      if (response.status === 400) {
        setError("Check your name, email and note, and enter three different http or https links.");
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
    <main className="min-h-screen bg-white text-[#133e32]">
      <div className="mx-auto max-w-6xl px-5 py-8 md:px-10">
        <a href="/" className="inline-flex items-center gap-2 text-xl font-bold">
          <img src={logo} alt="" className="h-10 w-10" />Forevergreen
        </a>
        <div className="mt-10 grid items-start gap-10 lg:grid-cols-[1.2fr_1fr] lg:gap-16">
          <section>
            <h1 className="text-5xl font-bold tracking-tight md:text-6xl">Apply to be an editor at Forevergreen</h1>
            <ul className="mt-5 list-disc space-y-2 pl-5 text-lg marker:text-emerald-600">
              <li>Create 1–2 YouTube videos per week, each 4–10 minutes long.</li>
              <li>Join a channel with 520K subscribers.</li>
            </ul>
            <p className="mt-4">We provide the script and voiceover. You bring stories about nature, climate and sustainability to life with b-roll, sound design and motion graphics.</p>
            <h2 className="mt-9 text-2xl font-semibold">Watch our work</h2>
            <p className="mb-4 mt-2">These videos set our quality standard. <strong>Only apply if you think you can make better videos than these.</strong></p>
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
          <section className="lg:col-start-1 lg:row-start-2">
            <h2 className="mb-5 text-2xl font-semibold">Our Upwork profile</h2>
            <div className="space-y-4 text-[#50596b]">
              <h3 className="text-2xl font-semibold text-neutral-900">About the client</h3>
              {["Payment method verified", "Phone number verified"].map(label =>
                <p key={label} className="flex items-center gap-2 font-semibold">
                  <BadgeCheck className="fill-green-500 text-white" />{label}
                </p>)}
              <p><span className="tracking-widest text-amber-600">★★★★★</span> <strong>5.0</strong><br />5.00 of 23 reviews</p>
              <p><strong>USA</strong><br />Telford</p>
              <p><strong>26 jobs posted</strong><br />81% hire rate, 1 open job</p>
              <p><strong>$25K total spent</strong><br />46 hires, 7 active</p>
              <p><strong>$6.67/hr avg hourly rate paid</strong><br />3,606 hours</p>
              <p><strong>Media &amp; Entertainment</strong><br />Large company (100–1,000 people)</p>
              <p className="text-sm">Member since Oct 22, 2023</p>
            </div>
          </section>
          <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm md:p-9 lg:col-start-2 lg:row-start-1 lg:row-span-2">
            {code ? <div role="status">
              <h2 className="text-2xl font-bold">Samples received</h2>
              <p className="my-4">Include this code in your Upwork proposal or message so we can find you. If we decide to move forward, we’ll follow up on Upwork.</p>
              <strong className="select-all font-mono text-2xl">{code}</strong>
            </div> : <>
              <h2 className="text-2xl font-bold">Apply</h2>
              <p className="mt-3"><strong>We judge applications solely on these three videos.</strong> Make sure each link opens without a sign-in.</p>
              <form onSubmit={submit} className="mt-6 space-y-4">
                {[1, 2, 3].map(n => <label key={n} className="block font-semibold">Video {n}
                  <input className={field} name="video" type="url" maxLength={2048} required placeholder="https://" />
                </label>)}
                <label className="block font-semibold">Why do you want to be an editor at Forevergreen?
                  <textarea className={field} name="note" required maxLength={1000} rows={3} placeholder="A sentence or two is plenty." />
                </label>
                <label className="block font-semibold">Name
                  <input className={field} name="name" autoComplete="name" required maxLength={120} />
                </label>
                <label className="block font-semibold">Email
                  <input className={field} name="email" type="email" autoComplete="email" required maxLength={254} />
                </label>
                {error && <p role="alert" className="text-red-800">{error}</p>}
                <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-900 p-4 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
                  {busy ? "Submitting…" : "Submit samples"} <ArrowRight size={18} />
                </button>
                <p className="text-sm">You’ll get a code to share on Upwork. If we decide to move forward, we’ll follow up on Upwork about a paid test.</p>
              </form>
            </>}
          </section>
        </div>
      </div>
    </main>
  );
}
