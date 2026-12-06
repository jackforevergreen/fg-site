import { createHash } from 'node:crypto';
import { z } from 'zod';

export const MAX_IMAGE = 4 * 1024 * 1024;
export const MAX_BATCH = 100;
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const version = z.number().int().positive();
export const platform = z.enum(['instagram', 'facebook', 'linkedin', 'threads', 'x', 'bluesky', 'tiktok', 'youtube-community']);
export const destination = platform.exclude(['linkedin', 'bluesky']);
export const destinations = z.array(destination).min(1).max(destination.options.length)
  .transform(values => [...new Set(values)].sort());
export const copy = z.object({
  caption: z.string().trim().min(1).max(5000),
  hashtags: z.array(z.string().trim().regex(/^#[\p{L}\p{M}\p{N}_]+$/u).max(100)).max(30),
});
export const warnings = z.object({
  factual: z.array(z.string().trim().min(1).max(500)).max(20),
  attribution: z.array(z.string().trim().min(1).max(500)).max(20),
});
export const mime = z.enum(['image/jpeg', 'image/png', 'image/webp']);
export const photo = z.object({
  type: mime,
  base64: z.string().min(1).max(Math.ceil(MAX_IMAGE / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const fileRef = z.object({ mime_type: mime, download_link: z.string().url().max(4096) });
export const imageInput = {
  image: photo.optional(),
  openaiFileIdRefs: z.array(fileRef).length(1).optional(),
};
export const submission = copy.extend({
  sourceId: id,
  batchId: id,
  batchName: z.string().trim().min(1).max(120),
  ...imageInput,
  warnings,
  platforms: destinations,
});
export const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');

export class StudioError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function ensure(condition, status, message) {
  if (!condition) throw new StudioError(status, message);
}

export function imageBytes(input) {
  const bytes = Buffer.from(input.base64, 'base64');
  const signatures = {
    'image/jpeg': bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  };
  ensure(bytes.length <= MAX_IMAGE && signatures[input.type], 400, 'Upload a JPEG, PNG or WebP image up to 4 MiB.');
  return bytes;
}

export function editable(post, expected) {
  ensure(post.version === expected, 409, 'This post changed. Refresh and review the latest version.');
  ensure(!Object.values(post.publications).some(item => item.state !== 'manual-ready'), 409,
    'This post is locked because publishing has started.');
}

export function changed(post, fields) {
  return { version: post.version + 1, state: 'review', approval: null, publications: {}, pending: null, ...fields };
}

export function approved(post, uid, now) {
  ensure(!post.pending, 409, 'Resolve the open revision request before approving.');
  ensure(post.state === 'review', 409, 'Only posts in review can be approved.');
  return {
    state: 'approved',
    approval: { version: post.version, uid, at: now },
    publications: post.platforms.includes('youtube-community') ? { 'youtube-community': { state: 'manual-ready' } } : {},
  };
}

export function currentApproval(post, expected) {
  ensure(post.version === expected && post.state === 'approved' && post.approval?.version === expected, 409,
    'Approve the current version before publishing.');
}

export async function submittedImage(input) {
  ensure(Boolean(input.image) !== Boolean(input.openaiFileIdRefs), 400, 'Provide exactly one image or ChatGPT file reference.');
  if (input.image) return input.image;
  const file = input.openaiFileIdRefs[0];
  const url = new URL(file.download_link);
  ensure(url.origin === 'https://files.oaiusercontent.com' && !url.username && !url.password && url.pathname.startsWith('/file-'),
    400, 'Invalid ChatGPT file reference.');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) }).catch(() => null);
  ensure(response?.ok && response.body, 400, 'The ChatGPT file could not be downloaded. Try attaching it again.');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      ensure(size <= MAX_IMAGE, 413, 'The image is larger than 4 MiB.');
      chunks.push(value);
    }
  } finally {
    if (size > MAX_IMAGE) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return { type: file.mime_type, base64: Buffer.concat(chunks).toString('base64') };
}
