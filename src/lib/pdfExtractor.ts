import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Material } from '../types';
import { getMaterialSignedUrl } from './supabase';

// Configure PDF.js worker identically to PdfCanvasViewer
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
  }
}

export interface PdfPageChunk {
  pageNumber: number;
  unitHint: number | null;
  text: string;
}

export interface CachedPdfDocument {
  version: 1;
  cacheKey: string;
  materialId: string;
  totalPages: number;
  analyzedPages: number;
  extractedAt: string;
  chunks: PdfPageChunk[];
}

export interface ExtractedPdfContent {
  cacheKey: string;
  strategy: 'text' | 'pdf-inline' | 'page-images';
  chunks?: PdfPageChunk[];
  extractedText?: string;
  pdfBase64?: string;
  pageImages?: string[];
  totalPages: number;
  analyzedPages: number;
  fromCache?: boolean;
  cacheSource?: 'memory' | 'indexeddb' | 'server' | 'fresh';
}

export interface QuizScopeOptions {
  unitNumber?: number | 'all';
  unitTitle?: string;
  keyTopics?: string[];
  mode?: 'both' | 'mcq' | 'important-questions';
  mcqCount?: number;
  importantCount?: number;
}

export interface ScopedContentResult {
  extractedText: string;
  selectedPages: number;
  totalPagesWithText: number;
  matchedUnitChunks: number;
  charCount: number;
}

const MAX_DIGITAL_SCAN_PAGES = 80;
const PAGE_EXTRACT_BATCH_SIZE = 6;
const MIN_TEXT_CHARS_FOR_TEXT_MODE = 220;
const MAX_INLINE_PDF_BYTES = 3 * 1024 * 1024; // 3 MB (~4 MB base64 JSON, safely under Vercel's 4.5 MB body limit)
const MAX_RENDERED_SCAN_PAGES = 6;
const PDF_DOWNLOAD_TIMEOUT_MS = 30_000;
const CACHE_FETCH_TIMEOUT_MS = 3_500;
const MAX_CACHE_ENTRIES = 16;

// IndexedDB config for persistent browser-side chunk caching across page reloads
const IDB_NAME = 'nottora_pdf_chunk_cache';
const IDB_STORE = 'pdf_chunks';
const IDB_VERSION = 1;

// In-memory LRU cache keyed by deterministic file ID + content fingerprint
const extractionCache = new Map<string, ExtractedPdfContent>();

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildPdfCacheKey(material: Material): string {
  const safeId = String(material.id || 'mat')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 36);
  const fingerprintSource = [
    material.id || '',
    material.filePath || material.fileUrl || '',
    material.fileName || '',
    material.fileSize || '',
    material.updatedAt || '',
  ].join('|');
  return `${safeId || 'pdf'}_${fnv1aHash(fingerprintSource)}`;
}

function getMemoryCache(key: string): ExtractedPdfContent | null {
  const cached = extractionCache.get(key);
  if (!cached) return null;
  extractionCache.delete(key);
  extractionCache.set(key, cached);
  return { ...cached, fromCache: true, cacheSource: 'memory' };
}

function setMemoryCache(key: string, value: ExtractedPdfContent): void {
  if (extractionCache.has(key)) {
    extractionCache.delete(key);
  } else if (extractionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = extractionCache.keys().next().value;
    if (oldestKey) extractionCache.delete(oldestKey);
  }
  extractionCache.set(key, { ...value, fromCache: false });
}

function openChunkDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIndexedDbCache(cacheKey: string): Promise<CachedPdfDocument | null> {
  const db = await openChunkDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const val = req.result as CachedPdfDocument | undefined;
        db.close();
        if (val && val.version === 1 && Array.isArray(val.chunks) && val.chunks.length > 0) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIndexedDbCache(doc: CachedPdfDocument): Promise<void> {
  const db = await openChunkDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(doc);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readServerPdfCache(cacheKey: string): Promise<CachedPdfDocument | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CACHE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`/api/quiz/pdf-cache/${encodeURIComponent(cacheKey)}`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (
      data &&
      data.cached === true &&
      data.document &&
      data.document.version === 1 &&
      Array.isArray(data.document.chunks) &&
      data.document.chunks.length > 0
    ) {
      return data.document as CachedPdfDocument;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function writeServerPdfCache(doc: CachedPdfDocument): void {
  // Fire-and-forget so persisting cache never delays quiz generation
  fetch(`/api/quiz/pdf-cache/${encodeURIComponent(doc.cacheKey)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document: doc }),
  }).catch(() => {
    // Non-fatal: browser cache still retains chunks
  });
}

function romanToNumber(roman: string): number | null {
  const normalized = roman.trim().toUpperCase();
  const map: Record<string, number> = {
    I: 1,
    II: 2,
    III: 3,
    IV: 4,
    V: 5,
    VI: 6,
    VII: 7,
    VIII: 8,
  };
  return map[normalized] ?? null;
}

/**
 * Detects explicit unit/module heading markers on a page (e.g., "UNIT 2", "Unit - III", "Module 1").
 */
function detectExplicitUnitOnPage(pageText: string): number | null {
  const headSlice = pageText.slice(0, 600);
  const match = headSlice.match(
    /(?:^|\n)\s*(?:UNIT|MODULE|CHAPTER)\s*[-–—:#.]?\s*([1-8]|VIII|VII|VI|IV|V|III|II|I)\b/i
  );
  if (!match || !match[1]) return null;
  const token = match[1].trim();
  if (/^\d+$/.test(token)) {
    const num = Number(token);
    return num >= 1 && num <= 8 ? num : null;
  }
  return romanToNumber(token);
}

/**
 * Assigns unit hints across sequential pages whenever explicit unit headers exist.
 */
function annotateChunksWithUnitHints(
  rawPages: Array<{ pageNumber: number; text: string }>,
  defaultUnitNumber?: number
): PdfPageChunk[] {
  let activeUnit: number | null = null;
  let explicitMarkerCount = 0;

  const firstPass = rawPages.map((page) => {
    const detected = detectExplicitUnitOnPage(page.text);
    if (detected !== null) {
      activeUnit = detected;
      explicitMarkerCount++;
    }
    return {
      pageNumber: page.pageNumber,
      unitHint: activeUnit,
      text: page.text,
    };
  });

  // If the PDF is already a dedicated single-unit file with no explicit headers, tag all pages with its unitNumber
  if (explicitMarkerCount === 0 && typeof defaultUnitNumber === 'number') {
    return firstPass.map((chunk) => ({
      ...chunk,
      unitHint: defaultUnitNumber,
    }));
  }

  return firstPass;
}

function tokenizeKeywords(text: string): string[] {
  const stopWords = new Set([
    'unit',
    'chapter',
    'module',
    'notes',
    'introduction',
    'basics',
    'concept',
    'concepts',
    'engineering',
    'with',
    'from',
    'that',
    'this',
    'into',
    'their',
    'using',
    'based',
    'study',
    'part',
  ]);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));
}

function computeScopedCharBudget(scope: QuizScopeOptions): number {
  const mode = scope.mode || 'both';
  const mcqCount = mode === 'important-questions' ? 0 : Math.max(0, scope.mcqCount ?? 8);
  const impCount = mode === 'mcq' ? 0 : Math.max(0, scope.importantCount ?? 5);
  // Lean dynamic cap: ~12,000 chars for light quizzes up to 22,000 chars max for full 15 MCQ + 10 Imp quizzes
  const computed = 9_500 + mcqCount * 420 + impCount * 850;
  return Math.max(12_000, Math.min(22_000, computed));
}

/**
 * Selects only the chunks relevant to the chosen unit and quiz scope,
 * applying a tight character budget while preserving ascending page order and [Page N] markers.
 */
export function selectScopedChunksForQuiz(
  chunks: PdfPageChunk[],
  scope: QuizScopeOptions
): ScopedContentResult {
  const nonEmptyChunks = chunks.filter((c) => c.text && c.text.trim().length > 0);
  if (nonEmptyChunks.length === 0) {
    return {
      extractedText: '',
      selectedPages: 0,
      totalPagesWithText: 0,
      matchedUnitChunks: 0,
      charCount: 0,
    };
  }

  const maxChars = computeScopedCharBudget(scope);
  const distinctDetectedUnits = new Set(
    nonEmptyChunks.map((c) => c.unitHint).filter((u): u is number => typeof u === 'number')
  );

  // 1. If a specific unit is requested and the PDF spans multiple units, keep ONLY that unit's chunks
  let candidateChunks = nonEmptyChunks;
  let matchedUnitChunks = 0;

  if (typeof scope.unitNumber === 'number' && distinctDetectedUnits.size > 1) {
    const unitMatched = nonEmptyChunks.filter((c) => c.unitHint === scope.unitNumber);
    if (unitMatched.length > 0) {
      candidateChunks = unitMatched;
      matchedUnitChunks = unitMatched.length;
    }
  } else if (typeof scope.unitNumber === 'number') {
    matchedUnitChunks = nonEmptyChunks.filter((c) => c.unitHint === scope.unitNumber).length;
  }

  // Format each chunk with explicit [Page N] marker
  const formatChunk = (c: PdfPageChunk) => `[Page ${c.pageNumber}]\n${c.text.trim()}`;

  // Fast path: all candidate chunks fit within the lean character budget
  const fullFormatted = candidateChunks.map(formatChunk);
  const fullJoined = fullFormatted.join('\n\n');
  if (fullJoined.length <= maxChars) {
    return {
      extractedText: fullJoined,
      selectedPages: candidateChunks.length,
      totalPagesWithText: nonEmptyChunks.length,
      matchedUnitChunks,
      charCount: fullJoined.length,
    };
  }

  // 2. Score chunks by scope keyword relevance (unitTitle + keyTopics) + balanced spread across pages
  const scopeKeywords = new Set<string>([
    ...tokenizeKeywords(scope.unitTitle || ''),
    ...(scope.keyTopics || []).flatMap(tokenizeKeywords),
  ]);

  const scored = candidateChunks.map((chunk, index) => {
    const lower = chunk.text.toLowerCase();
    let keywordHits = 0;
    if (scopeKeywords.size > 0) {
      for (const kw of scopeKeywords) {
        if (lower.includes(kw)) keywordHits++;
      }
    }
    // Favor substantive pages over nearly-empty cover/index pages
    const densityBonus = Math.min(2, chunk.text.length / 900);
    // Boost pages explicitly carrying the selected unit hint
    const unitBonus =
      typeof scope.unitNumber === 'number' && chunk.unitHint === scope.unitNumber ? 2 : 0;

    return {
      index,
      chunk,
      formatted: fullFormatted[index],
      score: keywordHits * 3 + densityBonus + unitBonus,
    };
  });

  // Always anchor evenly spaced pages across the unit so coverage stays broad, then fill remaining budget with highest-scoring chunks
  const avgLen = fullJoined.length / candidateChunks.length;
  const approxTargetCount = Math.max(3, Math.floor(maxChars / Math.max(avgLen, 750)));
  const pickedSet = new Set<number>();

  // First pick highest-relevance chunks up to ~60% of slots (if scope keywords matched)
  const sortedByScore = [...scored].sort((a, b) => b.score - a.score || a.index - b.index);
  const topSlotLimit =
    scopeKeywords.size > 0 ? Math.max(2, Math.ceil(approxTargetCount * 0.6)) : 0;

  for (let i = 0; i < sortedByScore.length && pickedSet.size < topSlotLimit; i++) {
    if (sortedByScore[i].score > 2.2) {
      pickedSet.add(sortedByScore[i].index);
    }
  }

  // Fill remaining slots with evenly distributed pages across the selected unit/document
  const step = Math.max(1, candidateChunks.length / approxTargetCount);
  pickedSet.add(0);
  for (let pos = 0; pos < candidateChunks.length && pickedSet.size < approxTargetCount + 2; pos += step) {
    pickedSet.add(Math.min(candidateChunks.length - 1, Math.floor(pos)));
  }
  pickedSet.add(candidateChunks.length - 1);

  // Assemble in ascending page order within the exact character cap
  const orderedIndices = Array.from(pickedSet).sort((a, b) => a - b);
  const selectedBlocks: string[] = [];
  let runningLen = 0;

  for (const idx of orderedIndices) {
    const block = fullFormatted[idx];
    if (!block) continue;
    const remaining = maxChars - runningLen;
    if (remaining <= 220) break;
    const clipped = block.length > remaining ? block.slice(0, remaining) : block;
    selectedBlocks.push(clipped);
    runningLen += clipped.length + 2;
  }

  const finalText = selectedBlocks.join('\n\n').slice(0, maxChars);

  return {
    extractedText: finalText,
    selectedPages: selectedBlocks.length,
    totalPagesWithText: nonEmptyChunks.length,
    matchedUnitChunks,
    charCount: finalText.length,
  };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(chunk));
  }
  return btoa(binary);
}

async function extractTextFromSinglePage(pdfDoc: any, pageNum: number): Promise<{ pageNumber: number; text: string }> {
  const page = await pdfDoc.getPage(pageNum);
  const textContent = await page.getTextContent();

  const lines: string[] = [];
  let currentLine = '';

  for (const item of textContent.items as any[]) {
    const str = typeof item.str === 'string' ? item.str : '';
    if (!str) continue;
    currentLine += str;
    if (item.hasEOL) {
      const trimmedLine = currentLine.replace(/\s+/g, ' ').trim();
      if (trimmedLine) lines.push(trimmedLine);
      currentLine = '';
    } else {
      currentLine += ' ';
    }
  }
  if (currentLine.trim()) {
    lines.push(currentLine.replace(/\s+/g, ' ').trim());
  }

  return {
    pageNumber: pageNum,
    text: lines.join('\n').trim(),
  };
}

/**
 * Fetches an uploaded PDF material from Supabase Storage (via signed URL)
 * and extracts structured page/unit chunks once, caching across memory, IndexedDB,
 * and server/Supabase cache so refreshes and retries skip re-downloading/re-parsing.
 */
export async function extractPdfContentForQuiz(
  material: Material,
  onProgress?: (status: string) => void
): Promise<ExtractedPdfContent> {
  const cacheKey = buildPdfCacheKey(material);

  // Tier 1: In-memory cache (0ms)
  const memCached = getMemoryCache(cacheKey);
  if (memCached) {
    onProgress?.('Loaded cached PDF chunks...');
    return memCached;
  }

  // Tier 2: Browser IndexedDB persistent chunk cache (survives page reloads)
  const idbCached = await readIndexedDbCache(cacheKey);
  if (idbCached) {
    onProgress?.('Loaded saved PDF chunks from cache...');
    const result: ExtractedPdfContent = {
      cacheKey,
      strategy: 'text',
      chunks: idbCached.chunks,
      totalPages: idbCached.totalPages,
      analyzedPages: idbCached.analyzedPages,
      fromCache: true,
      cacheSource: 'indexeddb',
    };
    setMemoryCache(cacheKey, result);
    // Warm server cache in the background if not yet present
    writeServerPdfCache(idbCached);
    return result;
  }

  // Tier 3: Server / Supabase shared chunk cache
  onProgress?.('Checking shared PDF cache...');
  const serverCached = await readServerPdfCache(cacheKey);
  if (serverCached) {
    onProgress?.('Loaded cached PDF chunks...');
    const result: ExtractedPdfContent = {
      cacheKey,
      strategy: 'text',
      chunks: serverCached.chunks,
      totalPages: serverCached.totalPages,
      analyzedPages: serverCached.analyzedPages,
      fromCache: true,
      cacheSource: 'server',
    };
    setMemoryCache(cacheKey, result);
    writeIndexedDbCache(serverCached).catch(() => {});
    return result;
  }

  onProgress?.('Reading PDF — resolving secure link...');

  const sourceTarget = material.filePath || material.fileUrl;
  if (!sourceTarget) {
    throw new Error('This material does not have a valid PDF file URL.');
  }

  let resolvedUrl = sourceTarget;
  try {
    resolvedUrl = await getMaterialSignedUrl(sourceTarget, 3600);
  } catch (err) {
    console.warn('[pdfExtractor] Signed URL fallback:', err);
  }

  if (!resolvedUrl) {
    throw new Error('Unable to resolve a downloadable URL for this PDF.');
  }

  onProgress?.('Reading PDF — downloading document...');
  const controller = new AbortController();
  const downloadTimer = setTimeout(() => controller.abort(), PDF_DOWNLOAD_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(resolvedUrl, { signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Timed out while downloading the PDF. Please check your connection and try again.');
    }
    throw new Error('Could not download the selected PDF file. Please check your network and try again.');
  } finally {
    clearTimeout(downloadTimer);
  }

  if (!response.ok) {
    throw new Error(`Could not fetch PDF file (HTTP ${response.status}). Please try again.`);
  }

  const arrayBuffer = await response.arrayBuffer();
  if (!arrayBuffer || arrayBuffer.byteLength === 0) {
    throw new Error('The downloaded PDF file is empty.');
  }

  const rawBytes = new Uint8Array(arrayBuffer);

  // Clone bytes so PDF.js worker does not detach rawBytes
  const workerBytes = new Uint8Array(rawBytes.byteLength);
  workerBytes.set(rawBytes);

  onProgress?.('Reading PDF — parsing pages...');

  const cMapUrl = import.meta.env.DEV
    ? '/node_modules/pdfjs-dist/cmaps/'
    : `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/cmaps/`;
  const standardFontDataUrl = import.meta.env.DEV
    ? '/node_modules/pdfjs-dist/standard_fonts/'
    : `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/standard_fonts/`;

  const loadingTask = pdfjsLib.getDocument({
    data: workerBytes,
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    enableXfa: false,
  });

  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  try {
    const pagesToInspect = Math.min(totalPages, MAX_DIGITAL_SCAN_PAGES);
    const extractedPages: Array<{ pageNumber: number; text: string }> = [];

    // Extract pages in small concurrent batches for much faster parsing
    for (let batchStart = 1; batchStart <= pagesToInspect; batchStart += PAGE_EXTRACT_BATCH_SIZE) {
      const batchEnd = Math.min(pagesToInspect, batchStart + PAGE_EXTRACT_BATCH_SIZE - 1);
      onProgress?.(`Reading PDF — pages ${batchStart}–${batchEnd} of ${pagesToInspect}...`);

      const batchPromises: Array<Promise<{ pageNumber: number; text: string }>> = [];
      for (let pageNum = batchStart; pageNum <= batchEnd; pageNum++) {
        batchPromises.push(extractTextFromSinglePage(pdfDoc, pageNum));
      }

      const batchResults = await Promise.all(batchPromises);
      for (const pageResult of batchResults) {
        if (pageResult.text.length > 0) {
          extractedPages.push(pageResult);
        }
      }
    }

    const totalMeaningfulChars = extractedPages.reduce(
      (sum, p) => sum + p.text.replace(/\s+/g, '').length,
      0
    );

    // Case 1: Digital PDF with usable selectable text -> store structured page/unit chunks
    if (totalMeaningfulChars >= MIN_TEXT_CHARS_FOR_TEXT_MODE) {
      const chunks = annotateChunksWithUnitHints(extractedPages, material.unitNumber);

      const cacheDoc: CachedPdfDocument = {
        version: 1,
        cacheKey,
        materialId: material.id,
        totalPages,
        analyzedPages: pagesToInspect,
        extractedAt: new Date().toISOString(),
        chunks,
      };

      const result: ExtractedPdfContent = {
        cacheKey,
        strategy: 'text',
        chunks,
        totalPages,
        analyzedPages: pagesToInspect,
        fromCache: false,
        cacheSource: 'fresh',
      };

      setMemoryCache(cacheKey, result);
      writeIndexedDbCache(cacheDoc).catch(() => {});
      writeServerPdfCache(cacheDoc);

      return result;
    }

    // Case 2: Scanned / handwritten PDF -> send inline PDF if <= 6MB
    if (rawBytes.byteLength <= MAX_INLINE_PDF_BYTES) {
      onProgress?.('Scanned PDF detected — preparing visual analysis...');
      const result: ExtractedPdfContent = {
        cacheKey,
        strategy: 'pdf-inline',
        pdfBase64: uint8ArrayToBase64(rawBytes),
        totalPages,
        analyzedPages: totalPages,
        fromCache: false,
        cacheSource: 'fresh',
      };
      setMemoryCache(cacheKey, result);
      return result;
    }

    // Case 3: Large scanned PDF (> 6MB) -> render up to 6 pages to compact JPEGs
    const pagesToRender = Math.min(totalPages, MAX_RENDERED_SCAN_PAGES);
    const pageImages: string[] = [];

    for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
      onProgress?.(`Preparing scanned page ${pageNum} of ${pagesToRender}...`);
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1.0 });
      const targetScale = Math.min(1.25, 880 / Math.max(baseViewport.width, 1));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
      const base64Data = dataUrl.split(',')[1];
      if (base64Data) {
        pageImages.push(base64Data);
      }
    }

    if (pageImages.length === 0) {
      throw new Error('Could not extract readable text or page visuals from this PDF.');
    }

    const result: ExtractedPdfContent = {
      cacheKey,
      strategy: 'page-images',
      pageImages,
      totalPages,
      analyzedPages: pageImages.length,
      fromCache: false,
      cacheSource: 'fresh',
    };
    setMemoryCache(cacheKey, result);
    return result;
  } finally {
    try {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    } catch {
      // ignore cleanup errors
    }
  }
}
