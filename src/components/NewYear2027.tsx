import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Browser-safe UTC timestamps for the New Year 2027 IST window
// Start: Dec 31, 2026 00:00:00 IST  |  End: Jan 5, 2027 23:59:59 IST
const NY2027_START_MS = Date.UTC(2026, 11, 30, 18, 30, 0);
const NY2027_END_MS = Date.UTC(2027, 0, 5, 18, 29, 59);

const CONFETTI_SEEN_KEY = 'nottora_ny2027_seen_v3';
const BANNER_DISMISSED_KEY = 'nottora_ny2027_banner_dismissed';

const CONFETTI_COLORS = ['#C2410C', '#D97706', '#F59E0B', '#FEF3C7'] as const;
const CONFETTI_UNMOUNT_MS = 3400;

const CONFETTI_KEYFRAMES_CSS = `
@keyframes ny2027ConfettiFall {
  0% {
    opacity: 0;
    transform: translate3d(0, 0, 0) rotate(0deg);
  }
  6% {
    opacity: 0.96;
  }
  30% {
    transform: translate3d(var(--ny-sway, 16px), 30vh, 0) rotate(calc(var(--ny-rot, 240deg) * 0.3));
  }
  58% {
    transform: translate3d(calc(var(--ny-drift, 28px) * 0.55 - var(--ny-sway, 16px) * 0.55), 62vh, 0) rotate(calc(var(--ny-rot, 240deg) * 0.6));
  }
  84% {
    opacity: 0.86;
    transform: translate3d(calc(var(--ny-drift, 28px) * 0.86 + var(--ny-sway, 16px) * 0.3), 89vh, 0) rotate(calc(var(--ny-rot, 240deg) * 0.86));
  }
  100% {
    opacity: 0;
    transform: translate3d(var(--ny-drift, 28px), 105vh, 0) rotate(var(--ny-rot, 240deg));
  }
}

.ny2027-piece {
  position: absolute;
  top: -16px;
  display: block;
  border-radius: 2px;
  opacity: 0;
  will-change: transform, opacity;
  animation-name: ny2027ConfettiFall;
  animation-timing-function: cubic-bezier(0.22, 0.61, 0.36, 1);
  animation-fill-mode: both;
  animation-iteration-count: 1;
}

@media (prefers-reduced-motion: reduce) {
  #ny2027-confetti-overlay[data-manual="false"] {
    display: none !important;
  }
}
`;

