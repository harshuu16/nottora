import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Menu,
  X,
  ChevronDown,
  Sun,
  Moon,
  Sparkles,
  Layers,
  BookOpen,
  FileText,
  FlaskConical,
} from 'lucide-react';
import { MaterialCategory, ViewMode } from '../types';
import { useTheme } from '../lib/theme';

interface HeaderProps {
  activeView?: ViewMode['type'];
  onNavigateHome: () => void;
  onNavigateSubjects: () => void;
  onNavigateCategory: (category: MaterialCategory) => void;
  onNavigateQuiz: () => void;
  onNavigateFlashcards: () => void;
  onOpenSearch?: () => void;
  onOpenBookmarks: () => void;
  bookmarksCount: number;
}

const MATERIAL_LINKS: Array<{
  category: MaterialCategory;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    category: 'notes',
    label: 'Notes',
    description: 'Unit summaries & handouts',
    icon: BookOpen,
  },
  {
    category: 'important-questions',
    label: 'Important Questions',
    description: 'High-yield exam topics',
    icon: Sparkles,
  },
  {
    category: 'pyqs',
    label: 'PYQs',
    description: 'Previous year papers',
    icon: FileText,
  },
  {
    category: 'lab-manuals',
    label: 'Lab Manuals',
    description: 'Experiments & viva prep',
    icon: FlaskConical,
  },
];

