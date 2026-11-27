import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Server-side Gemini client helper
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Optional server-side Supabase Storage client (reuses existing `materials` bucket without altering schema)
const SUPABASE_STORAGE_BUCKET = 'materials';
const SUPABASE_CACHE_PREFIX = '_pdf_text_cache';
let serverSupabaseClient: SupabaseClient | null | undefined;
let supabaseStorageCacheWritable = true;

function getServerSupabase(): { client: SupabaseClient; hasServiceRole: boolean } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const key = serviceKey || anonKey;

  if (!url || !key || !url.startsWith('https://')) {
    return null;
  }

  if (serverSupabaseClient === undefined) {
    serverSupabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  if (!serverSupabaseClient) return null;
  return { client: serverSupabaseClient, hasServiceRole: Boolean(serviceKey) };
}

interface CachedPdfChunk {
  pageNumber: number;
  unitHint: number | null;
  text: string;
}

interface CachedPdfDocument {
  version: 1;
  cacheKey: string;
  materialId: string;
  totalPages: number;
  analyzedPages: number;
  extractedAt: string;
  chunks: CachedPdfChunk[];
}

const MAX_SERVER_CACHE_DOCS = 60;
const CACHE_KEY_REGEX = /^[a-zA-Z0-9_-]{4,120}$/;
const serverPdfChunkCache = new Map<string, CachedPdfDocument>();

function getServerMemoryPdfCache(cacheKey: string): CachedPdfDocument | null {
  const hit = serverPdfChunkCache.get(cacheKey);
  if (!hit) return null;
  serverPdfChunkCache.delete(cacheKey);
  serverPdfChunkCache.set(cacheKey, hit);
  return hit;
}

function setServerMemoryPdfCache(cacheKey: string, doc: CachedPdfDocument): void {
  if (serverPdfChunkCache.has(cacheKey)) {
    serverPdfChunkCache.delete(cacheKey);
  } else if (serverPdfChunkCache.size >= MAX_SERVER_CACHE_DOCS) {
    const oldest = serverPdfChunkCache.keys().next().value;
    if (oldest) serverPdfChunkCache.delete(oldest);
  }
  serverPdfChunkCache.set(cacheKey, doc);
}

function isValidCachedPdfDocument(doc: any): doc is CachedPdfDocument {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.version !== 1 || typeof doc.cacheKey !== 'string' || !CACHE_KEY_REGEX.test(doc.cacheKey)) {
    return false;
  }
  if (!Array.isArray(doc.chunks) || doc.chunks.length === 0 || doc.chunks.length > 200) {
    return false;
  }
  return doc.chunks.every(
    (c: any) =>
      c &&
      typeof c === 'object' &&
      typeof c.pageNumber === 'number' &&
      typeof c.text === 'string' &&
      c.text.length <= 20_000
  );
}

