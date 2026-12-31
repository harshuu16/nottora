import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Browser-safe UTC timestamps for Dec 31, 2026 00:00:00 IST -> Jan 5, 2027 23:59:59 IST
const NY2027_START_MS = Date.UTC(2026, 11, 30, 18, 30, 0);
const NY2027_END_MS = Date.UTC(2027, 0, 5, 18, 29, 59);

const MODAL_STORAGE_KEY = 'nottora_ny2027_modal_v2';
const BANNER_STORAGE_KEY = 'nottora_ny2027_banner_v2';
const FADE_OUT_MS = 360;
const REPLAY_UNMOUNT_MS = 5600;

const STAR_COLORS = ['#FCD34D', '#F59E0B', '#D97706'] as const;
const DUST_COLORS = ['#F59E0B', '#FEF08A'] as const;
const FOIL_COLORS = ['#C2410C', '#B45309', '#D97706', '#F59E0B', '#FEF3C7'] as const;
const RIBBON_COLORS = ['#C2410C', '#D97706', '#F59E0B', '#B45309'] as const;

type ParticleKind = 'star' | 'dust' | 'foil' | 'ribbon';
type ShowerMode = 'continuous' | 'replay';

interface ShowerParticle {
  id: number;
  kind: ParticleKind;
  leftPct: number;
  topStartPx: number;
  driftPx: number;
  swayPx: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  delayMs: number;
  durationMs: number;
  widthPx: number;
  heightPx: number;
  color: string;
  twinkleDurMs: number;
  isCream: boolean;
  isCenterSparse: boolean;
}

interface ShowerState {
  id: number;
  mode: ShowerMode;
  fadingOut: boolean;
  particles: ShowerParticle[];
}

const BLUEPRINT_ITEMS = [
  'Master Sem 2 Core Subjects (OOP, Physics, Maths-II)',
  '1-Click Solved PYQs, Handouts & Lab Manuals',
  'Level up with Daily AI Quizzes & Flashcards',
  'Hit Your 9.0+ SGPA Goal with Nottora 🚀',
] as const;

