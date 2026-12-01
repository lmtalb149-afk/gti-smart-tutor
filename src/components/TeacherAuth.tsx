import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { DEPARTMENTS, type DepartmentId, type TeacherProfile } from '../types.ts';
import {
  containsArabicCharacters,
  getTeachersCount,
  isValidEnglishTeacherName,
  loginTeacherAccount,
  registerTeacherAccount,
} from '../services/firebaseLessons.ts';

interface TeacherAuthProps {
  onAuthSuccess: (teacher: TeacherProfile, token: string) => void;
  onBackHome: () => void;
}

export const TeacherAuth: React.FC<TeacherAuthProps> = ({
  onAuthSuccess,
  onBackHome,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [checkingExisting, setCheckingExisting] = useState(true);

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState<DepartmentId>('programming');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getTeachersCount()
      .then((count) => {
        if (!active) return;
        // First time ever (no teachers in DB): open registration automatically
        setMode(count === 0 ? 'register' : 'login');
      })
      .catch(() => {
        if (active) setMode('login');
      })
      .finally(() => {
        if (active) setCheckingExisting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setErrorMsg(null);
    setPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!name.trim()) {
      setErrorMsg('يرجى كتابة اسم المدرس بالإنجليزية (مثال: Amani).');
      return;
    }
    if (containsArabicCharacters(name) || !isValidEnglishTeacherName(name)) {
      setErrorMsg('لا يُسمح بالأسماء العربية، يرجى كتابة اسم المدرس بالإنجليزية فقط (مثال: Amani).');
      return;
    }
    if (!password) {
      setErrorMsg('يرجى كتابة كلمة المرور.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        if (password.trim().length < 4) {
          setErrorMsg('كلمة المرور يجب أن تكون 4 أحرف على الأقل.');
          setSubmitting(false);
          return;
        }
        const res = await registerTeacherAccount({
          name,
          password,
          department,
        });
        onAuthSuccess(res.teacher, res.token);
      } else {
        const res = await loginTeacherAccount({
          name,
          password,
        });
        onAuthSuccess(res.teacher, res.token);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : mode === 'login'
          ? 'الاسم أو كلمة المرور غلط'
          : 'تعذر إنشاء الحساب حالياً.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <div className="max-w-lg mx-auto">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0A1F3D] mb-4 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة للرئيسية</span>
        </button>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
          <div className="flex items-center gap-3.5 mb-6 pb-5 border-b border-slate-100">
            <div className="w-12 h-12 rounded-2xl bg-[#0A1F3D] text-white flex items-center justify-center shrink-0">
              {mode === 'register' ? (
                <UserPlus className="w-6 h-6" />
              ) : (
                <Lock className="w-6 h-6" />
              )}
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D]">
                {mode === 'register' ? 'إنشاء حساب مدرس جديد' : 'تسجيل دخول المدرس'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                {mode === 'register'
                  ? 'أنشئ حسابك وحدد تخصصك لإدارة دروسك بأمان'
                  : 'سجل دخولك للوصول إلى لوحة دروسك وتخصصك'}
              </p>
            </div>
          </div>

          {checkingExisting ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-[#0A1F3D]" />
              <span className="text-sm font-semibold">جاري تجهيز بوابة المدرس...</span>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#0A1F3D] text-white shadow-sm'
                      : 'text-slate-700 hover:text-[#0A1F3D]'
                  }`}
                >
                  <LogIn className="w-4 h-4" />
                  <span>تسجيل الدخول</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[#0A1F3D] text-white shadow-sm'
                      : 'text-slate-700 hover:text-[#0A1F3D]'
                  }`}
                >
                  <UserPlus className="w-4 h-4" />
                  <span>تسجيل مدرس جديد</span>
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-5">
              {errorMsg && (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm font-bold flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-teacher-name"
                  className="block text-sm font-bold text-[#0A1F3D] mb-2"
                >
                  اسم المدرس (بالإنجليزية فقط)
                </label>
                <input
                  id="auth-teacher-name"
                  type="text"
                  dir="ltr"
                  value={name}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (containsArabicCharacters(val)) {
                      const stripped = val.replace(/[\u0600-\u06FF]/g, '');
                      setName(stripped);
                      setErrorMsg('لا يُسمح بكتابة الاسم بالعربية، يرجى كتابة اسم المدرس بالإنجليزية فقط (مثال: Amani).');
                      return;
                    }
                    setName(val);
                    setErrorMsg(null);
                  }}
                  placeholder="مثال: Amani"
                  autoComplete="username"
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 text-left placeholder:text-slate-400 focus:outline-none focus:border-[#0A1F3D] focus:ring-2 focus:ring-[#0A1F3D]/15"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-teacher-password"
                  className="block text-sm font-bold text-[#0A1F3D] mb-2"
                >
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    id="auth-teacher-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder={
                      mode === 'register'
                        ? 'اختر كلمة مرور خاصة بك (4 أحرف فأكثر)'
                        : 'أدخل كلمة المرور'
                    }
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    className="w-full min-h-[48px] pl-12 pr-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0A1F3D] focus:ring-2 focus:ring-[#0A1F3D]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute left-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-[#0A1F3D] cursor-pointer"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <span className="block text-sm font-bold text-[#0A1F3D] mb-2">
                    اختيار التخصص
                  </span>
                  <div className="grid grid-cols-2 gap-2.5">
                    {DEPARTMENTS.map((dept) => {
                      const active = department === dept.id;
                      return (
                        <button
                          key={dept.id}
                          type="button"
                          onClick={() => {
                            setDepartment(dept.id);
                            setErrorMsg(null);
                          }}
                          className={`min-h-[48px] px-3 py-2.5 rounded-xl text-sm font-bold border transition-all cursor-pointer text-center ${
                            active
                              ? 'bg-[#0A1F3D] text-white border-[#0A1F3D] shadow-sm'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#0A1F3D]/50 hover:bg-white'
                          }`}
                        >
                          {dept.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[54px] px-6 py-3.5 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] disabled:opacity-70 text-white font-bold text-base sm:text-lg flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>
                      {mode === 'register' ? 'جاري إنشاء الحساب...' : 'جاري التحقق...'}
                    </span>
                  </>
                ) : mode === 'register' ? (
                  <>
                    <ShieldCheck className="w-5 h-5" />
                    <span>إنشاء حساب وحفظ</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-5 h-5" />
                    <span>دخول</span>
                  </>
                )}
              </button>

              <div className="pt-4 border-t border-slate-100 text-center">
                {mode === 'login' ? (
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>تسجيل مدرس جديد</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>لديك حساب من قبل؟ دخول</span>
                  </button>
                )}
              </div>
            </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
