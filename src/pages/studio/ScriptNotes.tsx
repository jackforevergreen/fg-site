import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic } from "lucide-react";
import { appendDictation, buildExport, makeDoc, noteCount, readDocx, readFdx, readRtf, type Kind, type ScriptDoc } from "./scriptLines";

// Scripts and comments are kept in this browser only (localStorage); nothing is sent to the server.
const KEY = "scriptnotes.v1";
type Store = { scripts: Record<string, ScriptDoc>; current: string | null };
const load = (): Store => { try { return JSON.parse(localStorage.getItem(KEY) || "") as Store; } catch { return { scripts: {}, current: null }; } };

const btn = "rounded-lg border border-[#d4d4d8] bg-white px-3 py-1.5 text-sm hover:bg-[#fafafa]";
const primary = "rounded-lg bg-[#175c3d] px-4 py-2 text-sm font-semibold text-white hover:brightness-110";
const indent: Record<Kind, string> = { "": "", scene: "font-bold uppercase", character: "pl-[37%]", parenthetical: "pl-[30%]", dialogue: "pl-[20%] pr-[15%]", transition: "text-right" };

type SR = { continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const SpeechRec = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
  || (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;

export default function ScriptNotes() {
  const [store, setStore] = useState<Store>(load);
  const [current, setCurrent] = useState<number | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const [interim, setInterim] = useState("");
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [toast, setToast] = useState("");
  const [saved, setSaved] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const doc = store.current ? store.scripts[store.current] ?? null : null;

  useEffect(() => {
    setSaved("Saving…");
    const t = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify(store)); setSaved("Saved on this device"); }
      catch (e) { setSaved("Could not save: " + (e as Error).message); }
    }, 300);
    return () => clearTimeout(t);
  }, [store]);

  const toastTimer = useRef<number>();
  const say = useCallback((msg: string, ms = 3500) => {
    setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(""), ms);
  }, []);

  const updateDoc = useCallback((fn: (d: ScriptDoc) => ScriptDoc) => setStore(s => {
    const d = s.current && s.scripts[s.current];
    return d ? { ...s, scripts: { ...s.scripts, [d.id]: { ...fn(d), updated: Date.now() } } } : s;
  }), []);
  const setNote = useCallback((i: number, fn: (prev: string) => string) => updateDoc(d => {
    const notes = { ...d.notes }; const v = fn(notes[i] || "");
    if (v.trim()) notes[i] = v; else delete notes[i];
    return { ...d, notes };
  }), [updateDoc]);

  /* ---------- dictation ----------
     One recognizer stays open while you work. Clicking another line's mic only moves where the words go,
     so the browser isn't asked to start the microphone again for every comment. */
  const rec = useRef<SR | null>(null);
  const target = useRef<number | null>(null);
  const wanted = useRef(false);

  const stopListening = useCallback(() => {
    wanted.current = false; target.current = null; setLive(null); setInterim("");
    try { rec.current?.stop(); } catch { /* already stopped */ }
  }, []);

  const startRecognizer = useCallback(() => {
    if (!SpeechRec) return;
    const r = new SpeechRec();
    r.continuous = true; r.interimResults = true; r.lang = navigator.language || "en-US";
    r.onresult = e => {
      let partial = "";
      for (let k = e.resultIndex; k < e.results.length; k++) {
        const res = e.results[k], t = res[0].transcript;
        const i = target.current;
        if (res.isFinal) { if (i !== null) setNote(i, prev => appendDictation(prev, t)); }
        else partial += t;
      }
      setInterim(partial);
    };
    r.onerror = e => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        wanted.current = false; say("Microphone is blocked. Allow it from the icon in the address bar.", 6000);
      } else if (e.error === "network") { wanted.current = false; say("Dictation needs an internet connection in this browser."); }
    };
    r.onend = () => {
      if (wanted.current && rec.current === r) { try { r.start(); return; } catch { /* fall through */ } }
      if (rec.current === r) { rec.current = null; target.current = null; setLive(null); setInterim(""); }
    };
    rec.current = r;
    try { r.start(); } catch { rec.current = null; }
  }, [say, setNote]);

  const toggleListening = useCallback((i: number) => {
    if (target.current === i) return stopListening();
    setCurrent(i);
    if (!SpeechRec) { say("This browser can’t dictate. Use Chrome, or press fn twice for Mac dictation."); return; }
    target.current = i; setLive(i); setInterim("");
    if (rec.current && wanted.current) return; // already listening: just move to this line
    wanted.current = true;
    navigator.permissions?.query({ name: "microphone" as PermissionName }).then(p => {
      if (p.state === "prompt") say("When the browser asks, choose “Allow while visiting the site” so it only asks once.", 7000);
    }).catch(() => {});
    startRecognizer();
  }, [say, startRecognizer, stopListening]);

  useEffect(() => () => { wanted.current = false; try { rec.current?.stop(); } catch { /* noop */ } }, []);

  /* ---------- scripts ---------- */
  const open = useCallback((d: ScriptDoc) => {
    stopListening(); setCurrent(null);
    setStore(s => ({ scripts: { ...s.scripts, [d.id]: d }, current: d.id }));
    say(`Loaded ${d.lines.filter(l => l.trim()).length} lines`);
  }, [say, stopListening]);

  const importFile = useCallback(async (file: File) => {
    const name = file.name.replace(/\.[^.]+$/, "");
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    try {
      if (ext === "docx") open(makeDoc(name, await readDocx(await file.arrayBuffer())));
      else if (ext === "fdx") { const { lines, kinds } = readFdx(await file.text()); open(makeDoc(name, lines, kinds)); }
      else if (ext === "rtf") open(makeDoc(name, readRtf(await file.text()).split(/\r?\n/)));
      else if (ext === "pdf") say("PDFs can’t be read directly. Copy the text and use “Paste script”.");
      else open(makeDoc(name, (await file.text()).split(/\r?\n/)));
    } catch { say("Couldn’t read that file. Try copying the text and using “Paste script”."); }
  }, [open, say]);

  function finishPaste() {
    const t = pasteText;
    setPasting(false);
    if (t.trim()) open(makeDoc(t.trim().split("\n")[0].slice(0, 60) || "Untitled script", t.split(/\r?\n/)));
  }

  function remove() {
    if (!doc || !confirm(`Delete “${doc.title}” and its comments? This can’t be undone.`)) return;
    stopListening();
    setStore(s => {
      const scripts = { ...s.scripts }; delete scripts[doc.id];
      const next = Object.values(scripts).sort((a, b) => b.updated - a.updated)[0];
      return { scripts, current: next?.id ?? null };
    });
  }

  async function copy() {
    if (!doc) return;
    stopListening();
    const text = buildExport(doc);
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
      document.execCommand("copy"); t.remove();
    }
    say("Copied. Paste it into Claude or your AI of choice.");
  }

  function pdf() {
    if (!doc) return;
    stopListening();
    const prev = document.title; document.title = doc.title + " (comments)";
    setTimeout(() => { window.print(); document.title = prev; }, 50);
  }

  /* ---------- keyboard: ↑/↓ or j/k move, D or space dictates, Esc stops ---------- */
  const rows = doc ? doc.lines.map((l, i) => (l.trim() ? i : -1)).filter(i => i >= 0) : [];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /TEXTAREA|INPUT|SELECT/.test((document.activeElement as HTMLElement)?.tagName || "");
      if (e.key === "Escape") { stopListening(); (document.activeElement as HTMLElement)?.blur(); return; }
      if (typing || !doc || e.metaKey || e.ctrlKey || pasting) return;
      const pos = current === null ? -1 : rows.indexOf(current);
      if (["ArrowDown", "j", "ArrowUp", "k"].includes(e.key)) {
        e.preventDefault();
        const down = e.key === "ArrowDown" || e.key === "j";
        const next = rows[down ? Math.min(rows.length - 1, pos + 1) : Math.max(0, pos - 1)];
        if (next !== undefined) {
          setCurrent(next);
          if (target.current !== null) { target.current = next; setLive(next); } // dictation follows you
          document.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      } else if ((e.key === "d" || e.key === " ") && current !== null) { e.preventDefault(); toggleListening(current); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [doc, current, rows, pasting, stopListening, toggleListening]);

  const scripts = Object.values(store.scripts).sort((a, b) => b.updated - a.updated);
  const count = noteCount(doc);
  let num = 0;

  return <section data-clarity-mask="true" className="script-notes text-[#1d1d1f]"
    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void importFile(f); }}>
    <style>{`@media print {
      @page { margin: 0.75in; }
      #root { display: none !important; }
      .sn-print { display: block !important; font: 12pt/1.5 Arial, Helvetica, sans-serif; color: #000; }
      .sn-print h1 { font-size: 16pt; margin: 0 0 18pt; }
      .sn-print .l { white-space: pre-wrap; overflow-wrap: anywhere; }
      .sn-print .n { white-space: pre-wrap; overflow-wrap: anywhere; color: #d0021b; min-height: 1.5em; margin-bottom: 10pt;
        -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .sn-print .b { height: 1.5em; }
      .sn-print .p { break-inside: avoid; }
    }`}</style>

    <a href="/admin/content" className="text-sm">← Content Studio</a>
    <div className="sticky top-0 z-10 mt-2 flex flex-wrap items-center gap-2 border-b border-[#dce5dc] bg-[#f2f5ee]/95 py-3 backdrop-blur">
      <h1 className="mr-2 text-2xl font-bold text-[#183a29]">Script Notes</h1>
      <select className="max-w-[260px] rounded-lg border border-[#d4d4d8] bg-white px-2 py-1.5 text-sm" disabled={!scripts.length}
        value={doc?.id ?? ""} onChange={e => { stopListening(); setCurrent(null); setStore(s => ({ ...s, current: e.target.value })); }}>
        {!scripts.length && <option value="">No scripts yet</option>}
        {scripts.map(s => { const n = noteCount(s); return <option key={s.id} value={s.id}>{s.title}{n ? ` · ${n} note${n > 1 ? "s" : ""}` : ""}</option>; })}
      </select>
      <button className={btn} onClick={() => { setPasteText(""); setPasting(true); }}>Paste script</button>
      <button className={btn} onClick={() => fileInput.current?.click()}>Open file…</button>
      <span className="flex-1" />
      <span className="text-xs text-[#8a8a8e]">{doc ? saved : ""}</span>
      {doc && <button className={btn} onClick={remove}>Delete</button>}
    </div>
    <input ref={fileInput} type="file" hidden accept=".txt,.md,.fountain,.docx,.fdx,.rtf,text/plain"
      onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />

    <div className="mx-auto mb-32 mt-6 max-w-[820px] rounded-md bg-white px-6 py-10 shadow-[0_1px_3px_rgba(0,0,0,.08),0_8px_30px_rgba(0,0,0,.05)] sm:px-16">
      {!doc ? <div className="py-16 text-center text-[#8a8a8e]">
        <h2 className="mb-1 text-xl font-semibold text-[#1d1d1f]">Paste a script to start</h2>
        <p>Each line gets a mic underneath. Click it, talk, and your note shows up in red.</p>
        <div className="mx-auto mt-6 max-w-md rounded-xl border-2 border-dashed border-[#d4d4d8] p-7">
          <button className={primary} onClick={() => { setPasteText(""); setPasting(true); }}>Paste script</button>{" "}
          <button className={btn} onClick={() => fileInput.current?.click()}>Open file…</button>
          <p className="mt-3 text-xs">or drop a .docx, .txt, .fountain or .fdx file here</p>
        </div>
      </div> : <>
        <input className="mb-7 w-full border-none text-[22px] font-semibold outline-none" value={doc.title}
          onChange={e => { const title = e.target.value; updateDoc(d => ({ ...d, title })); }} aria-label="Script title" />
        {doc.lines.map((text, i) => {
          if (!text.trim()) return <div key={i} className="h-[1.4em]" />;
          num++;
          const isLive = live === i, note = doc.notes[i] || "";
          return <div key={i} data-row={i} className="relative">
            <div className="absolute -left-11 top-1 hidden w-8 select-none text-right text-[11px] text-[#c4c4c8] sm:block">{num}</div>
            <div onClick={() => setCurrent(i)} className={`whitespace-pre-wrap break-words py-0.5 font-[Arial,Helvetica,sans-serif] text-base leading-[1.55] ${indent[doc.kinds[i] || ""]} ${current === i ? "bg-[#fffbe6] shadow-[-10px_0_0_#fffbe6,10px_0_0_#fffbe6]" : ""}`}>{text}</div>
            <div className="group flex min-h-[30px] items-start gap-2 pb-2.5 pt-1">
              <button aria-label={isLive ? "Stop dictating" : "Dictate a comment"} title="Dictate a comment (or press D)"
                onClick={() => toggleListening(i)}
                className={`grid h-[26px] w-[26px] flex-none place-items-center rounded-full border transition ${isLive
                  ? "animate-pulse border-[#d0021b] bg-[#d0021b] text-white"
                  : "border-[#e3e3e6] bg-white text-[#9a9aa0] hover:border-[#f1b3bb] hover:bg-[#fdecee] hover:text-[#d0021b]"}`}>
                <Mic size={13} aria-hidden />
              </button>
              <div className="flex flex-1 flex-col">
                <textarea rows={1} value={note} placeholder="Click the mic or type a comment…" aria-label={`Comment on line ${num}`}
                  onFocus={() => setCurrent(i)}
                  onChange={e => { const v = e.target.value; setNote(i, () => v); }}
                  ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
                  className="min-h-[26px] resize-none overflow-hidden border-none bg-transparent py-0.5 text-[15px] leading-[1.45] text-[#d0021b] outline-none placeholder:text-transparent focus:placeholder:text-[#e3b5bb] group-hover:placeholder:text-[#e3b5bb]" />
                {isLive && interim && <div className="py-0.5 text-[15px] italic text-[#e88d99]">{interim}</div>}
              </div>
            </div>
          </div>;
        })}
      </>}
    </div>

    {doc && <div className="fixed inset-x-0 bottom-0 z-10 flex items-center justify-center gap-3 border-t border-[#e6e6e8] bg-white/95 px-5 py-3 backdrop-blur">
      <span className="mr-2 text-sm text-[#8a8a8e]">{count} comment{count === 1 ? "" : "s"}</span>
      <button className={primary} onClick={() => void copy()}>Copy script + comments</button>
      <button className={btn + " px-4 py-2"} onClick={pdf}>Save as PDF</button>
    </div>}

    {pasting && <div className="fixed inset-0 z-20 grid place-items-center bg-black/30 p-4" onClick={() => setPasting(false)}>
      <div className="w-full max-w-[680px] rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
        <h3 className="mb-2 text-lg font-semibold">Paste your script</h3>
        <textarea autoFocus value={pasteText} onChange={e => setPasteText(e.target.value)}
          placeholder="Paste the script here. Each line becomes its own row with a mic under it."
          className="h-80 w-full rounded-lg border border-[#d4d4d8] p-2.5 font-mono text-sm" />
        <div className="mt-3 flex justify-end gap-2">
          <button className={btn} onClick={() => setPasting(false)}>Cancel</button>
          <button className={primary} onClick={finishPaste}>Load script</button>
        </div>
      </div>
    </div>}

    {toast && <div role="status" className="fixed bottom-20 left-1/2 z-30 -translate-x-1/2 rounded-xl bg-[#1d1d1f] px-4 py-2 text-sm text-white">{toast}</div>}

    {doc && createPortal(<div className="sn-print" style={{ display: "none" }}>
      <h1>{doc.title}</h1>
      {doc.lines.map((l, i) => l.trim()
        ? <div key={i} className="p"><div className="l">{l}</div><div className="n">{(doc.notes[i] || "").trim()}</div></div>
        : <div key={i} className="b" />)}
    </div>, document.body)}
  </section>;
}
