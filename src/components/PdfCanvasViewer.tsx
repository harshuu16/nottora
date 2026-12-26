import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RefreshCw,
  AlertCircle,
  Loader2,
  Download,
} from 'lucide-react';

// Configure the worker URL for pdfjs-dist
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
  }
}

const RANGE_CHUNK_SIZE = 262_144; // 256 KB chunks cut serial HTTP round-trips by 4x
const MAX_CACHED_RANGE_CHUNKS = 120; // ~30 MB session cap across documents
const MAX_CACHED_DOC_META = 30;

/**
 * Safely verify whether a Uint8Array has a valid, non-detached underlying ArrayBuffer.
 */
function isBufferUsable(bytes: Uint8Array | undefined | null): boolean {
  if (!bytes) return false;
  if (bytes.byteLength === 0) return false;
  if (!bytes.buffer || bytes.buffer.byteLength === 0) return false;
  try {
    if ('detached' in bytes.buffer && (bytes.buffer as any).detached) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * Creates an independent Uint8Array with its own newly-allocated ArrayBuffer.
 * Guarantees transferring the clone's buffer to a Web Worker never detaches cached data.
 */
function cloneBytesForWorker(source: Uint8Array): Uint8Array {
  if (!isBufferUsable(source)) {
    throw new Error('Source byte buffer is empty or detached.');
  }
  const copy = new Uint8Array(source.byteLength);
  copy.set(source);
  return copy;
}

// In-session caches for full-file fallback, initial range metadata, and byte ranges
const pdfBytesCache = new Map<string, Uint8Array>();
const initialDocMetaCache = new Map<string, { totalLength: number; initialData: Uint8Array }>();
const rangeChunkCache = new Map<string, Uint8Array>();

function getCachedRangeChunk(key: string): Uint8Array | null {
  const hit = rangeChunkCache.get(key);
  if (!hit || !isBufferUsable(hit)) {
    if (hit) rangeChunkCache.delete(key);
    return null;
  }
  // LRU refresh
  rangeChunkCache.delete(key);
  rangeChunkCache.set(key, hit);
  return cloneBytesForWorker(hit);
}

function setCachedRangeChunk(key: string, data: Uint8Array): void {
  if (!isBufferUsable(data)) return;
  if (rangeChunkCache.has(key)) {
    rangeChunkCache.delete(key);
  } else if (rangeChunkCache.size >= MAX_CACHED_RANGE_CHUNKS) {
    const oldest = rangeChunkCache.keys().next().value;
    if (oldest) rangeChunkCache.delete(oldest);
  }
  rangeChunkCache.set(key, cloneBytesForWorker(data));
}

function setCachedDocMeta(key: string, meta: { totalLength: number; initialData: Uint8Array }): void {
  if (initialDocMetaCache.has(key)) {
    initialDocMetaCache.delete(key);
  } else if (initialDocMetaCache.size >= MAX_CACHED_DOC_META) {
    const oldest = initialDocMetaCache.keys().next().value;
    if (oldest) initialDocMetaCache.delete(oldest);
  }
  initialDocMetaCache.set(key, {
    totalLength: meta.totalLength,
    initialData: cloneBytesForWorker(meta.initialData),
  });
}

function evictDocumentCache(cacheKey: string): void {
  pdfBytesCache.delete(cacheKey);
  initialDocMetaCache.delete(cacheKey);
  const prefix = `${cacheKey}:`;
  for (const k of Array.from(rangeChunkCache.keys())) {
    if (k.startsWith(prefix)) {
      rangeChunkCache.delete(k);
    }
  }
}

/**
 * Custom PDFDataRangeTransport for Supabase Storage signed URLs with in-session range caching.
 */
class SupabaseRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private fileUrl: string;
  private cacheKey: string;
  private signal: AbortSignal;
  private onRangeReceived?: (bytesCount: number) => void;

  constructor(
    length: number,
    initialData: Uint8Array,
    fileUrl: string,
    cacheKey: string,
    signal: AbortSignal,
    onRangeReceived?: (bytesCount: number) => void
  ) {
    super(length, initialData);
    this.fileUrl = fileUrl;
    this.cacheKey = cacheKey;
    this.signal = signal;
    this.onRangeReceived = onRangeReceived;
  }

  requestDataRange(begin: number, end: number) {
    if (this.signal.aborted) return;

    const chunkKey = `${this.cacheKey}:${begin}-${end}`;
    const cachedChunk = getCachedRangeChunk(chunkKey);
    if (cachedChunk) {
      this.onRangeReceived?.(cachedChunk.byteLength);
      this.onDataRange(begin, cachedChunk);
      return;
    }

    fetch(this.fileUrl, {
      headers: { Range: `bytes=${begin}-${end - 1}` },
      signal: this.signal,
    })
      .then(async (res) => {
        if (!res.ok && res.status !== 206) {
          throw new Error(`Range request failed (HTTP ${res.status} ${res.statusText})`);
        }
        const buf = await res.arrayBuffer();
        if (this.signal.aborted) return;
        const bytes = new Uint8Array(buf);
        setCachedRangeChunk(chunkKey, bytes);
        this.onRangeReceived?.(bytes.byteLength);
        this.onDataRange(begin, bytes);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('[PdfCanvasViewer] Range request error:', err);
        }
      });
  }

  abort() {
    // Range transport abort
  }
}

