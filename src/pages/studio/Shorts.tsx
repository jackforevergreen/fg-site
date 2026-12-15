import { useEffect, useRef, useState } from "react";

import { estimate, fromEngine, type Board } from "./shortsBoard";
const stamp = (s: number) => Math.floor(s / 60) + ":" + (s % 60).toFixed(2).padStart(5, "0");
const button = "rounded-xl bg-[#175c3d] px-4 py-3 font-semibold text-white disabled:opacity-40";

export default function Shorts() {
  const [script,setScript] = useState("");
  const [file,setFile] = useState<File>();
  const [src,setSrc] = useState("");
  const [duration,setDuration] = useState(0);
  const [board,setBoard] = useState<Board>();
  const [error,setError] = useState("");
  const [clock,setClock] = useState(0);
  const [notes,setNotes] = useState<Record<string,string>>({});
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  },[file]);
  function seek(at:number) {
    if (player.current) {
      player.current.currentTime = at;
      player.current.play().catch(()=>setError("Playback failed. Try an H.264 MP4 or MP3."));
    }
    setClock(at);
  }
  async function load(files:File[]) {
    try {
      const data = await Promise.all(files.map(async f => JSON.parse(await f.text())));
      if (data.length !== 2) throw Error("Select both engine files together.");
      setBoard(fromEngine(data.find(x=>x.shots),data.find(x=>x.captions)));
      setError("");
    } catch { setError("Select a matching plan.json and captions.json from one Phase 3 job."); }
  }
  const feedback = Object.entries(notes).filter(([,v])=>v.trim()).map(([key,text])=>{
    const [target,at] = key.split("@");
    return {target,at:Number(at),text};
  });
  function save(operation:string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify({version:1,operation,media:file?.name,
      estimated:!board?.audio_sha256,board,notes:feedback},null,2)],{type:"application/json"}));
    link.download = "shorts-"+operation+".json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  }
  function note(target:string,at:number) {
    const key = target+"@"+at;
    return <details className="text-sm"><summary className="cursor-pointer text-[#175c3d]">{notes[key]?"Edit note":"+ Note"}</summary>
      <textarea aria-label={target+" note"} placeholder="Type or use device dictation" className="w-full rounded-lg border p-2"
        value={notes[key]||""} onChange={e=>setNotes({...notes,[key]:e.target.value})}/></details>;
  }
  return <section data-clarity-mask="true" className="mx-auto max-w-3xl space-y-5 text-[#183a29]">
    <a href="/admin/content" className="text-sm">← Content Studio</a>
    <h1 className="text-3xl font-bold">Shorts studio</h1>
    <p>Local review · Files stay on this device. Download your notes before leaving. Nothing is sent to the editor or published.</p>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {!board && <div className="space-y-5 rounded-2xl bg-white p-6">
      <label className="block font-bold">Optional edited video or voiceover
        <input className="mt-2 block w-full font-normal" type="file" accept="video/*,audio/*" onChange={e=>{
          setFile(e.target.files?.[0]);setDuration(0);setSrc("");setError("");setClock(0);
        }}/></label>
      <label className="block font-bold">Narration script
        <textarea className="mt-2 block w-full rounded-xl border p-4 font-normal" rows={7} maxLength={12000}
          value={script} onChange={e=>setScript(e.target.value)} placeholder="Paste the spoken lines in order…"/></label>
      <p className="text-sm">Use one continuous cut. The preview spreads words evenly across the file or estimates 156 words per minute. It cannot match raw clips or transcribe speech.</p>
      <button className={button} disabled={!script.trim() || (!!file && !duration)}
        onClick={()=>{setBoard(estimate(script,duration));setError("");}}>Preview script</button>
      <details><summary className="cursor-pointer font-semibold">Use a Mac engine storyboard instead</summary>
        <p>Select plan.json and captions.json together. This replaces the script estimate. Use the matching recording or a cut with identical timing.</p>
        <input type="file" multiple accept=".json" disabled={!!file && !duration} onChange={e=>{void load(Array.from(e.target.files||[]));e.target.value="";}}/>
      </details>
    </div>}
    {src && <div className="sticky top-0 z-10 rounded-xl bg-white p-2 shadow">
      <video ref={player} src={src} controls playsInline className={"w-full "+(file?.type.startsWith("audio")?"h-14":"max-h-[32vh]")}
        onLoadedMetadata={e=>{const d=e.currentTarget.duration;if(Number.isFinite(d)&&d>0)setDuration(d);else setError("Invalid duration. Choose another file.");}}
        onTimeUpdate={e=>setClock(e.currentTarget.currentTime)} onError={()=>{setDuration(0);setError("Unsupported media. Try H.264 MP4 or MP3.");}}/>
      {board && <p className="text-center font-bold">{board.captions.find(c=>clock>=c.a&&clock<c.e)?.t}</p>}
    </div>}
    {board && <>
      <button className="underline" onClick={()=>{if(!feedback.length||confirm("Discard current notes?")){setBoard(undefined);setNotes({});player.current?.pause();}}}>Change inputs</button>
      <h2 className="font-bold">{board.audio_sha256?"Engine plan · check media alignment":"Estimated timing · script only"} · {board.shots.length} sections · {board.captions.length} captions</h2>
      {src && Math.abs(duration-board.duration)>0.2 && <p role="alert">Media length differs from the plan. Check the selected file.</p>}
      {board.shots.map((s,i)=><article key={s.start} className={"space-y-3 rounded-xl bg-white p-5 "+(src&&clock>=s.start&&clock<s.end?"ring-2 ring-green-700":"")}>
        <button disabled={!src} className="font-bold" onClick={()=>seek(s.start)}>{src?"▶ ":""}{i+1} · {stamp(s.start)} – {stamp(s.end)}</button>
        <p>{s.narration}</p>{s.ideal_visual && <p className="font-semibold">{s.ideal_visual}</p>}
        {note("Shot "+(i+1),s.start)}
        {board.captions.filter(c=>c.a>=s.start&&c.a<s.end).map(c=><div key={c.a} className="flex justify-between gap-3 border-t py-2">
          <button disabled={!src} onClick={()=>seek(c.a)} className="text-left"><span className="mr-4 font-mono text-xs">{stamp(c.a)}</span>{c.t}</button>
          {note("Caption",c.a)}
        </div>)}
      </article>)}
      <div className="flex flex-wrap gap-3 pb-10">
        <button className={button} onClick={()=>save("approve")}>Download approval</button>
        <button className={button} disabled={!feedback.length} onClick={()=>save("changes")}>Download changes ({feedback.length})</button>
      </div>
    </>}
  </section>;
}