async function readSupabasePdfCache(cacheKey: string): Promise<CachedPdfDocument | null> {
  const sb = getServerSupabase();
  if (!sb) return null;

  const storagePath = `${SUPABASE_CACHE_PREFIX}/${cacheKey}.json`;
  try {
    const downloadPromise = sb.client.storage.from(SUPABASE_STORAGE_BUCKET).download(storagePath);
    const timeoutPromise = new Promise<{ data: null; error: Error }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: new Error('Cache read timed out') }), 2_500)
    );
    const { data, error } = await Promise.race([downloadPromise, timeoutPromise]);
    if (error || !data) return null;

    const text = await data.text();
    const parsed = JSON.parse(text);
    if (isValidCachedPdfDocument(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeSupabasePdfCache(cacheKey: string, doc: CachedPdfDocument): Promise<boolean> {
  if (!supabaseStorageCacheWritable) return false;
  const sb = getServerSupabase();
  // Existing Supabase RLS restricts bucket uploads to admin/service role
  if (!sb || !sb.hasServiceRole) return false;

  const storagePath = `${SUPABASE_CACHE_PREFIX}/${cacheKey}.json`;
  try {
    const payloadBuffer = Buffer.from(JSON.stringify(doc), 'utf-8');
    const { error } = await sb.client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .upload(storagePath, payloadBuffer, {
        contentType: 'application/json',
        upsert: true,
      });

    if (error) {
      const msg = String(error.message || '').toLowerCase();
      // If bucket MIME/RLS policy rejects JSON cache uploads, stop retrying bucket writes cleanly
      if (msg.includes('mime') || msg.includes('policy') || msg.includes('unauthorized') || msg.includes('forbidden')) {
        supabaseStorageCacheWritable = false;
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface QuizGenerateBody {
  materialId?: string;
  cacheKey?: string;
  materialTitle?: string;
  fileName?: string;
  subjectName?: string;
  subjectCode?: string;
  courseName?: string;
  semesterLabel?: string;
  unitLabel?: string;
  mode?: 'both' | 'mcq' | 'important-questions';
  difficulty?: 'easy' | 'medium' | 'hard';
  mcqCount?: number;
  importantCount?: number;
  extractedText?: string;
  pdfBase64?: string;
  pageImages?: string[];
  totalPages?: number;
  analyzedPages?: number;
}

interface QuizSuccessPayload {
  documentSummary: string;
  topicsCovered: string[];
  mcqs: Array<{
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    pageReference: string;
    difficulty: 'easy' | 'medium' | 'hard';
  }>;
  importantQuestions: Array<{
    id: string;
    question: string;
    questionType: 'short' | 'medium' | 'long';
    marks: number;
    modelAnswer: string;
    keyPoints: string[];
    pageReference: string;
  }>;
  meta: {
    generatedAt: string;
    totalPages: number | null;
    analyzedPages: number | null;
    extractionMode: 'text' | 'pdf-vision' | 'page-vision';
    modelUsed: string;
    repairedJson?: boolean;
  };
}

// Lean schema: only fields rendered by QuizGeneratorPage (server assigns deterministic id & mcq difficulty)
const QUIZ_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentSummary: {
      type: Type.STRING,
      description: '2-sentence summary strictly from the provided PDF text.',
    },
    topicsCovered: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 to 6 concrete topics/formulas present in the PDF.',
    },
    mcqs: {
      type: Type.ARRAY,
      description: 'PDF-grounded MCQs; empty array if mcqCount is 0.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '4 distinct choices without A/B/C/D prefixes.',
          },
          correctIndex: {
            type: Type.INTEGER,
            description: '0-3 index of the single correct option.',
          },
          explanation: {
            type: Type.STRING,
            description: 'Concise PDF-based justification.',
          },
          pageReference: {
            type: Type.STRING,
            description: 'e.g. "Page 3" or "Pages 4-5".',
          },
        },
        required: ['question', 'options', 'correctIndex', 'explanation', 'pageReference'],
      },
    },
    importantQuestions: {
      type: Type.ARRAY,
      description: 'PDF-grounded exam questions; empty array if importantCount is 0.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          questionType: {
            type: Type.STRING,
            description: 'short, medium, or long',
          },
          marks: {
            type: Type.INTEGER,
            description: '2 (short), 5 (medium), or 10 (long).',
          },
          modelAnswer: {
            type: Type.STRING,
            description: 'Accurate, concise exam answer strictly from the PDF.',
          },
          keyPoints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 4 key examiner points from the PDF.',
          },
          pageReference: {
            type: Type.STRING,
            description: 'e.g. "Page 2".',
          },
        },
        required: ['question', 'questionType', 'marks', 'modelAnswer', 'keyPoints', 'pageReference'],
      },
    },
  },
  required: ['documentSummary', 'topicsCovered', 'mcqs', 'importantQuestions'],
};

const PRIMARY_QUIZ_MODEL = 'gemini-4-hydrogen';
const FALLBACK_QUIZ_MODEL = 'gemini-3.1-flash-lite';
const PER_REQUEST_TIMEOUT_MS = 45_000; // ~45s timeout per Gemini attempt via AbortController
const OVERALL_TIME_CAP_MS = 95_000; // Hard cap across retries + fallback so requests never hang 2–3 mins
const MAX_RETRIES_PER_MODEL = 2; // Max 2 retries per model on 503/429/timeout
const MIN_REMAINING_BUDGET_MS = 8_000;
const MAX_SERVER_TEXT_CHARS = 22_000;
const DAILY_QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 min fast-skip when free-tier daily quota is exhausted
const PRIMARY_BUSY_COOLDOWN_MS = 2 * 60 * 1000; // 2 min fast-skip when primary model is under upstream 503 load

let primaryQuotaCooldownUntil = 0;
let primaryBusyCooldownUntil = 0;

// In-flight deduplication map: concurrent identical requests share one Gemini execution
const inFlightQuizRequests = new Map<string, Promise<QuizSuccessPayload>>();

function getErrorStatus(err: any): number {
  const direct = Number(err?.status || err?.statusCode);
  if (direct >= 100 && direct < 600) return direct;
  const msg = String(err?.message || '');
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : 0;
}

function isNonRetryableClientError(err: any): boolean {
  const status = getErrorStatus(err);
  const msg = String(err?.message || '').toUpperCase();
  return (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    msg.includes('INVALID_ARGUMENT') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('GEMINI_API_KEY IS NOT CONFIGURED')
  );
}

