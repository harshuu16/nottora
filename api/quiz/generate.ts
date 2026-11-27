import { handleQuizGenerate } from '../_lib/quizBackend.js';

export const config = {
  maxDuration: 60,
};

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed. Use POST /api/quiz/generate.' });
    return;
  }

  const result = await handleQuizGenerate(req.body);
  res.status(result.status).json(result.body);
}