const NY2027_STYLES = `
@keyframes ny2027BackdropIn {
  0% { opacity: 0; }
  100% { opacity: 1; }
}

@keyframes ny2027PopIn {
  0% {
    opacity: 0;
    transform: scale(0.94) translateY(14px);
  }
  100% {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@keyframes ny2027StarFall {
  0% {
    opacity: 0;
    transform: translate3d(0, 0, 0) scale(0.68) rotate(0deg);
  }
  8% {
    opacity: var(--ny-peak-opacity, 0.95);
    transform: translate3d(calc(var(--ny-sway, 14px) * 0.3), 8vh, 0) scale(1.1) rotate(32deg);
  }
  32% {
    opacity: calc(var(--ny-peak-opacity, 0.95) * 0.72);
    transform: translate3d(var(--ny-sway, 14px), 32vh, 0) scale(0.86) rotate(118deg);
  }
  60% {
    opacity: var(--ny-peak-opacity, 0.95);
    transform: translate3d(calc(var(--ny-drift, 26px) * 0.54 - var(--ny-sway, 14px) * 0.5), 62vh, 0) scale(1.06) rotate(216deg);
  }
  86% {
    opacity: calc(var(--ny-peak-opacity, 0.95) * 0.65);
    transform: translate3d(calc(var(--ny-drift, 26px) * 0.86 + var(--ny-sway, 14px) * 0.25), 90vh, 0) scale(0.8) rotate(304deg);
  }
  100% {
    opacity: 0;
    transform: translate3d(var(--ny-drift, 26px), 107vh, 0) scale(0.55) rotate(360deg);
  }
}

@keyframes ny2027DustFall {
  0% {
    opacity: 0;
    transform: translate3d(0, 0, 0) scale(0.75);
  }
  10% { opacity: var(--ny-peak-opacity, 0.88); }
  38% {
    opacity: calc(var(--ny-peak-opacity, 0.88) * 0.45);
    transform: translate3d(calc(var(--ny-sway, 12px) * 0.7), 36vh, 0) scale(1.15);
  }
  66% {
    opacity: var(--ny-peak-opacity, 0.88);
    transform: translate3d(calc(var(--ny-drift, 20px) * 0.6 - var(--ny-sway, 12px) * 0.4), 66vh, 0) scale(0.82);
  }
  88% { opacity: calc(var(--ny-peak-opacity, 0.88) * 0.55); }
  100% {
    opacity: 0;
    transform: translate3d(var(--ny-drift, 20px), 106vh, 0) scale(0.5);
  }
}

@keyframes ny2027FoilFall {
  0% {
    opacity: 0;
    transform: perspective(560px) translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg) rotateZ(0deg);
  }
  7% { opacity: var(--ny-peak-opacity, 0.94); }
  32% {
    transform: perspective(560px) translate3d(var(--ny-sway, 18px), 31vh, 0) rotateX(calc(var(--ny-rx, 320deg) * 0.32)) rotateY(calc(var(--ny-ry, 240deg) * 0.32)) rotateZ(calc(var(--ny-rz, 180deg) * 0.32));
  }
  60% {
    transform: perspective(560px) translate3d(calc(var(--ny-drift, 32px) * 0.55 - var(--ny-sway, 18px) * 0.55), 62vh, 0) rotateX(calc(var(--ny-rx, 320deg) * 0.62)) rotateY(calc(var(--ny-ry, 240deg) * 0.62)) rotateZ(calc(var(--ny-rz, 180deg) * 0.62));
  }
  86% {
    opacity: calc(var(--ny-peak-opacity, 0.94) * 0.72);
    transform: perspective(560px) translate3d(calc(var(--ny-drift, 32px) * 0.86 + var(--ny-sway, 18px) * 0.28), 89vh, 0) rotateX(calc(var(--ny-rx, 320deg) * 0.86)) rotateY(calc(var(--ny-ry, 240deg) * 0.86)) rotateZ(calc(var(--ny-rz, 180deg) * 0.86));
  }
  100% {
    opacity: 0;
    transform: perspective(560px) translate3d(var(--ny-drift, 32px), 108vh, 0) rotateX(var(--ny-rx, 320deg)) rotateY(var(--ny-ry, 240deg)) rotateZ(var(--ny-rz, 180deg));
  }
}

.ny2027-backdrop-anim {
  animation: ny2027BackdropIn 220ms ease-out both;
}

.ny2027-pop-in {
  animation: ny2027PopIn 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.ny2027-particle {
  position: absolute;
  display: block;
  opacity: 0;
  will-change: transform, opacity;
  animation-timing-function: cubic-bezier(0.22, 0.61, 0.36, 1);
  animation-fill-mode: both;
}

.ny2027-star {
  animation-name: ny2027StarFall;
}

@media (min-width: 768px) {
  .ny2027-star {
    filter: drop-shadow(0 0 3px rgba(245, 158, 11, 0.55));
  }
}

.ny2027-dust {
  border-radius: 9999px;
  animation-name: ny2027DustFall;
  box-shadow: 0 0 5px 1px rgba(245, 158, 11, 0.5);
}

.ny2027-foil {
  border-radius: 1.5px;
  animation-name: ny2027FoilFall;
}

.ny2027-ribbon {
  animation-name: ny2027FoilFall;
}

@media (prefers-reduced-motion: reduce) {
  .ny2027-backdrop-anim,
  .ny2027-pop-in {
    animation: none !important;
  }

  #ny2027-glitter-overlay[data-mode="continuous"] {
    display: none !important;
  }
}
`;

function isWithinWindow(nowMs = Date.now()): boolean {
  return nowMs >= NY2027_START_MS && nowMs <= NY2027_END_MS;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Sandboxed iframes or restricted storage
  }
}

function getParticleCount(): number {
  if (typeof window === 'undefined') return 42;
  return window.innerWidth >= 768 ? 42 : 20;
}

