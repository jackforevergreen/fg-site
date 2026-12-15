// Script Notes: pure helpers (parsing, cleanup, export). No DOM state here so it can be tested in Node.

export type Kind = "" | "scene" | "character" | "dialogue" | "parenthetical" | "transition";
export type ScriptDoc = { id: string; title: string; lines: string[]; kinds: Kind[]; notes: Record<number, string>; updated: number };

/** Trim trailing spaces, drop leading/trailing blank lines and collapse runs of blanks. */
export function tidy(lines: string[], kinds?: Kind[]) {
  const out: string[] = [], outK: Kind[] = [];
  lines.forEach((l, i) => {
    const blank = !l.trim();
    if (blank && (!out.length || !out[out.length - 1].trim())) return;
    out.push(l.replace(/\s+$/, ""));
    outK.push(kinds?.[i] ?? "");
  });
  while (out.length && !out[out.length - 1].trim()) { out.pop(); outK.pop(); }
  return { lines: out, kinds: outK };
}

export function makeDoc(title: string, lines: string[], kinds?: Kind[]): ScriptDoc {
  return { id: "s" + Date.now().toString(36), title, ...tidy(lines, kinds), notes: {}, updated: Date.now() };
}

export function noteCount(doc: ScriptDoc | null | undefined) {
  return doc ? Object.values(doc.notes).filter(n => n.trim()).length : 0;
}

/** Text for pasting into an AI: each comment sits directly under its line. */
export function buildExport(doc: ScriptDoc) {
  const parts = [
    "Below is my script with my comments. Each comment is marked [COMMENT: ...] and sits directly under the line it refers to.\n" +
    "Please rewrite the script, working every comment into the lines it's attached to. Keep my voice and everything I didn't comment on. Return only the revised script.",
    "", `=== SCRIPT: ${doc.title} ===`, "",
  ];
  doc.lines.forEach((l, i) => {
    parts.push(l);
    const n = (doc.notes[i] || "").trim();
    if (n) parts.push(`   [COMMENT: ${n.replace(/\s*\n\s*/g, " ")}]`);
  });
  parts.push("", "=== END ===");
  return parts.join("\n");
}

/** Append a finished dictation chunk, capitalising at sentence starts. */
export function appendDictation(current: string, chunk: string) {
  let c = chunk.trim();
  if (!c) return current;
  const cur = current.trimEnd();
  if (!cur || /[.!?]$/.test(cur)) c = c[0].toUpperCase() + c.slice(1);
  return cur ? cur + " " + c : c;
}

export function readRtf(s: string) {
  return s.replace(/\\par[d]?/g, "\n").replace(/\{\\\*[^{}]*\}/g, "").replace(/\\'[0-9a-f]{2}/gi, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "").replace(/[{}]/g, "");
}

export function readFdx(xml: string) {
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  const map: Record<string, Kind> = { "Scene Heading": "scene", Character: "character", Dialogue: "dialogue", Parenthetical: "parenthetical", Transition: "transition" };
  const lines: string[] = [], kinds: Kind[] = [];
  const content = dom.querySelector("Content") || dom;
  for (const p of content.querySelectorAll(":scope > Paragraph")) {
    const type = map[p.getAttribute("Type") || ""] || "";
    const text = [...p.querySelectorAll("Text")].map(t => t.textContent).join("");
    if (type === "scene" || type === "transition" || (type === "" && lines.length)) { lines.push(""); kinds.push(""); }
    lines.push(text); kinds.push(type);
  }
  return { lines, kinds };
}

export async function readDocx(buf: ArrayBuffer) {
  const xml = await unzipEntry(buf, "word/document.xml");
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const lines: string[] = [];
  for (const p of dom.getElementsByTagNameNS(W, "p")) {
    let text = "";
    const walk = (n: Node) => {
      for (const c of n.childNodes) {
        const el = c as Element;
        if (el.namespaceURI === W && el.localName === "t") text += el.textContent;
        else if (el.namespaceURI === W && el.localName === "tab") text += "\t";
        else if (el.namespaceURI === W && (el.localName === "br" || el.localName === "cr")) text += "\n";
        else if (el.namespaceURI === W && el.localName === "p") continue;
        else if (c.childNodes?.length) walk(c);
      }
    };
    walk(p);
    text.split("\n").forEach(t => lines.push(t));
  }
  return lines;
}

async function unzipEntry(buf: ArrayBuffer, wanted: string) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), elen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    if (name === wanted) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = u8.subarray(start, start + csize);
      if (method === 0) return dec.decode(data);
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    p += 46 + nlen + elen + clen;
  }
  throw new Error(wanted + " not found");
}
