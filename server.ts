import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  OVERALL_TIME_CAP_MS,
  extractReadableErrorMessage,
  handleGetPdfCache,
  handlePutPdfCache,
  handleQuizGenerate,
} from './api/_lib/quizBackend.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'nottora-quiz-api', runtime: 'express' });
  });

  app.get('/api/quiz/pdf-cache/:cacheKey', async (req, res) => {
    const result = await handleGetPdfCache(String(req.params.cacheKey || ''));
    res.status(result.status).json(result.body);
  });

  app.put('/api/quiz/pdf-cache/:cacheKey', async (req, res) => {
    const result = await handlePutPdfCache(String(req.params.cacheKey || ''), req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/quiz/generate', async (req, res) => {
    req.setTimeout(OVERALL_TIME_CAP_MS + 15_000);
    res.setTimeout(OVERALL_TIME_CAP_MS + 15_000);

    const forwarded = req.headers['x-forwarded-for'];
    const clientIp = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.socket?.remoteAddress || '';

    const result = await handleQuizGenerate(req.body, clientIp);
    res.status(result.status).json(result.body);
  });

  // Ensure API middleware errors (e.g., payload too large or invalid JSON) always return JSON
  app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status === 413) {
      res.status(413).json({
        error: 'The selected PDF payload is too large to process. Please try a smaller PDF note.',
      });
      return;
    }
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: extractReadableErrorMessage(err) || 'AI server is busy right now. Please try again in a few seconds.',
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Nottora Server] Running on http://0.0.0.0:${PORT} (${isProduction ? 'prod' : 'dev'})`);
  });
}

startServer().catch((err) => {
  console.error('[Nottora Server] Fatal startup error:', err);
  process.exit(1);
});
