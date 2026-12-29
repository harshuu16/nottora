import React from 'react';
import { 
  Calculator, 
  Code2, 
  Atom, 
  MessagesSquare, 
  Beaker, 
  Binary, 
  Wrench, 
  Zap, 
  ChevronRight,
  BookOpen,
  Languages, 
  Globe, 
  Lightbulb,
  FolderKanban,
  Boxes,
  BrainCircuit,
  HeartHandshake,
  Sigma,
  Cpu,
  Terminal
} from 'lucide-react';
import { Subject } from '../types';

interface SubjectCardProps {
  subject: Subject;
  onClick: (subjectId: string) => void;
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Calculator,
  Code2,
  Atom,
  MessagesSquare,
  Beaker,
  Binary,
  Wrench,
  Zap,
  Languages,
  Globe,
  Lightbulb,
  FolderKanban,
  Boxes,
  BrainCircuit,
  HeartHandshake,
  Sigma,
  Cpu,
  Terminal,
};

export const SubjectCard: React.FC<SubjectCardProps> = ({ subject, onClick }) => {
  const IconComponent = ICON_MAP[subject.iconName] || BookOpen;
  const hasMaterials = subject.totalMaterials > 0;

  return (
    <a
      id={`subject-card-${subject.id}`}
      href={`/subject/${encodeURIComponent(subject.slug || subject.id)}`}
      onClick={(e) => {
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
          e.preventDefault();
          onClick(subject.id);
        }
      }}
      className={`ui-glow-card group text-left w-full h-full bg-[#FFFFFF] rounded-xl border border-[#EBE7DF] p-5 shadow-[0_1px_3px_rgba(28,25,23,0.03)] flex flex-col justify-between relative cursor-pointer no-underline ${
        hasMaterials ? '' : 'opacity-85 hover:opacity-100'
      }`}
    >
      <div className="flex flex-col flex-1">
        {/* Top meta row */}
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <div
            className={`w-10 h-10 rounded-lg bg-[#FAF7F2] border border-[#EBE6DC] group-hover:border-[#FED7AA] group-hover:bg-[#FFF7ED] flex items-center justify-center shrink-0 transition-colors ${
              hasMaterials
                ? 'text-[#78716C] group-hover:text-[#C2410C]'
                : 'text-[#A8A29E] group-hover:text-[#C2410C]'
            }`}
          >
            <IconComponent className="w-5 h-5" />
          </div>

          <div className="flex items-center justify-end flex-wrap gap-1.5 min-w-0">
            {subject.code ? (
              <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded bg-[#F5F2EB] text-[#57534E] border border-[#E6E1D6] whitespace-nowrap">
                {subject.code}
              </span>
            ) : subject.shortName ? (
              <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded bg-[#F5F2EB] text-[#57534E] border border-[#E6E1D6] whitespace-nowrap">
                {subject.shortName}
              </span>
            ) : null}
            {subject.credits !== undefined && subject.credits > 0 ? (
              <span className="text-[11px] text-[#A8A29E] font-medium whitespace-nowrap">
                {subject.credits} {subject.credits === 1 ? 'Credit' : 'Credits'}
              </span>
            ) : null}
          </div>
        </div>

        {/* Subject Title */}
        <h3 className="text-base font-bold text-[#1C1917] group-hover:text-[#C2410C] transition-colors leading-snug mb-1.5 line-clamp-2 min-h-[2.75rem]">
          {subject.name}
        </h3>

        {/* Descriptor */}
        <p className="text-xs text-[#78716C] leading-relaxed line-clamp-2 min-h-[2.45rem] mb-4">
          {subject.shortDescription}
        </p>
      </div>

      {/* Card Footer: Units & Material Counts */}
      <div className="pt-3 border-t border-[#F2EFE9] flex items-center justify-between text-xs mt-auto">
        <div className="flex items-center gap-2 text-[#78716C]">
          {subject.units && subject.units.length > 0 ? (
            <>
              <span className="font-medium text-[#44403C] whitespace-nowrap">{subject.units.length} Units</span>
              <span>·</span>
            </>
          ) : (
            <>
              <span className="font-medium text-[#44403C] whitespace-nowrap">Project</span>
              <span>·</span>
            </>
          )}
          <span
            className={
              hasMaterials
                ? 'text-[#C2410C] font-semibold whitespace-nowrap'
                : 'text-[#A8A29E] font-medium whitespace-nowrap'
            }
          >
            {subject.totalMaterials} Materials
          </span>
        </div>

        <div className="flex items-center gap-1 text-xs font-semibold text-[#78716C] group-hover:text-[#C2410C] transition-colors shrink-0">
          <span>Open</span>
          <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </div>
      </div>
    </a>
  );
};