function isServiceUnavailableError(err: any): boolean {
  const status = getErrorStatus(err);
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

function isRateLimitError(err: any): boolean {
  const status = getErrorStatus(err);
  const msg = String(err?.message || '').toLowerCase();
  return status === 429 || msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota exceeded');
}

function isDailyQuotaExhaustedError(err: any): boolean {
  if (!isRateLimitError(err)) return false;
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('per day') ||
    msg.includes('free_tier_requests') ||
    msg.includes('daily') ||
    /retry in \d+h/i.test(msg)
  );
}

function isTimeoutError(err: any): boolean {
  const status = getErrorStatus(err);
  const code = String(err?.code || '');
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 504 ||
    code === 'MODEL_TIMEOUT' ||
    code === 'OVERALL_TIMEOUT' ||
    name === 'AbortError' ||
    msg.includes('deadline_exceeded') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('aborted')
  );
}

function isAuthOrKeyError(err: any): boolean {
  const status = getErrorStatus(err);
  const msg = String(err?.message || '');
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('GEMINI_API_KEY is not configured')
  );
}

/**
 * Retry ONLY on 503, 429 (non-daily), or timeout.
 * NEVER retry 400, 401, or 403.
 */
function isRetryableOnSameModel(err: any): boolean {
  if (isNonRetryableClientError(err)) return false;
  if (isDailyQuotaExhaustedError(err)) return false;
  if (err?.code === 'OVERALL_TIMEOUT') return false;
  return isServiceUnavailableError(err) || isRateLimitError(err) || isTimeoutError(err);
}

function shouldFallbackToLite(err: any): boolean {
  if (isNonRetryableClientError(err)) return false;
  if (err?.code === 'OVERALL_TIMEOUT') return false;
  return (
    isDailyQuotaExhaustedError(err) ||
    isServiceUnavailableError(err) ||
    isRateLimitError(err) ||
    isTimeoutError(err) ||
    err?.code === 'INVALID_MODEL_RESPONSE' ||
    err?.code === 'EMPTY_MODEL_RESPONSE'
  );
}

function extractReadableErrorMessage(err: any): string {
  const raw = String(err?.message || 'Failed to generate quiz from PDF.').trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const nested = parsed?.error?.message || parsed?.message;
      if (typeof nested === 'string' && nested.trim()) {
        return nested.trim();
      }
    } catch {
      // fall through
    }
  }
  return raw;
}

/**
 * Cheap deterministic JSON repair for minor model formatting issues or truncation:
 * - Escapes raw unescaped newlines/tabs inside JSON string values
 * - Strips trailing commas before } or ]
 * - Balances unclosed quotes, arrays, and objects if output hit token cap
 */
function repairMalformedJson(raw: string): string {
  let s = raw
    .replace(/^\uFEFF/, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const firstBrace = s.indexOf('{');
  if (firstBrace > 0) {
    s = s.slice(firstBrace);
  }

  // Pass 1: escape raw control chars inside string literals & track open string / bracket stack
  let out = '';
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
      } else if (ch === '{' || ch === '[') {
        stack.push(ch);
        out += ch;
      } else if (ch === '}' || ch === ']') {
        if (stack.length > 0) {
          const top = stack[stack.length - 1];
          if ((top === '{' && ch === '}') || (top === '[' && ch === ']')) {
            stack.pop();
          }
        }
        out += ch;
      } else {
        out += ch;
      }
    }
  }

  // If truncated inside a string, close it safely
  if (inString) {
    if (escaped) out = out.slice(0, -1);
    out += '"';
  }

  // Trim trailing dangling comma or colon before closing brackets
  out = out.replace(/,\s*([}\]])/g, '$1');
  out = out.replace(/[,:\s]+$/, '');

  // If last token inside an object is an orphaned key without a value (e.g. `,"explanation"`), drop it
  out = out.replace(/,\s*"[^"]*"\s*$/, '');

  // Close any unclosed brackets/braces in reverse order
  for (let i = stack.length - 1; i >= 0; i--) {
    out += stack[i] === '{' ? '}' : ']';
  }

  // Final trailing-comma sweep
  out = out.replace(/,\s*([}\]])/g, '$1');

  return out;
}

