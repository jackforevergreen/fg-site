import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { getStudio, studioRequest } from "./api";

type Clip = {start:number; end:number; kind:string; visual:string; narration:string; motion:string; framing:string; preview?:string};
type Cue = {start:number; end:number; text:string};
type Note = {at:number; target:string; text:string};
type Summary = {id:string; title:string; state:string; progress:string; version:number; updated:number};
type Project = Summary & {parts:number; ext:string; notes:Note[]; board?:{duration:number; shots:Clip[]; captions:Cue[]}};
const action = "rounded-xl bg-[#175c3d] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50";
const field = "min-w-0 rounded-xl border border-[#d1ded6] bg-white p-3 text-base text-[#183a29]";
const panel = "rounded-2xl border border-[#dce5dc] bg-white p-4 sm:p-6";
const time = (s:number) => {
  const ticks=Math.round(s*100);
  return Math.floor(ticks/6000)+":"+((ticks%6000)/100).toFixed(2).padStart(5,"0");
};
const message = (e:unknown) => e instanceof Error ? e.message : "Request failed. Try again.";
const encode = (b:Blob) => new Promise<string>((resolve,reject)=>{
  const r=new FileReader();
  r.onload=()=>resolve(String(r.result).split(",")[1]);
  r.onerror=()=>reject(new Error("Unable to read recording."));
  r.readAsDataURL(b);
});

export function StoryboardStudio({user}:{user:User}) {
  const [list,setList]=useState<Summary[]>([]);
  const [id,setId]=useState("");
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [link,setLink]=useState("");
  const [title,setTitle]=useState("");
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if(!id) getStudio<Summary[]>(user,"board-list").then(setList).catch(e=>setError(message(e)));
  },[user,id,refresh]);
  async function start(){
    setError("");
    try {
      const id=crypto.randomUUID();
      let parts=0;
      if(file) {
        if(file.size>24*1024*1024 || !file.size || !/\.(mp3|m4a|wav)$/i.test(file.name)) throw new Error("Choose a WAV, MP3 or M4A up to 24 MiB.");
        const size=3*1024*1024;
        parts=Math.ceil(file.size/size);
        for(let i=0;i<parts;i++){
          setStatus("Uploading "+(i+1)+" / "+parts);
          await studioRequest(user,"board-part",{},{id,i,data:await encode(file.slice(i*size,(i+1)*size))});
        }
      }
      setStatus("Starting…");
      await studioRequest(user,"board-start",{},{id,title:title.trim()||file?.name||"New recording",
        ...(file?{filename:file.name,parts}:{link:link.trim()})});
      setTitle(""); setFile(null); setLink(""); setId(id);
    } catch(e){setError(message(e));} finally {setStatus("");}
  }
  if(id) return <Review key={id} user={user} id={id} back={()=>setId("")}/>;
  return <div className="space-y-5 text-[#183a29]">
    <section className={panel}>
      <h2 className="text-2xl font-bold">Start with a voiceover</h2>
      <p className="my-2 text-sm text-[#52695c]">Add the final recording. The Mac mini prepares one storyboard for your review.</p>
      <div className="mt-5 grid gap-3">
        <input className={field} placeholder="Project title (optional)" aria-label="Project title" value={title} onChange={e=>setTitle(e.target.value)}/>
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <input className={field+" flex-1"} type="file" aria-label="Voiceover" accept=".wav,.mp3,.m4a" disabled={!!link||!!status} onChange={e=>setFile(e.target.files?.[0]||null)}/>
          <span className="text-sm">or</span>
          <input className={field+" flex-1"} type="url" placeholder="Paste a Google Drive file link" aria-label="Google Drive file link" disabled={!!file||!!status} value={link} onChange={e=>setLink(e.target.value)}/>
        </div>
        <p className="text-xs text-[#52695c]">MP3, WAV or M4A · 24 MiB max · Drive files must be in the approved Voiceovers folder. A private copy is stored in Studio.</p>
        <button className={action+" justify-self-start"} onClick={start} disabled={!!status||(!file&&!link.trim())}>{status||"Create storyboard"}</button>
      </div>
    </section>
    {error&&<p role="alert">{error}</p>}
    <div className="flex justify-between"><h3 className="font-bold">Recent storyboards</h3><button onClick={()=>setRefresh(v=>v+1)}>Refresh</button></div>
    {list.map(p=><button key={p.id} className={panel+" flex w-full flex-wrap justify-between gap-2 text-left"} onClick={()=>setId(p.id)}>
      <strong>{p.title}</strong><span className="text-sm">{p.progress} · {new Date(p.updated).toLocaleDateString()}</span></button>)}
  </div>;
}

