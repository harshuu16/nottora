export default function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  res.status(200).json({
    status: 'ok',
    service: 'nottora-quiz-api',
    runtime: process.env.VERCEL ? 'vercel' : 'node',
  });
}