function createParticles(count: number, mode: ShowerMode): ShowerParticle[] {
  const starCount = Math.round(count * 0.4);
  const dustCount = Math.round(count * 0.25);
  const remaining = count - starCount - dustCount;
  const ribbonCount = Math.max(2, Math.round(remaining * 0.32));

  const kinds: ParticleKind[] = Array.from({ length: count }, (_, i) => {
    if (i < starCount) return 'star';
    if (i < starCount + dustCount) return 'dust';
    if (i < starCount + dustCount + ribbonCount) return 'ribbon';
    return 'foil';
  });

  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = kinds[i];
    kinds[i] = kinds[j];
    kinds[j] = tmp;
  }

  return kinds.map((kind, i) => {
    // Edge-biased spawn so particles frame the modal without obstructing text
    const laneRoll = i % 5;
    let leftPct: number;
    let isCenterSparse = false;

    if (laneRoll === 0 || laneRoll === 1) {
      leftPct = Math.random() * 26;
    } else if (laneRoll === 2 || laneRoll === 3) {
      leftPct = 74 + Math.random() * 26;
    } else {
      leftPct = 26 + Math.random() * 48;
      isCenterSparse = true;
    }

    let delayMs: number;
    let durationMs: number;

    if (mode === 'continuous') {
      // Negative staggered delays scatter particles gracefully across the screen on frame 1
      delayMs = -Math.round(Math.random() * 4200);
      durationMs = Math.round(3200 + Math.random() * 2000);
    } else {
      delayMs = Math.round(Math.random() * 1800);
      durationMs = Math.round(2800 + Math.random() * 800);
    }

    const driftPx = Math.round((Math.random() - 0.5) * (isCenterSparse ? 46 : 86));
    const swayPx = Math.round((Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 18));

    if (kind === 'star') {
      const size = Math.round(10 + Math.random() * 7);
      return {
        id: i,
        kind,
        leftPct,
        topStartPx: -20 - Math.round(Math.random() * 10),
        driftPx,
        swayPx,
        rotX: 0,
        rotY: 0,
        rotZ: Math.round((Math.random() > 0.5 ? 1 : -1) * 180),
        delayMs,
        durationMs,
        widthPx: size,
        heightPx: size,
        color: STAR_COLORS[i % STAR_COLORS.length],
        twinkleDurMs: 0,
        isCream: false,
        isCenterSparse,
      };
    }

    if (kind === 'dust') {
      const size = Number((2.5 + Math.random() * 2).toFixed(1));
      return {
        id: i,
        kind,
        leftPct,
        topStartPx: -10 - Math.round(Math.random() * 8),
        driftPx: Math.round(driftPx * 0.7),
        swayPx: Math.round(swayPx * 0.6),
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        delayMs,
        durationMs,
        widthPx: size,
        heightPx: size,
        color: DUST_COLORS[i % DUST_COLORS.length],
        twinkleDurMs: 0,
        isCream: false,
        isCenterSparse,
      };
    }

    if (kind === 'ribbon') {
      return {
        id: i,
        kind,
        leftPct: isCenterSparse
          ? Math.random() > 0.5
            ? 3 + Math.random() * 18
            : 79 + Math.random() * 18
          : leftPct,
        topStartPx: -34 - Math.round(Math.random() * 12),
        driftPx,
        swayPx: Math.round(swayPx * 1.1),
        rotX: Math.round((Math.random() > 0.5 ? 1 : -1) * (160 + Math.random() * 200)),
        rotY: Math.round((Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 220)),
        rotZ: Math.round((Math.random() > 0.5 ? 1 : -1) * (120 + Math.random() * 180)),
        delayMs,
        durationMs,
        widthPx: 11,
        heightPx: 28,
        color: RIBBON_COLORS[i % RIBBON_COLORS.length],
        twinkleDurMs: 0,
        isCream: false,
        isCenterSparse: false,
      };
    }

    const color = FOIL_COLORS[i % FOIL_COLORS.length];
    return {
      id: i,
      kind,
      leftPct,
      topStartPx: -22 - Math.round(Math.random() * 10),
      driftPx,
      swayPx,
      rotX: Math.round((Math.random() > 0.5 ? 1 : -1) * (240 + Math.random() * 280)),
      rotY: Math.round((Math.random() > 0.5 ? 1 : -1) * (200 + Math.random() * 260)),
      rotZ: Math.round((Math.random() > 0.5 ? 1 : -1) * (140 + Math.random() * 200)),
      delayMs,
      durationMs,
      widthPx: Math.round(5 + Math.random() * 2),
      heightPx: Math.round(12 + Math.random() * 7),
      color,
      twinkleDurMs: 0,
      isCream: color === '#FEF3C7',
      isCenterSparse,
    };
  });
}

