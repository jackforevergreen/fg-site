import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { User } from "firebase/auth";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { studioRequest, type Post } from "./api";
import { cropBounds, renderCrop } from "./photoCrop";

const choices = { Original: 0, "1:1": 1, "4:5": 4 / 5, "3:4": 3 / 4, "9:16": 9 / 16 };
type Ratio = keyof typeof choices;
const action = "min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-45";
const secondary = `${action} border border-[#dce5dc]`;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function CropPhoto({ user, post, close, save, restore }: {
  user: User; post: Post; close: () => void; save: (file: File) => Promise<void>; restore: () => Promise<void>;
}) {
  const [source, setSource] = useState<{ url: string; type: string }>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState<Ratio>(post.hasCrop ? "Original" : "4:5");
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 0.5, y: 0.5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; clientX: number; clientY: number; x: number; y: number }>();

  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    studioRequest(user, "image", { id: post.id, version: String(post.version), original: "true" }, undefined, controller.signal)
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSource({ url, type: blob.type });
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [user, post.id, post.version]);

  const aspect = choices[ratio] || (size.width && size.height ? size.width / size.height : 1);
  const bounds = cropBounds(size.width, size.height, aspect, zoom, position.x, position.y);
  const horizontal = size.width - bounds.width > 0.01;
  const vertical = size.height - bounds.height > 0.01;
  const wholePhoto = !horizontal && !vertical;

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!bounds.width || busy || wholePhoto || event.button !== 0) return;
    drag.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, ...position };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const initial = drag.current;
    if (!initial || initial.id !== event.pointerId) return;
    const frame = event.currentTarget.getBoundingClientRect();
    setPosition({
      x: horizontal ? clamp(initial.x - (event.clientX - initial.clientX) * bounds.width / frame.width / (size.width - bounds.width)) : initial.x,
      y: vertical ? clamp(initial.y - (event.clientY - initial.clientY) * bounds.height / frame.height / (size.height - bounds.height)) : initial.y,
    });
  }

  async function submit(restoreOriginal = false) {
    setBusy(true);
    setError("");
    try {
      if (restoreOriginal) await restore();
      else if (image.current && source && bounds.width) await save(await renderCrop(image.current, bounds, source.type));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the crop.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[95dvh] overflow-y-auto text-[#172f23]">
      <DialogTitle>Crop photo</DialogTitle>
      <DialogDescription>Choose a ratio, then drag or use the sliders to frame the photo.</DialogDescription>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Aspect ratio">
        {(Object.keys(choices) as Ratio[]).map(choice => <button key={choice} type="button" aria-pressed={ratio === choice}
          disabled={busy} className={ratio === choice ? `${action} bg-[#175c3d] text-white` : secondary}
          onClick={() => { setRatio(choice); setPosition({ x: 0.5, y: 0.5 }); }}>{choice}</button>)}
      </div>
      <div className="relative mx-auto touch-none overflow-hidden rounded-xl bg-[#e8eee5]"
        style={{ width: `min(100%, ${36 * aspect}vh)`, aspectRatio: aspect }}
        onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={() => { drag.current = undefined; }} onLostPointerCapture={() => { drag.current = undefined; }}>
        {source && <img ref={image} src={source.url} alt="Crop preview" draggable={false}
          onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => setError("Could not load the original photo.")}
          className="pointer-events-none absolute max-w-none select-none"
          style={bounds.width ? {
            width: `${100 * size.width / bounds.width}%`, height: `${100 * size.height / bounds.height}%`,
            left: `${-100 * bounds.x / bounds.width}%`, top: `${-100 * bounds.y / bounds.height}%`,
          } : { opacity: 0 }} />}
        {!size.width && !error && <p className="p-3 text-sm" role="status">Loading original…</p>}
      </div>
      <div className="grid gap-2 text-sm sm:grid-cols-3">
        <label>Zoom<input type="range" className="block w-full accent-[#175c3d]" min={1} max={3} step={0.01} value={zoom}
          disabled={busy || !size.width} onChange={event => setZoom(Number(event.target.value))} /></label>
        <label>Horizontal<input type="range" className="block w-full accent-[#175c3d]" min={0} max={1} step={0.01} value={position.x}
          disabled={busy || !horizontal} onChange={event => setPosition({ ...position, x: Number(event.target.value) })} /></label>
        <label>Vertical<input type="range" className="block w-full accent-[#175c3d]" min={0} max={1} step={0.01} value={position.y}
          disabled={busy || !vertical} onChange={event => setPosition({ ...position, y: Number(event.target.value) })} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-[#8c3829]">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {post.hasCrop && <button type="button" className={secondary} disabled={busy} onClick={() => void submit(true)}>Restore original</button>}
        <button type="button" className={secondary} disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className={`${action} bg-[#175c3d] text-white`} disabled={busy || !size.width || wholePhoto}
          onClick={() => void submit()}>{busy ? "Saving…" : "Save crop"}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
