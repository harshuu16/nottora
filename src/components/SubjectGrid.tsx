import React, { useMemo, useState } from 'react';
import { Layers, Sparkles, SlidersHorizontal } from 'lucide-react';
import { AcademicContext, Subject } from '../types';
import { SubjectCard } from './SubjectCard';

interface SubjectGridProps {
  subjects: Subject[];
  onSelectSubject: (subjectId: string) => void;
  context: AcademicContext;
  onOpenContextModal?: () => void;
}

type SubjectGroup = 'all' | 'core-sciences' | 'cs-coding' | 'workshops-skills';

const SUBJECT_FILTER_PILLS: Array<{ id: SubjectGroup; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'core-sciences', label: 'Core & Sciences' },
  { id: 'cs-coding', label: 'CS & Coding' },
  { id: 'workshops-skills', label: 'Workshops & Skills' },
];

const CORE_SCIENCES_SLUGS = new Set([
  'engineering-mathematics',
  'mathematics',
  'engineering-mathematics-ii',
  'engineering-physics',
  'chemistry',
  'beee',
]);

const CS_CODING_SLUGS = new Set([
  'c-programming',
  'object-oriented-programming',
  'ai-programming-python',
  'programming-foundation',
  'wpl',
]);

const WORKSHOPS_SKILLS_SLUGS = new Set([
  'communication-skills',
  'human-values-and-ethics',
  'numerical-verbal-ability-1',
  'mpws',
  'design-thinking',
  'idea-lab-workshop',
]);

function getSubjectGroup(subject: Subject): Exclude<SubjectGroup, 'all'> {
  const slug = (subject.slug || '').toLowerCase();
  const id = (subject.id || '').toLowerCase();
  const name = (subject.name || '').toLowerCase();

  if (CORE_SCIENCES_SLUGS.has(slug) || CORE_SCIENCES_SLUGS.has(id)) return 'core-sciences';
  if (CS_CODING_SLUGS.has(slug) || CS_CODING_SLUGS.has(id)) return 'cs-coding';
  if (WORKSHOPS_SKILLS_SLUGS.has(slug) || WORKSHOPS_SKILLS_SLUGS.has(id)) return 'workshops-skills';

  if (
    name.includes('math') ||
    name.includes('physics') ||
    name.includes('chemistry') ||
    name.includes('beee') ||
    name.includes('electrical')
  ) {
    return 'core-sciences';
  }
  if (
    name.includes('programming') ||
    name.includes('python') ||
    name.includes('object oriented') ||
    name.includes('wpl') ||
    name.includes('web')
  ) {
    return 'cs-coding';
  }
  return 'workshops-skills';
}

export const SubjectGrid: React.FC<SubjectGridProps> = ({
  subjects,
  onSelectSubject,
  context,
  onOpenContextModal,
}) => {
  const [activeGroup, setActiveGroup] = useState<SubjectGroup>('all');

  const filteredSubjects = useMemo(() => {
    if (activeGroup === 'all') return subjects;
    return subjects.filter((subject) => getSubjectGroup(subject) === activeGroup);
  }, [subjects, activeGroup]);

  return (
    <section id="subjects-section" className="scroll-mt-20">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-[#C2410C]">
              <Layers className="w-3.5 h-3.5" />
              Syllabus Structure
            </span>
            <span className="text-xs text-[#A8A29E]">·</span>
            <span className="text-xs font-mono text-[#78716C] bg-[#F5F2EB] px-2 py-0.5 rounded border border-[#E6E1D6]">
              {context.branchCode} · {context.year === 1 && context.branchCode === 'B.Tech CSE' ? 'Year 1' : `Year ${context.year} · Sem ${context.semester}`} · {subjects.length} Subjects
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold font-editorial text-[#1C1917] tracking-tight">
            Explore Subjects
          </h2>
        </div>

        <p className="text-xs text-[#78716C] max-w-sm sm:text-right">
          Curated notes, PYQs, unit-wise questions, and official lab manuals for each course.
        </p>
      </div>

      {/* Category Filter Pills */}
      {subjects.length > 0 && (
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1 mb-5 text-xs"
          role="tablist"
          aria-label="Filter subjects by category"
        >
          {SUBJECT_FILTER_PILLS.map((pill) => {
            const isSelected = activeGroup === pill.id;
            return (
              <button
                key={pill.id}
                id={`subject-filter-${pill.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveGroup(pill.id)}
                className={`ui-glow-btn px-3 py-1 rounded-lg font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-[#1C1917] text-[#FFFFFF]'
                    : 'bg-[#F2EFE9] text-[#57534E]'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      )}

      {filteredSubjects.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {filteredSubjects.map((subject) => (
            <SubjectCard key={subject.id} subject={subject} onClick={onSelectSubject} />
          ))}
        </div>
      ) : subjects.length > 0 ? (
        <div className="p-8 text-center bg-[#FFFFFF] rounded-xl border border-[#EBE7DF]">
          <p className="text-xs text-[#78716C]">No subjects found in this category.</p>
        </div>
      ) : (
        <div className="p-8 sm:p-12 text-center bg-[#FFFFFF] rounded-2xl border border-[#EBE7DF] shadow-xs">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF7ED] border border-[#FED7AA] text-xs font-semibold text-[#C2410C] mb-4">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Coming Soon</span>
          </div>
          <h3 className="text-xl sm:text-2xl font-bold font-editorial text-[#1C1917] mb-2">
            No content available yet
          </h3>
          <p className="text-xs sm:text-sm text-[#78716C] max-w-md mx-auto leading-relaxed mb-6">
            Materials for <span className="font-semibold text-[#1C1917]">{context.collegeShort} → {context.branchCode} → Year {context.year} → Semester {context.semester}</span> are not available yet. We are actively curating notes and past papers for this academic selection.
          </p>
          {onOpenContextModal && (
            <button
              type="button"
              onClick={onOpenContextModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1C1917] hover:bg-[#292524] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Switch Academic Cohort</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
};
