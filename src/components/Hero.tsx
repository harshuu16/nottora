import React, { useRef, useState } from 'react';
import { Search, Sparkles, ArrowRight, BookOpen } from 'lucide-react';
import { AcademicContext } from '../types';
import { ACADEMIC_SESSION_DISPLAY } from '../data/academicData';

interface HeroProps {
  context: AcademicContext;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onSearchSubmit: (query: string) => void;
  totalMaterialsCount: number;
}

const POPULAR_SEARCHES: Array<{ label: string; mobileVisible?: boolean }> = [
  { label: 'Math Unit 1', mobileVisible: true },
  { label: 'C pointers', mobileVisible: true },
  { label: 'Newton Rings', mobileVisible: true },
  { label: 'BEEE lab manual' },
  { label: 'Physics important questions' },
  { label: 'Chemistry water hardness' },
];

export const Hero: React.FC<HeroProps> = ({
  context,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  totalMaterialsCount,
}) => {
  const [isFocused, setIsFocused] = useState(false);
  const tiltRef = useRef<HTMLDivElement | null>(null);

  const rawSession = context.session || ACADEMIC_SESSION_DISPLAY;
  const sessionNumber = rawSession.replace(/^Session\s+/i, '').replace(/[–—]/g, '-');
  const academicLevel =
    context.year === 1 && context.branchCode === 'B.Tech CSE'
      ? 'Year 1'
      : `Year ${context.year} · Sem ${context.semester}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      onSearchSubmit(searchQuery.trim());
    }
  };

  const handleQuickTagClick = (tag: string) => {
    onSearchChange(tag);
    onSearchSubmit(tag);
  };

  // Subtle cursor-tracking 3D tilt (hover/pointer-fine devices only, respects reduced motion)
  const handleSculpturePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const tiltEl = tiltRef.current;
    if (!tiltEl) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));

    const rx = (0.5 - py) * 12; // ±6deg
    const ry = (px - 0.5) * 16; // ±8deg

    tiltEl.classList.add('is-tilting');
    tiltEl.style.setProperty('--hero-rx', `${rx.toFixed(2)}deg`);
    tiltEl.style.setProperty('--hero-ry', `${ry.toFixed(2)}deg`);
    tiltEl.style.setProperty('--hero-scale', '1.02');
  };

  const handleSculpturePointerLeave = () => {
    const tiltEl = tiltRef.current;
    if (!tiltEl) return;
    tiltEl.classList.remove('is-tilting');
    tiltEl.style.setProperty('--hero-rx', '0deg');
    tiltEl.style.setProperty('--hero-ry', '0deg');
    tiltEl.style.setProperty('--hero-scale', '1');
  };

  return (
    <section className="py-6 sm:py-8 border-b border-[#EAE5DA] mb-10">
      {/* Top Academic Context Static Badge & File Count (Full Width) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4 mb-5">
        <div
          id="academic-context-badge"
          className="inline-flex items-center self-start gap-1.5 px-2.5 py-1 rounded-full bg-[#FFFFFF] border border-[#E2DDD3] text-xs font-medium text-[#44403C] shadow-[0_1px_2px_rgba(28,25,23,0.03)] whitespace-nowrap max-w-full"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#C2410C] shrink-0" />
          <span className="font-semibold text-[#1C1917]">{context.branchCode}</span>
          <span className="text-[#A8A29E]">·</span>
          <span className="text-[#C2410C] font-semibold">{academicLevel}</span>
          <span className="text-[#A8A29E]">·</span>
          <span className="font-mono text-[#78716C]">Session {sessionNumber}</span>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-[#78716C] whitespace-nowrap">
          <span className="inline-flex items-center gap-1 font-mono text-[#57534E] whitespace-nowrap">
            <BookOpen className="w-3.5 h-3.5 text-[#C2410C] shrink-0" />
            {totalMaterialsCount} Verified Files
          </span>
        </div>
      </div>

      {/* Desktop 2-Column Hero Grid (Mobile stays clean single-column) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Column: Editorial Headline, Search Bar & Popular Chips */}
        <div className="lg:col-span-7">
          <div className="mb-6 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#C2410C] flex items-center gap-1.5">
              <span>Your academic library</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold font-editorial text-[#1C1917] tracking-tight leading-[1.2]">
              Your notes.{' '}
              <span className="italic font-serif text-[#C2410C]">Organized for study.</span>
            </h1>
            <p className="text-xs sm:text-sm text-[#57534E] leading-relaxed max-w-2xl">
              Find notes, important questions, previous year papers and lab material without digging through old WhatsApp messages.
            </p>
          </div>

          {/* Prominent Search Container */}
          <div className="space-y-4">
            <form onSubmit={handleSubmit} className="relative">
              <div
                className={`flex items-center bg-[#FFFFFF] rounded-2xl border transition-all duration-200 p-2 sm:p-2.5 shadow-[0_2px_8px_rgba(28,25,23,0.05)] ${
                  isFocused
                    ? 'border-[#C2410C] ring-3 ring-[#EA580C]/15 shadow-[0_4px_16px_rgba(194,65,12,0.1)]'
                    : 'border-[#DFD9CE] hover:border-[#C7BFB1]'
                }`}
              >
                <div className="pl-2 pr-3 text-[#78716C] flex items-center">
                  <Search className={`w-5 h-5 transition-colors ${isFocused ? 'text-[#C2410C]' : 'text-[#78716C]'}`} />
                </div>

                <input
                  id="hero-search-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onFocus={() => setIsFocused(true)}
                  onBlur={() => setIsFocused(false)}
                  placeholder="Search notes, subjects, units, questions..."
                  className="w-full bg-transparent text-sm sm:text-base text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none"
                />

                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="px-2 py-1 text-xs text-[#78716C] hover:text-[#1C1917] rounded mr-1 cursor-pointer"
                  >
                    Clear
                  </button>
                )}

                <button
                  id="hero-search-submit-btn"
                  type="submit"
                  className="ui-glow-btn px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-[#C2410C] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer"
                >
                  <span>Search</span>
                  <ArrowRight className="w-4 h-4 hidden sm:inline" />
                </button>
              </div>
            </form>

            {/* Quick Search Chips & Popular Searches */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[#78716C] flex items-center gap-1 shrink-0">
                <Sparkles className="w-3 h-3 text-[#C2410C]" />
                Popular:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {POPULAR_SEARCHES.map(({ label, mobileVisible }) => (
                  <button
                    key={label}
                    id={`search-chip-${label.replace(/\s+/g, '-').toLowerCase()}`}
                    type="button"
                    onClick={() => handleQuickTagClick(label)}
                    className={`ui-glow-btn ${
                      mobileVisible ? 'inline-flex' : 'hidden sm:inline-flex'
                    } text-xs px-2.5 py-1 rounded-lg bg-[#F5F2EB] text-[#44403C] border border-[#E6E1D6] font-medium cursor-pointer whitespace-nowrap`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Static 3D Editorial Sculpture Image (Desktop Only) */}
        <div
          className="hidden lg:flex lg:col-span-5 justify-center items-center relative"
          aria-hidden="true"
        >
          <div
            className="hero-sculpture-stage max-w-[400px] w-full aspect-square flex items-center justify-center relative select-none"
            onPointerMove={handleSculpturePointerMove}
            onPointerLeave={handleSculpturePointerLeave}
          >
            {/* Ambient radial warm burnt-orange glow */}
            <div className="hero-sculpture-glow" />

            {/* Subtle diffused floor shadow beneath floating stack */}
            <div className="hero-sculpture-shadow" />

            {/* Interactive cursor-tilt wrapper */}
            <div ref={tiltRef} className="hero-sculpture-tilt">
              {/* Gentle vertical float wrapper */}
              <div className="hero-sculpture-float">
                <img
                  src="/hero-3d.png"
                  alt=""
                  aria-hidden="true"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  className="hero-sculpture-img select-none dark:drop-shadow-[0_18px_36px_rgba(234,88,12,0.18)]"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
