// Shorts builder: one Drive folder per long video, a job queue the Mac mini worker drains,
// and the short scripts that come back for review.
import { z } from 'zod';
import { ensure, id } from './model.mjs';

export const LEASE_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
export const WORDS_PER_SECOND = 2.5;

const projects = 'studioShortProjects';
const jobs = 'studioShortJobs';
const scripts = 'studioShortScripts';

export const driveId = z.string().regex(/^[a-zA-Z0-9_-]{10,100}$/);
const claimId = z.string().uuid();
const seconds = z.number().finite().min(0).max(24 * 3600);
const line = (max) => z.string().trim().min(1).max(max);

export const shortDraft = z.object({
  title: line(120),
  hook: line(300),
  narration: line(2500),
  targetSeconds: z.number().int().min(10).max(90),
  why: z.string().trim().max(1000),
  beats: z.array(z.object({ text: line(600), sourceStart: seconds, sourceEnd: seconds })
    .refine(beat => beat.sourceEnd > beat.sourceStart, 'A beat must end after it starts.')).max(40),
});

const segment = z.object({ t0: seconds, t1: seconds, text: z.string().max(2000) });
export const catalogResult = z.object({
  summary: z.object({
    duration: seconds,
    clipCount: z.number().int().min(0).max(100000),
    shotCount: z.number().int().min(0).max(100000),
    matchedShots: z.number().int().min(0).max(100000),
    wordCount: z.number().int().min(0).max(1000000),
    transcriber: z.string().max(100),
  }),
  segments: z.array(segment).max(5000)
    .refine(items => items.reduce((total, item) => total + item.text.length, 0) <= 400_000, 'Transcript is too long to store.'),
  warnings: z.array(z.string().max(500)).max(50),
});
export const writeResult = z.object({ scripts: z.array(shortDraft).min(1).max(8) });

export const estimateSeconds = text => Math.round(text.trim().split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND);
export const isActive = job => job?.state === 'queued' || job?.state === 'claimed';

// The oldest queued job, or a claimed one whose worker stopped sending heartbeats.
export function nextJob(candidates, now) {
  const expired = job => job.state === 'claimed' && (job.heartbeatAt ?? job.claimedAt ?? 0) + LEASE_MS < now;
  return candidates.filter(job => job.state === 'queued' || expired(job))
    .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
}

export function scriptUpdate(script, input, uid, now) {
  ensure(script.version === input.version, 409, 'This script changed. Refresh to see the latest version.');
  const allowed = {
    save: ['draft'], approve: ['draft'], skip: ['draft'], reopen: ['approved', 'skipped'],
  }[input.operation];
  ensure(allowed.includes(script.state), 409, `A ${script.state} script cannot be changed that way.`);
  const update = { version: script.version + 1, updatedAt: now, updatedBy: uid };
  if (input.operation === 'save' || input.operation === 'approve') {
    for (const key of ['title', 'hook', 'narration']) if (input[key] !== undefined) update[key] = input[key];
    update.estimatedSeconds = estimateSeconds(update.narration ?? script.narration);
  }
  if (input.operation === 'approve') Object.assign(update, { state: 'approved', approvedAt: now, approvedBy: uid });
  if (input.operation === 'skip') update.state = 'skipped';
  if (input.operation === 'reopen') Object.assign(update, { state: 'draft', approvedAt: null, approvedBy: null });
  return update;
}

const jobView = (job, jobId) => job && {
  id: jobId ?? job.id, kind: job.kind, state: job.state, progress: job.progress ?? '', error: job.error ?? '',
  createdAt: job.createdAt, finishedAt: job.finishedAt ?? null,
};

