import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  FolderOpen,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  DEPARTMENT_MAP,
  type ChatMessage,
  type LessonExplanation,
  type LessonSummary,
  type QuizQuestion,
} from '../types.ts';
import {
  cacheLessonExplanationInFirestore,
  fetchAllDepartmentLessons,
  incrementLessonViews,
} from '../services/firebaseLessons.ts';
import { LessonFilesModal } from './LessonFilesModal.tsx';

interface LessonRoomProps {
  lesson: LessonSummary;
  studentName: string;
  onBackToLessons: () => void;
}

type TargetAction = 'explain' | 'chat' | 'quiz';
type LessonMode = 'menu' | 'pick_lesson' | 'explain' | 'chat' | 'quiz';

function isValidStructuredExplanation(exp: unknown): exp is LessonExplanation {
  if (!exp || typeof exp !== 'object') return false;
  const candidate = exp as Partial<LessonExplanation>;
  return (
    typeof candidate.introduction === 'string' &&
    Array.isArray(candidate.points) &&
    candidate.example !== undefined &&
    typeof candidate.example?.text === 'string' &&
    typeof candidate.summary === 'string'
  );
}

function isHtmlOrNotFoundBody(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return (
    lower.startsWith('<!doctype') ||
    lower.startsWith('<html') ||
    lower.startsWith('<head') ||
    lower.startsWith('the page c') ||
    lower.includes('<body')
  );
}

async function parseJsonResponseSafely<T>(res: Response): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (isHtmlOrNotFoundBody(trimmed)) {
    throw new Error('حدث خطأ في الاتصال، حاول مرة أخرى');
  }

  let parsed: unknown;
  try {
    parsed = trimmed ? JSON.parse(trimmed) : {};
  } catch {
    throw new Error('حدث خطأ في الاتصال، حاول مرة أخرى');
  }

  if (!res.ok) {
    const errObj = parsed as { error?: unknown };
    throw new Error(
      typeof errObj?.error === 'string' && errObj.error.trim()
        ? errObj.error
        : 'حدث خطأ في الاتصال، حاول مرة أخرى'
    );
  }

  return parsed as T;
}

async function checkAiServiceReady(): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/ai/status');
  } catch {
    throw new Error('حدث خطأ في الاتصال، حاول مرة أخرى');
  }

  const rawText = await res.text();
  if (isHtmlOrNotFoundBody(rawText)) {
    // Let the caller handle HTML/404 cleanly without throwing raw JSON syntax error
    throw new Error('حدث خطأ في الاتصال، حاول مرة أخرى');
  }

  let parsed: { configured?: boolean } = {};
  try {
    parsed = rawText.trim() ? (JSON.parse(rawText.trim()) as { configured?: boolean }) : {};
  } catch {
    throw new Error('حدث خطأ في الاتصال، حاول مرة أخرى');
  }

  if (parsed.configured === false) {
    throw new Error('خدمة الشرح غير مفعلة، تواصل مع المدرس');
  }
}

