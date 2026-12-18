import { randomBytes } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { z } from 'zod';

const link = z.string().trim().max(2048).url().regex(/^https?:\/\//i)
  .transform(value => new URL(value).href);
const application = z.object({
  videos: z.array(link).length(3).refine(values => new Set(values).size === 3),
  note: z.string().trim().min(1).max(1000),
});

const sheet = '1sqdElzaWRXr0jjxhtJQ2ficbMq_0W5UP1lhTYMFq31w';

export async function appendRow(row) {
  const credentials = JSON.parse(process.env.EDITOR_SHEETS_SERVICE_ACCOUNT ||
    process.env.STUDIO_DRIVE_SERVICE_ACCOUNT || process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT);
  const auth = new GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const client = await auth.getClient();
  await client.request({
    url: `https://sheets.googleapis.com/v4/spreadsheets/${sheet}/values/Applications!A:F:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    method: 'POST',
    data: { values: [row] },
    timeout: 8000,
    retry: false,
  });
}

export async function handle(request, append) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return new Response(null, { status: 415 });
  const result = application.safeParse(await request.json().catch(() => null));
  if (!result.success) return new Response(null, { status: 400 });
  const code = randomBytes(6).toString('hex').toUpperCase();
  try {
    await append([new Date().toISOString(), code, ...result.data.videos, result.data.note]);
    return Response.json({ code }, { status: 201 });
  } catch (error) {
    console.error('Editor application write failed', error.response?.status ?? 'configuration or network');
    return new Response(null, { status: 503 });
  }
}

export default request => handle(request, appendRow);
export const config = {
  path: '/api/editor-applications',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip'] },
};
