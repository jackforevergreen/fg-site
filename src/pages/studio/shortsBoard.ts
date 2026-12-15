type Cue = { a: number; e: number; t: string };
type Shot = { start: number; end: number; narration: string; ideal_visual?: string };
export type Board = { duration: number; shots: Shot[]; captions: Cue[]; audio_sha256?: string };
export function estimate(script: string, length: number): Board {
  const words = script.trim().split(/\s+/);
  const duration = length || words.length / 2.6;
  const at = (n: number) => duration * Math.min(n, words.length) / words.length;
  const captions: Cue[] = [], shots: Shot[] = [];
  for (let i = 0; i < words.length; i += 2) {
    captions.push({ a: at(i), e: at(i+2), t: words.slice(i,i+2).join(" ") });
    if (i % 8 === 0) shots.push({ start: at(i), end: at(i+8), narration: words.slice(i,i+8).join(" ") });
  }
  return { duration, shots, captions };
}

export function fromEngine(plan: Board & {version:number}, cues: Pick<Board,"captions"|"audio_sha256"> & {version:number}): Board {
  const {shots, duration, audio_sha256} = plan;
  const {captions} = cues;
  if (plan.version !== 1 || cues.version !== 1 || !audio_sha256 || audio_sha256 !== cues.audio_sha256 ||
      !Number.isFinite(duration) || duration <= 0 || !Array.isArray(shots) || !shots.length ||
      !Array.isArray(captions) || !captions.length ||
      shots.some((s,i) => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start !== (i ? shots[i-1].end : 0) ||
        s.end <= s.start || typeof s.narration !== "string" || typeof s.ideal_visual !== "string") ||
      Math.abs(shots[shots.length-1].end-duration) > 0.05 ||
      captions.some((c,i) => typeof c.t !== "string" || !Number.isFinite(c.a) || !Number.isFinite(c.e) ||
        c.a < (i ? captions[i-1].e : 0) || c.a >= c.e || c.a >= shots[shots.length-1].end || c.e > duration + 0.05))
    throw new Error("Choose matching v1 plan.json and captions.json with valid timing.");
  return {shots, duration, captions, audio_sha256};
}