export const Header: React.FC<HeaderProps> = ({
  activeView,
  onNavigateHome,
  onNavigateSubjects,
  onNavigateCategory,
  onNavigateQuiz,
  onNavigateFlashcards,
  onOpenBookmarks,
  bookmarksCount,
}) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isMaterialsOpen, setIsMaterialsOpen] = useState(false);
  const materialsDropdownRef = useRef<HTMLDivElement>(null);
  const { resolvedTheme, toggleTheme } = useTheme();

  useEffect(() => {
    if (!isMaterialsOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        materialsDropdownRef.current &&
        !materialsDropdownRef.current.contains(event.target as Node)
      ) {
        setIsMaterialsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMaterialsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMaterialsOpen]);

  const handleNav = (action: () => void) => {
    action();
    setIsMobileMenuOpen(false);
    setIsMaterialsOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#FBF9F5]/95 backdrop-blur-md border-b border-[#EAE5DA] transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand Wordmark */}
        <a
          id="brand-logo-btn"
          href="/"
          onClick={(e) => {
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
              e.preventDefault();
              handleNav(onNavigateHome);
            }
          }}
          className="flex items-center text-left group cursor-pointer no-underline shrink-0"
        >
          <span className="font-editorial text-2xl font-bold tracking-tight text-[#1C1917] group-hover:text-[#C2410C] transition-colors">
            Nottora
          </span>
        </a>

        {/* Center: Desktop Navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-1 text-sm font-medium text-[#57534E]"
        >
          <a
            id="nav-home"
            href="/"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                e.preventDefault();
                handleNav(onNavigateHome);
              }
            }}
            className={`ui-glow-nav px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              activeView === 'home' ? 'ui-nav-active' : ''
            }`}
          >
            Home
          </a>

          <a
            id="nav-subjects"
            href="#subjects-section"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                e.preventDefault();
                handleNav(onNavigateSubjects);
              }
            }}
            className={`ui-glow-nav px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              activeView === 'subject' ? 'ui-nav-active' : ''
            }`}
          >
            Subjects
          </a>

          {/* Materials Dropdown */}
          <div className="relative" ref={materialsDropdownRef}>
            <button
              id="nav-materials-btn"
              type="button"
              onClick={() => setIsMaterialsOpen((prev) => !prev)}
              aria-expanded={isMaterialsOpen}
              aria-haspopup="menu"
              aria-controls="nav-materials-menu"
              className={`ui-glow-nav px-3 py-1.5 rounded-lg cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                activeView === 'category' || isMaterialsOpen ? 'ui-nav-active' : ''
              }`}
            >
              <span>Materials</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-current transition-transform duration-150 ${
                  isMaterialsOpen ? 'rotate-180' : 'opacity-70'
                }`}
              />
            </button>

            {isMaterialsOpen && (
              <div
                id="nav-materials-menu"
                role="menu"
                className="absolute left-0 top-full mt-2 w-60 rounded-xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_10px_30px_rgba(28,25,23,0.1)] p-1.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150"
              >
                {MATERIAL_LINKS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <a
                      key={item.category}
                      id={`nav-${item.category}`}
                      role="menuitem"
                      href={`/category/${item.category}`}
                      onClick={(e) => {
                        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                          e.preventDefault();
                          handleNav(() => onNavigateCategory(item.category));
                        }
                      }}
                      className="ui-glow-nav flex items-start gap-2.5 px-3 py-2 rounded-lg group cursor-pointer no-underline"
                    >
                      <Icon className="w-4 h-4 mt-0.5 text-[#78716C] group-hover:text-current shrink-0 transition-colors" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#1C1917] group-hover:text-current transition-colors leading-tight">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-[#78716C] mt-0.5 leading-snug">
                          {item.description}
                        </div>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          <a
            id="nav-ai-quiz"
            href="/quiz"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                e.preventDefault();
                handleNav(onNavigateQuiz);
              }
            }}
            className={`ui-glow-nav px-3 py-1.5 rounded-lg text-[#C2410C] cursor-pointer inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${
              activeView === 'quiz' ? 'ui-nav-active' : ''
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Quiz</span>
          </a>

          <a
            id="nav-flashcards"
            href="/flashcards"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                e.preventDefault();
                handleNav(onNavigateFlashcards);
              }
            }}
            className={`ui-glow-nav px-3 py-1.5 rounded-lg text-[#C2410C] cursor-pointer inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${
              activeView === 'flashcards' ? 'ui-nav-active' : ''
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Flashcards</span>
          </a>
        </nav>

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Bookmark / Saved Stash */}
          <button
            id="header-bookmarks-btn"
            type="button"
            onClick={onOpenBookmarks}
            className="ui-glow-nav relative p-2 rounded-xl text-[#57534E] border border-transparent cursor-pointer"
            title="Saved Study Materials"
            aria-label="Saved Study Materials"
          >
            <Bookmark className="w-4 h-4" />
            {bookmarksCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-[#C2410C] text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow-xs">
                {bookmarksCount}
              </span>
            )}
          </button>

          {/* Theme Toggle (Light <-> Dark) */}
          <button
            id="theme-toggle-btn"
            type="button"
            onClick={toggleTheme}
            className="ui-glow-nav p-2 rounded-xl text-[#57534E] border border-transparent cursor-pointer flex items-center justify-center"
            title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
          >
            {resolvedTheme === 'dark' ? (
              <Moon className="w-4 h-4 text-[#C2410C] transition-transform" />
            ) : (
              <Sun className="w-4 h-4 text-current transition-transform" />
            )}
          </button>

          {/* Mobile Menu Toggle Button */}
          <button
            id="mobile-menu-btn"
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="ui-glow-nav lg:hidden p-2 rounded-xl text-[#57534E] border border-[#E5E0D5] cursor-pointer"
            aria-label="Toggle navigation menu"
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Menu Drawer */}
      {isMobileMenuOpen && (
        <div
          id="mobile-menu"
          className="lg:hidden border-b border-[#EAE5DA] bg-[#FAF8F5] px-4 pt-3 pb-5 shadow-lg animate-in slide-in-from-top-2"
        >
          <div className="space-y-1">
            <a
              href="/"
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                  e.preventDefault();
                  handleNav(onNavigateHome);
                }
              }}
              className={`ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-[#1C1917] cursor-pointer block ${
                activeView === 'home' ? 'ui-nav-active' : ''
              }`}
            >
              Home
            </a>
            <a
              href="#subjects-section"
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                  e.preventDefault();
                  handleNav(onNavigateSubjects);
                }
              }}
              className={`ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-[#1C1917] cursor-pointer block ${
                activeView === 'subject' ? 'ui-nav-active' : ''
              }`}
            >
              Subjects
            </a>

            <div className="pt-2 pb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#78716C]">
              Materials
            </div>
            {MATERIAL_LINKS.map((item) => (
              <a
                key={item.category}
                href={`/category/${item.category}`}
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                    e.preventDefault();
                    handleNav(() => onNavigateCategory(item.category));
                  }
                }}
                className="ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-[#44403C] cursor-pointer block"
              >
                {item.label}
              </a>
            ))}

            <div className="pt-2 mt-2 border-t border-[#EAE5DA] space-y-1">
              <a
                href="/quiz"
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                    e.preventDefault();
                    handleNav(onNavigateQuiz);
                  }
                }}
                className={`ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-semibold text-[#C2410C] flex items-center gap-2 cursor-pointer ${
                  activeView === 'quiz' ? 'ui-nav-active' : ''
                }`}
              >
                <Sparkles className="w-4 h-4" />
                <span>AI Quiz Generator</span>
              </a>
              <a
                href="/flashcards"
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                    e.preventDefault();
                    handleNav(onNavigateFlashcards);
                  }
                }}
                className={`ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-semibold text-[#C2410C] flex items-center gap-2 cursor-pointer ${
                  activeView === 'flashcards' ? 'ui-nav-active' : ''
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>Flashcards</span>
              </a>
              <button
                type="button"
                onClick={() => handleNav(onOpenBookmarks)}
                className="ui-glow-nav w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-[#44403C] flex items-center justify-between cursor-pointer"
              >
                <span>Saved Study Stash</span>
                {bookmarksCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#C2410C] text-white text-xs font-semibold">
                    {bookmarksCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
