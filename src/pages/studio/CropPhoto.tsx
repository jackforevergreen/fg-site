import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { User } from "firebase/auth";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { studioRequest, type Post } from "./api";
import { cropBounds, drawPhotoText, renderCrop, type PhotoRectangle } from "./photoCrop";

const choices = { Original: 0, Custom: 0, "1:1": 1, "4:5": 4 / 5, "3:4": 3 / 4, "9:16": 9 / 16 };
type Ratio = keyof typeof choices;
const action = "min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-45";
const secondary = `${action} border border-[#dce5dc]`;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function CropPhoto({ user, post, slide, close, save, restore }: {
  user: User; post: Post; slide?: number; close: () => void; save: (file: File) => Promise<void>; restore: () => Promise<void>;
}) {
  const [addingText, setAddingText] = useState(false);
  const [text, setText] = useState({ value: "", size: 0.055, y: 0.92, color: "#171717" });
  const textPreview = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<{ url: string; type: string }>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState<Ratio>("Original");
  const [custom, setCustom] = useState<PhotoRectangle>();
  const [covers, setCovers] = useState<PhotoRectangle[]>([]);
  const [coverMode, setCoverMode] = useState(false);
  const [selection, setSelection] = useState<PhotoRectangle>();
  const draw = useRef<{ id: number; x: number; y: number }>();
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 0.5, y: 0.5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; clientX: number; clientY: number; x: number; y: number }>();

  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    studioRequest(user, "image", { id: post.id, version: String(post.version), ...(slide !== undefined && { slide: String(slide) }) }, undefined, controller.signal)
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSource({ url, type: blob.type });
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [user, post.id, post.version, slide]);

  const aspect = choices[ratio] || (size.width && size.height ? size.width / size.height : 1);
  const freeform = ratio === "Custom";
  const frameBounds = cropBounds(size.width, size.height, aspect, freeform ? 1 : zoom, position.x, position.y);
  const bounds = freeform && custom ? custom : frameBounds;
  const cropOutline = freeform ? (coverMode ? custom : selection ?? custom) : undefined;
  const horizontal = size.width - bounds.width > 0.01;
  const vertical = size.height - bounds.height > 0.01;
  const wholePhoto = !horizontal && !vertical;

  useEffect(() => {
    const canvas = textPreview.current;
    if (!canvas || !bounds.width || !frameBounds.height) return;
    const scale = 768 / Math.max(frameBounds.width, frameBounds.height);
    canvas.width = Math.max(1, Math.round(frameBounds.width * scale));
    canvas.height = Math.max(1, Math.round(frameBounds.height * scale));
    const context = canvas.getContext("2d");
    if (context) drawPhotoText(context, {
      x: (bounds.x - frameBounds.x) * scale,
      y: (bounds.y - frameBounds.y) * scale,
      width: bounds.width * scale,
      height: bounds.height * scale,
    }, text);
  }, [bounds.x, bounds.y, bounds.width, bounds.height, frameBounds.x, frameBounds.y, frameBounds.width, frameBounds.height, text]);

  function point(event: PointerEvent<HTMLDivElement>) {
    const frame = event.currentTarget.getBoundingClientRect();
    return {
      x: frameBounds.x + clamp((event.clientX - frame.left) / frame.width) * frameBounds.width,
      y: frameBounds.y + clamp((event.clientY - frame.top) / frame.height) * frameBounds.height,
    };
  }

  function rectangle(event: PointerEvent<HTMLDivElement>, start: { x: number; y: number }) {
    const end = point(event);
    return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) };
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!bounds.width || busy || event.button !== 0 || draw.current || drag.current) return;
    if (coverMode || freeform) {
      draw.current = { id: event.pointerId, ...point(event) };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (wholePhoto) return;
    drag.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, ...position };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (draw.current?.id === event.pointerId) {
      setSelection(rectangle(event, draw.current));
      return;
    }
    const initial = drag.current;
    if (!initial || initial.id !== event.pointerId) return;
    const frame = event.currentTarget.getBoundingClientRect();
    setPosition({
      x: horizontal ? clamp(initial.x - (event.clientX - initial.clientX) * bounds.width / frame.width / (size.width - bounds.width)) : initial.x,
      y: vertical ? clamp(initial.y - (event.clientY - initial.clientY) * bounds.height / frame.height / (size.height - bounds.height)) : initial.y,
    });
  }

  function endDrag(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    if (draw.current?.id === event.pointerId) {
      const area = rectangle(event, draw.current);
      if (commit && area.width >= 1 && area.height >= 1) {
        if (coverMode) setCovers(previous => [...previous, area]);
        else setCustom(area);
      }
      draw.current = undefined;
      setSelection(undefined);
    }
    if (drag.current?.id === event.pointerId) drag.current = undefined;
  }

  function overlay(area: PhotoRectangle) {
    return {
      left: `${100 * (area.x - frameBounds.x) / frameBounds.width}%`,
      top: `${100 * (area.y - frameBounds.y) / frameBounds.height}%`,
      width: `${100 * area.width / frameBounds.width}%`,
      height: `${100 * area.height / frameBounds.height}%`,
    };
  }

  async function submit(restoreOriginal = false) {
    setBusy(true);
    setError("");
    try {
      if (restoreOriginal) await restore();
      else if (image.current && source && bounds.width) await save(await renderCrop(image.current, bounds, source.type, covers, text));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the photo edits.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[95dvh] overflow-y-auto text-[#172f23]">
      <DialogTitle>Edit photo</DialogTitle>
      <DialogDescription>Crop the photo, cover an area in white, or add text.</DialogDescription>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Aspect ratio">
        {(Object.keys(choices) as Ratio[]).map(choice => <button key={choice} type="button" aria-pressed={ratio === choice}
          disabled={busy} className={ratio === choice ? `${action} bg-[#175c3d] text-white` : secondary}
          onClick={() => { setRatio(choice); setCoverMode(false); setZoom(1); setPosition({ x: 0.5, y: 0.5 }); }}>{choice}</button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={coverMode ? `${action} bg-[#175c3d] text-white` : secondary}
          aria-pressed={coverMode} disabled={busy || !size.width} onClick={() => setCoverMode(value => !value)}>White cover</button>
        <button type="button" className={secondary} disabled={busy || !covers.length}
          onClick={() => setCovers(previous => previous.slice(0, -1))}>Undo cover</button>
        <button type="button" className={secondary} aria-expanded={addingText} disabled={busy || !size.width}
          onClick={() => setAddingText(value => !value)}>{addingText ? "Hide text controls" : "Add text"}</button>
        {freeform && custom && <button type="button" className={secondary} disabled={busy}
          onClick={() => setCustom(undefined)}>Clear crop</button>}
      </div>
      <div className="relative mx-auto touch-none overflow-hidden rounded-xl bg-[#e8eee5]"
        style={{ width: `min(100%, ${36 * aspect}vh)`, aspectRatio: aspect }}
        onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={event => endDrag(event, true)} onPointerCancel={event => endDrag(event, false)}
        onLostPointerCapture={event => endDrag(event, false)}>
        {source && <img ref={image} src={source.url} alt="Photo edit preview" draggable={false}
          onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => setError("Could not load the photo.")}
          className="pointer-events-none absolute max-w-none select-none"
          style={frameBounds.width ? {
            width: `${100 * size.width / frameBounds.width}%`, height: `${100 * size.height / frameBounds.height}%`,
            left: `${-100 * frameBounds.x / frameBounds.width}%`, top: `${-100 * frameBounds.y / frameBounds.height}%`,
          } : { opacity: 0 }} />}
        {covers.map((cover, index) => <div key={index} aria-hidden className="pointer-events-none absolute bg-white" style={overlay(cover)} />)}
        <canvas ref={textPreview} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
        {cropOutline && <div aria-hidden
          className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_100vmax_rgba(0,0,0,0.45)]"
          style={overlay(cropOutline)} />}
        {coverMode && selection && <div aria-hidden className="pointer-events-none absolute border border-[#175c3d] bg-white" style={overlay(selection)} />}
        {!size.width && !error && <p className="p-3 text-sm" role="status">Loading photo…</p>}
      </div>
      {freeform && size.width > 0 && <p className="text-sm">{custom ? `${Math.round(custom.width)} × ${Math.round(custom.height)} px` : "Drag on the photo to frame your crop."}</p>}
      {!freeform && <div className="grid gap-2 text-sm sm:grid-cols-3">
        <label>Zoom<input type="range" className="block w-full accent-[#175c3d]" min={1} max={3} step={0.01} value={zoom}
          disabled={busy || !size.width} onChange={event => setZoom(Number(event.target.value))} /></label>
        <label>Horizontal<input type="range" className="block w-full accent-[#175c3d]" min={0} max={1} step={0.01} value={position.x}
          disabled={busy || !horizontal} onChange={event => setPosition({ ...position, x: Number(event.target.value) })} /></label>
        <label>Vertical<input type="range" className="block w-full accent-[#175c3d]" min={0} max={1} step={0.01} value={position.y}
          disabled={busy || !vertical} onChange={event => setPosition({ ...position, y: Number(event.target.value) })} /></label>
      </div>}
      {addingText && <fieldset className="grid gap-3 text-sm" disabled={busy}>
        <label>Text on photo
          <textarea className="mt-1 block w-full rounded-lg border border-[#dce5dc] p-2 text-base"
            rows={2} maxLength={240} value={text.value} onChange={event => setText({ ...text, value: event.target.value })} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>Text size<input type="range" className="block w-full accent-[#175c3d]" min={0.025} max={0.12}
            step={0.005} value={text.size} onChange={event => setText({ ...text, size: Number(event.target.value) })} /></label>
          <label>Text position<input type="range" className="block w-full accent-[#175c3d]" min={0} max={1}
            step={0.01} value={text.y} onChange={event => setText({ ...text, y: Number(event.target.value) })} /></label>
          <label>Text color<select className="mt-1 block min-h-11 w-full rounded-lg border border-[#dce5dc] px-2"
            value={text.color} onChange={event => setText({ ...text, color: event.target.value })}>
            <option value="#171717">Black</option><option value="#ffffff">White</option>
          </select></label>
        </div>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-[#8c3829]">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {post.hasCrop && <button type="button" className={secondary} disabled={busy} onClick={() => void submit(true)}>Restore original</button>}
        <button type="button" className={secondary} disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className={`${action} bg-[#175c3d] text-white`} disabled={busy || !size.width || (wholePhoto && !covers.length && !text.value.trim())}
          onClick={() => void submit()}>{busy ? "Saving…" : "Save edits"}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