function parseJsonFromModelResponse(rawText: string): { data: Record<string, any>; repaired: boolean } {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();

  const validateObject = (val: unknown): Record<string, any> | null => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return val as Record<string, any>;
    }
    return null;
  };

  // 1. Direct JSON parse (fast path)
  try {
    const direct = validateObject(JSON.parse(trimmed));
    if (direct) return { data: direct, repaired: false };
  } catch {
    // continue
  }

  // 2. Extract from fenced ```json ... ``` block
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      const fenced = validateObject(JSON.parse(fenceMatch[1].trim()));
      if (fenced) return { data: fenced, repaired: false };
    } catch {
      // continue
    }
  }

  // 3. Extract outermost JSON object between first '{' and last '}'
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    try {
      const extracted = validateObject(JSON.parse(candidate));
      if (extracted) return { data: extracted, repaired: false };
    } catch {
      // try cheap repair on the candidate
      try {
        const repairedCandidate = validateObject(JSON.parse(repairMalformedJson(candidate)));
        if (repairedCandidate) return { data: repairedCandidate, repaired: true };
      } catch {
        // continue
      }
    }
  }

  // 4. Cheap deterministic JSON repair on full output (recovers truncated or trailing-comma JSON)
  if (firstBrace !== -1) {
    try {
      const repaired = validateObject(JSON.parse(repairMalformedJson(trimmed)));
      if (repaired) return { data: repaired, repaired: true };
    } catch {
      // fall through
    }
  }

  const parseErr: any = new Error(
    'The AI model returned an unexpected response format. Please click Try Again.'
  );
  parseErr.code = 'INVALID_MODEL_RESPONSE';
  throw parseErr;
}

function computeServerTextCap(mcqCount: number, importantCount: number): number {
  const computed = 9_500 + mcqCount * 420 + importantCount * 850;
  return Math.max(12_000, Math.min(MAX_SERVER_TEXT_CHARS, computed));
}

function computeMaxOutputTokens(mcqCount: number, importantCount: number, withLowThinking: boolean): number {
  const baseTokens = Math.min(4096, Math.max(1500, mcqCount * 180 + importantCount * 300 + 450));
  if (withLowThinking) {
    // Thinking tokens share maxOutputTokens on Gemini 4
    return Math.min(6144, baseTokens + 1500);
  }
  return baseTokens;
}

function trimExtractedTextBalanced(rawText: string, maxChars = MAX_SERVER_TEXT_CHARS): string {
  const cleaned = rawText.trim();
  if (cleaned.length <= maxChars) return cleaned;

  const pageBlocks = cleaned.split(/(?=\[Page \d+\])/).filter((b) => b.trim().length > 0);
  if (pageBlocks.length <= 1) {
    return cleaned.slice(0, maxChars);
  }

  const selected: string[] = [];
  let totalLen = 0;
  const avgLen = cleaned.length / pageBlocks.length;
  const approxTargetCount = Math.max(2, Math.floor(maxChars / Math.max(avgLen, 750)));
  const step = Math.max(1, pageBlocks.length / approxTargetCount);

  const pickedIndices = new Set<number>([0, pageBlocks.length - 1]);
  for (let i = 0; i < pageBlocks.length; i += step) {
    pickedIndices.add(Math.min(pageBlocks.length - 1, Math.floor(i)));
  }

  const sortedIndices = Array.from(pickedIndices).sort((a, b) => a - b);
  for (const idx of sortedIndices) {
    const block = pageBlocks[idx].trim();
    if (!block) continue;
    const remaining = maxChars - totalLen;
    if (remaining <= 200) break;
    const clipped = block.length > remaining ? block.slice(0, remaining) : block;
    selected.push(clipped);
    totalLen += clipped.length + 2;
  }

  return selected.join('\n\n').slice(0, maxChars);
}

async function runAttemptWithAbortTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err: any = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`);
      err.status = 504;
      err.code = 'MODEL_TIMEOUT';
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } catch (err: any) {
    if (controller.signal.aborted && err?.code !== 'MODEL_TIMEOUT') {
      const timeoutErr: any = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`);
      timeoutErr.status = 504;
      timeoutErr.code = 'MODEL_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGeminiWithRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: { maxRetries: number; baseDelayMs: number; label: string; deadlineMs: number }
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    const remainingBudget = options.deadlineMs - Date.now();
    if (remainingBudget < MIN_REMAINING_BUDGET_MS) {
      const capErr: any = new Error('Quiz generation reached the overall time limit. Please click Try Again.');
      capErr.status = 504;
      capErr.code = 'OVERALL_TIMEOUT';
      throw lastError || capErr;
    }

    const attemptTimeoutMs = Math.min(PER_REQUEST_TIMEOUT_MS, remainingBudget);

    try {
      return await runAttemptWithAbortTimeout(fn, attemptTimeoutMs, options.label);
    } catch (err: any) {
      lastError = err;
      const retryable = isRetryableOnSameModel(err);

      if (!retryable || attempt === options.maxRetries) {
        throw err;
      }

      const jitter = Math.floor(Math.random() * 600);
      const rawDelayMs = Math.min(5_000, options.baseDelayMs * Math.pow(2, attempt) + jitter);
      const timeLeftAfterDelay = options.deadlineMs - Date.now() - rawDelayMs;

      if (timeLeftAfterDelay < MIN_REMAINING_BUDGET_MS) {
        throw err;
      }

      console.log(
        `[Quiz Generator API] ${options.label} temporarily busy (${getErrorStatus(err) || err?.code || 'transient'}), backing off ${rawDelayMs}ms before retry ${attempt + 2}`
      );
      await new Promise((resolve) => setTimeout(resolve, rawDelayMs));
    }
  }

  throw lastError;
}