interface NewYear2027ModalProps {
  onExploreSubjects?: () => void;
}

/**
 * Unified New Year 2027 experience for Nottora:
 * - Warm cream double-bordered editorial modal with floating /ny2027-crown.png
 * - Continuous #4 Hybrid Glitter + Foil shower while open (fades out & unmounts on close)
 * - Slim top warm-peach dismissible banner visible after modal dismissal with finite replay
 * No Tailwind dark: classes used so the modal stays warm cream regardless of OS preference.
 */
export const NewYear2027Modal: React.FC<NewYear2027ModalProps> = ({ onExploreSubjects }) => {
  const [inWindow] = useState<boolean>(() => isWithinWindow());

  const [isModalOpen, setIsModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !isWithinWindow()) return false;
    return safeGet(MODAL_STORAGE_KEY) !== 'seen';
  });

  const [isBannerVisible, setIsBannerVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !isWithinWindow()) return false;
    return safeGet(BANNER_STORAGE_KEY) !== 'dismissed';
  });

  const [shower, setShower] = useState<ShowerState | null>(null);
  const hasAutoStartedRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);
  const replayTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
  }, []);

  const dismissModal = useCallback(() => {
    setIsModalOpen(false);
    safeSet(MODAL_STORAGE_KEY, 'seen');

    // Smoothly fade out continuous shower overlay and unmount after 360ms
    setShower((prev) => {
      if (!prev || prev.mode !== 'continuous') return prev;
      return { ...prev, fadingOut: true };
    });

    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(() => {
      setShower((prev) => (prev && prev.mode === 'continuous' ? null : prev));
      fadeTimerRef.current = null;
    }, FADE_OUT_MS);
  }, []);

  const handleExploreSubjects = useCallback(() => {
    dismissModal();
    if (onExploreSubjects) {
      onExploreSubjects();
      return;
    }
    const subjectsEl = document.getElementById('subjects');
    if (subjectsEl) {
      subjectsEl.scrollIntoView({ behavior: 'smooth' });
    }
  }, [dismissModal, onExploreSubjects]);

  const handleDismissBanner = useCallback(() => {
    setIsBannerVisible(false);
    safeSet(BANNER_STORAGE_KEY, 'dismissed');
  }, []);

  const handleReplayGlitter = useCallback(() => {
    if (!isWithinWindow()) return;

    clearTimers();
    console.info('[NY2027] replay glitter burst');

    setShower({
      id: Date.now(),
      mode: 'replay',
      fadingOut: false,
      particles: createParticles(getParticleCount(), 'replay'),
    });

    replayTimerRef.current = window.setTimeout(() => {
      setShower((prev) => (prev && prev.mode === 'replay' ? null : prev));
      replayTimerRef.current = null;
    }, REPLAY_UNMOUNT_MS);
  }, [clearTimers]);

  // Start continuous glitter shower once when modal opens on mount (StrictMode-safe)
  useEffect(() => {
    if (!inWindow || hasAutoStartedRef.current) return;
    hasAutoStartedRef.current = true;

    if (!isModalOpen) return;

    if (prefersReducedMotion()) {
      console.info('[NY2027] skipped: reduced-motion');
      return;
    }

    console.info('[NY2027] modal+glitter continuous');
    setShower({
      id: Date.now(),
      mode: 'continuous',
      fadingOut: false,
      particles: createParticles(getParticleCount(), 'continuous'),
    });
  }, [inWindow, isModalOpen]);

  // Cleanup any pending fade/replay timers on unmount
  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  // Lock body scroll and handle Escape key while modal is open
  useEffect(() => {
    if (!isModalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissModal();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isModalOpen, dismissModal]);

  if (!inWindow) {
    return null;
  }

  return (
    <>
      <style>{NY2027_STYLES}</style>

      {/* Slim Top Dismissible Banner (visible after modal is dismissed) */}
      {!isModalOpen && isBannerVisible && (
        <div
          id="ny2027-banner"
          role="status"
          aria-live="polite"
          className="w-full px-4 py-1.5"
          style={{
            backgroundColor: '#FFF4EB',
            borderBottom: '1px solid #F3D2B6',
            color: '#451A03',
          }}
        >
          <div className="max-w-7xl mx-auto flex items-center justify-center relative min-h-[24px] pr-7 sm:pr-8">
            <button
              type="button"
              onClick={handleReplayGlitter}
              title="Replay glitter"
              aria-label="Happy New Year 2027 — Replay glitter"
              className="bg-transparent border-0 p-0 text-xs font-medium leading-tight text-center whitespace-nowrap overflow-hidden text-ellipsis max-w-full cursor-pointer transition-opacity hover:opacity-80 active:scale-[0.99] rounded"
              style={{ color: '#451A03' }}
            >
              <span className="hidden sm:inline">
                Happy New Year 2027 — Wishing you a focused, high-scoring year ahead.
              </span>
              <span className="sm:hidden">Happy New Year 2027!</span>
            </button>

            <button
              id="ny2027-banner-close"
              type="button"
              onClick={handleDismissBanner}
              aria-label="Dismiss New Year 2027 banner"
              title="Dismiss"
              className="absolute right-0 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md inline-flex items-center justify-center text-sm leading-none cursor-pointer transition-colors hover:bg-[#F3D2B6]/40"
              style={{ color: '#78350F' }}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Editorial Warm Cream Welcome Modal + Continuous / Replay Glitter Shower */}
      {typeof document !== 'undefined' &&
        (isModalOpen || shower) &&
        createPortal(
          <>
            {isModalOpen && (
              <div
                id="ny2027-modal-backdrop"
                className="ny2027-backdrop-anim fixed inset-0 z-[9998] overflow-y-auto flex items-center justify-center p-4"
                style={{
                  backgroundColor: 'rgba(130, 112, 92, 0.28)',
                  backdropFilter: 'blur(3px)',
                  WebkitBackdropFilter: 'blur(3px)',
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    dismissModal();
                  }
                }}
              >
                <div className="ny2027-pop-in relative flex flex-col items-center w-full max-w-[440px] my-auto pt-2 pb-4">
                  {/* Floating 3D Crown Image */}
                  <img
                    src="/ny2027-crown.png"
                    alt="Happy New Year 2027"
                    draggable={false}
                    className="relative z-20 w-[108%] max-w-[475px] h-auto pointer-events-none select-none object-contain -mb-[14%] sm:-mb-[64px] drop-shadow-[0_10px_20px_rgba(120,62,18,0.16)]"
                  />

                  {/* Double-Bordered Cream Modal Card */}
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="ny2027-modal-title"
                    className="relative z-10 w-full rounded-[24px] p-[6px] border"
                    style={{
                      backgroundColor: '#FFFDF9',
                      borderColor: '#EFE0CE',
                      boxShadow: '0 28px 64px -16px rgba(88, 46, 16, 0.28)',
                    }}
                  >
                    <div
                      className="relative rounded-[19px] border px-5 pt-7 pb-5 sm:px-7 sm:pt-8 sm:pb-6 text-center"
                      style={{
                        backgroundColor: '#FFFDF9',
                        borderColor: '#EBD6BF',
                      }}
                    >
                      {/* Top-right close × button */}
                      <button
                        type="button"
                        onClick={dismissModal}
                        aria-label="Close"
                        className="absolute top-3 right-3 w-7 h-7 flex items-center justify-center rounded-full border border-[#EBD6C0] bg-[#FFFBF6] text-[#9A7B5F] hover:text-[#8C2D0D] hover:bg-[#FFF0E2] transition-colors text-sm leading-none cursor-pointer"
                      >
                        ×
                      </button>

                      {/* Badge pill */}
                      <div
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-white text-[10.5px] sm:text-[11px] font-bold tracking-[0.06em] uppercase shadow-sm"
                        style={{
                          background:
                            'linear-gradient(90deg, #C85E2B 0%, #D9822B 55%, #B85A1F 100%)',
                        }}
                      >
                        <span>🎉 SEMESTER 2 LAUNCH • NEW YEAR SPECIAL</span>
                      </div>

                      {/* Main Heading */}
                      <h2
                        id="ny2027-modal-title"
                        className="mt-3 text-[24px] sm:text-[26px] font-extrabold leading-[1.15] tracking-tight font-serif"
                        style={{ color: '#8C2D0D' }}
                      >
                        HAPPY NEW YEAR 2027! 🚀🎉
                      </h2>

                      {/* Subtitle */}
                      <p
                        className="mt-1.5 text-[12.5px] sm:text-[13px] font-medium"
                        style={{ color: '#8A5A32' }}
                      >
                        Fresh Semester • Big Goals • Let&apos;s Crush Sem 2 Together! 📚✨
                      </p>

                      {/* Study Blueprint Box */}
                      <div
                        className="mt-4 rounded-[14px] border px-4 py-3.5 text-left"
                        style={{
                          backgroundColor: '#FFF9F2',
                          borderColor: '#F0DEC8',
                        }}
                      >
                        <div
                          className="text-[11px] font-bold uppercase tracking-[0.05em] mb-2.5 flex items-center gap-1.5"
                          style={{ color: '#9A3412' }}
                        >
                          <span>🎯 YOUR 2027 STUDY BLUEPRINT:</span>
                        </div>

                        <ul
                          className="space-y-2 text-[12.5px] sm:text-[13px] font-medium list-none m-0 p-0"
                          style={{ color: '#4A2E1B' }}
                        >
                          {BLUEPRINT_ITEMS.map((item) => (
                            <li key={item} className="flex items-start gap-2">
                              <span
                                className="font-bold shrink-0"
                                style={{ color: '#C2410C' }}
                                aria-hidden="true"
                              >
                                ✓
                              </span>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Gift Promo Strip */}
                      <div
                        className="mt-3.5 rounded-[10px] border px-3 py-2 flex items-center gap-2.5 text-left"
                        style={{
                          backgroundColor: '#FDF3DF',
                          borderColor: '#F2D9A2',
                        }}
                      >
                        <span className="text-lg shrink-0" aria-hidden="true">
                          🎁
                        </span>
                        <div
                          className="text-[11.5px] sm:text-[12px] leading-snug"
                          style={{ color: '#6B3E11' }}
                        >
                          <div className="font-bold">NEW YEAR UNLOCKED:</div>
                          <div>Complete Semester 2 Study Library &amp; 2027 Practice Packs!</div>
                        </div>
                      </div>

                      {/* Primary CTA button */}
                      <button
                        type="button"
                        onClick={dismissModal}
                        className="mt-4 w-full py-2.5 sm:py-3 px-5 rounded-[12px] text-white font-semibold text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98] hover:brightness-105 cursor-pointer"
                        style={{
                          background:
                            'linear-gradient(90deg, #C85A26 0%, #D97236 55%, #B84514 100%)',
                          boxShadow: '0 10px 22px -6px rgba(194, 65, 12, 0.5)',
                        }}
                      >
                        <span>🚀 Enter 2027 &amp; Start Studying</span>
                      </button>

                      {/* Secondary CTA button */}
                      <button
                        type="button"
                        onClick={handleExploreSubjects}
                        className="mt-2 w-full py-2.5 px-5 rounded-[12px] border font-semibold text-[13px] flex items-center justify-center gap-1.5 transition-colors hover:bg-[#FFF5EB] cursor-pointer"
                        style={{
                          backgroundColor: '#FFFDF9',
                          borderColor: '#EBD6BF',
                          color: '#7A3416',
                        }}
                      >
                        <span>🎯 Explore Semester 2 Subjects</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* #4 Hybrid Glitter + Foil Shower */}
            {shower && (
              <div
                key={shower.id}
                id="ny2027-glitter-overlay"
                aria-hidden="true"
                data-mode={shower.mode}
                style={{
                  position: 'fixed',
                  inset: 0,
                  width: '100vw',
                  height: '100vh',
                  overflow: 'hidden',
                  pointerEvents: 'none',
                  zIndex: 10000,
                  opacity: shower.fadingOut ? 0 : 1,
                  transition: 'opacity 350ms ease-out',
                }}
              >
                {shower.particles.map((p) => {
                  const peakOpacity = p.isCenterSparse
                    ? 0.42
                    : p.kind === 'dust'
                    ? 0.88
                    : 0.96;
                  const iterationCount = shower.mode === 'continuous' ? 'infinite' : 1;

                  if (p.kind === 'star') {
                    return (
                      <span
                        key={p.id}
                        className="ny2027-particle ny2027-star"
                        style={
                          {
                            left: `${p.leftPct.toFixed(2)}%`,
                            top: `${p.topStartPx}px`,
                            width: `${p.widthPx}px`,
                            height: `${p.heightPx}px`,
                            color: p.color,
                            animationDuration: `${p.durationMs}ms`,
                            animationDelay: `${p.delayMs}ms`,
                            animationIterationCount: iterationCount,
                            '--ny-drift': `${p.driftPx}px`,
                            '--ny-sway': `${p.swayPx}px`,
                            '--ny-peak-opacity': peakOpacity,
                          } as React.CSSProperties
                        }
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor" width="100%" height="100%">
                          <path d="M12 0L14.6 9.4L24 12L14.6 14.6L12 24L9.4 14.6L0 12L9.4 9.4Z" />
                        </svg>
                      </span>
                    );
                  }

                  if (p.kind === 'dust') {
                    return (
                      <span
                        key={p.id}
                        className="ny2027-particle ny2027-dust"
                        style={
                          {
                            left: `${p.leftPct.toFixed(2)}%`,
                            top: `${p.topStartPx}px`,
                            width: `${p.widthPx}px`,
                            height: `${p.heightPx}px`,
                            backgroundColor: p.color,
                            animationDuration: `${p.durationMs}ms`,
                            animationDelay: `${p.delayMs}ms`,
                            animationIterationCount: iterationCount,
                            '--ny-drift': `${p.driftPx}px`,
                            '--ny-sway': `${p.swayPx}px`,
                            '--ny-peak-opacity': peakOpacity,
                          } as React.CSSProperties
                        }
                      />
                    );
                  }

                  if (p.kind === 'ribbon') {
                    return (
                      <span
                        key={p.id}
                        className="ny2027-particle ny2027-ribbon"
                        style={
                          {
                            left: `${p.leftPct.toFixed(2)}%`,
                            top: `${p.topStartPx}px`,
                            width: `${p.widthPx}px`,
                            height: `${p.heightPx}px`,
                            color: p.color,
                            animationDuration: `${p.durationMs}ms`,
                            animationDelay: `${p.delayMs}ms`,
                            animationIterationCount: iterationCount,
                            '--ny-drift': `${p.driftPx}px`,
                            '--ny-sway': `${p.swayPx}px`,
                            '--ny-rx': `${p.rotX}deg`,
                            '--ny-ry': `${p.rotY}deg`,
                            '--ny-rz': `${p.rotZ}deg`,
                            '--ny-peak-opacity': peakOpacity,
                          } as React.CSSProperties
                        }
                      >
                        <svg viewBox="0 0 11 28" fill="none" width="100%" height="100%">
                          <path
                            d="M5.5 1 C1.5 6 9.5 11 5.5 15 C1.5 19 9.5 23 5.5 27"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinecap="round"
                          />
                        </svg>
                      </span>
                    );
                  }

                  return (
                    <span
                      key={p.id}
                      className="ny2027-particle ny2027-foil"
                      style={
                        {
                          left: `${p.leftPct.toFixed(2)}%`,
                          top: `${p.topStartPx}px`,
                          width: `${p.widthPx}px`,
                          height: `${p.heightPx}px`,
                          backgroundColor: p.color,
                          border: p.isCream ? '1px solid rgba(180, 83, 9, 0.28)' : 'none',
                          animationDuration: `${p.durationMs}ms`,
                          animationDelay: `${p.delayMs}ms`,
                          animationIterationCount: iterationCount,
                          '--ny-drift': `${p.driftPx}px`,
                          '--ny-sway': `${p.swayPx}px`,
                          '--ny-rx': `${p.rotX}deg`,
                          '--ny-ry': `${p.rotY}deg`,
                          '--ny-rz': `${p.rotZ}deg`,
                          '--ny-peak-opacity': peakOpacity,
                        } as React.CSSProperties
                      }
                    />
                  );
                })}
              </div>
            )}
          </>,
          document.body
        )}
    </>
  );
};

export default NewYear2027Modal;
