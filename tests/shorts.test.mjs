import {test} from "node:test";
import assert from "node:assert/strict";
import {estimate,fromEngine} from "../src/pages/studio/shortsBoard.ts";

test("script preview keeps the final word and covers the cut",()=>{
  const b=estimate("one two three four five six seven eight nine", 12);
  assert.equal(b.shots.length,2);
  assert.equal(b.shots[0].end,b.shots[1].start);
  assert.equal(b.captions.at(-1).t,"nine");
  assert.equal(b.captions.at(-1).e,12);
});
test("engine import checks recording and continuity",()=>{
  const p={version:1,audio_sha256:"abc",duration:3,shots:[{start:0,end:3,narration:"Hello",ideal_visual:"A tree"}]};
  const c={version:1,audio_sha256:"abc",captions:[{a:0,e:1,t:"Hello"}]};
  assert.equal(fromEngine(p,c).shots.length,1);
  assert.throws(()=>fromEngine(p,{...c,audio_sha256:"xyz"}));
  assert.throws(()=>fromEngine(p,{...c,captions:[...c.captions,...c.captions]}));
  p.shots[0].start=1;
  assert.throws(()=>fromEngine(p,c));
});
