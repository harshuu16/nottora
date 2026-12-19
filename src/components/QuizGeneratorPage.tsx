import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Sparkles,
  FileText,
  BookOpen,
  Layers,
  GraduationCap,
  GitBranch,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertCircle,
  Eye,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Award,
  HelpCircle,
  ClipboardList,
  SlidersHorizontal,
  RefreshCw,
} from 'lucide-react';
import {
  AcademicContext,
  Material,
  Subject,
  QuizDifficulty,
  QuizGenerationMode,
  GeneratedQuizData,
} from '../types';
import {
  AVAILABLE_BRANCHES,
  getCurriculumSubjects,
  materialBelongsToSubject,
} from '../data/academicData';
import { fetchSubjects, fetchMaterials } from '../lib/supabase';
import { extractPdfContentForQuiz, selectScopedChunksForQuiz } from '../lib/pdfExtractor';

interface QuizGeneratorPageProps {
  context: AcademicContext;
  initialSubjects: Subject[];
  initialMaterials: Material[];
  onBack: () => void;
  onViewMaterial: (material: Material) => void;
  onNotify?: (type: 'info' | 'success' | 'warning' | 'bookmark' | 'download', title: string, message: string) => void;
}

interface SemesterOption {
  id: string;
  label: string;
  shortLabel: string;
  year: number;
  semester: number;
}

const SEMESTER_OPTIONS: SemesterOption[] = [
  { id: 'y1-s1', label: 'Semester 1 (1st Year)', shortLabel: 'Sem 1 · Y1', year: 1, semester: 1 },
  { id: 'y1-s2', label: 'Semester 2 (1st Year)', shortLabel: 'Sem 2 · Y1', year: 1, semester: 2 },
  { id: 'y2-s1', label: 'Semester 3 (2nd Year)', shortLabel: 'Sem 3 · Y2', year: 2, semester: 1 },
  { id: 'y2-s2', label: 'Semester 4 (2nd Year)', shortLabel: 'Sem 4 · Y2', year: 2, semester: 2 },
  { id: 'y3-s1', label: 'Semester 5 (3rd Year)', shortLabel: 'Sem 5 · Y3', year: 3, semester: 1 },
  { id: 'y3-s2', label: 'Semester 6 (3rd Year)', shortLabel: 'Sem 6 · Y3', year: 3, semester: 2 },
  { id: 'y4-s1', label: 'Semester 7 (4th Year)', shortLabel: 'Sem 7 · Y4', year: 4, semester: 1 },
  { id: 'y4-s2', label: 'Semester 8 (4th Year)', shortLabel: 'Sem 8 · Y4', year: 4, semester: 2 },
];

function isPdfMaterial(mat: Material): boolean {
  if (mat.fileType === 'pdf') return true;
  if (typeof mat.fileName === 'string' && mat.fileName.toLowerCase().endsWith('.pdf')) return true;
  if (typeof mat.fileUrl === 'string') {
    const cleanPath = mat.fileUrl.split('?')[0].split('#')[0].toLowerCase();
    return cleanPath.endsWith('.pdf');
  }
  return false;
}

function getCategoryLabel(cat: Material['category']): string {
  switch (cat) {
    case 'notes':
      return 'Notes';
    case 'important-questions':
      return 'Imp. Questions';
    case 'pyqs':
      return 'PYQ';
    case 'lab-manuals':
      return 'Lab Manual';
    default:
      return 'Reference';
  }
}

