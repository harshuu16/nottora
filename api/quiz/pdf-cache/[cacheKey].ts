import { handleGetPdfCache, handlePutPdfCache } from '../../_lib/quizBackend.js';

function extractCacheKey(req: any): string {
  const fromQuery = req?.query?.cacheKey;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return fromQuery.trim();
  }
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') {
    return fromQuery[0].trim();
  }
  const urlPath = String(req?.url || '').split('?')[0];
  const segments = urlPath.split('/').filter(Boolean);
  return decodeURIComponent(segments[segments.length - 1] || '');
}

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const cacheKey = extractCacheKey(req);

  if (req.method === 'GET') {
    const result = await handleGetPdfCache(cacheKey);
    res.status(result.status).json(result.body);
    return;
  }

  if (req.method === 'PUT') {
    const result = await handlePutPdfCache(cacheKey, req.body);
    res.status(result.status).json(result.body);
    return;
  }

  res.status(405).json({ error: 'Method Not Allowed. Use GET or PUT.' });
}
