import {test} from "node:test";
import assert from "node:assert/strict";
import {appendDictation,buildExport,makeDoc,tidy} from "../src/pages/studio/scriptLines.ts";

test("pasted scripts lose stray blank lines but keep line numbers stable",()=>{
  const t=tidy(["","","Hook line  ","","","Second",""," "]);
  assert.deepEqual(t.lines,["Hook line","","Second"]);
  assert.equal(t.kinds.length,3);
});
test("export puts each comment right under its line",()=>{
  const d=makeDoc("Ep 1",["Line one","Line two"]);
  d.notes[0]="make it\npunchier";
  const out=buildExport(d);
  assert.match(out,/Line one\n   \[COMMENT: make it punchier\]\nLine two\n/);
  assert.ok(!out.includes("COMMENT: \n"));
});
test("dictation chunks join and capitalise sentence starts",()=>{
  assert.equal(appendDictation("","cut this"),"Cut this");
  assert.equal(appendDictation("Cut this","and the next line"),"Cut this and the next line");
  assert.equal(appendDictation("Cut this.","also shorter"),"Cut this. Also shorter");
});
