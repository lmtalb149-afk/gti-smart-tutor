import React from 'react';
import { GraduationCap, Upload, ArrowLeft, BookOpen, MessageSquare, ClipboardCheck } from 'lucide-react';
import { DEPARTMENTS, type DepartmentId } from '../types.ts';
import { GtiLogo } from './GtiLogo.tsx';

interface HomePageProps {
  onGoTeacher: () => void;
  onGoStudent: (dept?: DepartmentId) => void;
}

export const HomePage: React.FC<HomePageProps> = ({ onGoTeacher, onGoStudent }) => {
  return (
    <div className="min-h-[calc(100vh-4rem)] flex flex-col">
      {/* Hero Section */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            {/* Right Column (Primary Content in RTL) */}
            <div className="lg:col-span-7 flex flex-col justify-center">
              <div className="flex items-center gap-3.5 mb-6">
                <GtiLogo size="lg" variant="dark" />
                <div>
                  <p className="text-sm font-bold text-[#0A1F3D]">معهد GTI للتدريب والتأهيل</p>
                  <p className="text-xs text-slate-500">صنعاء · منصة التعليم التفاعلي الذكي</p>
                </div>
              </div>

              <h1
                className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-[#0A1F3D] leading-[1.25] tracking-tight mb-5"
                style={{ textWrap: 'balance' }}
              >
                مدرس GTI الذكي - اسأل، افهم، اختبر
              </h1>

              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl mb-8">
                المدرس يرفع الدرس، والبوت يشرحه للطلاب ويختبرهم فيه
              </p>

              {/* Two Big Clear Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mb-10">
                <button
                  type="button"
                  onClick={onGoTeacher}
                  className="min-h-[60px] px-6 py-4 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] active:scale-[0.99] text-white font-bold text-lg flex items-center justify-center gap-3 shadow-sm transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A1F3D]"
                >
                  <Upload className="w-6 h-6 shrink-0" />
                  <span className="whitespace-nowrap">انا مدرس</span>
                </button>

                <button
                  type="button"
                  onClick={() => onGoStudent()}
                  className="min-h-[60px] px-6 py-4 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.99] text-[#0A1F3D] border-2 border-[#0A1F3D] font-bold text-lg flex items-center justify-center gap-3 shadow-sm transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A1F3D]"
                >
                  <GraduationCap className="w-6 h-6 shrink-0" />
                  <span className="whitespace-nowrap">انا طالب</span>
                </button>
              </div>

              {/* Clean 3-step summary row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-slate-200">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0A1F3D] flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-[#0A1F3D]">شرح مبسط</h2>
                    <p className="text-xs text-slate-600 mt-0.5">خطوة بخطوة وبأمثلة يمنية</p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0A1F3D] flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-[#0A1F3D]">اسأل البوت</h2>
                    <p className="text-xs text-slate-600 mt-0.5">شات مباشر من الدرس فقط</p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0A1F3D] flex items-center justify-center shrink-0">
                    <ClipboardCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-[#0A1F3D]">اختبار فوري</h2>
                    <p className="text-xs text-slate-600 mt-0.5">10 أسئلة وتصحيح مع الدرجة</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Left Column (Campus Visual) */}
            <div className="lg:col-span-5 flex">
              <div className="relative w-full min-h-[260px] lg:min-h-full rounded-2xl overflow-hidden bg-[#0A1F3D] border border-slate-200 shadow-sm">
                <img
                  src="/src/assets/images/gti_hero_campus_1796082029671.jpg"
                  alt="قاعة التدريب في معهد GTI للتدريب والتأهيل بصنعاء"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#061326]/85 via-[#061326]/20 to-transparent flex flex-col justify-end p-6">
                  <p className="text-white font-bold text-lg">معهد GTI للتدريب والتأهيل</p>
                  <p className="text-slate-200 text-sm mt-1">
                    4 تخصصات تقنية متكاملة مع مساعد تعليمي ذكي لكل قسم
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4 Departments Showcase */}
      <section className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="text-2xl font-extrabold text-[#0A1F3D]">الأقسام التدريبية في المعهد</h2>
            <p className="text-sm text-slate-600 mt-1">
              اختر قسمك للدخول مباشرة إلى الدروس والاختبارات الخاصة بتخصصك
            </p>
          </div>
          <button
            type="button"
            onClick={() => onGoStudent()}
            className="text-sm font-bold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>تصفح جميع الأقسام</span>
            <ArrowLeft className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {DEPARTMENTS.map((dept) => (
            <button
              key={dept.id}
              type="button"
              onClick={() => onGoStudent(dept.id)}
              className="group text-right bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:border-[#0A1F3D] hover:shadow-md transition-all flex flex-col cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A1F3D]"
            >
              <div className="aspect-[4/3] w-full bg-[#0A1F3D] overflow-hidden">
                <img
                  src={dept.imageUrl}
                  alt={dept.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                />
              </div>
              <div className="p-5 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="text-lg font-extrabold text-[#0A1F3D] mb-1.5">{dept.name}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed mb-3">{dept.shortDesc}</p>
                </div>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="truncate">{dept.topics}</span>
                  <ArrowLeft className="w-4 h-4 text-[#0A1F3D] shrink-0 group-hover:-translate-x-1 transition-transform" />
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
