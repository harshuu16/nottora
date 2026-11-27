import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  RotateCw,
  Shuffle,
  RotateCcw,
} from 'lucide-react';

interface SampleFlashcard {
  id: string;
  subject: string;
  unit: string;
  question: string;
  answer: string;
  explanation: string;
  formula?: string;
}

const SAMPLE_FLASHCARDS: SampleFlashcard[] = [
  {
    id: 'fc-1',
    subject: 'BEEE',
    unit: 'Unit 1 · DC Circuits',
    question: 'State Kirchhoff’s Current Law (KCL) and the physical principle it represents.',
    answer: 'The algebraic sum of currents meeting at any junction in an electrical network is zero.',
    explanation:
      'Total current entering a node always equals total current leaving it, which directly expresses the conservation of electric charge.',
    formula: 'Σ I_in = Σ I_out',
  },
  {
    id: 'fc-2',
    subject: 'BEEE',
    unit: 'Unit 2 · AC Fundamentals',
    question: 'What is the Power Factor of an AC circuit, and why is a higher power factor desirable?',
    answer: 'Power factor is the cosine of the phase angle (cos φ) between voltage and current, or the ratio of real power to apparent power.',
    explanation:
      'A power factor closer to unity minimizes line current for the same real power delivery, reducing copper (I²R) losses and voltage drops.',
    formula: 'PF = cos(φ) = P / S = R / Z',
  },
  {
    id: 'fc-3',
    subject: 'C Programming',
    unit: 'Unit 3 · Pointers & Memory',
    question: 'What is the difference between a NULL pointer and a dangling pointer in C?',
    answer: 'A NULL pointer intentionally points to no valid memory location, whereas a dangling pointer still holds the address of freed or out-of-scope memory.',
    explanation:
      'Setting a pointer to NULL immediately after calling free() prevents undefined behavior caused by accidentally dereferencing released memory.',
  },
  {
    id: 'fc-4',
    subject: 'C Programming',
    unit: 'Unit 4 · Functions & Storage',
    question: 'How does the static storage class behave when applied to a local variable inside a function?',
    answer: 'A static local variable is initialized only once and retains its value across multiple calls to that function.',
    explanation:
      'Unlike automatic local variables stored on the stack, static variables live in the data segment for the full lifetime of the program while keeping local scope.',
  },
  {
    id: 'fc-5',
    subject: 'Engineering Chemistry',
    unit: 'Unit 1 · Water Technology',
    question: 'Distinguish between temporary hardness and permanent hardness of water.',
    answer: 'Temporary hardness is caused by dissolved bicarbonates of Ca²⁺ and Mg²⁺ and can be removed by boiling; permanent hardness is caused by chlorides and sulfates.',
    explanation:
      'Permanent hardness cannot be removed by simple boiling and requires chemical treatment such as the Lime-Soda, Zeolite, or Ion-Exchange process.',
  },
  {
    id: 'fc-6',
    subject: 'Engineering Mathematics',
    unit: 'Unit 2 · Matrices & Linear Algebra',
    question: 'What does the Cayley–Hamilton theorem state for a square matrix?',
    answer: 'Every square matrix satisfies its own characteristic equation.',
    explanation:
      'If det(A − λI) = 0 produces a polynomial in λ, replacing λ with matrix A yields the zero matrix. This provides a fast method to compute A⁻¹ and higher powers of A.',
    formula: 'p(A) = 0  where  p(λ) = det(A − λI)',
  },
  {
    id: 'fc-7',
    subject: 'Engineering Mathematics',
    unit: 'Unit 1 · Differential Calculus',
    question: 'State Euler’s theorem for a homogeneous function f(x, y) of degree n.',
    answer: 'If f(x, y) is a homogeneous function of degree n with continuous first partial derivatives, then x(∂f/∂x) + y(∂f/∂y) = n · f(x, y).',
    explanation:
      'It simplifies partial derivative identities without needing to compute higher-order derivatives explicitly.',
    formula: 'x (∂f/∂x) + y (∂f/∂y) = n · f',
  },
  {
    id: 'fc-8',
    subject: 'BEEE',
    unit: 'Unit 3 · Transformers',
    question: 'Why is the core of a transformer laminated using thin silicon steel sheets?',
    answer: 'To reduce eddy current losses while maintaining high magnetic permeability and low hysteresis loss.',
    explanation:
      'Insulating thin laminations increases electrical resistance along the eddy current paths, cutting power dissipation as heat.',
  },
  {
    id: 'fc-9',
    subject: 'Engineering Physics',
    unit: 'Unit 2 · Wave Optics',
    question: 'What is the essential condition for observing sustained interference fringes?',
    answer: 'The interfering light waves must originate from coherent sources having the same frequency and a constant phase difference.',
    explanation:
      'Sources should also have nearly equal amplitudes and narrow slits so that bright and dark fringes show sharp, stable contrast.',
  },
  {
    id: 'fc-10',
    subject: 'Communication Skills',
    unit: 'Unit 1 · Technical Communication',
    question: 'What are the 7 Cs of effective technical and professional communication?',
    answer: 'Clarity, Conciseness, Concreteness, Correctness, Coherence, Completeness, and Courtesy.',
    explanation:
      'Applying these principles ensures engineering reports, emails, and presentations are unambiguous, factual, and easy for readers to act on.',
  },
];

