import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import { review, validateBoard, storyboardActions, driveFile } from '../netlify/studio/storyboards.mjs';

const id=randomUUID(),claim=randomUUID();
const bytes=Buffer.from('audio');
const audioHash=createHash('sha256').update(bytes).digest('hex');
const shot={start:0,end:2,visual:'Fog',framing:'Wide',motion:'Hold',kind:'video',narration:'Two words'};
const board={duration:2,audioHash,shots:[shot],captions:[{start:0,end:1,text:'TWO'},{start:1,end:2,text:'WORDS'}]};
const notes=[{at:1,target:'Caption 2',text:'Change this line'}];
test('continuous storyboard, correct audio, complete captions',()=>{
  assert.deepEqual(validateBoard(board,audioHash),board);
  assert.throws(()=>validateBoard(board,'other'));
  assert.throws(()=>validateBoard({...board,shots:[{...shot,start:1}]},audioHash));
  assert.throws(()=>validateBoard({...board,captions:board.captions.slice().reverse()},audioHash));
});
test('approval has no pending edits and must match version',()=>{
  const state={state:'review',version:1,board};
  const approval={id,operation:'approve',version:1,notes:[]};
  assert.equal(review(state,approval,'a',1).state,'approved');
  assert.throws(()=>review(state,{...approval,notes},'a',1));
  assert.throws(()=>review(state,{...approval,version:2},'a',1));
  assert.throws(()=>review(state,{...approval,operation:'changes'},'a',1));
});
test('only Google Drive links',()=>{
  assert.equal(driveFile('https://drive.google.com/file/d/abcdefghijkl/view'),'abcdefghijkl');
  assert.throws(()=>driveFile('https://other.invalid/file/d/abcdefghijkl/view'));
});
test('manual start, worker, changes, revised review, approval with no publication',async()=>{
  const records=new Map(),objects=new Map();
  const ref=k=>({k,collection:name=>({doc:n=>ref(k+'/'+name+'/'+n)}),
    create:async value=>records.set(k,value),get:async()=>({exists:records.has(k),data:()=>records.get(k),ref:ref(k)})});
  const db={collection:()=>({doc:ref,where:()=>({limit:()=>({get:async()=>({docs:records.get(id)?.state==='queued'?[await ref(id).get()]:[]})})})}),
    runTransaction:fn=>fn({get:r=>r.get(),create:(r,v)=>records.set(r.k,v),update:(r,v)=>records.set(r.k,{...records.get(r.k),...v})})};
  const bucket={file:k=>({save:async v=>objects.set(k,v),download:async()=>[objects.get(k)]})};
  const {admin,worker}=storyboardActions({body:(b,s)=>s.parse(b),json:v=>v});
  const post=(who,action,fields)=>who['POST board-'+action]({request:fields,db,bucket,uid:'admin'});
  assert.equal((await post(worker,'claim',{claim})).job,null);
  await post(admin,'part',{id,i:0,data:bytes.toString('base64')});
  await post(admin,'start',{id,title:'Test',filename:'x.mp3',parts:1});
  assert.equal((await post(worker,'claim',{claim})).job.id,id);
  await assert.rejects(post(worker,'update',{id,claim:randomUUID(),progress:'done',board}));
  await post(worker,'update',{id,claim,progress:'done',board});
  await post(admin,'review',{id,operation:'changes',version:1,notes});
  assert.deepEqual((await post(worker,'feedback',{id})).notes,notes);
  await assert.rejects(post(worker,'revise',{id,version:1,board}));
  await post(worker,'revise',{id,version:1,board:{...board,shots:[{...shot,visual:'Dawn'}]}});
  await post(admin,'review',{id,operation:'approve',version:2,notes:[]});
  assert.equal(records.get(id).state,'approved');
  assert.equal(records.get(id+'/history/1').notes[0].at,1);
  assert.equal(records.get(id+'/history/2').board.shots[0].visual,'Dawn');
  await assert.rejects(post(worker,'revise',{id,version:2,board}));
});