export function Review({user,id,back}:{user:User;id:string;back:()=>void}){
  const [p,setProject]=useState<Project>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [src,setSrc]=useState("");
  const [clock,setClock]=useState(0);
  const audio=useRef<HTMLAudioElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const [target,setTarget]=useState({at:0,target:"Whole storyboard"});
  const [text,setText]=useState("");
  const [notes,setNotes]=useState<Note[]>([]);
  const board=p?.board;
  const editable=p?.state==="review";
  const notesArea=useRef<HTMLDivElement>(null);
  const key=id+"-"+p?.version;
  useEffect(()=>{
    let live=true, timer:number;
    async function read(){
      try {
        const next=await getStudio<Project>(user,"board-read",{id});
        if(!live)return;
        if(p && p.version!==next.version){setNotes([]);setText("");setTarget({at:0,target:"Whole storyboard"});}
        setProject(next); setError("");
        if(["queued","running"].includes(next.state)) timer=window.setTimeout(read,8000);
      } catch(e){if(live)setError(message(e));}
    }
    void read();
    return ()=>{live=false; window.clearTimeout(timer);};
  },[user,id,refresh]);
  useEffect(()=>{
    if(!board)return;
    let live=true,url="";
    async function load(){
      const blobs:Blob[]=[];
      for(let i=0;i<p!.parts && live;i++){
        const response=await studioRequest(user,"board-read",{id,part:String(i)});
        blobs.push(await response.blob());
      }
      if(live){
        url=URL.createObjectURL(new Blob(blobs,{type:p!.ext==="mp3"?"audio/mpeg":p!.ext==="wav"?"audio/wav":"audio/mp4"}));
        setSrc(url);
      }
    }
    load().catch(e=>{if(live)setError(message(e));});
    return ()=>{live=false;if(url)URL.revokeObjectURL(url);};
  },[user,id,!!board]);
  const seek=(at:number)=>{
    if(audio.current&&src){
      audio.current.currentTime=at;
      audio.current.play().catch(e=>setError(message(e)));
    }
  };
  function comment(at:number,label:string) {
    if(text.trim())setNotes(prev=>[...prev,{...target,text:text.trim()}]);
    setTarget({at,target:label}); setText("");
    audio.current?.pause();
    input.current?.focus();
  }
  async function submit(operation:string){
    setBusy(true);setError("");
    try {
      if(operation==="retry")await studioRequest(user,"board-retry",{},{id});
      else await studioRequest(user,"board-review",{},{id,version:p!.version,operation,
        notes:text.trim()?[...notes,{...target,text:text.trim()}]:notes});
      setNotes([]); setText(""); setProject(undefined); setRefresh(v=>v+1);
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  const pending=notes.length+Number(!!text.trim());
  useEffect(()=>{
    if(!pending)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[pending]);
  return <div key={key} className="space-y-4 text-[#183a29]">
    <button className="text-sm font-semibold" onClick={()=>{if(!pending||window.confirm("Discard unsent notes?"))back();}}>← Storyboards</button>
    {error&&<p role="alert" className="text-red-800">{error} <button className="underline" onClick={()=>setRefresh(v=>v+1)}>Reload</button></p>}
    <h2 className="text-2xl font-bold">{p?.title||"Loading storyboard…"}</h2>
    <p role="status">{p?.progress}</p>
    {p&&<details className="text-xs text-slate-600"><summary>Project ID for the Mac editor</summary><code className="break-all">{id}</code></details>}
    {p?.state==="changes"&&<button className="underline" onClick={()=>setRefresh(v=>v+1)}>Check for a revision</button>}
    {(p?.state==="failed"||(p?.state==="running"&&Date.now()-p.updated>900000))&&<button className={action} disabled={busy} onClick={()=>submit("retry")}>Retry preparation</button>}
    {board&&<>
      <div className="sticky top-0 z-10 rounded-xl border bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-sm">v{p.version} · {board.shots.length} shots · {board.captions.length} captions</strong>
          <audio ref={audio} aria-label="Original voiceover" className="h-10 max-w-full" controls src={src||undefined} onTimeUpdate={e=>setClock(e.currentTarget.currentTime)}/>
          {editable&&<button className="text-sm font-bold" onClick={()=>comment(clock,"Playback")}>Comment at {time(clock)}</button>}
        </div>
        <p className="mt-1 text-xs">Play from any line. Scroll to review at your own pace. Visual descriptions are requests. Only image previews show actual footage.</p>
      </div>
      {board.shots.map((s,i)=><article key={s.start} className={panel+(clock>=s.start&&clock<s.end?" ring-2 ring-[#23764e]":"")}>
        <div className="mb-3 flex flex-wrap justify-between gap-2">
          <button className="font-semibold" disabled={!src} onClick={()=>seek(s.start)}>▶ Shot {String(i+1).padStart(2,"0")} · {time(s.start)} – {time(s.end)}</button>
          {editable&&<button className="text-sm font-semibold underline" onClick={()=>comment(s.start,"Shot "+(i+1))}>Comment on shot</button>}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            {s.preview&&<img className="mb-3 max-h-72 rounded-lg" loading="lazy" alt={"Shot "+(i+1)} src={"data:image/jpeg;base64,"+s.preview}/>}
            <span className="text-xs font-bold uppercase tracking-wider text-[#397356]">{s.kind} · {s.preview?"Preview":"Planned"}</span>
            <h3 className="my-2 text-lg font-semibold">{s.visual}</h3>
            <p className="text-sm text-[#52695c]">{s.framing} · {s.motion}</p>
            <p className="mt-3 text-sm italic">{s.narration}</p>
          </div>
          <div>{board.captions.map((c,n)=>c.start>=s.start&&c.start<s.end?<div key={c.start} className={"flex items-center border-b "+(clock>=c.start&&clock<c.end?"bg-amber-100":"")}>
            <button disabled={!src} onClick={()=>seek(c.start)} className="flex flex-1 items-center gap-3 py-2 text-left text-sm font-bold"><span className="font-mono text-xs font-normal">{time(c.start)}</span>{c.text}</button>
            {editable&&<button className="px-3 py-2 text-sm" aria-label={"Comment on "+c.text} onClick={()=>comment(c.start,"Caption "+(n+1))}>+ Note</button>}
          </div>:null)}</div>
        </div>
      </article>)}
      <div ref={notesArea} className="space-y-2">{(editable?notes:p.notes).map((note,i)=><p className={panel} key={i}><strong>{note.target} · {time(note.at)}</strong> {note.text} {editable&&<button className="underline" onClick={()=>setNotes(notes.filter((_,j)=>i!==j))}>Remove</button>}</p>)}</div>
      {editable&&<section className="sticky bottom-0 z-10 space-y-2 rounded-2xl border bg-[#f2f7f3] p-3 shadow-lg">
        <label className="block text-xs font-semibold" htmlFor="story-note">{target.target} · {time(target.at)} · Type or use device dictation</label>
        <textarea id="story-note" ref={input} className={field+" w-full"} rows={2} maxLength={2000} value={text} placeholder="What should change?" onChange={e=>setText(e.target.value)}/>
        <div className="flex flex-wrap items-center gap-2">
          <button className="p-2 text-sm font-semibold" disabled={!text.trim()} onClick={()=>comment(0,"Whole storyboard")}>Add note</button>
          {!!notes.length&&<button className="text-sm underline" onClick={()=>notesArea.current?.scrollIntoView({block:"center"})}>Review notes</button>}
          <button className={action+" ml-auto"} disabled={busy||!pending} onClick={()=>submit("changes")}>Send changes ({pending})</button>
          <button className={action} disabled={busy||!!pending} onClick={()=>submit("approve")}>Approve storyboard</button>
        </div>
      </section>}
    </>}
  </div>;
}
