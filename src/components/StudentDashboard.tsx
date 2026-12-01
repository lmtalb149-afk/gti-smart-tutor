import React, { useEffect, useState } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Eye,
  File,
  FileText,
  Image as ImageIcon,
  Loader2,
  UserCheck,
} from 'lucide-react';
import { DEPARTMENTS, DEPARTMENT_MAP, type DepartmentId, type LessonSummary } from '../types.ts';
import {
  calculateLessonTotalSize,
  fetchLessonsPage,
  formatFileSize,
  getDepartmentLessonsCount,
  incrementLessonViews,
  LESSONS_PAGE_SIZE,
} from '../services/firebaseLessons.ts';

interface StudentDashboardProps {
  initialDepartment?: DepartmentId;
  onBackHome: () => void;
  onOpenLesson: (lesson: LessonSummary, studentName: string) => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  initialDepartment,
  onBackHome,
  onOpenLesson,
}) => {
  const [studentName, setStudentName] = useState<string>('');
  const [selectedDept, setSelectedDept] = useState<DepartmentId>(
    initialDepartment || 'programming'
  );
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [totalDeptLessons, setTotalDeptLessons] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nameWarning, setNameWarning] = useState(false);

  useEffect(() => {
    if (initialDepartment) {
      setSelectedDept(initialDepartment);
    }
  }, [initialDepartment]);

  useEffect(() => {
    let active = true;

    const loadDepartmentLessons = async () => {
      setLoading(true);
      try {
        const [pageRes, deptCount] = await Promise.all([
          fetchLessonsPage({ department: selectedDept, pageSize: LESSONS_PAGE_SIZE }),
          getDepartmentLessonsCount(selectedDept),
        ]);
        if (active) {
          setLessons(pageRes.lessons);
          setNextCursor(pageRes.nextCursor);
          setHasMore(pageRes.hasMore);
          setTotalDeptLessons(deptCount);
        }
      } catch {
        if (active) {
          setLessons([]);
          setTotalDeptLessons(0);
          setNextCursor(null);
          setHasMore(false);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadDepartmentLessons();
    return () => {
      active = false;
    };
  }, [selectedDept]);

  const handleLoadMore = async () => {
    if (!hasMore || loadingMore || !nextCursor) return;
    setLoadingMore(true);
    try {
      const pageRes = await fetchLessonsPage({
        department: selectedDept,
        cursor: nextCursor,
        pageSize: LESSONS_PAGE_SIZE,
      });
      setLessons((prev) => {
        const existingIds = new Set(prev.map((l) => l.id));
        const uniqueNext = pageRes.lessons.filter((l) => !existingIds.has(l.id));
        return [...prev, ...uniqueNext];
      });
      setNextCursor(pageRes.nextCursor);
      setHasMore(pageRes.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleStudentNameChange = (val: string) => {
    setStudentName(val);
    setNameWarning(false);
  };

  const handleLessonClick = (lesson: LessonSummary) => {
    const cleanName = studentName.trim();
    if (!cleanName) {
      setNameWarning(true);
      document.getElementById('student-name-input')?.focus();
      return;
    }

    const updatedLesson: LessonSummary = {
      ...lesson,
      viewsCount: (lesson.viewsCount || 0) + 1,
    };

    setLessons((prev) =>
      prev.map((l) => (l.id === lesson.id ? updatedLesson : l))
    );

    incrementLessonViews(lesson.id).catch(() => undefined);
    onOpenLesson(updatedLesson, cleanName);
  };

  const formatDate = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('ar-YE', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };

  const renderFileIcon = (fileType: LessonSummary['fileType']) => {
    if (fileType === 'image') return <ImageIcon className="w-5 h-5 text-blue-700" />;
    if (fileType === 'pdf') return <FileText className="w-5 h-5 text-red-700" />;
    return <File className="w-5 h-5 text-[#0A1F3D]" />;
  };

  const activeDeptInfo = DEPARTMENT_MAP[selectedDept];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 pb-6 border-b border-slate-200">
        <div>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0A1F3D] mb-2 cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للرئيسية</span>
          </button>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F3D]">بوابة الطالب</h1>
          <p className="text-sm text-slate-600 mt-1">
            اكتب اسمك واختر قسمك لتظهر لك دروس مدرسي القسم مرتبة من الأحدث للأقدم
          </p>
        </div>
      </div>

      {/* Student Identity & Department Selection */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 mb-8 space-y-6">
        <div className="max-w-md">
          <label
            htmlFor="student-name-input"
            className="block text-sm font-bold text-[#0A1F3D] mb-2"
          >
            اسم الطالب
          </label>
          <div className="relative">
            <input
              id="student-name-input"
              type="text"
              value={studentName}
              onChange={(e) => handleStudentNameChange(e.target.value)}
              placeholder="مثال: أحمد المنصور"
              className={`w-full min-h-[50px] px-4 py-3 rounded-xl border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                nameWarning
                  ? 'border-red-500 focus:border-red-600 focus:ring-red-500/20'
                  : 'border-slate-300 focus:border-[#0A1F3D] focus:ring-[#0A1F3D]/15'
              }`}
            />
          </div>
          {nameWarning && (
            <p className="text-xs font-bold text-red-700 mt-1.5">
              يرجى كتابة اسمك أولاً قبل فتح الدرس ليتمكن البوت من مخاطبتك والترحيب بك.
            </p>
          )}
        </div>

        <div>
          <span className="block text-sm font-bold text-[#0A1F3D] mb-3">اختيار القسم</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {DEPARTMENTS.map((dept) => {
              const isSelected = selectedDept === dept.id;
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => setSelectedDept(dept.id)}
                  className={`min-h-[68px] p-4 rounded-xl border text-right transition-all cursor-pointer flex flex-col justify-center ${
                    isSelected
                      ? 'bg-[#0A1F3D] text-white border-[#0A1F3D] shadow-sm'
                      : 'bg-slate-50 text-[#0A1F3D] border-slate-200 hover:bg-white hover:border-[#0A1F3D]/60'
                  }`}
                >
                  <span className="font-extrabold text-base">{dept.name}</span>
                  <span
                    className={`text-xs mt-1 truncate ${
                      isSelected ? 'text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    {dept.botTitle}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Department Lessons List */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-xl font-extrabold text-[#0A1F3D]">
              دروس قسم {activeDeptInfo.name}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {activeDeptInfo.botTitle} · يعرض جميع دروس هذا القسم من كل المدرسين مرتبة من الأحدث للأقدم
            </p>
          </div>
          <span className="text-xs font-bold text-slate-500 tabular-nums">
            عدد الدروس المتاحة: {totalDeptLessons}
          </span>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-[#0A1F3D]" />
            <span className="text-sm font-semibold">جاري تحميل دروس قسم {activeDeptInfo.name}...</span>
          </div>
        ) : lessons.length === 0 ? (
          <div className="py-16 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4">
            <BookOpen className="w-10 h-10 text-slate-400 mx-auto mb-3" />
            <p className="text-base font-bold text-[#0A1F3D]">لا توجد دروس بعد</p>
            <p className="text-sm text-slate-500 mt-1">
              عندما يرفع أي مدرس في قسم {activeDeptInfo.name} درساً جديداً سيظهر هنا مباشرة
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {lessons.map((lesson) => (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => handleLessonClick(lesson)}
                  className="group text-right p-5 rounded-2xl border border-slate-200 bg-slate-50/40 hover:bg-white hover:border-[#0A1F3D] hover:shadow-sm transition-all flex flex-col justify-between gap-4 cursor-pointer"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0">
                      {renderFileIcon(lesson.fileType)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-lg font-extrabold text-[#0A1F3D] group-hover:text-blue-800 transition-colors">
                        {lesson.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 mt-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <UserCheck className="w-3.5 h-3.5 text-[#0A1F3D]" />
                          {lesson.teacherName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatDate(lesson.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {lesson.files && lesson.files.length > 1
                            ? `${lesson.files.length} ملفات مرفقة`
                            : lesson.fileType === 'pdf'
                            ? 'ملف PDF'
                            : lesson.fileType === 'word'
                            ? 'ملف Word'
                            : 'صورة'}
                          {calculateLessonTotalSize(lesson) > 0
                            ? ` · ${formatFileSize(calculateLessonTotalSize(lesson))}`
                            : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Eye className="w-3.5 h-3.5 text-slate-500" />
                          <span>{lesson.viewsCount || 0}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200/80 flex items-center justify-between text-sm font-bold text-[#0A1F3D]">
                    <span>افتح الدرس (شرح · اسأل البوت · اختبرني)</span>
                    <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
                  </div>
                </button>
              ))}
            </div>

            {hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="min-h-[46px] px-7 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-white hover:border-[#0A1F3D] text-[#0A1F3D] font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{loadingMore ? 'جاري التحميل...' : 'عرض المزيد'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
