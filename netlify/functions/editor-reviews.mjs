import { results } from './editor-applications.mjs';

export default request => ['GET', 'PATCH'].includes(request.method)
  ? results(request)
  : new Response(null, { status: 405, headers: { Allow: 'GET, PATCH' } });

export const config = {
  path: '/api/editor-reviews',
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ['ip'] },
};
