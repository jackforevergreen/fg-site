import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ensure, version } from './model.mjs';

const uuid = z.string().uuid();
const key = z.object({ id: uuid });
const decision = key.extend({ version, operation: z.enum(['approve','changes']),
  notes: z.array(z.object({ at:z.number().nonnegative(), target:z.string().max(60), text:z.string().trim().min(1).max(2000) })).max(128) });
const workerKey = key.extend({ claim:uuid });
const seconds = z.number().finite().nonnegative().max(600);
const label = z.string().trim().min(1).max(600);
const shot = z.object({ start:seconds, end:seconds, visual:label, framing:label, motion:label, kind:label,
  narration:z.string().max(1800), preview:z.string().max(40000).regex(/^\/9j\/[a-zA-Z0-9+/=]+$/).optional() }).strict();
const cue = z.object({ start:seconds, end:seconds, text:z.string().trim().min(1).max(120) }).strict();
const boardSchema = z.object({ duration:seconds, shots:z.array(shot).min(1).max(150),
  captions:z.array(cue).min(1).max(1500), audioHash:z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const CHUNK = 3*1024*1024;
const LIMIT = 24*1024*1024;
const hash = data => createHash('sha256').update(data).digest('hex');
const bounded = data => ensure(Buffer.byteLength(JSON.stringify(data)) < 650000,413,'Reduce the storyboard or its preview sizes.');
const object = (bucket,id,i) => bucket.file(`private-storyboards/${id}/${i}`);
const summary = ({id,title,state,version,progress,updated}) => ({id,title,state,version,progress,updated});

export function validateBoard(input, expected) {
  const board=boardSchema.parse(input);
  bounded(board);
  ensure(board.audioHash===expected,409,'The voiceover changed.');
  let t=0;
  for (const s of board.shots) {
    ensure(s.start===t && s.end>s.start,400,'Shot gap, overlap or empty shot.');
    t=s.end;
  }
  ensure(t===board.duration,400,'Incomplete storyboard.');
  t=0;
  for (const c of board.captions) {
    ensure(c.start>=t && c.end>c.start && c.end<=board.duration,400,'Check caption timing.');
    t=c.end;
  }
  return board;
}

export function driveFile(link) {
  const url=z.string().url().parse(link);
  const u=new URL(url);
  ensure(u.origin==='https://drive.google.com',400,'Use a Google Drive file link.');
  return z.string().regex(/^[a-zA-Z0-9_-]{10,180}$/).parse(u.pathname.match(/^\/file\/d\/([^/]+)/)?.[1] ?? u.searchParams.get('id'));
}

export function review(current,input,uid,now) {
  const {version:v,operation,notes}=decision.parse(input);
  ensure(current.state==='review' && current.version===v,409,'This draft changed. Reload before reviewing.');
  ensure(operation==='approve' ? !notes.length : notes.length>0,400,'Send notes as changes, or clear them to approve.');
  ensure(notes.every(n=>n.at<=current.board.duration),400,'Note is outside the recording.');
  bounded(notes);
  return { state:operation==='approve'?'approved':'changes', notes,reviewer:uid,updated:now,
    progress:operation==='approve'?'Storyboard approved':'Waiting for a revised storyboard' };
}

export function storyboardActions({body,json,driveClient,now=Date.now}) {
  const collection=db=>db.collection('studioStoryboards');
  function record(snap) {
    ensure(snap.exists,404,'Storyboard not found.');
    return snap.data();
  }
  async function change(db,id,fn) {
    const ref=collection(db).doc(id);
    return db.runTransaction(async tx=>fn(record(await tx.get(ref)),tx,ref));
  }
  const admin={
    'POST board-part':async({bucket,request})=>{
      const {id,i,data}=await body(request,key.extend({i:z.number().int().min(0).max(7),data:z.string().max(CHUNK*4/3)}));
      const bytes=Buffer.from(data,'base64');
      ensure(bytes.length>0 && bytes.length<=CHUNK,400,'Empty audio chunk.');
      await object(bucket,id,i).save(bytes,{resumable:false,preconditionOpts:{ifGenerationMatch:0},metadata:{contentType:'application/octet-stream'}});
      return json({ok:true});
    },
    'POST board-start':async({bucket,request,db,uid})=>{
      const {id,title,link,filename,parts}=await body(request,key.extend({title:z.string().trim().min(1).max(120),
        link:z.string().max(2048).optional(),filename:z.string().max(255).optional(),parts:z.number().int().min(1).max(8).optional()}));
      let name=filename,count=parts;
      const digest=createHash('sha256');
      if(link) {
        const drive=await driveClient();
        const audio=await drive.storyboardAudio(driveFile(link),LIMIT);
        name=audio.name;
        count=Math.ceil(audio.bytes.length/CHUNK);
        for(let i=0;i<count;i++) {
          const slice=audio.bytes.subarray(i*CHUNK,(i+1)*CHUNK);
          await object(bucket,id,i).save(slice,{resumable:false,preconditionOpts:{ifGenerationMatch:0},metadata:{contentType:'application/octet-stream'}});
        }
        digest.update(audio.bytes);
      } else {
        ensure(name && count,400,'Choose an audio file.');
        for(let i=0;i<count;i++) digest.update((await object(bucket,id,i).download())[0]);
      }
      const ext=name?.split('.').pop().toLowerCase();
      ensure(['mp3','m4a','wav'].includes(ext),400,'Use MP3, M4A or WAV.');
      await collection(db).doc(id).create({id,title,ext,parts:count,audioHash:digest.digest('hex'),createdBy:uid,
        state:'queued',version:0,updated:now(),progress:'Waiting for Mac mini',notes:[]});
      return json({id});
    },
    'GET board-list':async({db})=>{
      const snaps=await collection(db).orderBy('updated','desc').limit(60).select('id','title','state','version','progress','updated').get();
      return json(snaps.docs.map(d=>summary(d.data())));
    },
    'GET board-read':async({db,params,bucket})=>{
      const project=record(await collection(db).doc(uuid.parse(params.get('id'))).get());
      if(params.has('part')) {
        const i=z.coerce.number().int().min(0).max(project.parts-1).parse(params.get('part'));
        return new Response((await object(bucket,project.id,i).download())[0],{headers:{'Cache-Control':'private,no-store','Content-Type':'application/octet-stream'}});
      }
      return json({...summary(project),parts:project.parts,ext:project.ext,notes:project.notes,board:project.board});
    },
    'POST board-review':async({request,db,uid})=>{
      const input=await body(request,decision);
      await change(db,input.id,(p,tx,ref)=>{
        const update=review(p,input,uid,now());
        tx.create(ref.collection('history').doc(String(p.version)),{...update,version:p.version,board:p.board});
        tx.update(ref,update);
      });
      return json({ok:true});
    },
    'POST board-retry':async({db,request})=>{
      const {id}=await body(request,key);
      await change(db,id,(p,tx,ref)=>{
        ensure(p.state==='failed'||(p.state==='running'&&p.updated<now()-900000),409,'Job is still active.');
        tx.update(ref,{state:'queued',claim:null,progress:'Waiting for Mac mini',updated:now()});
      });
      return json({ok:true});
    }
  };
  const worker={
    'POST board-claim':async({db,request})=>{
      const {claim}=await body(request,z.object({claim:uuid}));
      const job=await db.runTransaction(async tx=>{
        const result=await tx.get(collection(db).where('state','==','queued').limit(1));
        if(!result.docs.length) return null;
        const snap=result.docs[0], p=snap.data();
        tx.update(snap.ref,{state:'running',claim,updated:now(),progress:'Preparing audio'});
        return {id:p.id,ext:p.ext,parts:p.parts,audioHash:p.audioHash};
      });
      return json({job});
    },
    'POST board-audio':async({db,request,bucket})=>{
      const {id,claim,i}=await body(request,workerKey.extend({i:z.number().int().nonnegative()}));
      const p=record(await collection(db).doc(id).get());
      ensure(p.state==='running'&&p.claim===claim&&i<p.parts,409,'Stale job.');
      return json({data:(await object(bucket,id,i).download())[0].toString('base64')});
    },
    'POST board-update':async({db,request})=>{
      const input=await body(request,workerKey.extend({progress:z.string().max(240),failed:z.boolean().optional(),board:boardSchema.optional()}));
      await change(db,input.id,(p,tx,ref)=>{
        ensure(p.state==='running'&&p.claim===input.claim,409,'Stale job.');
        const patch={updated:now(),progress:input.progress};
        if(input.failed) patch.state='failed';
        else if(input.board) Object.assign(patch,{board:validateBoard(input.board,p.audioHash),state:'review',version:1});
        tx.update(ref,patch);
      });
      return json({ok:true});
    },
    'POST board-feedback':async({db,request})=>{
      const {id}=await body(request,key);
      const p=record(await collection(db).doc(id).get());
      ensure(p.state==='changes',409,'No open change request.');
      return json({id,version:p.version,notes:p.notes,board:p.board});
    },
    'POST board-revise':async({db,request})=>{
      const {id,version:v,board}=await body(request,key.extend({version,board:boardSchema}));
      await change(db,id,(p,tx,ref)=>{
        ensure(p.state==='changes'&&p.version===v,409,'Stale revision.');
        const next=validateBoard(board,p.audioHash);
        ensure(next.duration===p.board.duration&&hash(JSON.stringify(next))!==hash(JSON.stringify(p.board)),400,'Revise the board and keep audio timing.');
        tx.update(ref,{board:next,state:'review',notes:[],version:v+1,updated:now(),progress:'Revised storyboard ready'});
      });
      return json({ok:true});
    }
  };
  return {admin,worker};
}
