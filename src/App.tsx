import { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GtiLogo } from './components/GtiLogo.tsx';
import { HomePage } from './components/HomePage.tsx';
import { TeacherAuth } from './components/TeacherAuth.tsx';
import { TeacherDashboard } from './components/TeacherDashboard.tsx';
import { StudentDashboard } from './components/StudentDashboard.tsx';
import { LessonRoom } from './components/LessonRoom.tsx';
import type { DepartmentId, LessonSummary, TeacherProfile } from './types.ts';

type AppPage = 'home' | 'teacher' | 'student' | 'lesson';

export default function App() {
  const [page, setPage] = useState<AppPage>('home');
  const [selectedDept, setSelectedDept] = useState<DepartmentId | undefined>(undefined);
  const [activeLesson, setActiveLesson] = useState<LessonSummary | null>(null);
  const [activeStudentName, setActiveStudentName] = useState<string>('');
  const [teacherSession, setTeacherSession] = useState<{
    teacher: TeacherProfile;
    token: string;
  } | null>(null);

  const handleGoHome = () => {
    setPage('home');
    setActiveLesson(null);
  };

  const handleGoTeacher = () => {
    setPage('teacher');
    setActiveLesson(null);
  };

  const handleGoStudent = (dept?: DepartmentId) => {
    if (dept) setSelectedDept(dept);
    setPage('student');
    setActiveLesson(null);
  };

  const handleOpenLesson = (lesson: LessonSummary, studentName: string) => {
    setActiveLesson(lesson);
    setActiveStudentName(studentName);
    setPage('lesson');
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        {/* Top Bar: Clean 3-zone institutional contract */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-slate-200">
          <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
            {/* Zone 1: Brand Title */}
            <button
              type="button"
              onClick={handleGoHome}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GtiLogo size="sm" variant="dark" />
              <span className="text-base sm:text-lg font-extrabold text-[#0A1F3D] tracking-tight">
                GTI Smart Tutor
              </span>
            </button>

            {/* Zone 2: Concise single-line nav links */}
            <nav className="hidden md:flex items-center gap-6 text-sm font-bold text-slate-600">
              <button
                type="button"
                onClick={handleGoHome}
                className={`hover:text-[#0A1F3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  page === 'home' ? 'text-[#0A1F3D] underline underline-offset-8 decoration-2' : ''
                }`}
              >
                الرئيسية
              </button>
              <button
                type="button"
                onClick={handleGoTeacher}
                className={`hover:text-[#0A1F3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  page === 'teacher' ? 'text-[#0A1F3D] underline underline-offset-8 decoration-2' : ''
                }`}
              >
                بوابة المدرس
              </button>
              <button
                type="button"
                onClick={() => handleGoStudent()}
                className={`hover:text-[#0A1F3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  page === 'student' || page === 'lesson'
                    ? 'text-[#0A1F3D] underline underline-offset-8 decoration-2'
                    : ''
                }`}
              >
                بوابة الطالب
              </button>
            </nav>

            {/* Zone 3: Primary Action */}
            <div className="flex items-center shrink-0">
              {page === 'teacher' ? (
                <button
                  type="button"
                  onClick={() => handleGoStudent()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  بوابة الطالب
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleGoTeacher}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  بوابة المدرس
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1">
          {page === 'home' && (
            <HomePage onGoTeacher={handleGoTeacher} onGoStudent={handleGoStudent} />
          )}
          {page === 'teacher' &&
            (teacherSession ? (
              <TeacherDashboard
                teacher={teacherSession.teacher}
                teacherToken={teacherSession.token}
                onLogout={() => setTeacherSession(null)}
                onBackHome={handleGoHome}
              />
            ) : (
              <TeacherAuth
                onAuthSuccess={(teacher, token) => setTeacherSession({ teacher, token })}
                onBackHome={handleGoHome}
              />
            ))}
          {page === 'student' && (
            <StudentDashboard
              initialDepartment={selectedDept}
              onBackHome={handleGoHome}
              onOpenLesson={handleOpenLesson}
            />
          )}
          {page === 'lesson' && activeLesson && (
            <LessonRoom
              lesson={activeLesson}
              studentName={activeStudentName}
              onBackToLessons={() => setPage('student')}
            />
          )}
        </main>

        {/* Clean Institutional Footer */}
        <footer className="bg-white border-t border-slate-200 py-6 mt-12">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <p className="font-semibold text-[#0A1F3D]">
              GTI Smart Tutor · معهد GTI للتدريب والتأهيل - صنعاء
            </p>
            <p>جرافيكس · برمجة · شبكات · أنظمة وذكاء اصطناعي</p>
          </div>
        </footer>
      </div>
    </ErrorBoundary>
  );
}