interface FlashcardsPageProps {
  onBack: () => void;
}

export const FlashcardsPage: React.FC<FlashcardsPageProps> = ({ onBack }) => {
  const [deck, setDeck] = useState<SampleFlashcard[]>(SAMPLE_FLASHCARDS);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [viewedIds, setViewedIds] = useState<Set<string>>(
    () => new Set([SAMPLE_FLASHCARDS[0].id])
  );
  const [isShuffled, setIsShuffled] = useState(false);

  const tiltRef = useRef<HTMLDivElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeHandledRef = useRef(false);

  const totalCards = deck.length;
  const currentCard = deck[currentIndex] || deck[0];
  const progressRatio = totalCards > 0 ? (currentIndex + 1) / totalCards : 0;
  const progressPercent = Math.round(progressRatio * 100);

  // Sync progress bar scaleX via CSS custom property (compositor-only, no inline style attr)
  useEffect(() => {
    if (progressFillRef.current) {
      progressFillRef.current.style.setProperty('--fc-progress', String(progressRatio));
    }
  }, [progressRatio]);

  // Mark card as visited when index changes
  useEffect(() => {
    if (!currentCard) return;
    setViewedIds((prev) => {
      if (prev.has(currentCard.id)) return prev;
      const next = new Set(prev);
      next.add(currentCard.id);
      return next;
    });
  }, [currentCard]);

  const handleFlip = useCallback(() => {
    setIsFlipped((prev) => !prev);
  }, []);

  const handleNext = useCallback(() => {
    if (currentIndex >= totalCards - 1) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => Math.min(prev + 1, totalCards - 1));
  }, [currentIndex, totalCards]);

  const handlePrevious = useCallback(() => {
    if (currentIndex <= 0) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => Math.max(prev - 1, 0));
  }, [currentIndex]);

  const handleJumpTo = useCallback((index: number) => {
    if (index < 0 || index >= totalCards) return;
    setIsFlipped(false);
    setCurrentIndex(index);
  }, [totalCards]);

  const handleShuffle = useCallback(() => {
    const shuffled = [...SAMPLE_FLASHCARDS];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setDeck(shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
    setViewedIds(new Set([shuffled[0].id]));
    setIsShuffled(true);
  }, []);

  const handleReset = useCallback(() => {
    setDeck(SAMPLE_FLASHCARDS);
    setCurrentIndex(0);
    setIsFlipped(false);
    setViewedIds(new Set([SAMPLE_FLASHCARDS[0].id]));
    setIsShuffled(false);
  }, []);

  // Keyboard shortcuts: Space / Enter to flip, ArrowLeft / ArrowRight to navigate
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevious();
      } else if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        handleFlip();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFlip, handleNext, handlePrevious]);

  // Subtle 3D mouse tilt & cursor-following orange sheen (mouse pointers only)
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const el = tiltRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const px = x / rect.width;
    const py = y / rect.height;

    const maxTilt = 6.5;
    const rotateY = (px - 0.5) * maxTilt * 2;
    const rotateX = (0.5 - py) * maxTilt * 2;

    el.classList.add('is-tilting');
    el.style.setProperty('--fc-rx', `${rotateX.toFixed(2)}deg`);
    el.style.setProperty('--fc-ry', `${rotateY.toFixed(2)}deg`);
    el.style.setProperty('--fc-mx', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--fc-my', `${(py * 100).toFixed(1)}%`);
    el.style.setProperty('--fc-sheen-opacity', '1');
  };

  const handlePointerLeave = () => {
    const el = tiltRef.current;
    if (!el) return;
    el.classList.remove('is-tilting');
    el.style.setProperty('--fc-rx', '0deg');
    el.style.setProperty('--fc-ry', '0deg');
    el.style.setProperty('--fc-sheen-opacity', '0');
  };

  // Mobile horizontal swipe for Previous / Next without blocking vertical scroll or tap-to-flip
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    swipeHandledRef.current = false;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swipeHandledRef.current = true;
      if (dx < 0) {
        handleNext();
      } else {
        handlePrevious();
      }
    }
  };

  const handleCardClick = () => {
    if (swipeHandledRef.current) {
      swipeHandledRef.current = false;
      return;
    }
    handleFlip();
  };

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleFlip();
    }
  };

  const formatCardNumber = (num: number) => String(num).padStart(2, '0');
  const isFirstCard = currentIndex === 0;
  const isLastCard = currentIndex === totalCards - 1;

  return (
    <section
      id="flashcards-page"
      aria-label="Flashcards Study Deck"
      className="pb-14 pt-2 sm:pt-4"
    >
      {/* Top Bar */}
      <div className="max-w-3xl mx-auto mb-6 sm:mb-8 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            id="flashcards-back-btn"
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-[#EAE5DA] bg-[#FFFFFF] text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:border-[#D6A485] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div>
            <h1 className="font-editorial text-2xl sm:text-3xl font-bold tracking-tight text-[#1C1917] leading-none">
              Flashcards
            </h1>
            <p className="mt-1 text-xs text-[#78716C]">
              Sample engineering deck · Click card to flip
            </p>
          </div>
        </div>

        {/* Deck Utility Actions */}
        <div className="flex items-center gap-2">
          <button
            id="flashcards-shuffle-btn"
            type="button"
            onClick={handleShuffle}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-[#EAE5DA] bg-[#FFFFFF] text-xs font-medium text-[#57534E] hover:text-[#C2410C] hover:border-[#FED7AA] transition-colors cursor-pointer"
            title="Shuffle sample cards"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>{isShuffled ? 'Reshuffle' : 'Shuffle'}</span>
          </button>

          <button
            id="flashcards-reset-btn"
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-[#EAE5DA] bg-[#FFFFFF] text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:border-[#D6A485] transition-colors cursor-pointer"
            title="Restart from Card 1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Centered Study Stage */}
      <div className="max-w-2xl mx-auto">
        {/* Progress & Card Counter Header */}
        <div className="mb-4 sm:mb-5">
          <div className="flex items-baseline justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-[#57534E]">
              <span
                id="flashcard-counter"
                className="font-mono font-semibold text-[#1C1917] tabular-nums"
              >
                {formatCardNumber(currentIndex + 1)} / {formatCardNumber(totalCards)}
              </span>
              <span className="text-[#A8A29E]" aria-hidden="true">·</span>
              <span className="text-xs text-[#78716C] tabular-nums">
                {viewedIds.size} of {totalCards} viewed
              </span>
            </div>

            <span className="font-mono text-xs font-semibold text-[#C2410C] tabular-nums">
              {progressPercent}%
            </span>
          </div>

          {/* Slim Progress Track */}
          <div
            role="progressbar"
            aria-label="Flashcard deck progress"
            aria-valuenow={currentIndex + 1}
            aria-valuemin={1}
            aria-valuemax={totalCards}
            className="nottora-fc-progress-track h-1.5 w-full rounded-full overflow-hidden"
          >
            <div
              ref={progressFillRef}
              className="nottora-fc-progress-fill h-full rounded-full"
            />
          </div>
        </div>

        {/* Large Centre-Aligned 3D Flashcard */}
        <div
          id="flashcard-interactive-stage"
          role="button"
          tabIndex={0}
          aria-pressed={isFlipped}
          aria-label={
            isFlipped
              ? `Answer for card ${currentIndex + 1} of ${totalCards}. Click or press Space to show question.`
              : `Question for card ${currentIndex + 1} of ${totalCards}. Click or press Space to reveal answer.`
          }
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="nottora-fc-scene w-full cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] focus-visible:ring-offset-4 focus-visible:ring-offset-transparent rounded-3xl"
        >
          <div ref={tiltRef} className="nottora-fc-tilt">
            <div className={`nottora-fc-flipper ${isFlipped ? 'is-flipped' : ''}`}>
              {/* FRONT FACE: QUESTION */}
              <div className="nottora-fc-face nottora-fc-front flex flex-col justify-between p-6 sm:p-9">
                <div className="nottora-fc-edge-glow" aria-hidden="true" />
                <div className="nottora-fc-sheen" aria-hidden="true" />

                {/* Top Meta Row (Clean typography, zero pill clutter) */}
                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-mono tracking-wide min-w-0">
                    <span className="text-[#FB923C] font-semibold uppercase truncate">
                      {currentCard.subject}
                    </span>
                    <span className="text-[#525252]" aria-hidden="true">·</span>
                    <span className="text-[#A3A3A3] truncate">{currentCard.unit}</span>
                  </div>

                  <span className="shrink-0 font-mono text-xs text-[#737373] tabular-nums">
                    #{formatCardNumber(currentIndex + 1)}
                  </span>
                </div>

                {/* Center Question Copy */}
                <div className="relative z-10 my-auto py-7 sm:py-9 text-center">
                  <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#A3A3A3] mb-3.5">
                    Question
                  </div>
                  <h2 className="font-editorial text-[1.4rem] sm:text-[1.85rem] font-semibold text-[#F5F5F5] leading-[1.32] tracking-tight [text-wrap:balance]">
                    {currentCard.question}
                  </h2>
                </div>

                {/* Bottom Subtle Flip Cue */}
                <div className="relative z-10 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-2 text-xs text-[#8A8580]">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#737373]">
                    Front
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#D6D3D1] font-medium">
                    <RotateCw className="w-3.5 h-3.5 text-[#EA580C]" />
                    <span>Click to reveal answer</span>
                  </span>
                </div>
              </div>

              {/* BACK FACE: ANSWER */}
              <div className="nottora-fc-face nottora-fc-back flex flex-col justify-between p-6 sm:p-9">
                <div className="nottora-fc-edge-glow" aria-hidden="true" />
                <div className="nottora-fc-sheen" aria-hidden="true" />

                {/* Top Meta Row */}
                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-mono tracking-wide min-w-0">
                    <span className="text-[#FB923C] font-semibold uppercase">
                      Answer
                    </span>
                    <span className="text-[#525252]" aria-hidden="true">·</span>
                    <span className="text-[#A3A3A3] truncate">{currentCard.subject}</span>
                  </div>

                  <span className="shrink-0 font-mono text-xs text-[#737373] tabular-nums">
                    #{formatCardNumber(currentIndex + 1)}
                  </span>
                </div>

                {/* Center Answer & Explanation */}
                <div className="relative z-10 my-auto py-5 sm:py-6 overflow-y-auto max-h-[250px] sm:max-h-[290px] pr-1">
                  <p className="text-base sm:text-xl font-semibold text-[#FAF8F5] leading-relaxed [text-wrap:pretty]">
                    {currentCard.answer}
                  </p>

                  {currentCard.formula && (
                    <div className="mt-4 px-3.5 py-2.5 rounded-xl bg-black/45 border border-[#EA580C]/25 font-mono text-xs sm:text-sm text-[#FDBA74] tracking-wide">
                      {currentCard.formula}
                    </div>
                  )}

                  <div className="mt-4 pt-4 border-t border-white/[0.08]">
                    <p className="text-xs sm:text-sm text-[#B8B2AA] leading-relaxed">
                      {currentCard.explanation}
                    </p>
                  </div>
                </div>

                {/* Bottom Flip-Back Cue */}
                <div className="relative z-10 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-2 text-xs text-[#8A8580]">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#EA580C]">
                    Back
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#D6D3D1] font-medium">
                    <RotateCw className="w-3.5 h-3.5 text-[#EA580C]" />
                    <span>Click to show question</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Primary Controls: Previous · Flip · Next */}
        <div className="mt-6 sm:mt-7 grid grid-cols-3 gap-2.5 sm:gap-3.5 items-center">
          <button
            id="flashcards-prev-btn"
            type="button"
            onClick={handlePrevious}
            disabled={isFirstCard}
            className="nottora-fc-nav-btn min-h-[48px] px-3 sm:px-5 rounded-2xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span>Previous</span>
          </button>

          <button
            id="flashcards-flip-btn"
            type="button"
            onClick={handleFlip}
            className="nottora-fc-flip-btn min-h-[48px] px-3 sm:px-5 rounded-2xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCw className="w-4 h-4 shrink-0" />
            <span>{isFlipped ? 'Question' : 'Flip Card'}</span>
          </button>

          <button
            id="flashcards-next-btn"
            type="button"
            onClick={handleNext}
            disabled={isLastCard}
            className="nottora-fc-nav-btn min-h-[48px] px-3 sm:px-5 rounded-2xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </div>

        {/* Quick Card Stepper Dots */}
        <div
          className="mt-6 flex items-center justify-center gap-1.5 flex-wrap"
          role="navigation"
          aria-label="Jump to flashcard"
        >
          {deck.map((card, idx) => {
            const isActive = idx === currentIndex;
            const isVisited = viewedIds.has(card.id);
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleJumpTo(idx)}
                aria-label={`Go to card ${idx + 1}: ${card.subject}`}
                aria-current={isActive ? 'step' : undefined}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  isActive
                    ? 'w-7 bg-[#EA580C]'
                    : isVisited
                    ? 'w-2 bg-[#C2410C]/55 hover:bg-[#EA580C]/85'
                    : 'w-2 nottora-fc-dot-idle'
                }`}
              />
            );
          })}
        </div>

        {/* End-of-Deck Quick Restart Prompt */}
        {isLastCard && (
          <div className="mt-5 flex items-center justify-center">
            <button
              type="button"
              onClick={() => handleJumpTo(0)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] hover:text-[#EA580C] hover:underline transition-colors cursor-pointer py-1 px-2"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reached final card — restart from Card 1</span>
            </button>
          </div>
        )}

        {/* Subtle Keyboard & Swipe Hint */}
        <div className="mt-5 text-center text-[11px] font-mono text-[#78716C]">
          <span className="hidden sm:inline">
            Space to flip · ← / → arrow keys to switch cards
          </span>
          <span className="sm:hidden">
            Tap card to flip · Swipe left or right for next card
          </span>
        </div>
      </div>
    </section>
  );
};
