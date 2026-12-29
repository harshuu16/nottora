import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { MaterialCategory } from '../types';

interface FooterProps {
  onNavigateHome: () => void;
  onNavigateSubjects: () => void;
  onNavigateCategory: (category: MaterialCategory) => void;
  onNavigateQuiz: () => void;
  onNavigateFlashcards: () => void;
  onSelectSubject: (subjectId: string) => void;
  onOpenReportProblem?: () => void;
}

export const Footer: React.FC<FooterProps> = ({
  onNavigateHome,
  onNavigateSubjects,
  onNavigateCategory,
  onNavigateQuiz,
  onNavigateFlashcards,
  onSelectSubject,
  onOpenReportProblem,
}) => {
  return (
    <footer className="mt-20 border-t border-[#EAE5DA] bg-[#F7F4EC] text-[#57534E] text-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col md:flex-row items-start justify-between gap-10 pb-10 border-b border-[#E8E2D5]">
          {/* Brand Col */}
          <div className="max-w-sm space-y-2.5">
            <div className="flex items-center gap-1.5 cursor-pointer" onClick={onNavigateHome}>
              <span className="font-editorial text-2xl font-bold tracking-tight text-[#1C1917]">
                Nottora
              </span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#C2410C] mb-2" />
            </div>

            <p className="text-sm text-[#44403C] font-editorial italic">
              "Your academic library."
            </p>

            <p className="text-xs text-[#78716C] leading-relaxed">
              The permanent, organized academic home for college lecture notes, 
              high-yield examination questions, previous year papers, and laboratory manuals.
            </p>

            <div className="pt-1">
              <span className="inline-block text-[11px] font-mono px-2.5 py-0.5 rounded-md bg-[#EFEAE0] text-[#44403C] border border-[#DDD7CB]">
                Built for students.
              </span>
            </div>
          </div>

          {/* Quick Links Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-8 text-xs">
            {/* Direct Study Links */}
            <div className="space-y-3">
              <div className="font-bold text-[#1C1917] uppercase tracking-wider text-[11px]">
                Explore
              </div>
              <ul className="space-y-2">
                <li>
                  <a
                    href="#subjects-section"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateSubjects();
                      }
                    }}
                    className="ui-footer-link cursor-pointer text-left block"
                  >
                    Subjects
                  </a>
                </li>
                <li>
                  <a
                    href="/category/notes"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateCategory('notes');
                      }
                    }}
                    className="ui-footer-link cursor-pointer text-left block"
                  >
                    Notes
                  </a>
                </li>
                <li>
                  <a
                    href="/category/important-questions"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateCategory('important-questions');
                      }
                    }}
                    className="ui-footer-link cursor-pointer text-left block"
                  >
                    Important Questions
                  </a>
                </li>
                <li>
                  <a
                    href="/category/pyqs"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateCategory('pyqs');
                      }
                    }}
                    className="ui-footer-link cursor-pointer text-left block"
                  >
                    PYQs
                  </a>
                </li>
                <li>
                  <a
                    href="/category/lab-manuals"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateCategory('lab-manuals');
                      }
                    }}
                    className="ui-footer-link cursor-pointer text-left block"
                  >
                    Lab Manuals
                  </a>
                </li>
                <li>
                  <a
                    href="/quiz"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateQuiz();
                      }
                    }}
                    className="text-[#C2410C] font-semibold hover:underline transition-colors cursor-pointer text-left block"
                  >
                    AI Quiz Generator
                  </a>
                </li>
                <li>
                  <a
                    href="/flashcards"
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                        e.preventDefault();
                        onNavigateFlashcards();
                      }
                    }}
                    className="text-[#C2410C] font-semibold hover:underline transition-colors cursor-pointer text-left block"
                  >
                    Flashcards
                  </a>
                </li>
              </ul>
            </div>

            {/* Year 1 Subjects Column 1 */}
            <div className="space-y-3">
              <div className="font-bold text-[#1C1917] uppercase tracking-wider text-[11px]">
                Core & Foundation
              </div>
              <ul className="space-y-2">
                {[
                  { slug: 'communication-skills', label: 'Communication Skills' },
                  { slug: 'chemistry', label: 'Chemistry' },
                  { slug: 'beee', label: 'BEEE' },
                  { slug: 'engineering-mathematics', label: 'Engineering Mathematics' },
                  { slug: 'engineering-physics', label: 'Engineering Physics' },
                  { slug: 'engineering-mathematics-ii', label: 'Engineering Mathematics-II' },
                  { slug: 'human-values-and-ethics', label: 'Human Values and Ethics' },
                  { slug: 'numerical-verbal-ability-1', label: 'Numerical and Verbal Ability-I' },
                ].map((sub) => (
                  <li key={sub.slug}>
                    <a
                      href={`/subject/${sub.slug}`}
                      onClick={(e) => {
                        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                          e.preventDefault();
                          onSelectSubject(sub.slug);
                        }
                      }}
                      className="ui-footer-link cursor-pointer text-left block"
                    >
                      {sub.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Year 1 Subjects Column 2 */}
            <div className="space-y-3">
              <div className="font-bold text-[#1C1917] uppercase tracking-wider text-[11px]">
                Computing & Labs
              </div>
              <ul className="space-y-2">
                {[
                  { slug: 'c-programming', label: 'C Programming' },
                  { slug: 'object-oriented-programming', label: 'Object Oriented Programming' },
                  { slug: 'ai-programming-python', label: 'AI Programming (Python)' },
                  { slug: 'programming-foundation', label: 'Programming Foundation Course' },
                  { slug: 'wpl', label: 'WPL' },
                  { slug: 'mpws', label: 'MPWS' },
                  { slug: 'design-thinking', label: 'Design Thinking' },
                  { slug: 'idea-lab-workshop', label: 'IDEA Lab Workshop' },
                ].map((sub) => (
                  <li key={sub.slug}>
                    <a
                      href={`/subject/${sub.slug}`}
                      onClick={(e) => {
                        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
                          e.preventDefault();
                          onSelectSubject(sub.slug);
                        }
                      }}
                      className="ui-footer-link cursor-pointer text-left block"
                    >
                      {sub.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#78716C]">
          <div className="flex items-center gap-2">
            <span>© {new Date().getFullYear()} Nottora.</span>
            <span>·</span>
            <span>Permanent academic study repository.</span>
          </div>

          {onOpenReportProblem && (
            <div className="flex items-center justify-center sm:justify-end">
              <button
                id="footer-report-btn"
                type="button"
                onClick={onOpenReportProblem}
                className="ui-footer-link inline-flex items-center gap-1 font-sans text-xs font-medium text-[#57534E] cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Report a Problem</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </footer>
  );
};