function buildRequestDedupeKey(
  body: QuizGenerateBody,
  mode: string,
  difficulty: string,
  mcqCount: number,
  importantCount: number,
  contentSnippet: string
): string {
  const hash = crypto.createHash('sha256');
  hash.update(
    JSON.stringify({
      materialKey: body.cacheKey || body.materialId || body.fileName || body.materialTitle || '',
      unitLabel: body.unitLabel || '',
      mode,
      difficulty,
      mcqCount,
      importantCount,
    })
  );
  hash.update(contentSnippet);
  return hash.digest('hex');
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'nottora-quiz-api' });
  });

  // Shared PDF chunk cache endpoints (in-memory LRU + Supabase Storage when permitted; zero schema changes)
  app.get('/api/quiz/pdf-cache/:cacheKey', async (req, res) => {
    const cacheKey = String(req.params.cacheKey || '').trim();
    if (!CACHE_KEY_REGEX.test(cacheKey)) {
      res.status(400).json({ cached: false, error: 'Invalid cache key' });
      return;
    }

    const memHit = getServerMemoryPdfCache(cacheKey);
    if (memHit) {
      res.json({ cached: true, source: 'server-memory', document: memHit });
      return;
    }

    const sbHit = await readSupabasePdfCache(cacheKey);
    if (sbHit) {
      setServerMemoryPdfCache(cacheKey, sbHit);
      res.json({ cached: true, source: 'supabase-storage', document: sbHit });
      return;
    }

    res.json({ cached: false });
  });

  app.put('/api/quiz/pdf-cache/:cacheKey', async (req, res) => {
    const cacheKey = String(req.params.cacheKey || '').trim();
    if (!CACHE_KEY_REGEX.test(cacheKey)) {
      res.status(400).json({ saved: false, error: 'Invalid cache key' });
      return;
    }

    const doc = req.body?.document;
    if (!isValidCachedPdfDocument(doc) || doc.cacheKey !== cacheKey) {
      res.status(400).json({ saved: false, error: 'Invalid cached PDF document payload' });
      return;
    }

    setServerMemoryPdfCache(cacheKey, doc);
    const persistedToSupabase = await writeSupabasePdfCache(cacheKey, doc);

    res.json({
      saved: true,
      persistedToSupabase,
      chunks: doc.chunks.length,
    });
  });

  app.post('/api/quiz/generate', async (req, res) => {
    req.setTimeout(OVERALL_TIME_CAP_MS + 15_000);
    res.setTimeout(OVERALL_TIME_CAP_MS + 15_000);

    try {
      const body = (req.body || {}) as QuizGenerateBody;

      const mode =
        body.mode === 'mcq' || body.mode === 'important-questions' || body.mode === 'both'
          ? body.mode
          : 'both';
      const difficulty =
        body.difficulty === 'easy' || body.difficulty === 'medium' || body.difficulty === 'hard'
          ? body.difficulty
          : 'medium';

      const mcqCount =
        mode === 'important-questions'
          ? 0
          : Math.min(15, Math.max(3, Number(body.mcqCount) || 8));
      const importantCount =
        mode === 'mcq'
          ? 0
          : Math.min(10, Math.max(3, Number(body.importantCount) || 5));

      const hasText = typeof body.extractedText === 'string' && body.extractedText.trim().length >= 80;
      const hasPdfBase64 = typeof body.pdfBase64 === 'string' && body.pdfBase64.length > 100;
      const hasPageImages =
        Array.isArray(body.pageImages) &&
        body.pageImages.length > 0 &&
        body.pageImages.every((img) => typeof img === 'string' && img.length > 50);

      if (!hasText && !hasPdfBase64 && !hasPageImages) {
        res.status(400).json({
          error:
            'No readable PDF content was received. Please ensure the selected PDF is accessible and contains legible text or scanned pages.',
          code: 'INVALID_INPUT',
          retryable: false,
        });
        return;
      }

      const textCap = computeServerTextCap(mcqCount, importantCount);
      const sanitizedText =
        hasText && body.extractedText
          ? trimExtractedTextBalanced(body.extractedText, textCap)
          : '';

      const contentFingerprintSource = hasText
        ? sanitizedText
        : hasPdfBase64 && body.pdfBase64
        ? `${body.pdfBase64.length}:${body.pdfBase64.slice(0, 256)}:${body.pdfBase64.slice(-256)}`
        : `${body.pageImages?.length || 0}:${(body.pageImages?.[0] || '').slice(0, 256)}`;

      const dedupeKey = buildRequestDedupeKey(
        body,
        mode,
        difficulty,
        mcqCount,
        importantCount,
        contentFingerprintSource
      );

      // Server-side in-flight deduplication: reuse active identical generation promise
      const existingPromise = inFlightQuizRequests.get(dedupeKey);
      if (existingPromise) {
        console.log('[Quiz Generator API] Deduplicating concurrent identical quiz request');
        const sharedResult = await existingPromise;
        res.json(sharedResult);
        return;
      }

      const generationTask = (async (): Promise<QuizSuccessPayload> => {
        const ai = getGeminiClient();
        const deadlineMs = Date.now() + OVERALL_TIME_CAP_MS;

        const contextLine = [
          body.materialTitle || body.fileName || 'PDF Notes',
          body.subjectName
            ? `${body.subjectName}${body.subjectCode ? ` (${body.subjectCode})` : ''}`
            : null,
          body.unitLabel || null,
        ]
          .filter(Boolean)
          .join(' | ');

        const difficultyRule =
          difficulty === 'easy'
            ? 'definitions & direct recall'
            : difficulty === 'hard'
            ? 'multi-step reasoning, derivations & edge cases'
            : 'conceptual understanding, comparisons & formula usage';

        // Lean, strict PDF-only grounding system prompt
        const systemInstruction = `You are an engineering exam author. Use ONLY the provided PDF text. Never invent facts not present in the PDF. Cite accurate page numbers from [Page N] markers (e.g. "Page 3"). Each MCQ needs 4 distinct options (no A/B/C/D prefixes), 1 correctIndex (0-3), and a brief PDF-backed explanation. Important questions use marks 2 (short), 5 (medium), or 10 (long) with concise PDF-backed modelAnswer and 3-4 keyPoints. Difficulty (${difficulty}): ${difficultyRule}. Return valid JSON matching the schema.`;

        const userPrompt = `Context (label only): ${contextLine}
Generate strictly from the PDF below:
- mcqs: ${mcqCount}${mcqCount === 0 ? ' (return [])' : ''}
- importantQuestions: ${importantCount}${importantCount === 0 ? ' (return [])' : ''}
- difficulty: ${difficulty}`;

        const parts: Array<
          | { text: string }
          | { inlineData: { mimeType: string; data: string } }
        > = [];

        if (hasText && sanitizedText) {
          parts.push({
            text: `${userPrompt}\n\n--- PDF TEXT ---\n${sanitizedText}\n--- END ---`,
          });
        } else if (hasPdfBase64 && body.pdfBase64) {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: body.pdfBase64,
            },
          });
          parts.push({ text: userPrompt });
        } else if (hasPageImages && body.pageImages) {
          const limitedImages = body.pageImages.slice(0, 6);
          limitedImages.forEach((imgBase64, idx) => {
            parts.push({ text: `[Page ${idx + 1}]` });
            parts.push({
              inlineData: {
                mimeType: 'image/jpeg',
                data: imgBase64,
              },
            });
          });
          parts.push({ text: userPrompt });
        }

        const executeModelAndParse = async (
          modelName: string,
          useLowThinking: boolean,
          abortSignal: AbortSignal
        ): Promise<{ data: Record<string, any>; repaired: boolean }> => {
          const config: Record<string, any> = {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: QUIZ_RESPONSE_SCHEMA,
            maxOutputTokens: computeMaxOutputTokens(mcqCount, importantCount, useLowThinking),
            abortSignal,
          };
          if (useLowThinking) {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const response = await ai.models.generateContent({
            model: modelName,
            contents: { parts },
            config,
          });

          const rawText = (response?.text ?? '').trim();
          if (!rawText) {
            const emptyErr: any = new Error('The AI model returned an empty response.');
            emptyErr.code = 'EMPTY_MODEL_RESPONSE';
            throw emptyErr;
          }

          const parsedResult = parseJsonFromModelResponse(rawText);
          const rawMcqs = Array.isArray(parsedResult.data.mcqs) ? parsedResult.data.mcqs : [];
          const rawImportant = Array.isArray(parsedResult.data.importantQuestions)
            ? parsedResult.data.importantQuestions
            : [];

          if (
            (mcqCount > 0 && rawMcqs.length === 0 && importantCount === 0) ||
            (importantCount > 0 && rawImportant.length === 0 && mcqCount === 0) ||
            (rawMcqs.length === 0 && rawImportant.length === 0)
          ) {
            const emptyItemsErr: any = new Error(
              'The AI model did not return valid quiz questions from the document.'
            );
            emptyItemsErr.code = 'EMPTY_MODEL_RESPONSE';
            throw emptyItemsErr;
          }

          return parsedResult;
        };

        let parsedOutcome: { data: Record<string, any>; repaired: boolean };
        let modelUsed = PRIMARY_QUIZ_MODEL;
        const now = Date.now();
        let primaryHitDailyQuota = now < primaryQuotaCooldownUntil;
        const primaryInBusyCooldown = now < primaryBusyCooldownUntil;

        if (primaryHitDailyQuota || primaryInBusyCooldown) {
          console.log(
            `[Quiz Generator API] Routing directly to ${FALLBACK_QUIZ_MODEL} (${primaryHitDailyQuota ? 'primary daily quota cooldown' : 'primary busy cooldown'} active)`
          );
          modelUsed = FALLBACK_QUIZ_MODEL;
          try {
            parsedOutcome = await callGeminiWithRetry(
              (signal) => executeModelAndParse(FALLBACK_QUIZ_MODEL, false, signal),
              {
                maxRetries: MAX_RETRIES_PER_MODEL,
                baseDelayMs: 1_500,
                label: FALLBACK_QUIZ_MODEL,
                deadlineMs,
              }
            );
          } catch (fallbackErr: any) {
            if (primaryHitDailyQuota) {
              (fallbackErr as any).primaryHitDailyQuota = true;
            }
            throw fallbackErr;
          }
        } else {
          try {
            parsedOutcome = await callGeminiWithRetry(
              (signal) => executeModelAndParse(PRIMARY_QUIZ_MODEL, true, signal),
              {
                maxRetries: MAX_RETRIES_PER_MODEL,
                baseDelayMs: 1_200,
                label: PRIMARY_QUIZ_MODEL,
                deadlineMs,
              }
            );
          } catch (primaryErr: any) {
            if (isDailyQuotaExhaustedError(primaryErr)) {
              primaryHitDailyQuota = true;
              primaryQuotaCooldownUntil = Date.now() + DAILY_QUOTA_COOLDOWN_MS;
            } else if (isServiceUnavailableError(primaryErr)) {
              primaryBusyCooldownUntil = Date.now() + PRIMARY_BUSY_COOLDOWN_MS;
            }
            if (!shouldFallbackToLite(primaryErr)) {
              throw primaryErr;
            }
            console.log(
              `[Quiz Generator API] Switching from ${PRIMARY_QUIZ_MODEL} (${getErrorStatus(primaryErr) || primaryErr?.code || 'transient'}) to ${FALLBACK_QUIZ_MODEL}`
            );
            modelUsed = FALLBACK_QUIZ_MODEL;
            try {
              parsedOutcome = await callGeminiWithRetry(
                (signal) => executeModelAndParse(FALLBACK_QUIZ_MODEL, false, signal),
                {
                  maxRetries: MAX_RETRIES_PER_MODEL,
                  baseDelayMs: 1_500,
                  label: FALLBACK_QUIZ_MODEL,
                  deadlineMs,
                }
              );
            } catch (fallbackErr: any) {
              (fallbackErr as any).primaryHitDailyQuota = primaryHitDailyQuota;
              throw fallbackErr;
            }
          }
        }

        const parsed = parsedOutcome.data;

        // Normalize and sanitize structured output (assigns deterministic id & mcq difficulty)
        const mcqs = Array.isArray(parsed.mcqs)
          ? parsed.mcqs
              .filter(
                (q: any) =>
                  q &&
                  typeof q.question === 'string' &&
                  q.question.trim().length > 0 &&
                  Array.isArray(q.options) &&
                  q.options.length >= 2
              )
              .map((q: any, idx: number) => {
                const opts = q.options
                  .slice(0, 4)
                  .map((o: any) => String(o ?? '').trim())
                  .filter(Boolean);
                const safeCorrect =
                  typeof q.correctIndex === 'number' &&
                  Number.isInteger(q.correctIndex) &&
                  q.correctIndex >= 0 &&
                  q.correctIndex < opts.length
                    ? q.correctIndex
                    : 0;
                return {
                  id: `mcq-${idx + 1}`,
                  question: String(q.question).trim(),
                  options: opts,
                  correctIndex: safeCorrect,
                  explanation: String(q.explanation || '').trim(),
                  pageReference: String(q.pageReference || 'PDF Notes').trim(),
                  difficulty:
                    q.difficulty === 'easy' || q.difficulty === 'medium' || q.difficulty === 'hard'
                      ? q.difficulty
                      : difficulty,
                };
              })
              .filter((q: any) => q.options.length >= 2)
          : [];

        const importantQuestions = Array.isArray(parsed.importantQuestions)
          ? parsed.importantQuestions
              .filter((q: any) => q && typeof q.question === 'string' && q.question.trim().length > 0)
              .map((q: any, idx: number) => {
                const qType =
                  q.questionType === 'short' || q.questionType === 'medium' || q.questionType === 'long'
                    ? q.questionType
                    : 'medium';
                const defaultMarks = qType === 'short' ? 2 : qType === 'long' ? 10 : 5;
                return {
                  id: `imp-${idx + 1}`,
                  question: String(q.question).trim(),
                  questionType: qType,
                  marks: Number(q.marks) || defaultMarks,
                  modelAnswer: String(q.modelAnswer || '').trim(),
                  keyPoints: Array.isArray(q.keyPoints)
                    ? q.keyPoints.map((kp: any) => String(kp ?? '').trim()).filter(Boolean)
                    : [],
                  pageReference: String(q.pageReference || 'PDF Notes').trim(),
                };
              })
          : [];

        if (mcqs.length === 0 && importantQuestions.length === 0) {
          const incompleteErr: any = new Error(
            'AI server returned an incomplete response. Please click Try Again.'
          );
          incompleteErr.status = 503;
          incompleteErr.code = 'EMPTY_MODEL_RESPONSE';
          throw incompleteErr;
        }

        return {
          documentSummary: String(parsed.documentSummary || '').trim(),
          topicsCovered: Array.isArray(parsed.topicsCovered)
            ? parsed.topicsCovered.map((t: any) => String(t ?? '').trim()).filter(Boolean)
            : [],
          mcqs,
          importantQuestions,
          meta: {
            generatedAt: new Date().toISOString(),
            totalPages: body.totalPages || null,
            analyzedPages: body.analyzedPages || null,
            extractionMode: hasText ? 'text' : hasPdfBase64 ? 'pdf-vision' : 'page-vision',
            modelUsed,
            ...(parsedOutcome.repaired ? { repairedJson: true } : {}),
          },
        };
      })();

      inFlightQuizRequests.set(dedupeKey, generationTask);

      try {
        const result = await generationTask;
        res.json(result);
      } finally {
        inFlightQuizRequests.delete(dedupeKey);
      }
    } catch (err: any) {
      const status = getErrorStatus(err) || 500;
      const msg = extractReadableErrorMessage(err);

      if (isAuthOrKeyError(err)) {
        console.log(`[Quiz Generator API] Handled auth/key error (${status})`);
        res.status(status === 401 ? 401 : 403).json({
          error:
            'Gemini API key is missing or invalid. Please check your API key in Settings > Secrets.',
          code: 'INVALID_API_KEY',
          retryable: false,
        });
        return;
      }
      if (status === 400) {
        console.log('[Quiz Generator API] Handled 400 bad request (no retry)');
        res.status(400).json({
          error: msg || 'The request could not be processed. Please try a different PDF or settings.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }
      if (isServiceUnavailableError(err)) {
        console.log('[Quiz Generator API] Handled upstream 503 high-demand response');
        res.status(503).json({
          error: err?.primaryHitDailyQuota
            ? 'Both AI models are temporarily unavailable (primary daily free-tier limit reached and fallback is under high demand). Your PDF is cached — click Try Again in a few seconds.'
            : 'AI server is busy right now. Your PDF is cached — click Try Again in a few seconds.',
          code: 'SERVICE_UNAVAILABLE',
          retryable: true,
        });
        return;
      }
      if (isTimeoutError(err)) {
        console.log('[Quiz Generator API] Handled timeout response');
        res.status(504).json({
          error: 'The AI server took too long to respond. Your PDF is cached — click Try Again.',
          code: 'TIMEOUT',
          retryable: true,
        });
        return;
      }
      if (isRateLimitError(err)) {
        console.log('[Quiz Generator API] Handled upstream 429 quota response');
        res.status(429).json({
          error:
            'AI generation quota is temporarily reached. Please wait a moment and click Try Again, or check your API key quota in Settings > Secrets.',
          code: 'RATE_LIMITED',
          retryable: false,
        });
        return;
      }

      console.error(`[Quiz Generator API Error] status=${status} code=${err?.code || 'unknown'} msg=${msg}`);
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: msg || 'Failed to generate quiz from PDF. Please click Try Again.',
        code: err?.code || 'GENERATION_FAILED',
        retryable: true,
      });
    }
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