export const LessonRoom: React.FC<LessonRoomProps> = ({
  lesson: initialLesson,
  studentName,
  onBackToLessons,
}) => {
  const [selectedLesson, setSelectedLesson] = useState<LessonSummary>(initialLesson);
  const [departmentLessons, setDepartmentLessons] = useState<LessonSummary[]>([initialLesson]);
  const [loadingDeptLessons, setLoadingDeptLessons] = useState(true);

  const [pendingAction, setPendingAction] = useState<TargetAction | null>(null);
  const [activeMode, setActiveMode] = useState<LessonMode>('menu');
  const [showFilesModal, setShowFilesModal] = useState(false);

  // Explanation state
  const [explanation, setExplanation] = useState<LessonExplanation | null>(() =>
    isValidStructuredExplanation(initialLesson.cachedExplanation)
      ? initialLesson.cachedExplanation
      : null
  );
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  // Chat state (strictly single-lesson)
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // 5-MCQ Quiz state (one question at a time, strictly single-lesson)
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, string>>({});
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizFinished, setQuizFinished] = useState(false);

  const deptInfo = DEPARTMENT_MAP[selectedLesson.department];

  // Fetch all lessons in this department from Firestore (metadata only, never downloads files)
  useEffect(() => {
    let active = true;
    setSelectedLesson(initialLesson);
    setActiveMode('menu');
    setPendingAction(null);
    setLoadingDeptLessons(true);

    fetchAllDepartmentLessons(initialLesson.department)
      .then((all) => {
        if (!active) return;
        if (all.length > 0) {
          setDepartmentLessons(all);
        } else {
          setDepartmentLessons([initialLesson]);
        }
      })
      .catch(() => {
        if (active) setDepartmentLessons([initialLesson]);
      })
      .finally(() => {
        if (active) setLoadingDeptLessons(false);
      });

    return () => {
      active = false;
    };
  }, [initialLesson]);

  useEffect(() => {
    if (activeMode === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeMode]);

  const totalDepartmentFilesCount = departmentLessons.reduce(
    (sum, item) => sum + (item.files && item.files.length > 0 ? item.files.length : 1),
    0
  );

  const buildLessonPayloadForAi = (target: LessonSummary) => ({
    id: target.id,
    title: target.title,
    teacherName: target.teacherName,
    department: target.department,
    summary: target.summary,
    totalSize: target.totalSize,
    fileName: target.fileName,
    fileType: target.fileType,
    mimeType: target.mimeType,
    extractedContent: target.extractedContent,
    viewsCount: target.viewsCount,
    files: (target.files || []).map((f) => ({
      name: f.name,
      size: f.size,
      fileType: f.fileType,
      mimeType: f.mimeType,
    })),
    createdAt: target.createdAt,
    updatedAt: target.updatedAt,
  });

  // Always ask the student to pick a lesson first before starting any of the 3 actions
  const handleSelectMainOption = (action: TargetAction) => {
    setPendingAction(action);
    setActiveMode('pick_lesson');
  };

  const loadExplanationForLesson = async (
    target: LessonSummary,
    forceRefresh = false
  ) => {
    if (!forceRefresh && isValidStructuredExplanation(target.cachedExplanation)) {
      setExplanation(target.cachedExplanation);
      setExplainError(null);
      return;
    }

    setExplanation(null);
    setLoadingExplain(true);
    setExplainError(null);
    try {
      await checkAiServiceReady();

      const res = await fetch(`/api/lessons/${target.id}/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lesson: buildLessonPayloadForAi(target) }),
      });
      const data = await parseJsonResponseSafely<{ explanation: LessonExplanation }>(res);
      setExplanation(data.explanation);
      setDepartmentLessons((prev) =>
        prev.map((item) =>
          item.id === target.id
            ? { ...item, cachedExplanation: data.explanation }
            : item
        )
      );
      setSelectedLesson((prev) =>
        prev.id === target.id ? { ...prev, cachedExplanation: data.explanation } : prev
      );
      cacheLessonExplanationInFirestore(target.id, data.explanation).catch(() => undefined);
    } catch (err) {
      setExplainError(
        err instanceof Error ? err.message : 'حدث خطأ في الاتصال، حاول مرة أخرى'
      );
    } finally {
      setLoadingExplain(false);
    }
  };

  const startQuizForLesson = async (target: LessonSummary) => {
    setLoadingQuiz(true);
    setQuizError(null);
    setQuizFinished(false);
    setCurrentIdx(0);
    setSelectedAnswers({});
    setQuestions([]);

    try {
      await checkAiServiceReady();

      const res = await fetch(`/api/lessons/${target.id}/quiz`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lesson: buildLessonPayloadForAi(target) }),
      });
      const data = await parseJsonResponseSafely<{ questions?: QuizQuestion[] }>(res);
      setQuestions(data.questions || []);
    } catch (err) {
      setQuizError(
        err instanceof Error ? err.message : 'حدث خطأ في الاتصال، حاول مرة أخرى'
      );
    } finally {
      setLoadingQuiz(false);
    }
  };

  const handleChooseLessonFromPicker = (chosen: LessonSummary) => {
    setSelectedLesson(chosen);
    incrementLessonViews(chosen.id).catch(() => undefined);

    if (pendingAction === 'explain') {
      setActiveMode('explain');
      void loadExplanationForLesson(chosen);
      return;
    }

    if (pendingAction === 'chat') {
      setMessages([
        {
          id: 'welcome',
          role: 'model',
          text: `حياك الله يا ${studentName}! أنا جاهز للإجابة على أسئلتك حول درس "${chosen.title}" فقط. اكتب سؤالك وسأشرحه لك ببساطة.`,
          timestamp: new Date().toLocaleTimeString('ar-YE', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
      setChatInput('');
      setActiveMode('chat');
      return;
    }

    if (pendingAction === 'quiz') {
      setActiveMode('quiz');
      void startQuizForLesson(chosen);
    }
  };

  const sendChatMessage = async (textOverride?: string) => {
    const content = (textOverride ?? chatInput).trim();
    if (!content || sendingChat) return;

    const nowTime = new Date().toLocaleTimeString('ar-YE', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: content,
      timestamp: nowTime,
    };

    const historyForApi = messages
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    if (!textOverride) setChatInput('');
    setSendingChat(true);

    try {
      await checkAiServiceReady();

      const res = await fetch(`/api/lessons/${selectedLesson.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName,
          message: content,
          history: historyForApi,
          lesson: buildLessonPayloadForAi(selectedLesson),
        }),
      });
      const data = await parseJsonResponseSafely<{ reply: string }>(res);
      const botMsg: ChatMessage = {
        id: `b_${Date.now()}`,
        role: 'model',
        text: data.reply,
        timestamp: new Date().toLocaleTimeString('ar-YE', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `e_${Date.now()}`,
        role: 'model',
        text:
          err instanceof Error
            ? err.message
            : 'حدث خطأ في الاتصال بالبوت، يرجى المحاولة مرة أخرى.',
        timestamp: new Date().toLocaleTimeString('ar-YE', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setSendingChat(false);
    }
  };

  const currentQuestion = questions[currentIdx];
  const currentSelectedOption = currentQuestion
    ? selectedAnswers[currentQuestion.id]
    : undefined;
  const hasAnsweredCurrent = Boolean(currentSelectedOption);
  const isCurrentCorrect =
    Boolean(currentQuestion) &&
    currentSelectedOption === currentQuestion.correctAnswer;

  const handleSelectOption = (option: string) => {
    if (!currentQuestion || hasAnsweredCurrent) return;
    setSelectedAnswers((prev) => ({
      ...prev,
      [currentQuestion.id]: option,
    }));
  };

  const handleNextQuestion = () => {
    if (currentIdx + 1 < questions.length) {
      setCurrentIdx((prev) => prev + 1);
    } else {
      setQuizFinished(true);
    }
  };

  const totalScore = questions.reduce(
    (acc, q) => (selectedAnswers[q.id] === q.correctAnswer ? acc + 1 : acc),
    0
  );

  const actionLabel = (action: TargetAction | null) => {
    if (action === 'explain') return 'اشرح لي الدرس';
    if (action === 'chat') return 'اسأل البوت';
    if (action === 'quiz') return 'اختبرني';
    return '';
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      {/* Top Card: Lesson / Department Info & Download-Only Files Button */}
      <div className="mb-6">
        <button
          type="button"
          onClick={onBackToLessons}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-[#0A1F3D] mb-3 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة لقائمة دروس {deptInfo.name}</span>
        </button>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1.5">
                <span className="font-bold text-[#0A1F3D]">{deptInfo.name}</span>
                <span aria-hidden="true">·</span>
                <span>{deptInfo.botTitle}</span>
                <span aria-hidden="true">·</span>
                <span>المدرس: {selectedLesson.teacherName}</span>
                <span aria-hidden="true">·</span>
                <span>الطالب: {studentName}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D]">
                {activeMode === 'menu' || activeMode === 'pick_lesson'
                  ? `بوابة دروس قسم ${deptInfo.name}`
                  : selectedLesson.title}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Top Button: Download Department Files Only */}
              <button
                type="button"
                onClick={() => setShowFilesModal(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer tabular-nums"
              >
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>ملفات الدرس ({totalDepartmentFilesCount})</span>
              </button>

              {activeMode !== 'menu' && activeMode !== 'pick_lesson' && (
                <button
                  type="button"
                  onClick={() => setActiveMode('pick_lesson')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>غير الدرس</span>
                </button>
              )}

              {activeMode !== 'menu' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('menu');
                    setPendingAction(null);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  <span>ارجع للخيارات</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* MAIN 3 OPTIONS SCREEN (Requires choosing a lesson first on every click) */}
      {activeMode === 'menu' && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <button
            type="button"
            onClick={() => handleSelectMainOption('explain')}
            className="group bg-white rounded-2xl border-2 border-slate-200 hover:border-[#0A1F3D] shadow-sm hover:shadow-md p-7 text-right transition-all cursor-pointer flex flex-col justify-between gap-6 min-h-[210px]"
          >
            <div>
              <div className="w-14 h-14 rounded-2xl bg-[#0A1F3D] text-white flex items-center justify-center mb-5">
                <BookOpen className="w-7 h-7" />
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D] mb-2">
                اشرح لي الدرس
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                اختر أي درس ليقوم البوت بشرحه لك ببساطة: مقدمة، شرح النقاط، مثال، وخلاصة.
              </p>
            </div>
            <div className="flex items-center justify-between text-sm font-bold text-[#0A1F3D] pt-4 border-t border-slate-100">
              <span>اختر الدرس للشرح</span>
              <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMainOption('chat')}
            className="group bg-white rounded-2xl border-2 border-slate-200 hover:border-[#0A1F3D] shadow-sm hover:shadow-md p-7 text-right transition-all cursor-pointer flex flex-col justify-between gap-6 min-h-[210px]"
          >
            <div>
              <div className="w-14 h-14 rounded-2xl bg-[#0A1F3D] text-white flex items-center justify-center mb-5">
                <MessageSquare className="w-7 h-7" />
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D] mb-2">
                اسأل البوت
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                اختر الدرس الذي تريد السؤال عنه وافتح شات مباشر مع البوت حوله فقط.
              </p>
            </div>
            <div className="flex items-center justify-between text-sm font-bold text-[#0A1F3D] pt-4 border-t border-slate-100">
              <span>اختر الدرس للمحادثة</span>
              <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMainOption('quiz')}
            className="group bg-white rounded-2xl border-2 border-slate-200 hover:border-[#0A1F3D] shadow-sm hover:shadow-md p-7 text-right transition-all cursor-pointer flex flex-col justify-between gap-6 min-h-[210px]"
          >
            <div>
              <div className="w-14 h-14 rounded-2xl bg-[#0A1F3D] text-white flex items-center justify-center mb-5">
                <ClipboardCheck className="w-7 h-7" />
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D] mb-2">
                اختبرني
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                اختر الدرس وابدأ اختباراً تفاعلياً من 5 أسئلة اختيار من متعدد في هذا الدرس فقط.
              </p>
            </div>
            <div className="flex items-center justify-between text-sm font-bold text-[#0A1F3D] pt-4 border-t border-slate-100">
              <span>اختر الدرس للاختبار</span>
              <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            </div>
          </button>
        </section>
      )}

      {/* LESSON PICKER SCREEN: Shown BEFORE starting Explain, Chat, or Quiz */}
      {activeMode === 'pick_lesson' && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-xl font-extrabold text-[#0A1F3D]">اختر الدرس</h2>
              <p className="text-sm text-slate-600 mt-1">
                حدد الدرس المطلوب من قسم {deptInfo.name} للمتابعة إلى: {actionLabel(pendingAction)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveMode('menu');
                setPendingAction(null);
              }}
              className="self-start sm:self-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>ارجع للخيارات</span>
            </button>
          </div>

          {loadingDeptLessons ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-[#0A1F3D]" />
              <span className="text-sm font-semibold">جاري تحميل قائمة الدروس...</span>
            </div>
          ) : departmentLessons.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm font-semibold">
              لا توجد دروس بعد
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {departmentLessons.map((item, idx) => (
                <div
                  key={item.id}
                  className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#0A1F3D] text-white font-extrabold text-sm flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base sm:text-lg font-extrabold text-[#0A1F3D] truncate">
                        {item.title}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-600 mt-0.5 inline-flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-[#0A1F3D]" />
                        <span>المدرس: {item.teacherName}</span>
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleChooseLessonFromPicker(item)}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-colors cursor-pointer"
                  >
                    <span>اختر هذا الدرس</span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* MODE 1: SIMPLE LESSON EXPLANATION (مقدمة، شرح النقاط، مثال، خلاصة) */}
      {activeMode === 'explain' && (
        <section className="space-y-6">
          {loadingExplain ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-sm">
              <Loader2 className="w-9 h-9 animate-spin text-[#0A1F3D] mx-auto mb-4" />
              <h2 className="text-lg font-extrabold text-[#0A1F3D]">
                مدرس GTI الذكي يجهز لك شرح درس "{selectedLesson.title}" الآن...
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                نرتب لك الشرح ببساطة: مقدمة، شرح النقاط، مثال، وخلاصة
              </p>
            </div>
          ) : explainError ? (
            <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
              <p className="text-red-700 font-bold">{explainError}</p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => loadExplanationForLesson(selectedLesson, true)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A1F3D] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>إعادة المحاولة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('pick_lesson')}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>غير الدرس</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('menu');
                    setPendingAction(null);
                  }}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>ارجع للخيارات</span>
                </button>
              </div>
            </div>
          ) : explanation ? (
            <>
              {/* 1. مقدمة */}
              <div className="bg-[#0A1F3D] text-white rounded-2xl p-6 sm:p-7 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                  <span className="text-xs font-extrabold text-blue-200 inline-flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4" />
                    <span>مقدمة الدرس: {selectedLesson.title}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => loadExplanationForLesson(selectedLesson, true)}
                    className="self-start sm:self-auto min-h-[36px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تحديث الشرح</span>
                  </button>
                </div>
                <p className="text-base sm:text-lg leading-relaxed font-medium text-slate-100 whitespace-pre-line">
                  {explanation.introduction}
                </p>
              </div>

              {/* 2. شرح النقاط */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7 space-y-5">
                <h2 className="text-xl font-extrabold text-[#0A1F3D] pb-3 border-b border-slate-100">
                  شرح النقاط
                </h2>
                <div className="space-y-4">
                  {explanation.points.map((point, idx) => (
                    <article
                      key={idx}
                      className="p-5 rounded-xl bg-slate-50 border border-slate-200"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <h3 className="text-base sm:text-lg font-extrabold text-[#0A1F3D]">
                          <span className="tabular-nums text-blue-700 ml-2">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          {point.title}
                        </h3>
                        {point.pageRef && (
                          <span className="text-xs font-bold text-slate-500">
                            {point.pageRef}
                          </span>
                        )}
                      </div>
                      <p className="text-sm sm:text-base text-slate-800 leading-relaxed whitespace-pre-line">
                        {point.explanation}
                      </p>
                      {point.codeExample && point.codeExample.trim().length > 0 && (
                        <div className="mt-4 rounded-xl bg-[#061326] text-slate-100 p-4 overflow-x-auto">
                          <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-2">
                            <Code2 className="w-4 h-4" />
                            <span>تطبيق عملي</span>
                          </div>
                          <pre dir="ltr" className="text-xs sm:text-sm font-mono leading-relaxed text-left">
                            <code>{point.codeExample}</code>
                          </pre>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>

              {/* 3. مثال */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7">
                <h2 className="text-xl font-extrabold text-[#0A1F3D] mb-3 inline-flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-blue-700" />
                  <span>مثال</span>
                </h2>
                <p className="text-base text-slate-800 leading-relaxed whitespace-pre-line">
                  {explanation.example.text}
                </p>
                {explanation.example.codeExample &&
                  explanation.example.codeExample.trim().length > 0 && (
                    <div className="mt-4 rounded-xl bg-[#061326] text-slate-100 p-4 overflow-x-auto">
                      <pre dir="ltr" className="text-xs sm:text-sm font-mono leading-relaxed text-left">
                        <code>{explanation.example.codeExample}</code>
                      </pre>
                    </div>
                  )}
              </div>

              {/* 4. خلاصة + أزرار التنقل */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7">
                <h2 className="text-xl font-extrabold text-[#0A1F3D] mb-3">خلاصة</h2>
                <p className="text-base text-slate-800 leading-relaxed whitespace-pre-line mb-6">
                  {explanation.summary}
                </p>

                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveMode('pick_lesson')}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>غير الدرس</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMode('menu');
                      setPendingAction(null);
                    }}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>ارجع للخيارات</span>
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </section>
      )}

      {/* MODE 2: WHATSAPP-STYLE CHAT STRICTLY ABOUT SELECTED LESSON */}
      {activeMode === 'chat' && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[640px] max-h-[75vh]">
          {/* Chat Top Bar */}
          <div className="bg-[#0A1F3D] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base truncate">
                أنت تسأل عن درس: {selectedLesson.title}
              </h2>
              <p className="text-xs text-slate-300 truncate">
                {deptInfo.botTitle} · الإجابات من هذا الدرس فقط
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveMode('pick_lesson')}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>غير الدرس</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveMode('menu');
                  setPendingAction(null);
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>ارجع للخيارات</span>
              </button>
            </div>
          </div>

          {/* Chat Messages Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 whatsapp-chat-bg">
            {messages.map((msg) => {
              const isStudent = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex w-full ${isStudent ? 'justify-start' : 'justify-end'}`}
                >
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] px-4 py-3 shadow-sm ${
                      isStudent
                        ? 'bg-[#0A1F3D] text-white rounded-2xl rounded-tr-xs'
                        : 'bg-white text-slate-900 border border-slate-200 rounded-2xl rounded-tl-xs'
                    }`}
                  >
                    <div
                      className={`text-[11px] font-bold mb-1 ${
                        isStudent ? 'text-blue-200' : 'text-[#0A1F3D]'
                      }`}
                    >
                      {isStudent ? studentName : 'مدرس GTI الذكي'}
                    </div>
                    <p className="text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap">
                      {msg.text}
                    </p>
                    <div
                      className={`text-[10px] mt-1.5 text-left tabular-nums ${
                        isStudent ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {msg.timestamp}
                    </div>
                  </div>
                </div>
              );
            })}

            {sendingChat && (
              <div className="flex w-full justify-end">
                <div className="bg-white text-slate-700 border border-slate-200 rounded-2xl rounded-tl-xs px-4 py-3 shadow-sm inline-flex items-center gap-2 text-sm">
                  <Loader2 className="w-4 h-4 animate-spin text-[#0A1F3D]" />
                  <span>مدرس GTI يراجع هذا الدرس ويكتب الرد...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendChatMessage();
            }}
            className="p-3 sm:p-4 bg-white border-t border-slate-200 flex items-center gap-2.5 shrink-0"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`اكتب سؤالك حول درس "${selectedLesson.title}"...`}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#0A1F3D] text-sm sm:text-base"
            />
            <button
              type="submit"
              disabled={sendingChat || !chatInput.trim()}
              className="min-h-[48px] min-w-[48px] px-5 py-2.5 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] disabled:opacity-50 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0"
              aria-label="إرسال"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">إرسال</span>
            </button>
          </form>
        </section>
      )}

      {/* MODE 3: 5-QUESTION MCQ QUIZ (ONE QUESTION AT A TIME) */}
      {activeMode === 'quiz' && (
        <section className="max-w-3xl mx-auto space-y-6">
          {loadingQuiz ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-sm">
              <Loader2 className="w-9 h-9 animate-spin text-[#0A1F3D] mx-auto mb-4" />
              <h2 className="text-lg font-extrabold text-[#0A1F3D]">
                جاري إعداد 5 أسئلة اختيار من متعدد...
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                الأسئلة مأخوذة حصرياً من درس: {selectedLesson.title}
              </p>
            </div>
          ) : quizError ? (
            <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
              <p className="text-red-700 font-bold">{quizError}</p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => startQuizForLesson(selectedLesson)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A1F3D] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>إعادة المحاولة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('pick_lesson')}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>غير الدرس</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('menu');
                    setPendingAction(null);
                  }}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>ارجع للخيارات</span>
                </button>
              </div>
            </div>
          ) : quizFinished ? (
            /* Final Result Card */
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 sm:p-10 text-center space-y-6">
              <div className="w-16 h-16 rounded-2xl bg-[#0A1F3D] text-white flex items-center justify-center mx-auto">
                <ClipboardCheck className="w-8 h-8" />
              </div>

              <div>
                <p className="text-sm font-bold text-slate-500 mb-2">
                  نتيجة اختبار درس: {selectedLesson.title}
                </p>
                <h2 className="text-3xl sm:text-4xl font-extrabold text-[#0A1F3D] tabular-nums">
                  جبت {totalScore} من {questions.length}
                </h2>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => startQuizForLesson(selectedLesson)}
                  className="min-h-[48px] px-6 py-3 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>اعادة الاختبار</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('pick_lesson')}
                  className="min-h-[48px] px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>غير الدرس</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('menu');
                    setPendingAction(null);
                  }}
                  className="min-h-[48px] px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>ارجع للخيارات</span>
                </button>
              </div>
            </div>
          ) : currentQuestion ? (
            /* Single Question View (One Question At A Time) */
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7 space-y-6">
              {/* Progress Header */}
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <span className="text-sm font-extrabold text-[#0A1F3D] tabular-nums">
                  السؤال {currentIdx + 1} من {questions.length}
                </span>
                <div className="flex-1 max-w-[200px] h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0A1F3D] transition-all duration-300"
                    style={{
                      width: `${((currentIdx + 1) / questions.length) * 100}%`,
                    }}
                  />
                </div>
              </div>

              {/* Question Text */}
              <h2 className="text-lg sm:text-xl font-extrabold text-[#0A1F3D] leading-relaxed">
                {currentQuestion.question}
              </h2>

              {/* 4 Options */}
              <div className="grid grid-cols-1 gap-3">
                {currentQuestion.options.map((option, optIdx) => {
                  const isSelected = currentSelectedOption === option;
                  const isRightOption = option === currentQuestion.correctAnswer;

                  let optionStyle =
                    'bg-slate-50 text-slate-800 border-slate-200 hover:bg-white hover:border-[#0A1F3D]';
                  if (hasAnsweredCurrent) {
                    if (isRightOption) {
                      optionStyle = 'bg-emerald-50 text-emerald-950 border-emerald-500';
                    } else if (isSelected && !isRightOption) {
                      optionStyle = 'bg-red-50 text-red-950 border-red-500';
                    } else {
                      optionStyle = 'bg-slate-50 text-slate-500 border-slate-200 opacity-75';
                    }
                  }

                  return (
                    <button
                      key={optIdx}
                      type="button"
                      disabled={hasAnsweredCurrent}
                      onClick={() => handleSelectOption(option)}
                      className={`min-h-[54px] px-4 py-3.5 rounded-xl border-2 text-right font-bold text-sm sm:text-base transition-all flex items-center justify-between gap-3 ${
                        hasAnsweredCurrent ? 'cursor-default' : 'cursor-pointer'
                      } ${optionStyle}`}
                    >
                      <span>{option}</span>
                      {hasAnsweredCurrent && isRightOption && (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      )}
                      {hasAnsweredCurrent && isSelected && !isRightOption && (
                        <XCircle className="w-5 h-5 text-red-600 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Instant Feedback After Answering: صح ✅ or خطأ ❌ + الشرح الصحيح */}
              {hasAnsweredCurrent && (
                <div
                  className={`p-5 rounded-xl border space-y-2 ${
                    isCurrentCorrect
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-red-50 border-red-200 text-red-950'
                  }`}
                >
                  <p className="text-base font-extrabold">
                    {isCurrentCorrect ? 'صح ✅' : 'خطأ ❌'}
                  </p>
                  {!isCurrentCorrect && (
                    <p className="text-sm font-bold">
                      الإجابة الصحيحة: {currentQuestion.correctAnswer}
                    </p>
                  )}
                  <p className="text-sm leading-relaxed">
                    <span className="font-bold">الشرح الصحيح: </span>
                    {currentQuestion.explanation}
                  </p>
                  {currentQuestion.pageRef && (
                    <p className="text-xs font-semibold opacity-80">
                      المرجع في الدرس: {currentQuestion.pageRef}
                    </p>
                  )}
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveMode('pick_lesson')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>غير الدرس</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMode('menu');
                      setPendingAction(null);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>ارجع للخيارات</span>
                  </button>
                </div>

                {hasAnsweredCurrent && (
                  <button
                    type="button"
                    onClick={handleNextQuestion}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>
                      {currentIdx + 1 < questions.length
                        ? 'السؤال التالي'
                        : 'عرض النتيجة'}
                    </span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </section>
      )}

      {/* Download-only Department Files Modal */}
      {showFilesModal && (
        <LessonFilesModal
          departmentLessons={departmentLessons}
          departmentName={deptInfo.name}
          onClose={() => setShowFilesModal(false)}
        />
      )}
    </div>
  );
};