interface PdfCanvasViewerProps {
  url: string;
  title: string;
  materialId?: string;
  filePath?: string;
  urlResolutionTimeMs?: number | null;
  onRefreshSignedUrl?: () => void;
  onDownload?: () => void;
  className?: string;
}

type LoadingState =
  | 'resolving-url'
  | 'loading-first-page'
  | 'rendering-pages'
  | 'ready'
  | 'error';

interface ActiveTaskInfo {
  pageNumber: number;
  task: any;
  promise: Promise<void>;
  canvas: HTMLCanvasElement;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  url,
  title,
  materialId,
  filePath,
  urlResolutionTimeMs,
  onRefreshSignedUrl,
  onDownload,
  className = '',
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.1);
  const [viewMode, setViewMode] = useState<'all' | 'single'>('all');
  const [firstPageReady, setFirstPageReady] = useState<boolean>(false);

  // Accurate loading & status states
  const [loadingState, setLoadingState] = useState<LoadingState>('loading-first-page');
  const [loadingMessage, setLoadingMessage] = useState<string>('Initializing document...');
  const [error, setError] = useState<string | null>(null);

  // Aspect ratio estimate (height / width)
  const [aspectRatio, setAspectRatio] = useState<number>(1.414);

 // DOM & PDF references
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRefs = useRef(new Map<number, HTMLCanvasElement>());
  const textLayerRefs = useRef(new Map<number, HTMLDivElement>());
  const activeRenderTasksRef = useRef(new Map<number, ActiveTaskInfo>());
  const activeTextTasksRef = useRef(new Map<number, pdfjsLib.TextLayer>());
  const canvasRenderTasksRef = useRef(new WeakMap<HTMLCanvasElement, ActiveTaskInfo>());
  const renderedPagesRef = useRef(new Set<number>());
  const renderedPageScalesRef = useRef(new Map<number, number>());
  const inProgressPageScalesRef = useRef(new Map<number, number>());
  const pageRenderOpIdsRef = useRef(new Map<number, number>());
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<any>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const isMountedRef = useRef<boolean>(true);

  const loadAttemptIdRef = useRef<number>(0);
  const loadStartTimeRef = useRef<number>(0);

  const getCacheKey = useCallback(() => {
    if (materialId) return `mat:${materialId}`;
    if (filePath) return `path:${filePath}`;
    try {
      const parsed = new URL(url);
      return `url:${parsed.origin}${parsed.pathname}`;
    } catch {
      return `url:${url.split('?')[0]}`;
    }
  }, [materialId, filePath, url]);

  const cancelActiveRenderTasks = useCallback(() => {
    const settlePromises: Promise<any>[] = [];
    activeRenderTasksRef.current.forEach(({ task, promise }) => {
      try {
        task.cancel();
      } catch {
        // ignore cancellation error
      }
      settlePromises.push(promise.catch(() => {}));
    });
    activeRenderTasksRef.current.clear();

    activeTextTasksRef.current.forEach((textTask) => {
      try {
        textTask.cancel();
      } catch {
        // ignore cancellation error
      }
    });
    activeTextTasksRef.current.clear();

    inProgressPageScalesRef.current.clear();
    return Promise.all(settlePromises);
  }, []);

  const renderPage = useCallback(
    async (pageNumber: number, canvas: HTMLCanvasElement) => {
      const doc = pdfDocRef.current;
      if (!doc || !isMountedRef.current || !canvas) return;

      if (
        renderedPagesRef.current.has(pageNumber) &&
        renderedPageScalesRef.current.get(pageNumber) === scale
      ) {
        return;
      }

      if (inProgressPageScalesRef.current.get(pageNumber) === scale) {
        return;
      }

      const renderOpId = (pageRenderOpIdsRef.current.get(pageNumber) || 0) + 1;
      pageRenderOpIdsRef.current.set(pageNumber, renderOpId);
      inProgressPageScalesRef.current.set(pageNumber, scale);

      const existingCanvasTask = canvasRenderTasksRef.current.get(canvas);
      if (existingCanvasTask) {
        try {
          existingCanvasTask.task.cancel();
        } catch {}
        try {
          await existingCanvasTask.promise;
        } catch {}
      }

      const existingPageTask = activeRenderTasksRef.current.get(pageNumber);
      if (existingPageTask && existingPageTask.canvas !== canvas) {
        try {
          existingPageTask.task.cancel();
        } catch {}
        try {
          await existingPageTask.promise;
        } catch {}
      }

      if (
        !isMountedRef.current ||
        pdfDocRef.current !== doc ||
        pageRenderOpIdsRef.current.get(pageNumber) !== renderOpId
      ) {
        return;
      }

      let renderTask: any = null;
      let textTask: pdfjsLib.TextLayer | null = null;

      try {
        const existingTextTask = activeTextTasksRef.current.get(pageNumber);
        if (existingTextTask) {
          try {
            existingTextTask.cancel();
          } catch {}
          activeTextTasksRef.current.delete(pageNumber);
        }

        const page = await doc.getPage(pageNumber);
        if (
          !isMountedRef.current ||
          pdfDocRef.current !== doc ||
          pageRenderOpIdsRef.current.get(pageNumber) !== renderOpId
        ) {
          inProgressPageScalesRef.current.delete(pageNumber);
          return;
        }

        const containerWidth = containerRef.current?.clientWidth || 800;

        const unscaledViewport = page.getViewport({ scale: 1.0 });
        if (pageNumber === 1 && unscaledViewport.width > 0) {
          setAspectRatio(unscaledViewport.height / unscaledViewport.width);
        }

        let fitScale = (containerWidth - 48) / unscaledViewport.width;
        if (fitScale <= 0 || isNaN(fitScale)) fitScale = 1.0;
        fitScale = Math.min(fitScale, 1.4);

        const effectiveScale = fitScale * scale;
        const viewport = page.getViewport({ scale: effectiveScale });

        // Cap DPR at 1.75 so high-DPI mobile/Retina screens don't allocate massive 9x canvas buffers
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
        canvas.width = Math.floor(viewport.width * pixelRatio);
        canvas.height = Math.floor(viewport.height * pixelRatio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          inProgressPageScalesRef.current.delete(pageNumber);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
        ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

        const lateCanvasTask = canvasRenderTasksRef.current.get(canvas);
        if (lateCanvasTask) {
          try {
            lateCanvasTask.task.cancel();
          } catch {}
          try {
            await lateCanvasTask.promise;
          } catch {}
          if (
            !isMountedRef.current ||
            pdfDocRef.current !== doc ||
            pageRenderOpIdsRef.current.get(pageNumber) !== renderOpId
          ) {
            inProgressPageScalesRef.current.delete(pageNumber);
            return;
          }
        }

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        const taskInfo: ActiveTaskInfo = {
          pageNumber,
          task: renderTask,
          promise: renderTask.promise,
          canvas,
        };

        activeRenderTasksRef.current.set(pageNumber, taskInfo);
        canvasRenderTasksRef.current.set(canvas, taskInfo);

        await renderTask.promise;

        if (
          !isMountedRef.current ||
          pdfDocRef.current !== doc ||
          pageRenderOpIdsRef.current.get(pageNumber) !== renderOpId
        ) {
          return;
        }

        renderedPagesRef.current.add(pageNumber);
        renderedPageScalesRef.current.set(pageNumber, scale);

        // Unlock viewer & remaining pages IMMEDIATELY after page 1 canvas paints (do not wait for TextLayer)
        if (pageNumber === 1) {
          const totalFirstPage = performance.now() - loadStartTimeRef.current;
          console.log(
            `%c[PdfTiming] [4/4] First page rendered on canvas in ${totalFirstPage.toFixed(1)}ms`,
            'color: #16a34a; font-weight: bold; background-color: #f0fdf4; padding: 2px 6px; border-radius: 4px;'
          );
          if (isMountedRef.current) {
            setLoadingState('ready');
            setFirstPageReady(true);
          }
        }

        // Render aligned selectable TextLayer non-blocking after canvas is already visible
        const textLayerEl = textLayerRefs.current.get(pageNumber);
        if (textLayerEl && typeof pdfjsLib.TextLayer === 'function') {
          try {
            textLayerEl.replaceChildren();
            textLayerEl.style.setProperty('--total-scale-factor', String(viewport.scale));
            textLayerEl.style.setProperty('--scale-round-x', '1px');
            textLayerEl.style.setProperty('--scale-round-y', '1px');

            textTask = new pdfjsLib.TextLayer({
              textContentSource: page.streamTextContent({ includeMarkedContent: true }),
              container: textLayerEl,
              viewport,
            });
            activeTextTasksRef.current.set(pageNumber, textTask);
            await textTask.render();
          } catch (textErr: any) {
            const isTextCancelled =
              textErr?.name === 'AbortException' ||
              textErr?.name === 'AbortError' ||
              textErr?.message?.includes('cancelled');
            if (!isTextCancelled) {
              console.warn(`[PdfCanvasViewer] TextLayer notice on page ${pageNumber}:`, textErr);
            }
          } finally {
            if (activeTextTasksRef.current.get(pageNumber) === textTask) {
              activeTextTasksRef.current.delete(pageNumber);
            }
          }
        }
      } catch (err: any) {
        const isCancelled =
          err?.name === 'RenderingCancelledException' ||
          err?.name === 'AbortException' ||
          err?.name === 'AbortError' ||
          err?.message?.includes('Rendering cancelled') ||
          err?.message?.includes('cancelled');

        if (!isCancelled && isMountedRef.current && pdfDocRef.current === doc) {
          console.error(`[PdfCanvasViewer] Render error on page ${pageNumber}:`, err);
          if (pageNumber === 1) {
            setFirstPageReady(true);
            setLoadingState('ready');
          }
        }
      } finally {
        if (renderTask) {
          if (activeRenderTasksRef.current.get(pageNumber)?.task === renderTask) {
            activeRenderTasksRef.current.delete(pageNumber);
          }
          if (canvasRenderTasksRef.current.get(canvas)?.task === renderTask) {
            canvasRenderTasksRef.current.delete(canvas);
          }
        }
        if (pageRenderOpIdsRef.current.get(pageNumber) === renderOpId) {
          inProgressPageScalesRef.current.delete(pageNumber);
        }
      }
    },
    [scale]
  );

  const loadDocument = useCallback(
    async (bypassCache = false) => {
      if (!url) {
        setError('No document URL provided.');
        setLoadingState('error');
        return;
      }

      const attemptId = ++loadAttemptIdRef.current;
      loadStartTimeRef.current = performance.now();
      const cacheKey = getCacheKey();

      if (urlResolutionTimeMs != null) {
        console.log(
          `%c[PdfTiming] [1/4] Time to resolve signed URL: ${urlResolutionTimeMs.toFixed(1)}ms`,
          'color: #0284c7; font-weight: bold; background-color: #f0f9ff; padding: 2px 6px; border-radius: 4px;'
        );
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      cancelActiveRenderTasks();

      const prevTask = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (prevTask) {
        try {
          prevTask.destroy().catch(() => {});
        } catch {}
      }

      const prevDoc = pdfDocRef.current;
      pdfDocRef.current = null;
      if (prevDoc) {
        try {
          prevDoc.cleanup();
        } catch {}
      }

      setError(null);
      setPdfDoc(null);
      setNumPages(0);
      setCurrentPage(1);
      setFirstPageReady(false);
      renderedPagesRef.current.clear();
      renderedPageScalesRef.current.clear();
      inProgressPageScalesRef.current.clear();
      pageRenderOpIdsRef.current.clear();

      try {
        const cMapUrl = import.meta.env.DEV
          ? '/node_modules/pdfjs-dist/cmaps/'
          : `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/cmaps/`;

        const standardFontDataUrl = import.meta.env.DEV
          ? '/node_modules/pdfjs-dist/standard_fonts/'
          : `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/standard_fonts/`;

        let loadingTask: any;

        const cachedFull = !bypassCache ? pdfBytesCache.get(cacheKey) : undefined;
        const cachedMeta = !bypassCache ? initialDocMetaCache.get(cacheKey) : undefined;

        if (cachedFull && isBufferUsable(cachedFull)) {
          console.log(`[PdfCanvasViewer] In-memory full cache hit for ${cacheKey}`);
          setLoadingState('loading-first-page');
          setLoadingMessage('Loading from fast in-memory cache...');

          loadingTask = pdfjsLib.getDocument({
            data: cloneBytesForWorker(cachedFull),
            cMapUrl,
            cMapPacked: true,
            standardFontDataUrl,
            enableXfa: false,
          });
        } else if (cachedMeta && isBufferUsable(cachedMeta.initialData)) {
          console.log(`[PdfCanvasViewer] In-memory range cache hit for ${cacheKey}`);
          setLoadingState('loading-first-page');
          setLoadingMessage('Opening from session cache...');

          const transport = new SupabaseRangeTransport(
            cachedMeta.totalLength,
            cloneBytesForWorker(cachedMeta.initialData),
            url,
            cacheKey,
            abortController.signal
          );

          loadingTask = pdfjsLib.getDocument({
            range: transport,
            rangeChunkSize: RANGE_CHUNK_SIZE,
            disableAutoFetch: true,
            cMapUrl,
            cMapPacked: true,
            standardFontDataUrl,
            enableXfa: false,
          });
        } else {
          if (bypassCache) {
            evictDocumentCache(cacheKey);
          }

          setLoadingState('loading-first-page');
          setLoadingMessage('Loading first page...');

          const tProbeStart = performance.now();
          let probeRes: Response;
          try {
            probeRes = await fetch(url, {
              headers: { Range: `bytes=0-${RANGE_CHUNK_SIZE - 1}` },
              signal: abortController.signal,
            });
          } catch (fetchErr: any) {
            if (attemptId !== loadAttemptIdRef.current || abortController.signal.aborted) {
              return;
            }
            throw fetchErr;
          }

          const firstBytesMs = performance.now() - tProbeStart;
          console.log(
            `%c[PdfTiming] [2/4] Time until first response bytes: ${firstBytesMs.toFixed(1)}ms (HTTP ${probeRes.status})`,
            'color: #0284c7; font-weight: bold; background-color: #f0f9ff; padding: 2px 6px; border-radius: 4px;'
          );

          if (attemptId !== loadAttemptIdRef.current || abortController.signal.aborted) {
            return;
          }

          if (probeRes.status === 206) {
            const initialBuf = await probeRes.arrayBuffer();
            if (attemptId !== loadAttemptIdRef.current || abortController.signal.aborted) {
              return;
            }
            const initialData = new Uint8Array(initialBuf);

            let totalLength = 0;
            const contentRange = probeRes.headers.get('content-range');
            if (contentRange) {
              const match = /bytes \d+-\d+\/(\d+)/.exec(contentRange);
              if (match && match[1]) {
                totalLength = parseInt(match[1], 10);
              }
            }

            if (!totalLength) {
              try {
                const headRes = await fetch(url, { method: 'HEAD', signal: abortController.signal });
                const cl = headRes.headers.get('content-length');
                if (cl) totalLength = parseInt(cl, 10);
              } catch {}
            }

            if (!totalLength || isNaN(totalLength)) {
              totalLength = initialData.byteLength;
            }

            setCachedDocMeta(cacheKey, { totalLength, initialData });

            const docMb = (totalLength / (1024 * 1024)).toFixed(1);
            setLoadingMessage(`Streaming Page 1 (${docMb} MB doc)...`);

            const transport = new SupabaseRangeTransport(
              totalLength,
              initialData,
              url,
              cacheKey,
              abortController.signal
            );

            loadingTask = pdfjsLib.getDocument({
              range: transport,
              rangeChunkSize: RANGE_CHUNK_SIZE,
              disableAutoFetch: true,
              cMapUrl,
              cMapPacked: true,
              standardFontDataUrl,
              enableXfa: false,
            });
          } else {
            console.warn(
              `[PdfCanvasViewer] HTTP Range not supported (Status ${probeRes.status}). Downloading full file.`
            );
            setLoadingMessage('Downloading document...');

            let pdfBytes: Uint8Array;
            if (probeRes.status === 200 && probeRes.body && typeof probeRes.body.getReader === 'function') {
              const contentLengthHeader = probeRes.headers.get('content-length');
              const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
              const reader = probeRes.body.getReader();
              const chunks: Uint8Array[] = [];
              let loadedBytes = 0;

              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  if (attemptId !== loadAttemptIdRef.current || abortController.signal.aborted) {
                    try {
                      reader.cancel();
                    } catch {}
                    return;
                  }
                  chunks.push(value);
                  loadedBytes += value.length;
                  if (isMountedRef.current && attemptId === loadAttemptIdRef.current && totalBytes > 0) {
                    const loadedMb = (loadedBytes / (1024 * 1024)).toFixed(1);
                    const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
                    const percent = Math.min(100, Math.round((loadedBytes / totalBytes) * 100));
                    setLoadingMessage(`Downloading document: ${loadedMb} / ${totalMb} MB (${percent}%)...`);
                  }
                }
              }

              const combined = new Uint8Array(loadedBytes);
              let offset = 0;
              for (const chunk of chunks) {
                combined.set(chunk, offset);
                offset += chunk.length;
              }
              pdfBytes = combined;
            } else {
              const fullRes = await fetch(url, { signal: abortController.signal });
              const ab = await fullRes.arrayBuffer();
              pdfBytes = new Uint8Array(ab);
            }

            if (attemptId !== loadAttemptIdRef.current || abortController.signal.aborted) {
              return;
            }

            pdfBytesCache.set(cacheKey, cloneBytesForWorker(pdfBytes));

            loadingTask = pdfjsLib.getDocument({
              data: cloneBytesForWorker(pdfBytes),
              cMapUrl,
              cMapPacked: true,
              standardFontDataUrl,
              enableXfa: false,
            });
          }
        }

        if (attemptId !== loadAttemptIdRef.current || !isMountedRef.current) {
          try {
            loadingTask.destroy().catch(() => {});
          } catch {}
          return;
        }
        loadingTaskRef.current = loadingTask;

        const doc = await loadingTask.promise;

        if (attemptId !== loadAttemptIdRef.current || !isMountedRef.current) {
          try {
            doc.cleanup();
            loadingTask.destroy().catch(() => {});
          } catch {}
          return;
        }

        const totalDocTime = performance.now() - loadStartTimeRef.current;
        console.log(
          `%c[PdfTiming] [3/4] Document structure parsed in ${totalDocTime.toFixed(1)}ms (${doc.numPages} total pages)`,
          'color: #0284c7; font-weight: bold; background-color: #f0f9ff; padding: 2px 6px; border-radius: 4px;'
        );

        pdfDocRef.current = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoadingState('rendering-pages');
        setLoadingMessage('Rendering first page on canvas...');
      } catch (err: any) {
        if (
          attemptId !== loadAttemptIdRef.current ||
          !isMountedRef.current ||
          err?.name === 'AbortError' ||
          err?.name === 'AbortException' ||
          err?.message === 'Loading aborted'
        ) {
          return;
        }

        console.error('[PdfCanvasViewer] Error loading document:', err);
        setError(err?.message || 'Failed to load PDF document.');
        setLoadingState('error');
      }
    },
    [url, getCacheKey, cancelActiveRenderTasks, urlResolutionTimeMs]
  );

  useEffect(() => {
    isMountedRef.current = true;
    loadDocument(false);

    return () => {
      isMountedRef.current = false;
      loadAttemptIdRef.current += 1;
      cancelActiveRenderTasks();
      renderedPagesRef.current.clear();
      renderedPageScalesRef.current.clear();
      inProgressPageScalesRef.current.clear();
      pageRenderOpIdsRef.current.clear();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (loadingTaskRef.current) {
        try {
          loadingTaskRef.current.destroy().catch(() => {});
        } catch {}
        loadingTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        try {
          pdfDocRef.current.cleanup();
        } catch {}
        pdfDocRef.current = null;
      }
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
    };
  }, [loadDocument, cancelActiveRenderTasks]);

  // Progressive Rendering: Render Page 1 exclusively first so it gets 100% bandwidth,
  // then attach IntersectionObserver for remaining pages once Page 1 is painted.
  useEffect(() => {
    if (!pdfDoc || viewMode !== 'all') return;

    const container = containerRef.current;
    if (!container) return;

    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }

    if (!firstPageReady) {
      const page1Canvas = canvasRefs.current.get(1);
      if (
        page1Canvas &&
        (!renderedPagesRef.current.has(1) || renderedPageScalesRef.current.get(1) !== scale)
      ) {
        renderPage(1, page1Canvas);
      }
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const pageNum = Number(entry.target.getAttribute('data-page'));
            if (
              pageNum &&
              (!renderedPagesRef.current.has(pageNum) ||
                renderedPageScalesRef.current.get(pageNum) !== scale)
            ) {
              const canvas = canvasRefs.current.get(pageNum);
              if (canvas) {
                renderPage(pageNum, canvas);
              }
            }
          }
        });
      },
      {
        root: container,
        rootMargin: '250px 0px', // Conservative lookahead: only preload the immediate next page
        threshold: 0.01,
      }
    );

    observerRef.current = observer;

    const pageContainers = container.querySelectorAll('[data-page]');
    pageContainers.forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
      if (observerRef.current === observer) {
        observerRef.current = null;
      }
    };
  }, [pdfDoc, viewMode, scale, firstPageReady, renderPage]);

  // Single page render effect
  useEffect(() => {
    if (!pdfDoc || viewMode !== 'single') return;

    const canvas = canvasRefs.current.get(currentPage);
    if (canvas) {
      renderPage(currentPage, canvas);
    }

    return () => {
      const currentTask = activeRenderTasksRef.current.get(currentPage);
      if (currentTask) {
        try {
          currentTask.task.cancel();
        } catch {}
      }
    };
  }, [pdfDoc, viewMode, currentPage, scale, renderPage]);

  const handleScaleChange = useCallback(
    (newScale: number) => {
      cancelActiveRenderTasks();
      renderedPagesRef.current.clear();
      renderedPageScalesRef.current.clear();
      inProgressPageScalesRef.current.clear();
      setScale(newScale);
    },
    [cancelActiveRenderTasks]
  );

  const handleZoomIn = () => handleScaleChange(Math.min(2.5, +(scale + 0.2).toFixed(1)));
  const handleZoomOut = () => handleScaleChange(Math.max(0.6, +(scale - 0.2).toFixed(1)));
  const handleResetZoom = () => handleScaleChange(1.1);

  const handleContainerScroll = useCallback(() => {
    if (viewMode !== 'all' || !containerRef.current) return;

    const container = containerRef.current;
    const centerY = container.scrollTop + container.clientHeight / 2;

    for (let p = 1; p <= numPages; p++) {
      const el = document.getElementById(`pdf-page-container-${p}`);
      if (el) {
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;
        if (centerY >= top && centerY <= bottom) {
          if (currentPage !== p) {
            setCurrentPage(p);
          }
          break;
        }
      }
    }
  }, [viewMode, numPages, currentPage]);

  const handlePrevPage = () => {
    const next = Math.max(1, currentPage - 1);
    setCurrentPage(next);
    if (viewMode === 'all') {
      const target = document.getElementById(`pdf-page-container-${next}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleNextPage = () => {
    const next = Math.min(numPages, currentPage + 1);
    setCurrentPage(next);
    if (viewMode === 'all') {
      const target = document.getElementById(`pdf-page-container-${next}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        handleNextPage();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        handlePrevPage();
      } else if (e.key === '+' || e.key === '=') {
        handleZoomIn();
      } else if (e.key === '-') {
        handleZoomOut();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [numPages, currentPage, scale]);

  const handleRetry = useCallback(() => {
    evictDocumentCache(getCacheKey());
    setError(null);
    cancelActiveRenderTasks();
    renderedPagesRef.current.clear();
    renderedPageScalesRef.current.clear();
    inProgressPageScalesRef.current.clear();
    pageRenderOpIdsRef.current.clear();
    if (onRefreshSignedUrl) {
      onRefreshSignedUrl();
    }
    loadDocument(true);
  }, [getCacheKey, onRefreshSignedUrl, loadDocument, cancelActiveRenderTasks]);

  return (
    <div className={`flex flex-col h-full w-full bg-[#1F2428] text-white relative select-text ${className}`}>
      {/* Viewer Toolbar */}
      <div className="bg-[#2D333B] border-b border-[#444C56] px-3 sm:px-4 py-2 flex items-center justify-between gap-2 shrink-0 z-10 text-xs shadow-xs select-none">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            id="pdf-toolbar-prev-btn"
            type="button"
            onClick={handlePrevPage}
            disabled={currentPage <= 1 || (loadingState !== 'ready' && loadingState !== 'rendering-pages') || !!error}
            className="p-1 sm:px-2 sm:py-1 rounded-md bg-[#22272E] hover:bg-[#373E47] disabled:opacity-40 disabled:hover:bg-[#22272E] border border-[#444C56] transition-colors cursor-pointer flex items-center gap-1"
            title="Previous Page (←)"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-[#E6EDF3]" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          <span className="font-mono text-[11px] sm:text-xs text-[#ADBAC7] px-1.5 py-0.5 rounded bg-[#22272E] border border-[#444C56]">
            {loadingState !== 'ready' && loadingState !== 'rendering-pages' ? (
              <span className="flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin text-[#FED7AA]" />
                <span>Loading...</span>
              </span>
            ) : (
              <>
                Page <span className="text-white font-bold">{currentPage}</span> / {numPages || 1}
              </>
            )}
          </span>

          <button
            id="pdf-toolbar-next-btn"
            type="button"
            onClick={handleNextPage}
            disabled={currentPage >= numPages || (loadingState !== 'ready' && loadingState !== 'rendering-pages') || !!error}
            className="p-1 sm:px-2 sm:py-1 rounded-md bg-[#22272E] hover:bg-[#373E47] disabled:opacity-40 disabled:hover:bg-[#22272E] border border-[#444C56] transition-colors cursor-pointer flex items-center gap-1"
            title="Next Page (→)"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="w-3.5 h-3.5 text-[#E6EDF3]" />
          </button>
        </div>

        <div className="hidden md:flex items-center gap-1 bg-[#22272E] p-0.5 rounded-lg border border-[#444C56]">
          <button
            id="pdf-mode-all-btn"
            type="button"
            onClick={() => {
              cancelActiveRenderTasks();
              renderedPagesRef.current.clear();
              renderedPageScalesRef.current.clear();
              inProgressPageScalesRef.current.clear();
              setViewMode('all');
            }}
            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
              viewMode === 'all' ? 'bg-[#C2410C] text-white' : 'text-[#ADBAC7] hover:text-white'
            }`}
          >
            Continuous Scroll
          </button>
          <button
            id="pdf-mode-single-btn"
            type="button"
            onClick={() => {
              cancelActiveRenderTasks();
              renderedPagesRef.current.clear();
              renderedPageScalesRef.current.clear();
              inProgressPageScalesRef.current.clear();
              setViewMode('single');
            }}
            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
              viewMode === 'single' ? 'bg-[#C2410C] text-white' : 'text-[#ADBAC7] hover:text-white'
            }`}
          >
            Single Page
          </button>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5">
          <button
            id="pdf-zoom-out-btn"
            type="button"
            onClick={handleZoomOut}
            disabled={scale <= 0.6 || (loadingState !== 'ready' && loadingState !== 'rendering-pages')}
            className="p-1 rounded bg-[#22272E] hover:bg-[#373E47] disabled:opacity-40 border border-[#444C56] transition-colors cursor-pointer"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-3.5 h-3.5 text-[#E6EDF3]" />
          </button>

          <button
            id="pdf-zoom-reset-btn"
            type="button"
            onClick={handleResetZoom}
            className="px-1.5 py-0.5 font-mono text-[11px] rounded bg-[#22272E] hover:bg-[#373E47] border border-[#444C56] text-[#ADBAC7] hover:text-white transition-colors cursor-pointer"
            title="Reset Zoom"
          >
            {Math.round(scale * 100)}%
          </button>

          <button
            id="pdf-zoom-in-btn"
            type="button"
            onClick={handleZoomIn}
            disabled={scale >= 2.5 || (loadingState !== 'ready' && loadingState !== 'rendering-pages')}
            className="p-1 rounded bg-[#22272E] hover:bg-[#373E47] disabled:opacity-40 border border-[#444C56] transition-colors cursor-pointer"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-3.5 h-3.5 text-[#E6EDF3]" />
          </button>
        </div>
      </div>

      {/* Main Canvas Document Scroll Area */}
      <div
        ref={containerRef}
        onScroll={handleContainerScroll}
        className="flex-1 overflow-y-auto overflow-x-auto p-3 sm:p-6 flex flex-col items-center bg-[#1C2128] select-text"
        tabIndex={0}
      >
        {loadingState !== 'ready' && loadingState !== 'rendering-pages' && !error ? (
          <div className="my-auto text-center p-8 max-w-md w-full bg-[#22272E]/90 rounded-2xl border border-[#444C56] shadow-xl">
            <Loader2 className="w-10 h-10 animate-spin text-[#FED7AA] mx-auto mb-3" />
            <p className="text-sm font-semibold text-white mb-1.5">
              {loadingState === 'resolving-url'
                ? 'Resolving Secure URL'
                : loadingState === 'loading-first-page'
                ? 'Loading First Page'
                : 'Rendering Pages'}
            </p>
            <p className="text-xs text-[#ADBAC7] leading-relaxed">{loadingMessage}</p>
          </div>
        ) : error ? (
          <div className="my-auto text-center p-8 max-w-md bg-[#22272E] rounded-xl border border-[#F85149]/40 shadow-lg">
            <AlertCircle className="w-10 h-10 text-[#F85149] mx-auto mb-3" />
            <p className="text-sm font-bold text-white mb-1">Unable to Load PDF</p>
            <p className="text-xs text-[#ADBAC7] mb-4 leading-relaxed">{error}</p>
            <div className="flex items-center justify-center gap-2">
              <button
                id="pdf-retry-btn"
                type="button"
                onClick={handleRetry}
                className="px-3.5 py-1.5 rounded-lg bg-[#373E47] hover:bg-[#444C56] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              {onDownload && (
                <button
                  id="pdf-download-fallback-btn"
                  type="button"
                  onClick={onDownload}
                  className="px-3.5 py-1.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download File</span>
                </button>
              )}
            </div>
          </div>
        ) : viewMode === 'all' ? (
          <div className="space-y-6 flex flex-col items-center w-full">
            {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
              <div
                key={`page-container-${pageNum}`}
                id={`pdf-page-container-${pageNum}`}
                data-page={pageNum}
                className="flex flex-col items-center relative group"
              >
                <div className="text-[10px] font-mono font-semibold text-[#768390] mb-1.5 px-2 py-0.5 rounded bg-[#22272E] border border-[#444C56]">
                  Page {pageNum} of {numPages}
                </div>

                <div
                  className="bg-white rounded-md shadow-[0_4px_24px_rgba(0,0,0,0.5)] overflow-hidden border border-[#444C56]/50 flex items-center justify-center min-w-[280px] select-text"
                  style={{
                    minHeight: `min(700px, calc((100vw - 48px) * ${aspectRatio}))`,
                  }}
                >
                  <div className="relative select-text leading-none">
                    <canvas
                      id={`pdf-canvas-page-${pageNum}`}
                      ref={(el) => {
                        if (el) {
                          canvasRefs.current.set(pageNum, el);
                          if (
                            pageNum === 1 &&
                            pdfDocRef.current &&
                            !renderedPagesRef.current.has(1) &&
                            !inProgressPageScalesRef.current.has(1)
                          ) {
                            renderPage(1, el);
                          }
                        } else {
                          canvasRefs.current.delete(pageNum);
                        }
                      }}
                      className="block"
                    />
                    <div
                      ref={(el) => {
                        if (el) {
                          textLayerRefs.current.set(pageNum, el);
                        } else {
                          textLayerRefs.current.delete(pageNum);
                        }
                      }}
                      className="textLayer nottora-pdf-text-layer"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="my-auto flex flex-col items-center">
            <div className="text-[10px] font-mono font-semibold text-[#768390] mb-1.5 px-2 py-0.5 rounded bg-[#22272E] border border-[#444C56]">
              Page {currentPage} of {numPages}
            </div>

            <div className="bg-white rounded-md shadow-[0_4px_24px_rgba(0,0,0,0.5)] overflow-hidden border border-[#444C56]/50 select-text">
              <div className="relative select-text leading-none">
                <canvas
                  key={`pdf-canvas-single-${currentPage}`}
                  id={`pdf-canvas-single-${currentPage}`}
                  ref={(el) => {
                    if (el) {
                      canvasRefs.current.set(currentPage, el);
                    } else {
                      canvasRefs.current.delete(currentPage);
                    }
                  }}
                  className="block"
                />
                <div
                  key={`pdf-textlayer-single-${currentPage}`}
                  ref={(el) => {
                    if (el) {
                      textLayerRefs.current.set(currentPage, el);
                    } else {
                      textLayerRefs.current.delete(currentPage);
                    }
                  }}
                  className="textLayer nottora-pdf-text-layer"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