export function isNewYear2027Active(nowMs = Date.now()): boolean {
  return nowMs >= NY2027_START_MS && nowMs <= NY2027_END_MS;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readSeenFlag(): boolean {
  try {
    return window.sessionStorage.getItem(CONFETTI_SEEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeSeenFlag(): void {
  try {
    window.sessionStorage.setItem(CONFETTI_SEEN_KEY, 'true');
  } catch {
    // Preview iframes or private browsing can block sessionStorage
  }
}

interface ConfettiPiece {
  id: number;
  leftPct: number;
  driftPx: number;
  swayPx: number;
  rotateDeg: number;
  delayMs: number;
  durationMs: number;
  widthPx: number;
  heightPx: number;
  color: string;
  isCream: boolean;
}

interface BurstState {
  id: number;
  manual: boolean;
  pieces: ConfettiPiece[];
}

function getPieceCount(): number {
  if (typeof window === 'undefined') return 34;
  return window.innerWidth < 768 ? 18 : 34;
}

function createConfettiPieces(count: number): ConfettiPiece[] {
  return Array.from({ length: count }, (_, i) => {
    const baseLeft = ((i + 0.5) / count) * 96 + 2;
    const jitter = (Math.random() - 0.5) * (84 / count);
    const leftPct = Math.min(98, Math.max(2, baseLeft + jitter));
    const driftPx = Math.round((Math.random() - 0.5) * 96);
    const swayPx = Math.round((Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 18));
    const rotateDeg = Math.round((Math.random() > 0.5 ? 1 : -1) * (200 + Math.random() * 280));
    const delayMs = Math.round(Math.random() * 420);
    // Max end = 420 + 2880 = 3300ms, completing cleanly before the 3400ms cleanup
    const durationMs = Math.round(2300 + Math.random() * 580);
    const shapeKind = i % 3;
    const widthPx = shapeKind === 0 ? 6 : shapeKind === 1 ? 7 : 8;
    const heightPx = shapeKind === 0 ? 14 : shapeKind === 1 ? 10 : 8;
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];

    return {
      id: i,
      leftPct,
      driftPx,
      swayPx,
      rotateDeg,
      delayMs,
      durationMs,
      widthPx,
      heightPx,
      color,
      isCream: color === '#FEF3C7',
    };
  });
}

interface NewYear2027BannerProps {
  onReplayConfetti?: () => void;
}

/**
 * Compact, single-line dismissible New Year 2027 banner rendered above the navbar.
 * Renders null automatically outside Dec 31, 2026 – Jan 5, 2027 IST or once dismissed.
 * Clicking the greeting text / sparkle replays the confetti burst anytime.
 */
export const NewYear2027Banner: React.FC<NewYear2027BannerProps> = ({ onReplayConfetti }) => {
  const [isVisible, setIsVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (!isNewYear2027Active()) return false;
    try {
      return window.localStorage.getItem(BANNER_DISMISSED_KEY) !== 'true';
    } catch {
      return true;
    }
  });

  if (!isVisible) return null;

  const handleDismiss = () => {
    setIsVisible(false);
    try {
      window.localStorage.setItem(BANNER_DISMISSED_KEY, 'true');
    } catch {
      // ignore storage restrictions
    }
  };

  return (
    <div
      id="ny2027-banner"
      role="status"
      aria-live="polite"
      className="nottora-ny-banner w-full border-b px-4 py-1.5"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-center relative min-h-[24px] pr-7 sm:pr-8">
        <button
          type="button"
          onClick={onReplayConfetti}
          title="Replay confetti"
          aria-label="Happy New Year 2027 — Replay confetti"
          className="bg-transparent border-0 p-0 text-xs font-medium leading-tight text-center truncate cursor-pointer transition-opacity hover:opacity-80 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C2410C]/40 rounded"
        >
          <span className="hidden sm:inline">
            ✨ Happy New Year 2027 — Wishing you a focused, high-scoring year ahead!
          </span>
          <span className="sm:hidden">✨ Happy New Year 2027! 🎉</span>
        </button>

        <button
          id="ny2027-banner-close"
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss New Year 2027 banner"
          title="Dismiss"
          className="nottora-ny-close absolute right-0 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

interface NewYear2027ConfettiProps {
  replayKey?: number;
}

/**
 * Lightweight, zero-dependency paper confetti burst rendered in a body portal.
 * Auto-expires outside Dec 31, 2026 00:00 IST – Jan 5, 2027 23:59:59 IST, plays once
 * per browser session (bypassable via manual banner click), respects reduced-motion
 * on automatic load, and cleans up after ~3.4 seconds.
 */
export const NewYear2027Confetti: React.FC<NewYear2027ConfettiProps> = ({ replayKey = 0 }) => {
  const [burst, setBurst] = useState<BurstState | null>(null);
  const hasAutoCheckedRef = useRef(false);
  const lastReplayKeyRef = useRef(0);

  // Automatic one-time burst per session (guarded against React StrictMode double-invoke)
  useEffect(() => {
    if (hasAutoCheckedRef.current) return;
    hasAutoCheckedRef.current = true;

    if (!isNewYear2027Active()) {
      console.info('[NY2027] skipped: outside date window');
      return;
    }

    if (prefersReducedMotion()) {
      console.info('[NY2027] skipped: reduced-motion');
      return;
    }

    if (readSeenFlag()) {
      console.info('[NY2027] skipped: already seen this session');
      return;
    }

    console.info('[NY2027] playing burst');
    setBurst({
      id: Date.now(),
      manual: false,
      pieces: createConfettiPieces(getPieceCount()),
    });
  }, []);

  // Manual replay triggered by clicking the banner greeting / sparkle
  useEffect(() => {
    if (replayKey <= 0 || replayKey === lastReplayKeyRef.current) return;
    lastReplayKeyRef.current = replayKey;

    if (!isNewYear2027Active()) {
      console.info('[NY2027] skipped: outside date window');
      return;
    }

    console.info('[NY2027] playing burst (manual replay)');
    setBurst({
      id: Date.now() + replayKey,
      manual: true,
      pieces: createConfettiPieces(getPieceCount()),
    });
  }, [replayKey]);

  // Mark session flag after paint frame (auto bursts only) and clean up after ~3.4s
  useEffect(() => {
    if (!burst) return;

    let rafId = 0;
    if (!burst.manual) {
      rafId = window.requestAnimationFrame(() => {
        writeSeenFlag();
      });
    }

    const timerId = window.setTimeout(() => {
      setBurst(null);
    }, CONFETTI_UNMOUNT_MS);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [burst]);

  if (!burst || burst.pieces.length === 0 || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <>
      <style>{CONFETTI_KEYFRAMES_CSS}</style>
      <div
        key={burst.id}
        id="ny2027-confetti-overlay"
        aria-hidden="true"
        data-manual={burst.manual ? 'true' : 'false'}
        style={{
          position: 'fixed',
          inset: 0,
          width: '100vw',
          height: '100vh',
          overflow: 'hidden',
          pointerEvents: 'none',
          zIndex: 9999,
        }}
      >
        {burst.pieces.map((piece) => (
          <span
            key={piece.id}
            className="ny2027-piece"
            style={
              {
                left: `${piece.leftPct.toFixed(2)}%`,
                width: `${piece.widthPx}px`,
                height: `${piece.heightPx}px`,
                backgroundColor: piece.color,
                border: piece.isCream ? '1px solid rgba(146, 64, 14, 0.35)' : 'none',
                boxShadow: piece.isCream
                  ? '0 1px 2px rgba(69, 26, 3, 0.22)'
                  : '0 1px 2px rgba(69, 26, 3, 0.14)',
                animationDuration: `${piece.durationMs}ms`,
                animationDelay: `${piece.delayMs}ms`,
                '--ny-drift': `${piece.driftPx}px`,
                '--ny-sway': `${piece.swayPx}px`,
                '--ny-rot': `${piece.rotateDeg}deg`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </>,
    document.body
  );
};