export const QuizGeneratorPage: React.FC<QuizGeneratorPageProps> = ({
  context,
  initialSubjects,
  initialMaterials,
  onBack,
  onViewMaterial,
  onNotify,
}) => {
  // 1. Academic Selector State (initialized to student's active cohort)
  const initialBranch =
    AVAILABLE_BRANCHES.find(
      (b) => b.code === context.branchCode || b.name === context.branch
    ) || AVAILABLE_BRANCHES[0];

  const [selectedBranchCode, setSelectedBranchCode] = useState<string>(initialBranch.code);
  const [selectedSemId, setSelectedSemId] = useState<string>(
    `y${context.year || 1}-s${context.semester || 1}`
  );

  // Local subjects & materials for the selected course + semester
  const [subjects, setSubjects] = useState<Subject[]>(initialSubjects);
  const [materials, setMaterials] = useState<Material[]>(initialMaterials);
  const [isLoadingHierarchy, setIsLoadingHierarchy] = useState<boolean>(false);

  // Subject, Unit, Category, and PDF Selection
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [selectedUnit, setSelectedUnit] = useState<number | 'all'>(1);
  const [pdfCategoryFilter, setPdfCategoryFilter] = useState<'all' | 'notes'>('notes');
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>('');

  // Quiz Configuration State
  const [quizMode, setQuizMode] = useState<QuizGenerationMode>('both');
  const [difficulty, setDifficulty] = useState<QuizDifficulty>('medium');
  const [mcqCount, setMcqCount] = useState<number>(8);
  const [importantCount, setImportantCount] = useState<number>(5);

  // Generation Lifecycle State
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationStage, setGenerationStage] = useState<
    'idle' | 'reading-pdf' | 'selecting-content' | 'generating' | 'finalizing'
  >('idle');
  const [progressStatus, setProgressStatus] = useState<string>('');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generatedQuiz, setGeneratedQuiz] = useState<GeneratedQuizData | null>(null);
  const [generatedForMaterial, setGeneratedForMaterial] = useState<Material | null>(null);

  // Interactive Quiz UI State
  const [activeResultTab, setActiveResultTab] = useState<'important' | 'mcq'>('important');
  const [mcqPracticeMode, setMcqPracticeMode] = useState<'practice' | 'exam'>('practice');
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [isExamSubmitted, setIsExamSubmitted] = useState<boolean>(false);

  // Important Questions UI State
  const [expandedAnswerIds, setExpandedAnswerIds] = useState<Set<string>>(new Set());
  const [importantTypeFilter, setImportantTypeFilter] = useState<'all' | 'short' | 'medium' | 'long'>('all');
  const [copiedStudySheet, setCopiedStudySheet] = useState<boolean>(false);

  const resultsRef = useRef<HTMLDivElement>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeAbortRef.current?.abort();
    };
  }, []);

  const selectedSemObj = useMemo(
    () => SEMESTER_OPTIONS.find((s) => s.id === selectedSemId) || SEMESTER_OPTIONS[0],
    [selectedSemId]
  );

  const selectedBranchObj = useMemo(
    () => AVAILABLE_BRANCHES.find((b) => b.code === selectedBranchCode) || AVAILABLE_BRANCHES[0],
    [selectedBranchCode]
  );

  // Fetch subjects & materials whenever Course or Semester changes
  useEffect(() => {
    const matchesInitialContext =
      selectedBranchCode === context.branchCode &&
      selectedSemObj.year === context.year &&
      selectedSemObj.semester === context.semester;

    if (matchesInitialContext && initialSubjects.length > 0) {
      setSubjects(initialSubjects);
      setMaterials(initialMaterials);
      return;
    }

    let cancelled = false;
    setIsLoadingHierarchy(true);

    const hierarchy = {
      collegeCode: context.collegeShort,
      collegeName: context.college,
      branchCode: selectedBranchObj.code,
      branchName: selectedBranchObj.name,
      year: selectedSemObj.year,
      semester: selectedSemObj.semester,
    };

    Promise.all([
      fetchSubjects(hierarchy),
      fetchMaterials({ hierarchy }),
    ])
      .then(([subs, mats]) => {
        if (cancelled) return;
        setSubjects(subs || []);
        setMaterials(mats || []);
      })
      .catch(() => {
        if (cancelled) return;
        setSubjects(getCurriculumSubjects(hierarchy));
        setMaterials([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingHierarchy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedBranchCode,
    selectedBranchObj,
    selectedSemObj,
    context,
    initialSubjects,
    initialMaterials,
  ]);

  // All PDF materials per subject
  const subjectPdfCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const sub of subjects) {
      const count = materials.filter(
        (m) => isPdfMaterial(m) && materialBelongsToSubject(m, sub)
      ).length;
      map.set(sub.id, count);
    }
    return map;
  }, [subjects, materials]);

  // Auto-select a valid subject whenever subjects list updates
  useEffect(() => {
    if (subjects.length === 0) {
      setSelectedSubjectId('');
      return;
    }
    const stillExists = subjects.some((s) => s.id === selectedSubjectId);
    if (!stillExists) {
      // Prefer the first subject that actually has uploaded PDFs
      const firstWithPdf = subjects.find((s) => (subjectPdfCounts.get(s.id) || 0) > 0);
      setSelectedSubjectId(firstWithPdf ? firstWithPdf.id : subjects[0].id);
    }
  }, [subjects, selectedSubjectId, subjectPdfCounts]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  // All PDFs belonging to the currently selected subject
  const subjectPdfs = useMemo(() => {
    if (!selectedSubject) return [];
    return materials.filter(
      (m) => isPdfMaterial(m) && materialBelongsToSubject(m, selectedSubject)
    );
  }, [materials, selectedSubject]);

  // Available units for selected subject (standard syllabus units + any unit numbers found in PDFs)
  const availableUnits = useMemo(() => {
    if (!selectedSubject) return [];
    const baseUnits = selectedSubject.units && selectedSubject.units.length > 0
      ? selectedSubject.units
      : [1, 2, 3, 4, 5].map((n) => ({
          unitNumber: n,
          title: `Unit ${n}`,
          keyTopics: [],
        }));
    return baseUnits;
  }, [selectedSubject]);

  // PDF counts per unit for the selected subject
  const unitPdfCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const pdf of subjectPdfs) {
      if (pdf.unitNumber) {
        counts.set(pdf.unitNumber, (counts.get(pdf.unitNumber) || 0) + 1);
      }
    }
    return counts;
  }, [subjectPdfs]);

  // When subject changes, smartly select the first unit that has PDFs (or 'all' if PDFs have no unitNumber, else Unit 1)
  useEffect(() => {
    if (!selectedSubject) return;
    const firstUnitWithPdfs = availableUnits.find(
      (u) => (unitPdfCounts.get(u.unitNumber) || 0) > 0
    );
    if (firstUnitWithPdfs) {
      setSelectedUnit(firstUnitWithPdfs.unitNumber);
    } else if (subjectPdfs.length > 0) {
      setSelectedUnit('all');
    } else {
      setSelectedUnit(availableUnits[0]?.unitNumber ?? 1);
    }
  }, [selectedSubjectId]);

  // PDFs matching selected Subject + Unit
  const unitAllPdfs = useMemo(() => {
    if (selectedUnit === 'all') return subjectPdfs;
    return subjectPdfs.filter((m) => m.unitNumber === selectedUnit);
  }, [subjectPdfs, selectedUnit]);

  const unitNotesPdfs = useMemo(
    () => unitAllPdfs.filter((m) => m.category === 'notes'),
    [unitAllPdfs]
  );

  // Auto-switch between Notes filter and All PDFs if a unit has PDFs in other categories but 0 in 'notes'
  useEffect(() => {
    if (unitNotesPdfs.length > 0) {
      setPdfCategoryFilter('notes');
    } else if (unitAllPdfs.length > 0) {
      setPdfCategoryFilter('all');
    }
  }, [selectedSubjectId, selectedUnit, unitNotesPdfs.length, unitAllPdfs.length]);

  const visiblePdfs = pdfCategoryFilter === 'notes' ? unitNotesPdfs : unitAllPdfs;

  // Keep selectedMaterialId synchronized with visible PDFs
  useEffect(() => {
    if (visiblePdfs.length === 0) {
      setSelectedMaterialId('');
      return;
    }
    if (!visiblePdfs.some((m) => m.id === selectedMaterialId)) {
      setSelectedMaterialId(visiblePdfs[0].id);
    }
  }, [visiblePdfs, selectedMaterialId]);

  const selectedMaterial = useMemo(
    () => visiblePdfs.find((m) => m.id === selectedMaterialId) || null,
    [visiblePdfs, selectedMaterialId]
  );

  const selectedUnitObj = useMemo(
    () =>
      selectedUnit === 'all'
        ? null
        : availableUnits.find((u) => u.unitNumber === selectedUnit) || null,
    [availableUnits, selectedUnit]
  );

  // Generate Quiz strictly from selected PDF content (cached chunks + scoped input + in-flight guard)
  const handleGenerateQuiz = async () => {
    if (inFlightRef.current || isGenerating) return;
    if (!selectedMaterial) {
      setGenerationError('Please select an uploaded PDF note first.');
      return;
    }

    inFlightRef.current = true;
    activeAbortRef.current?.abort();
    setIsGenerating(true);
    setGenerationError(null);
    setGenerationStage('reading-pdf');
    setProgressStatus('Reading PDF document...');

    try {
      const extracted = await extractPdfContentForQuiz(selectedMaterial, (status) => {
        if (isMountedRef.current) setProgressStatus(status);
      });

      if (!isMountedRef.current) return;

      // Stage 2: Select only the relevant unit/quiz chunks within a lean token cap
      setGenerationStage('selecting-content');
      setProgressStatus(
        extracted.fromCache
          ? 'Selecting unit content from cached PDF chunks...'
          : 'Selecting relevant unit content...'
      );

      let scopedText = extracted.extractedText;
      let analyzedPagesCount = extracted.analyzedPages;

      if (extracted.strategy === 'text' && Array.isArray(extracted.chunks) && extracted.chunks.length > 0) {
        const scoped = selectScopedChunksForQuiz(extracted.chunks, {
          unitNumber: selectedUnit,
          unitTitle: selectedUnitObj?.title,
          keyTopics: selectedUnitObj?.keyTopics,
          mode: quizMode,
          mcqCount,
          importantCount,
        });
        scopedText = scoped.extractedText;
        analyzedPagesCount = scoped.selectedPages || extracted.analyzedPages;
      }

      const unitLabel =
        selectedUnit === 'all'
          ? selectedMaterial.unitNumber
            ? `Unit ${selectedMaterial.unitNumber}`
            : 'All Units'
          : `Unit ${selectedUnit}${selectedUnitObj ? `: ${selectedUnitObj.title}` : ''}`;

      const requestBody = JSON.stringify({
        materialId: selectedMaterial.id,
        cacheKey: extracted.cacheKey,
        materialTitle: selectedMaterial.title,
        fileName: selectedMaterial.fileName,
        subjectName: selectedSubject?.name || selectedMaterial.subjectName,
        subjectCode: selectedSubject?.code || selectedMaterial.subjectCode,
        courseName: `${selectedBranchObj.code} (${selectedBranchObj.name})`,
        semesterLabel: selectedSemObj.label,
        unitLabel,
        mode: quizMode,
        difficulty,
        mcqCount,
        importantCount,
        extractedText: scopedText,
        pdfBase64: extracted.pdfBase64,
        pageImages: extracted.pageImages,
        totalPages: extracted.totalPages,
        analyzedPages: analyzedPagesCount,
      });

      // Stage 3: Generate via backend (server handles 45s per-attempt timeout, retries, fallback & overall cap)
      setGenerationStage('generating');
      setProgressStatus(
        extracted.fromCache
          ? 'Using cached PDF — generating questions...'
          : 'Generating questions strictly from selected PDF content...'
      );

      const CLIENT_TIMEOUT_MS = 105_000;
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const timeoutId = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

      let payload: any = null;

      try {
        const response = await fetch('/api/quiz/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestBody,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        let parsedJson: any = null;
        try {
          parsedJson = await response.json();
        } catch {
          parsedJson = null;
        }

        if (!response.ok) {
          const rawErr =
            parsedJson && typeof parsedJson.error === 'string' ? parsedJson.error.trim() : '';
          const code = parsedJson && typeof parsedJson.code === 'string' ? parsedJson.code : '';
          const isBusy =
            response.status === 503 ||
            code === 'SERVICE_UNAVAILABLE' ||
            rawErr.includes('503') ||
            rawErr.includes('UNAVAILABLE') ||
            rawErr.toLowerCase().includes('high demand');
          const isTimeout = response.status === 504 || code === 'TIMEOUT';

          if (isBusy) {
            throw new Error(
              rawErr && !rawErr.startsWith('{') && !rawErr.includes('UNAVAILABLE')
                ? rawErr
                : 'AI server is busy right now. Your PDF is cached — click Try Again in a few seconds.'
            );
          }
          if (isTimeout) {
            throw new Error(
              rawErr || 'The AI server took too long to respond. Your PDF is cached — click Try Again.'
            );
          }
          if (response.status === 429 || code === 'RATE_LIMITED') {
            throw new Error(
              rawErr || 'AI generation quota is temporarily reached. Please wait a moment and click Try Again.'
            );
          }
          throw new Error(
            rawErr || `Quiz generation failed (HTTP ${response.status}). Please click Try Again.`
          );
        }

        if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
          throw new Error('AI server returned an invalid response. Please click Try Again.');
        }

        payload = parsedJson;
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);

        const errName = String(fetchErr?.name || '');
        const errMsg = String(fetchErr?.message || '');
        const isAbortTimeout = errName === 'AbortError';
        const isNetworkDrop =
          errName === 'TypeError' &&
          (errMsg.toLowerCase().includes('failed to fetch') ||
            errMsg.toLowerCase().includes('networkerror') ||
            errMsg.toLowerCase().includes('load failed'));

        if (isAbortTimeout) {
          throw new Error(
            'The request timed out while the AI server was busy. Your PDF is cached — click Try Again.'
          );
        }
        if (isNetworkDrop) {
          throw new Error(
            'Network connection was interrupted while contacting the AI server. Your PDF is cached — click Try Again.'
          );
        }
        throw fetchErr;
      }

      if (!isMountedRef.current) return;

      // Stage 4: Finalizing
      setGenerationStage('finalizing');
      setProgressStatus('Finalizing interactive quiz...');

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('AI server is busy right now. Please try again in a few seconds.');
      }

      // Strictly validate and normalize AI response fields before reading them
      const rawMcqs = Array.isArray(payload.mcqs) ? payload.mcqs : [];
      const normalizedMcqs = rawMcqs
        .filter(
          (q: any) =>
            q &&
            typeof q === 'object' &&
            typeof q.question === 'string' &&
            q.question.trim().length > 0 &&
            Array.isArray(q.options) &&
            q.options.length >= 2
        )
        .map((q: any, idx: number) => {
          const opts = q.options
            .slice(0, 4)
            .map((o: any) => String(o ?? '').trim())
            .filter(Boolean);
          const safeCorrect =
            typeof q.correctIndex === 'number' &&
            Number.isInteger(q.correctIndex) &&
            q.correctIndex >= 0 &&
            q.correctIndex < opts.length
              ? q.correctIndex
              : 0;
          return {
            id: typeof q.id === 'string' && q.id.trim() ? q.id : `mcq-${idx + 1}`,
            question: q.question.trim(),
            options: opts,
            correctIndex: safeCorrect,
            explanation: typeof q.explanation === 'string' ? q.explanation.trim() : '',
            pageReference:
              typeof q.pageReference === 'string' && q.pageReference.trim()
                ? q.pageReference.trim()
                : 'PDF Notes',
            difficulty:
              q.difficulty === 'easy' || q.difficulty === 'medium' || q.difficulty === 'hard'
                ? q.difficulty
                : difficulty,
          };
        })
        .filter((q: any) => q.options.length >= 2);

      const rawImportant = Array.isArray(payload.importantQuestions)
        ? payload.importantQuestions
        : [];
      const normalizedImportant = rawImportant
        .filter(
          (q: any) =>
            q &&
            typeof q === 'object' &&
            typeof q.question === 'string' &&
            q.question.trim().length > 0
        )
        .map((q: any, idx: number) => {
          const qType =
            q.questionType === 'short' || q.questionType === 'medium' || q.questionType === 'long'
              ? q.questionType
              : 'medium';
          const defaultMarks = qType === 'short' ? 2 : qType === 'long' ? 10 : 5;
          return {
            id: typeof q.id === 'string' && q.id.trim() ? q.id : `imp-${idx + 1}`,
            question: q.question.trim(),
            questionType: qType,
            marks: typeof q.marks === 'number' && q.marks > 0 ? q.marks : defaultMarks,
            modelAnswer: typeof q.modelAnswer === 'string' ? q.modelAnswer.trim() : '',
            keyPoints: Array.isArray(q.keyPoints)
              ? q.keyPoints.map((kp: any) => String(kp ?? '').trim()).filter(Boolean)
              : [],
            pageReference:
              typeof q.pageReference === 'string' && q.pageReference.trim()
                ? q.pageReference.trim()
                : 'PDF Notes',
          };
        });

      const normalizedTopics = Array.isArray(payload.topicsCovered)
        ? payload.topicsCovered.map((t: any) => String(t ?? '').trim()).filter(Boolean)
        : [];

      if (normalizedMcqs.length === 0 && normalizedImportant.length === 0) {
        throw new Error(
          typeof payload.error === 'string' && payload.error.trim()
            ? payload.error
            : 'AI server is busy right now. Please try again in a few seconds.'
        );
      }

      const quizData: GeneratedQuizData = {
        documentSummary: typeof payload.documentSummary === 'string' ? payload.documentSummary : '',
        topicsCovered: normalizedTopics,
        mcqs: normalizedMcqs,
        importantQuestions: normalizedImportant,
        meta: payload.meta && typeof payload.meta === 'object' ? payload.meta : undefined,
      };

      setGeneratedQuiz(quizData);
      setGeneratedForMaterial(selectedMaterial);
      setSelectedAnswers({});
      setIsExamSubmitted(false);
      setExpandedAnswerIds(new Set());
      setImportantTypeFilter('all');

      // Select initial result tab based on generated content
      if (
        quizMode === 'mcq' ||
        (quizData.importantQuestions.length === 0 && quizData.mcqs.length > 0)
      ) {
        setActiveResultTab('mcq');
      } else {
        setActiveResultTab('important');
      }

      onNotify?.(
        'success',
        'Quiz Ready',
        `Generated ${quizData.importantQuestions.length} important questions and ${quizData.mcqs.length} MCQs from "${selectedMaterial.title}".`
      );

      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      const rawMessage = typeof err?.message === 'string' ? err.message.trim() : '';
      const lower = rawMessage.toLowerCase();
      const message =
        !rawMessage || rawMessage.includes('503') || rawMessage.includes('UNAVAILABLE')
          ? 'AI server is busy right now. Your PDF is cached — click Try Again in a few seconds.'
          : lower.includes('failed to fetch') || lower.includes('load failed')
          ? 'Network connection was interrupted while contacting the AI server. Your PDF is cached — click Try Again.'
          : rawMessage;
      setGenerationError(message);
    } finally {
      inFlightRef.current = false;
      activeAbortRef.current = null;
      if (isMountedRef.current) {
        setIsGenerating(false);
        setGenerationStage('idle');
        setProgressStatus('');
      }
    }
  };

  // Interactive MCQ handlers
  const handleSelectMcqOption = (questionId: string, optionIndex: number) => {
    if (mcqPracticeMode === 'exam' && isExamSubmitted) return;
    if (mcqPracticeMode === 'practice' && selectedAnswers[questionId] !== undefined) return;
    setSelectedAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));
  };

  const handleRetakeMcqs = () => {
    setSelectedAnswers({});
    setIsExamSubmitted(false);
  };

  const mcqScoreStats = useMemo(() => {
    if (!generatedQuiz) return { total: 0, answered: 0, correct: 0, percentage: 0 };
    const total = generatedQuiz.mcqs.length;
    let answered = 0;
    let correct = 0;
    for (const q of generatedQuiz.mcqs) {
      const picked = selectedAnswers[q.id];
      if (picked !== undefined) {
        answered++;
        if (picked === q.correctIndex) correct++;
      }
    }
    const percentage = total > 0 ? Math.round((correct / total) * 100) : 0;
    return { total, answered, correct, percentage };
  }, [generatedQuiz, selectedAnswers]);

  // Important Questions toggle & filter
  const filteredImportantQuestions = useMemo(() => {
    if (!generatedQuiz) return [];
    if (importantTypeFilter === 'all') return generatedQuiz.importantQuestions;
    return generatedQuiz.importantQuestions.filter((q) => q.questionType === importantTypeFilter);
  }, [generatedQuiz, importantTypeFilter]);

  const toggleAnswerVisibility = (id: string) => {
    setExpandedAnswerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allAnswersExpanded =
    filteredImportantQuestions.length > 0 &&
    filteredImportantQuestions.every((q) => expandedAnswerIds.has(q.id));

  const handleToggleAllAnswers = () => {
    if (allAnswersExpanded) {
      setExpandedAnswerIds(new Set());
    } else {
      setExpandedAnswerIds(new Set(filteredImportantQuestions.map((q) => q.id)));
    }
  };

  // Copy full study sheet to clipboard
  const handleCopyStudySheet = async () => {
    if (!generatedQuiz || !generatedForMaterial) return;
    const lines: string[] = [
      `NOTTORA AI QUIZ & IMPORTANT QUESTIONS`,
      `Source PDF: ${generatedForMaterial.title} (${generatedForMaterial.fileName})`,
      `Subject: ${selectedSubject?.name || generatedForMaterial.subjectName}`,
      ``,
      `SUMMARY`,
      generatedQuiz.documentSummary,
      ``,
    ];

    if (generatedQuiz.importantQuestions.length > 0) {
      lines.push(`IMPORTANT EXAM QUESTIONS`);
      generatedQuiz.importantQuestions.forEach((q, i) => {
        lines.push(`${i + 1}. [${q.marks} Marks | ${q.pageReference}] ${q.question}`);
        lines.push(`   Answer: ${q.modelAnswer}`);
        if (q.keyPoints.length > 0) {
          lines.push(`   Key Points: ${q.keyPoints.join(' • ')}`);
        }
        lines.push('');
      });
    }

    if (generatedQuiz.mcqs.length > 0) {
      lines.push(`MULTIPLE CHOICE QUESTIONS`);
      const letters = ['A', 'B', 'C', 'D'];
      generatedQuiz.mcqs.forEach((q, i) => {
        lines.push(`${i + 1}. [${q.pageReference}] ${q.question}`);
        q.options.forEach((opt, idx) => {
          lines.push(`   ${letters[idx] || idx + 1}) ${opt}`);
        });
        lines.push(`   Correct Answer: ${letters[q.correctIndex] || ''} — ${q.options[q.correctIndex] || ''}`);
        lines.push(`   Explanation: ${q.explanation}`);
        lines.push('');
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedStudySheet(true);
      onNotify?.('info', 'Copied to Clipboard', 'Quiz questions and model answers copied as text.');
      setTimeout(() => setCopiedStudySheet(false), 2500);
    } catch {
      onNotify?.('warning', 'Copy Unavailable', 'Browser clipboard permission was denied.');
    }
  };

  // Units in the current subject that DO have PDFs (for helpful empty-state shortcuts)
  const unitsWithPdfs = useMemo(() => {
    return availableUnits.filter((u) => (unitPdfCounts.get(u.unitNumber) || 0) > 0);
  }, [availableUnits, unitPdfCounts]);

  const optionLetters = ['A', 'B', 'C', 'D'];

  return (
    <div id="quiz-generator-page" className="pb-16 animate-in fade-in duration-200">
      {/* Top Breadcrumb / Back Row */}
      <div className="mb-6 flex items-center justify-between gap-3 flex-wrap">
        <button
          id="quiz-back-btn"
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#57534E] hover:text-[#C2410C] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Library</span>
        </button>

        <div className="text-[11px] font-mono text-[#78716C] flex items-center gap-1.5">
          <span>{selectedBranchObj.code}</span>
          <span>·</span>
          <span>{selectedSemObj.shortLabel}</span>
          {selectedSubject && (
            <>
              <span>·</span>
              <span className="text-[#C2410C] font-semibold">{selectedSubject.shortName || selectedSubject.name}</span>
            </>
          )}
        </div>
      </div>

      {/* Editorial Page Header */}
      <section className="mb-8 p-6 sm:p-7 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#C2410C] mb-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Quiz Generator</span>
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold font-editorial text-[#1C1917] tracking-tight">
              Generate Quizzes Strictly From Your Unit PDF Notes
            </h1>
            <p className="text-xs sm:text-sm text-[#57534E] mt-2 leading-relaxed">
              Pick your course, semester, subject, and unit to browse uploaded PDF notes. Every important
              exam question and MCQ is authored exclusively from the selected document&apos;s actual content
              with page citations.
            </p>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono text-[#78716C] bg-[#FAF8F5] border border-[#E8E2D5] px-3 py-2 rounded-xl shrink-0">
            <FileText className="w-3.5 h-3.5 text-[#C2410C]" />
            <span>Strictly PDF-Grounded</span>
          </div>
        </div>
      </section>

      {/* Main 2-Column Selector & PDF Selection Flow */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-10">
        {/* LEFT COLUMN (Steps 1 & 3): Academic Selector + Quiz Settings */}
        <div className="lg:col-span-5 space-y-5">
          {/* Step 1 Card: Course, Semester, Subject, Unit */}
          <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)] space-y-4">
            <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
              <div>
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#C2410C]">
                  Step 1
                </span>
                <h2 className="text-base font-bold font-editorial text-[#1C1917]">
                  Select Course, Semester, Subject &amp; Unit
                </h2>
              </div>
              {isLoadingHierarchy && (
                <Loader2 className="w-4 h-4 animate-spin text-[#C2410C]" />
              )}
            </div>

            {/* Course (Branch) */}
            <div>
              <label
                htmlFor="quiz-course-select"
                className="flex items-center gap-1.5 text-xs font-semibold text-[#44403C] mb-1.5"
              >
                <GitBranch className="w-3.5 h-3.5 text-[#C2410C]" />
                <span>Course / Branch</span>
              </label>
              <select
                id="quiz-course-select"
                value={selectedBranchCode}
                onChange={(e) => setSelectedBranchCode(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0D5] text-xs sm:text-sm font-medium text-[#1C1917] focus:outline-none focus:border-[#C2410C] transition-colors cursor-pointer"
              >
                {AVAILABLE_BRANCHES.map((branch) => (
                  <option key={branch.id} value={branch.code}>
                    {branch.code} — {branch.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Semester */}
            <div>
              <label
                htmlFor="quiz-semester-select"
                className="flex items-center gap-1.5 text-xs font-semibold text-[#44403C] mb-1.5"
              >
                <GraduationCap className="w-3.5 h-3.5 text-[#C2410C]" />
                <span>Semester</span>
              </label>
              <select
                id="quiz-semester-select"
                value={selectedSemId}
                onChange={(e) => setSelectedSemId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0D5] text-xs sm:text-sm font-medium text-[#1C1917] focus:outline-none focus:border-[#C2410C] transition-colors cursor-pointer"
              >
                {SEMESTER_OPTIONS.map((sem) => (
                  <option key={sem.id} value={sem.id}>
                    {sem.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Subject */}
            <div>
              <label
                htmlFor="quiz-subject-select"
                className="flex items-center justify-between text-xs font-semibold text-[#44403C] mb-1.5"
              >
                <span className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#C2410C]" />
                  <span>Subject</span>
                </span>
                <span className="text-[11px] font-mono text-[#78716C] font-normal">
                  {subjects.length} {subjects.length === 1 ? 'subject' : 'subjects'}
                </span>
              </label>

              {subjects.length > 0 ? (
                <select
                  id="quiz-subject-select"
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0D5] text-xs sm:text-sm font-medium text-[#1C1917] focus:outline-none focus:border-[#C2410C] transition-colors cursor-pointer"
                >
                  {subjects.map((sub) => {
                    const pdfCount = subjectPdfCounts.get(sub.id) || 0;
                    return (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                        {sub.code ? ` (${sub.code})` : ''} — {pdfCount} PDF{pdfCount === 1 ? '' : 's'}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#EBE6DC] text-xs text-[#78716C]">
                  {isLoadingHierarchy
                    ? 'Loading subjects for this semester...'
                    : 'No subjects mapped yet for this course & semester.'}
                </div>
              )}
            </div>

            {/* Unit Selector */}
            {selectedSubject && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#44403C]">
                    <Layers className="w-3.5 h-3.5 text-[#C2410C]" />
                    <span>Unit</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setSelectedUnit('all')}
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      selectedUnit === 'all'
                        ? 'bg-[#1C1917] text-white'
                        : 'text-[#78716C] hover:text-[#C2410C]'
                    }`}
                  >
                    All Units ({subjectPdfs.length})
                  </button>
                </div>

                <div className="space-y-1.5">
                  {availableUnits.map((unit) => {
                    const isSelected = selectedUnit === unit.unitNumber;
                    const count = unitPdfCounts.get(unit.unitNumber) || 0;
                    return (
                      <button
                        key={unit.unitNumber}
                        id={`quiz-unit-btn-${unit.unitNumber}`}
                        type="button"
                        onClick={() => setSelectedUnit(unit.unitNumber)}
                        className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? 'bg-[#FFF7ED] border-[#FED7AA] text-[#1C1917]'
                            : 'bg-[#FAF8F5] border-[#EBE6DC] hover:border-[#D1C8B8] text-[#44403C]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                isSelected
                                  ? 'bg-[#C2410C] text-white'
                                  : 'bg-[#EAE5DA] text-[#57534E]'
                              }`}
                            >
                              U{unit.unitNumber}
                            </span>
                            <span className="text-xs font-semibold truncate">
                              {unit.title}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-mono shrink-0 ${
                            count > 0 ? 'text-[#C2410C] font-semibold' : 'text-[#A8A29E]'
                          }`}
                        >
                          {count} PDF{count === 1 ? '' : 's'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Step 3 Card: Quiz Options */}
          <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)] space-y-4">
            <div className="flex items-center gap-2 border-b border-[#F2EFE9] pb-3">
              <SlidersHorizontal className="w-4 h-4 text-[#C2410C]" />
              <div>
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#C2410C] block">
                  Step 3
                </span>
                <h2 className="text-base font-bold font-editorial text-[#1C1917]">
                  Quiz Settings
                </h2>
              </div>
            </div>

            {/* Output Focus */}
            <div>
              <span className="block text-xs font-semibold text-[#44403C] mb-1.5">
                What to Generate
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {[
                  { id: 'both', label: 'Both (Full)' },
                  { id: 'important-questions', label: 'Important Qs' },
                  { id: 'mcq', label: 'MCQs Only' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setQuizMode(opt.id as QuizGenerationMode)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      quizMode === opt.id
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-[#FAF8F5] text-[#57534E] border-[#E8E2D5] hover:border-[#D1C8B8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Difficulty */}
            <div>
              <span className="block text-xs font-semibold text-[#44403C] mb-1.5">
                Difficulty Level
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(['easy', 'medium', 'hard'] as QuizDifficulty[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setDifficulty(lvl)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-semibold capitalize transition-all cursor-pointer ${
                      difficulty === lvl
                        ? 'bg-[#C2410C] text-white border-[#C2410C]'
                        : 'bg-[#FAF8F5] text-[#57534E] border-[#E8E2D5] hover:border-[#D1C8B8]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {/* Counts */}
            <div className="grid grid-cols-2 gap-3">
              {quizMode !== 'mcq' && (
                <div>
                  <label
                    htmlFor="quiz-imp-count"
                    className="block text-xs font-semibold text-[#44403C] mb-1.5"
                  >
                    Important Questions
                  </label>
                  <select
                    id="quiz-imp-count"
                    value={importantCount}
                    onChange={(e) => setImportantCount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0D5] text-xs font-semibold text-[#1C1917] cursor-pointer"
                  >
                    {[3, 5, 7, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} Questions
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {quizMode !== 'important-questions' && (
                <div>
                  <label
                    htmlFor="quiz-mcq-count"
                    className="block text-xs font-semibold text-[#44403C] mb-1.5"
                  >
                    MCQ Count
                  </label>
                  <select
                    id="quiz-mcq-count"
                    value={mcqCount}
                    onChange={(e) => setMcqCount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0D5] text-xs font-semibold text-[#1C1917] cursor-pointer"
                  >
                    {[5, 8, 10, 12, 15].map((n) => (
                      <option key={n} value={n}>
                        {n} MCQs
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (Step 2): Uploaded PDF Notes List + Generate CTA */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="p-5 sm:p-6 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)] flex-1 flex flex-col">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#F2EFE9] pb-4 mb-4">
              <div>
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#C2410C] block">
                  Step 2
                </span>
                <h2 className="text-base sm:text-lg font-bold font-editorial text-[#1C1917]">
                  Available Uploaded PDF Notes
                  {selectedUnit !== 'all' ? ` — Unit ${selectedUnit}` : ' — All Units'}
                </h2>
                {selectedUnitObj && (
                  <p className="text-xs text-[#78716C] mt-0.5">{selectedUnitObj.title}</p>
                )}
              </div>

              {/* Filter toggle: Notes PDFs vs All Unit PDFs */}
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#FAF8F5] border border-[#E8E2D5] self-start">
                <button
                  type="button"
                  onClick={() => setPdfCategoryFilter('notes')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    pdfCategoryFilter === 'notes'
                      ? 'bg-[#1C1917] text-white'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  Notes ({unitNotesPdfs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPdfCategoryFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    pdfCategoryFilter === 'all'
                      ? 'bg-[#1C1917] text-white'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  All PDFs ({unitAllPdfs.length})
                </button>
              </div>
            </div>

            {/* Uploaded PDFs List */}
            {isLoadingHierarchy ? (
              <div className="flex-1 flex flex-col items-center justify-center py-14 text-center">
                <Loader2 className="w-7 h-7 animate-spin text-[#C2410C] mb-3" />
                <p className="text-sm font-semibold text-[#1C1917]">Loading unit PDFs...</p>
                <p className="text-xs text-[#78716C] mt-1">
                  Fetching uploaded materials for {selectedBranchObj.code} · {selectedSemObj.shortLabel}
                </p>
              </div>
            ) : visiblePdfs.length > 0 ? (
              <div className="space-y-2.5 flex-1">
                {visiblePdfs.map((mat) => {
                  const isSelected = mat.id === selectedMaterialId;
                  return (
                    <div
                      key={mat.id}
                      id={`quiz-pdf-card-${mat.id}`}
                      onClick={() => setSelectedMaterialId(mat.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedMaterialId(mat.id);
                        }
                      }}
                      className={`p-4 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'bg-[#FFF7ED] border-[#C2410C] shadow-xs'
                          : 'bg-[#FAF8F5] border-[#EBE6DC] hover:border-[#D6A485] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-[#C2410C] text-white border-[#C2410C]'
                              : 'bg-[#FFFFFF] text-[#C2410C] border-[#E8E2D5]'
                          }`}
                        >
                          <FileText className="w-4.5 h-4.5" />
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <span className="text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-[#FFFFFF] border border-[#E5E0D5] text-[#57534E]">
                              PDF
                            </span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFEAE0] text-[#44403C]">
                              {getCategoryLabel(mat.category)}
                            </span>
                            {mat.unitNumber && (
                              <span className="text-[10px] font-mono font-semibold text-[#C2410C]">
                                Unit {mat.unitNumber}
                              </span>
                            )}
                            <span className="text-[11px] font-mono text-[#78716C]">
                              {mat.fileSize}
                            </span>
                          </div>

                          <h3 className="text-sm font-bold text-[#1C1917] leading-snug">
                            {mat.title}
                          </h3>
                          <p className="text-xs text-[#78716C] mt-0.5 line-clamp-2">
                            {mat.topic || mat.description}
                          </p>
                          <div className="text-[11px] font-mono text-[#A8A29E] mt-1 truncate">
                            {mat.fileName}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center border ${
                            isSelected
                              ? 'bg-[#C2410C] border-[#C2410C] text-white'
                              : 'bg-[#FFFFFF] border-[#D7D0C5]'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onViewMaterial(mat);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] hover:bg-[#EFEAE0] border border-[#E5E0D5] text-[11px] font-semibold text-[#44403C] hover:text-[#1C1917] transition-colors cursor-pointer"
                          title="Preview PDF inside Nottora viewer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12 px-4 rounded-xl bg-[#FAF8F5] border border-dashed border-[#DFD9CE]">
                <FileText className="w-9 h-9 text-[#A8A29E] mb-3" />
                <h3 className="text-sm font-bold text-[#1C1917] mb-1">
                  No Uploaded PDF Notes in{' '}
                  {selectedUnit === 'all' ? 'This Subject' : `Unit ${selectedUnit}`}
                </h3>
                <p className="text-xs text-[#78716C] max-w-md leading-relaxed">
                  {pdfCategoryFilter === 'notes' && unitAllPdfs.length > 0
                    ? `There are ${unitAllPdfs.length} PDF files in other categories for this unit. Switch to "All PDFs" to use them.`
                    : 'Quizzes are generated strictly from real uploaded PDF notes. Choose another unit or subject with uploaded PDFs.'}
                </p>

                {pdfCategoryFilter === 'notes' && unitAllPdfs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPdfCategoryFilter('all')}
                    className="mt-4 px-3.5 py-2 rounded-xl bg-[#1C1917] text-white text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Show All {unitAllPdfs.length} Unit PDFs
                  </button>
                )}

                {unitsWithPdfs.length > 0 && (
                  <div className="mt-4 flex items-center justify-center gap-1.5 flex-wrap">
                    <span className="text-[11px] text-[#78716C] mr-1">Units with PDFs:</span>
                    {unitsWithPdfs.map((u) => (
                      <button
                        key={u.unitNumber}
                        type="button"
                        onClick={() => setSelectedUnit(u.unitNumber)}
                        className="px-2.5 py-1 rounded-lg bg-[#FFFFFF] border border-[#E5E0D5] hover:border-[#C2410C] text-xs font-semibold text-[#1C1917] hover:text-[#C2410C] transition-colors cursor-pointer"
                      >
                        Unit {u.unitNumber} ({unitPdfCounts.get(u.unitNumber)})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Error Notice with Working Try Again Button */}
            {generationError && (
              <div
                role="alert"
                className="mt-4 p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#991B1B]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                  <div className="leading-relaxed">
                    <span className="font-bold block mb-0.5">Could Not Generate Quiz</span>
                    <span>{generationError}</span>
                  </div>
                </div>
                <button
                  id="quiz-try-again-btn"
                  type="button"
                  disabled={!selectedMaterial || isGenerating}
                  onClick={handleGenerateQuiz}
                  className="px-3.5 py-2 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
                  <span>Try Again</span>
                </button>
              </div>
            )}

            {/* Generate CTA Footer */}
            <div className="mt-5 pt-4 border-t border-[#F2EFE9] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-[#57534E] min-w-0">
                {selectedMaterial ? (
                  <span>
                    Selected:{' '}
                    <strong className="text-[#1C1917]">{selectedMaterial.title}</strong>
                  </span>
                ) : (
                  <span className="text-[#78716C]">Select a PDF above to enable quiz generation</span>
                )}
              </div>

              <button
                id="generate-quiz-btn"
                type="button"
                disabled={!selectedMaterial || isGenerating}
                onClick={handleGenerateQuiz}
                className="px-5 py-3 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer shrink-0"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {generationStage === 'reading-pdf'
                        ? 'Reading PDF...'
                        : generationStage === 'selecting-content'
                        ? 'Selecting content...'
                        : generationStage === 'finalizing'
                        ? 'Finalizing...'
                        : 'Generating...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Generate Quiz from PDF</span>
                  </>
                )}
              </button>
            </div>

            {/* Live Staged Progress Indicator: Reading PDF -> Selecting content -> Generating -> Finalizing */}
            {isGenerating && (
              <div
                aria-live="polite"
                className="mt-3 p-3.5 rounded-xl border space-y-2.5 text-xs bg-[#FAF8F5] border-[#E8E2D5] text-[#57534E]"
              >
                <div className="flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C2410C] shrink-0" />
                  <span className="font-medium">
                    {progressStatus || 'Processing PDF content...'}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono">
                  <span
                    className={
                      generationStage === 'reading-pdf'
                        ? 'text-[#C2410C] font-bold'
                        : 'text-[#16A34A] font-semibold'
                    }
                  >
                    Reading PDF
                  </span>
                  <span className="text-[#A8A29E]">→</span>
                  <span
                    className={
                      generationStage === 'selecting-content'
                        ? 'text-[#C2410C] font-bold'
                        : generationStage === 'generating' || generationStage === 'finalizing'
                        ? 'text-[#16A34A] font-semibold'
                        : 'text-[#A8A29E]'
                    }
                  >
                    Selecting content
                  </span>
                  <span className="text-[#A8A29E]">→</span>
                  <span
                    className={
                      generationStage === 'generating'
                        ? 'text-[#C2410C] font-bold'
                        : generationStage === 'finalizing'
                        ? 'text-[#16A34A] font-semibold'
                        : 'text-[#A8A29E]'
                    }
                  >
                    Generating
                  </span>
                  <span className="text-[#A8A29E]">→</span>
                  <span
                    className={
                      generationStage === 'finalizing'
                        ? 'text-[#C2410C] font-bold'
                        : 'text-[#A8A29E]'
                    }
                  >
                    Finalizing
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* GENERATED QUIZ & IMPORTANT QUESTIONS WORKSPACE */}
      {generatedQuiz && generatedForMaterial && (
        <div ref={resultsRef} id="quiz-results-workspace" className="space-y-6 animate-in fade-in duration-300">
          {/* Document Summary & Source Verification Card */}
          <section className="p-5 sm:p-6 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)]">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-[#F2EFE9]">
              <div>
                <div className="flex items-center gap-2 flex-wrap mb-1.5">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[11px] font-semibold text-[#15803D]">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Grounded in Actual PDF Content</span>
                  </span>
                  {generatedQuiz.meta?.totalPages && (
                    <span className="text-[11px] font-mono text-[#78716C] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E8E2D5]">
                      {generatedQuiz.meta.analyzedPages || generatedQuiz.meta.totalPages} /{' '}
                      {generatedQuiz.meta.totalPages} pages analyzed
                    </span>
                  )}
                  <span className="text-[11px] font-mono uppercase text-[#C2410C] px-2 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FED7AA]">
                    {difficulty}
                  </span>
                </div>

                <h2 className="text-xl sm:text-2xl font-bold font-editorial text-[#1C1917]">
                  {generatedForMaterial.title}
                </h2>
                <p className="text-xs sm:text-sm text-[#44403C] mt-2 leading-relaxed max-w-3xl">
                  {generatedQuiz.documentSummary}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => onViewMaterial(generatedForMaterial)}
                  className="px-3 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAE0] border border-[#E5E0D5] text-xs font-semibold text-[#44403C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Open PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyStudySheet}
                  className="px-3 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAE0] border border-[#E5E0D5] text-xs font-semibold text-[#44403C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedStudySheet ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Sheet</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={handleGenerateQuiz}
                  className="px-3 py-2 rounded-xl bg-[#1C1917] hover:bg-[#292524] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
                  <span>Regenerate</span>
                </button>
              </div>
            </div>

            {/* Topics Covered inside PDF */}
            {generatedQuiz.topicsCovered.length > 0 && (
              <div className="pt-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78716C] block mb-2">
                  Topics Extracted From This PDF
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {generatedQuiz.topicsCovered.map((topic, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E8E2D5] text-xs font-medium text-[#44403C]"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Result Mode Switcher Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-[#FFFFFF] border border-[#EAE5DA] self-start">
              {generatedQuiz.importantQuestions.length > 0 && (
                <button
                  id="quiz-tab-important"
                  type="button"
                  onClick={() => setActiveResultTab('important')}
                  className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    activeResultTab === 'important'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#57534E] hover:text-[#1C1917] hover:bg-[#FAF8F5]'
                  }`}
                >
                  <ClipboardList className="w-4 h-4" />
                  <span>Important Questions ({generatedQuiz.importantQuestions.length})</span>
                </button>
              )}

              {generatedQuiz.mcqs.length > 0 && (
                <button
                  id="quiz-tab-mcq"
                  type="button"
                  onClick={() => setActiveResultTab('mcq')}
                  className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    activeResultTab === 'mcq'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#57534E] hover:text-[#1C1917] hover:bg-[#FAF8F5]'
                  }`}
                >
                  <HelpCircle className="w-4 h-4" />
                  <span>Interactive MCQ Quiz ({generatedQuiz.mcqs.length})</span>
                </button>
              )}
            </div>

            {/* Contextual Right Controls */}
            {activeResultTab === 'important' && generatedQuiz.importantQuestions.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex items-center gap-1 bg-[#FFFFFF] p-1 rounded-xl border border-[#EAE5DA] text-xs">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'short', label: '2M Short' },
                      { id: 'medium', label: '5M Medium' },
                      { id: 'long', label: '10M Long' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setImportantTypeFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                        importantTypeFilter === f.id
                          ? 'bg-[#1C1917] text-white'
                          : 'text-[#57534E] hover:text-[#1C1917]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleToggleAllAnswers}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAE0] border border-[#E5E0D5] text-xs font-semibold text-[#44403C] cursor-pointer"
                >
                  {allAnswersExpanded ? 'Hide All Answers' : 'Reveal All Answers'}
                </button>
              </div>
            )}

            {activeResultTab === 'mcq' && generatedQuiz.mcqs.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex items-center gap-1 bg-[#FFFFFF] p-1 rounded-xl border border-[#EAE5DA] text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMcqPracticeMode('practice');
                      setIsExamSubmitted(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                      mcqPracticeMode === 'practice'
                        ? 'bg-[#1C1917] text-white'
                        : 'text-[#57534E] hover:text-[#1C1917]'
                    }`}
                  >
                    Instant Feedback
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMcqPracticeMode('exam');
                      setSelectedAnswers({});
                      setIsExamSubmitted(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                      mcqPracticeMode === 'exam'
                        ? 'bg-[#1C1917] text-white'
                        : 'text-[#57534E] hover:text-[#1C1917]'
                    }`}
                  >
                    Exam Mode
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleRetakeMcqs}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAE0] border border-[#E5E0D5] text-xs font-semibold text-[#44403C] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            )}
          </div>

          {/* TAB 1: IMPORTANT EXAM QUESTIONS */}
          {activeResultTab === 'important' && generatedQuiz.importantQuestions.length > 0 && (
            <div className="space-y-4">
              {filteredImportantQuestions.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] text-center text-xs text-[#78716C]">
                  No important questions in this mark weightage category. Switch to &quot;All&quot; to view all generated questions.
                </div>
              ) : (
                filteredImportantQuestions.map((item, idx) => {
                  const isOpen = expandedAnswerIds.has(item.id);
                  return (
                    <article
                      key={item.id}
                      className="p-5 sm:p-6 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)]"
                    >
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E8E2D5] text-[#1C1917]">
                            Q{idx + 1}
                          </span>
                          <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C]">
                            {item.marks} Marks · {item.questionType.toUpperCase()}
                          </span>
                          <span className="text-[11px] font-mono text-[#78716C] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E8E2D5]">
                            {item.pageReference}
                          </span>
                        </div>
                      </div>

                      <h3 className="text-sm sm:text-base font-bold text-[#1C1917] leading-relaxed mb-4">
                        {item.question}
                      </h3>

                      <button
                        type="button"
                        onClick={() => toggleAnswerVisibility(item.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] hover:text-[#9A3412] transition-colors cursor-pointer"
                      >
                        {isOpen ? (
                          <>
                            <ChevronUp className="w-4 h-4" />
                            <span>Hide Model Answer &amp; Key Points</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-4 h-4" />
                            <span>Show Model Answer &amp; Key Points</span>
                          </>
                        )}
                      </button>

                      {isOpen && (
                        <div className="mt-4 pt-4 border-t border-[#F2EFE9] space-y-3 animate-in fade-in duration-150">
                          <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#EBE6DC]">
                            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#78716C] block mb-1.5">
                              Model Answer (Based on PDF)
                            </span>
                            <p className="text-xs sm:text-sm text-[#1C1917] leading-relaxed whitespace-pre-line">
                              {item.modelAnswer}
                            </p>
                          </div>

                          {item.keyPoints.length > 0 && (
                            <div className="p-4 rounded-xl bg-[#FFF7ED]/60 border border-[#FED7AA]/70">
                              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#C2410C] block mb-2">
                                Key Exam Checkpoints
                              </span>
                              <ul className="space-y-1.5">
                                {item.keyPoints.map((kp, kIdx) => (
                                  <li
                                    key={kIdx}
                                    className="text-xs text-[#44403C] flex items-start gap-2"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#C2410C] mt-1.5 shrink-0" />
                                    <span>{kp}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: INTERACTIVE MCQ QUIZ */}
          {activeResultTab === 'mcq' && generatedQuiz.mcqs.length > 0 && (
            <div className="space-y-4">
              {/* Score / Progress Banner */}
              <div className="p-4 sm:p-5 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] flex items-center justify-center text-[#C2410C]">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-mono text-[#78716C]">
                      {mcqPracticeMode === 'practice'
                        ? `Answered ${mcqScoreStats.answered} of ${mcqScoreStats.total}`
                        : isExamSubmitted
                        ? 'Exam Results'
                        : `Exam Progress: ${mcqScoreStats.answered} / ${mcqScoreStats.total} answered`}
                    </div>
                    <div className="text-sm sm:text-base font-bold text-[#1C1917]">
                      {mcqPracticeMode === 'practice' || isExamSubmitted ? (
                        <>
                          Score: {mcqScoreStats.correct} / {mcqScoreStats.total}{' '}
                          <span className="text-[#C2410C] font-mono text-xs ml-1">
                            ({mcqScoreStats.percentage}%)
                          </span>
                        </>
                      ) : (
                        'Answer all questions and submit to see your score'
                      )}
                    </div>
                  </div>
                </div>

                {mcqPracticeMode === 'exam' && !isExamSubmitted && (
                  <button
                    type="button"
                    disabled={mcqScoreStats.answered === 0}
                    onClick={() => setIsExamSubmitted(true)}
                    className="px-4 py-2 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Submit Quiz ({mcqScoreStats.answered}/{mcqScoreStats.total})
                  </button>
                )}
              </div>

              {/* MCQ Question Cards */}
              {generatedQuiz.mcqs.map((q, qIdx) => {
                const pickedIndex = selectedAnswers[q.id];
                const isAnswered = pickedIndex !== undefined;
                const revealResult =
                  (mcqPracticeMode === 'practice' && isAnswered) ||
                  (mcqPracticeMode === 'exam' && isExamSubmitted);
                const isCorrect = pickedIndex === q.correctIndex;

                return (
                  <article
                    key={q.id}
                    className="p-5 sm:p-6 rounded-2xl bg-[#FFFFFF] border border-[#EAE5DA] shadow-[0_1px_3px_rgba(28,25,23,0.03)]"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E8E2D5] text-[#1C1917]">
                          MCQ {qIdx + 1}
                        </span>
                        <span className="text-[11px] font-mono text-[#78716C] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E8E2D5]">
                          {q.pageReference}
                        </span>
                        <span className="text-[10px] font-mono uppercase text-[#78716C]">
                          {q.difficulty}
                        </span>
                      </div>

                      {revealResult && (
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            isCorrect ? 'text-[#15803D]' : 'text-[#DC2626]'
                          }`}
                        >
                          {isCorrect ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Correct</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{isAnswered ? 'Incorrect' : 'Unanswered'}</span>
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-[#1C1917] leading-relaxed mb-4">
                      {q.question}
                    </h3>

                    <div className="space-y-2">
                      {q.options.map((opt, optIdx) => {
                        const isPicked = pickedIndex === optIdx;
                        const isRightOption = optIdx === q.correctIndex;

                        let optionStyle =
                          'bg-[#FAF8F5] border-[#EBE6DC] hover:border-[#D6A485] text-[#1C1917]';

                        if (revealResult) {
                          if (isRightOption) {
                            optionStyle =
                              'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534] font-semibold';
                          } else if (isPicked && !isRightOption) {
                            optionStyle =
                              'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]';
                          } else {
                            optionStyle = 'bg-[#FAF8F5] border-[#EBE6DC] text-[#78716C] opacity-75';
                          }
                        } else if (isPicked) {
                          optionStyle =
                            'bg-[#FFF7ED] border-[#C2410C] text-[#1C1917] font-semibold';
                        }

                        return (
                          <button
                            key={optIdx}
                            type="button"
                            onClick={() => handleSelectMcqOption(q.id, optIdx)}
                            className={`w-full text-left p-3.5 rounded-xl border text-xs sm:text-sm transition-all flex items-start gap-3 cursor-pointer ${optionStyle}`}
                          >
                            <span
                              className={`w-6 h-6 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                                revealResult && isRightOption
                                  ? 'bg-[#16A34A] text-white border-[#16A34A]'
                                  : revealResult && isPicked && !isRightOption
                                  ? 'bg-[#DC2626] text-white border-[#DC2626]'
                                  : isPicked
                                  ? 'bg-[#C2410C] text-white border-[#C2410C]'
                                  : 'bg-[#FFFFFF] text-[#57534E] border-[#E5E0D5]'
                              }`}
                            >
                              {optionLetters[optIdx] || optIdx + 1}
                            </span>
                            <span className="leading-relaxed pt-0.5">{opt}</span>
                          </button>
                        );
                      })}
                    </div>

                    {revealResult && q.explanation && (
                      <div className="mt-4 p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E8E2D5] text-xs text-[#44403C] leading-relaxed">
                        <span className="font-bold text-[#1C1917] mr-1">PDF Explanation:</span>
                        <span>{q.explanation}</span>
                      </div>
                    )}
                  </article>
                );
              })}

              {mcqPracticeMode === 'exam' && !isExamSubmitted && (
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={mcqScoreStats.answered === 0}
                    onClick={() => setIsExamSubmitted(true)}
                    className="px-6 py-3 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    Submit Quiz &amp; View Results
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