export function shortsActions({ body, data, json, driveClient, now = () => Date.now() }) {
  const root = () => {
    const folder = process.env.STUDIO_SHORTS_DRIVE_FOLDER;
    ensure(folder && driveId.safeParse(folder).success, 503, 'Set STUDIO_SHORTS_DRIVE_FOLDER to the Drive ID of the FG Shorts folder.');
    return folder;
  };

  async function videoFolder(drive, folderId) {
    const folder = (await drive.children(root()))
      .find(file => file.id === folderId && file.mimeType === 'application/vnd.google-apps.folder');
    ensure(folder, 404, 'That folder is not inside the FG Shorts Drive folder.');
    return folder;
  }

  // The script is optional but improves spelling and the AI's understanding of the story.
  async function readScript(drive, folderId) {
    const file = (await drive.children(folderId))
      .filter(item => /^script\b/i.test(item.name) &&
        ['application/vnd.google-apps.document', 'text/plain'].includes(item.mimeType))
      .sort((a, b) => a.name.localeCompare(b.name))[0];
    return file ? { name: file.name, text: await drive.text(file) } : null;
  }

  function queueJob(db, tx, projectRef, project, kind, input) {
    ensure(!isActive(project?.job), 409, 'The Mac mini is already working on this video. Wait for it to finish.');
    const ref = db.collection(jobs).doc();
    const job = { projectId: projectRef.id, kind, input, state: 'queued', attempts: 0, createdAt: now() };
    tx.create(ref, job);
    return { ref, view: jobView(job, ref.id) };
  }

  const admin = {
    'GET shorts-folders': async ({ db }) => {
      const folders = (await (await driveClient()).children(root()))
        .filter(file => file.mimeType === 'application/vnd.google-apps.folder');
      const saved = folders.length ? await db.getAll(...folders.map(folder => db.collection(projects).doc(folder.id))) : [];
      return json(folders.map((folder, index) => {
        const project = saved[index].exists ? saved[index].data() : null;
        return {
          folderId: folder.id, name: folder.name, started: Boolean(project),
          cataloged: Boolean(project?.cataloged), job: project?.job ?? null, scriptCount: project?.scriptCount ?? 0,
        };
      }).sort((a, b) => b.name.localeCompare(a.name)));
    },
    'POST shorts-start': async ({ db, request, uid }) => {
      const input = await body(request, z.object({ folderId: driveId }));
      const drive = await driveClient();
      const folder = await videoFolder(drive, input.folderId);
      const script = await readScript(drive, folder.id);
      const ref = db.collection(projects).doc(folder.id);
      const job = await db.runTransaction(async tx => {
        const snapshot = await tx.get(ref);
        const project = snapshot.exists ? snapshot.data() : null;
        const queued = queueJob(db, tx, ref, project, 'catalog', {});
        const fields = { name: folder.name, folderId: folder.id, script, job: queued.view, updatedAt: now() };
        if (project) tx.update(ref, fields);
        else tx.create(ref, { ...fields, createdAt: now(), createdBy: uid, cataloged: false, scriptCount: 0 });
        return queued.view;
      });
      return json({ job, scriptFound: Boolean(script) });
    },
    'GET shorts-project': async ({ db, params }) => {
      const projectId = driveId.parse(params.get('id'));
      const project = data(await db.collection(projects).doc(projectId).get());
      const found = await db.collection(scripts).where('projectId', '==', projectId).get();
      return json({
        id: projectId, name: project.name, cataloged: Boolean(project.cataloged), job: project.job ?? null,
        summary: project.summary ?? null, warnings: project.warnings ?? [], segments: project.segments ?? [],
        script: project.script ? { name: project.script.name, length: project.script.text.length } : null,
        scripts: found.docs.map(doc => ({ id: doc.id, ...doc.data() }))
          .filter(script => script.state !== 'replaced')
          .sort((a, b) => a.order - b.order)
          .map(({ projectId: _, jobId, createdAt, updatedBy, approvedBy, ...script }) => script),
      });
    },
    'POST shorts-write': async ({ db, request }) => {
      const input = await body(request, z.object({
        projectId: driveId, count: z.number().int().min(1).max(8), notes: z.string().trim().max(2000),
      }));
      const drive = await driveClient();
      await videoFolder(drive, input.projectId);
      const script = await readScript(drive, input.projectId);
      const ref = db.collection(projects).doc(input.projectId);
      const job = await db.runTransaction(async tx => {
        const project = data(await tx.get(ref));
        ensure(project.cataloged, 409, 'Catalog the video before writing shorts.');
        const queued = queueJob(db, tx, ref, project, 'write', { count: input.count, notes: input.notes });
        tx.update(ref, { script, job: queued.view, updatedAt: now() });
        return queued.view;
      });
      return json({ job });
    },
    'POST shorts-script': async ({ db, request, uid }) => {
      const input = await body(request, z.object({
        id, version: z.number().int().positive(), operation: z.enum(['save', 'approve', 'skip', 'reopen']),
        title: line(120).optional(), hook: line(300).optional(), narration: line(2500).optional(),
      }));
      const ref = db.collection(scripts).doc(input.id);
      const script = await db.runTransaction(async tx => {
        const current = data(await tx.get(ref));
        const update = scriptUpdate(current, input, uid, now());
        tx.update(ref, update);
        return { ...current, ...update };
      });
      return json({ id: input.id, version: script.version, state: script.state });
    },
  };

  async function claimed(tx, db, input) {
    const ref = db.collection(jobs).doc(input.jobId);
    const job = data(await tx.get(ref));
    ensure(job.state === 'claimed' && job.claimId === input.claimId, 409, 'This job is no longer assigned to this worker.');
    return { ref, job, projectRef: db.collection(projects).doc(job.projectId) };
  }

  function finish(tx, ref, projectRef, job, state, extra = {}) {
    const finishedAt = now();
    tx.update(ref, { state, finishedAt, ...extra });
    tx.update(projectRef, { job: jobView({ ...job, state, finishedAt, progress: '', ...extra }, ref.id), updatedAt: finishedAt });
  }

  const jobInput = z.object({ jobId: id, claimId });
  const worker = {
    'POST shorts-claim': async ({ db, request }) => {
      const input = await body(request, z.object({ claimId }));
      const open = await db.collection(jobs).where('state', 'in', ['queued', 'claimed']).limit(50).get();
      const candidate = nextJob(open.docs.map(doc => ({ id: doc.id, ...doc.data() })), now());
      if (!candidate) return json({ job: null });
      const result = await db.runTransaction(async tx => {
        const ref = db.collection(jobs).doc(candidate.id);
        const job = data(await tx.get(ref));
        const projectRef = db.collection(projects).doc(job.projectId);
        const project = data(await tx.get(projectRef));
        if (nextJob([{ ...job, id: ref.id }], now())?.id !== ref.id) return null;
        if (job.attempts >= MAX_ATTEMPTS) {
          finish(tx, ref, projectRef, job, 'failed', { error: 'The Mac mini stopped responding during this job three times.' });
          return null;
        }
        const claimedAt = now();
        tx.update(ref, { state: 'claimed', claimId: input.claimId, claimedAt, heartbeatAt: claimedAt, attempts: job.attempts + 1 });
        tx.update(projectRef, { job: jobView({ ...job, state: 'claimed', progress: 'Starting…' }, ref.id) });
        return {
          id: ref.id, kind: job.kind, input: job.input, claimId: input.claimId, leaseSeconds: LEASE_MS / 1000,
          project: { id: projectRef.id, name: project.name, folderId: project.folderId, script: project.script?.text ?? '' },
        };
      });
      return json({ job: result });
    },
    'POST shorts-heartbeat': async ({ db, request }) => {
      const input = await body(request, jobInput.extend({ progress: z.string().trim().max(200) }));
      await db.runTransaction(async tx => {
        const { ref, job, projectRef } = await claimed(tx, db, input);
        tx.update(ref, { heartbeatAt: now(), progress: input.progress });
        tx.update(projectRef, { job: jobView({ ...job, progress: input.progress }, ref.id) });
      });
      return json({ ok: true });
    },
    'POST shorts-complete': async ({ db, request }) => {
      const input = await body(request, jobInput.extend({ result: z.unknown() }));
      await db.runTransaction(async tx => {
        const { ref, job, projectRef } = await claimed(tx, db, input);
        if (job.kind === 'catalog') {
          const result = catalogResult.parse(input.result);
          tx.update(projectRef, { cataloged: true, catalogedAt: now(), ...result });
        } else {
          const result = writeResult.parse(input.result);
          const old = await tx.get(db.collection(scripts).where('projectId', '==', projectRef.id).where('state', '==', 'draft'));
          old.docs.forEach(doc => tx.update(doc.ref, { state: 'replaced' }));
          result.scripts.forEach((script, order) => tx.create(db.collection(scripts).doc(), {
            ...script, projectId: projectRef.id, jobId: ref.id, order, state: 'draft', version: 1,
            estimatedSeconds: estimateSeconds(script.narration), createdAt: now(), updatedAt: now(),
          }));
          tx.update(projectRef, { scriptCount: result.scripts.length });
        }
        finish(tx, ref, projectRef, job, 'done');
      });
      return json({ ok: true });
    },
    'POST shorts-fail': async ({ db, request }) => {
      const input = await body(request, jobInput.extend({ error: z.string().trim().min(1).max(1000) }));
      await db.runTransaction(async tx => {
        const { ref, job, projectRef } = await claimed(tx, db, input);
        finish(tx, ref, projectRef, job, 'failed', { error: input.error });
      });
      return json({ ok: true });
    },
  };

  return { admin, worker };
}
