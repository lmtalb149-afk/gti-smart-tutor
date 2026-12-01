import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  File as FileIcon,
  Trash2,
  Pencil,
  Check,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  FolderOpen,
  Layers,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  DEPARTMENT_MAP,
  type LessonSummary,
  type TeacherProfile,
} from '../types.ts';
import {
  calculateLessonTotalSize,
  createLessonInFirestore,
  deleteAllLessonsInBulk,
  deleteLessonInFirestore,
  deriveLessonTitleFromFileName,
  extractLessonTextFromFiles,
  extractSingleFileSectionFromCombined,
  fetchLegacyOldLessons,
  fetchTeacherOwnLessons,
  formatFileSize,
  generateValidLessonId,
  inferLessonFileType,
  isLessonOwnedByTeacher,
  sortItemsByNaturalLessonOrder,
  splitMultiFileLessonInFirestore,
  updateLessonInFirestore,
  uploadLessonFilesToStorage,
} from '../services/firebaseLessons.ts';
import { LessonFilesModal } from './LessonFilesModal.tsx';

interface TeacherDashboardProps {
  teacher: TeacherProfile | null;
  teacherToken: string | null;
  onLogout: () => void;
  onBackHome: () => void;
}

const ACCEPTED_FILE_EXTENSIONS = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp'];

function isSupportedLessonFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ACCEPTED_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const hasAllowedMime =
    file.type === 'application/pdf' ||
    file.type === 'application/msword' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp';
  return hasAllowedExt || hasAllowedMime;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  teacher,
  teacherToken,
  onLogout,
  onBackHome,
}) => {
  const [title, setTitle] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadMode, setUploadMode] = useState<'separate' | 'single'>('separate');
  const [perFileTitles, setPerFileTitles] = useState<Record<string, string>>({});
  const [isDragging, setIsDragging] = useState(false);

  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [legacyCount, setLegacyCount] = useState(0);
  const [loadingList, setLoadingList] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [splittingId, setSplittingId] = useState<string | null>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [viewingFilesLesson, setViewingFilesLesson] = useState<LessonSummary | null>(null);

  const [editingLesson, setEditingLesson] = useState<LessonSummary | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editFiles, setEditFiles] = useState<File[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);

  const getFileSelectionKey = (file: File) => `${file.name}_${file.size}_${file.lastModified}`;

  const loadTeacherLessons = async (activeTeacher: TeacherProfile) => {
    setLoadingList(true);
    try {
      const [ownLessons, legacyLessons] = await Promise.all([
        fetchTeacherOwnLessons(activeTeacher),
        fetchLegacyOldLessons(),
      ]);
      setLessons(ownLessons);
      setLegacyCount(legacyLessons.length);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'تعذر تحميل دروسك من قاعدة البيانات.'
      );
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (!teacher || !teacherToken) {
      onLogout();
      return;
    }
    loadTeacherLessons(teacher);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacher?.id, teacherToken]);

  if (!teacher || !teacherToken) {
    return null;
  }

  const teacherDeptInfo = DEPARTMENT_MAP[teacher.department];

  const handleFilesSelect = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    const incoming = Array.from(fileList);
    const validFiles: File[] = [];
    const invalidNames: string[] = [];

    for (const file of incoming) {
      if (isSupportedLessonFile(file)) {
        validFiles.push(file);
      } else {
        invalidNames.push(file.name);
      }
    }

    if (invalidNames.length > 0) {
      setErrorMsg(
        `بعض الملفات غير مدعومة (${invalidNames.join('، ')}). الصيغ المقبولة: PDF و Word و PNG و JPG و WEBP.`
      );
    }

    if (validFiles.length > 0) {
      const nextFilesCount = selectedFiles.length + validFiles.length;
      if (nextFilesCount === 1 && !title.trim()) {
        setTitle(deriveLessonTitleFromFileName(validFiles[0].name));
      }
      setSelectedFiles((prev) => {
        const existingKeys = new Set(prev.map(getFileSelectionKey));
        const uniqueNew = validFiles.filter((f) => !existingKeys.has(getFileSelectionKey(f)));
        return sortItemsByNaturalLessonOrder([...prev, ...uniqueNew]);
      });
      setPerFileTitles((prev) => {
        const next = { ...prev };
        for (const f of validFiles) {
          const key = getFileSelectionKey(f);
          if (!next[key]) {
            next[key] = deriveLessonTitleFromFileName(f.name);
          }
        }
        return next;
      });
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveSelectedFile = (indexToRemove: number) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const formatPublishedLessonsSuccess = (count: number) => {
    if (count === 1) return 'تم نشر الدرس وحفظه بنجاح';
    if (count === 2) return 'تم رفع درسين بنجاح (يمكنك تعديل أي عنوان من قائمة الدروس أدناه)';
    if (count >= 3 && count <= 10) {
      return `تم رفع ${count} دروس بنجاح (يمكنك تعديل أي عنوان من قائمة الدروس أدناه)`;
    }
    return `تم رفع ${count} درساً بنجاح (يمكنك تعديل أي عنوان من قائمة الدروس أدناه)`;
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const isMultiSeparate = selectedFiles.length > 1 && uploadMode === 'separate';

    if (selectedFiles.length === 0) {
      setErrorMsg('يرجى رفع ملف واحد على الأقل للدرس (PDF أو Word أو صورة).');
      return;
    }
    if (!isMultiSeparate && !title.trim()) {
      setErrorMsg('يرجى كتابة عنوان الدرس قبل النشر.');
      return;
    }

    setSubmitting(true);
    setUploadProgress(2);

    const filesToSave = [...selectedFiles];
    const cleanTeacher = teacher.name.trim();
    const cleanTitle = title.trim();
    const selectedDept = teacher.department;
    const batchUploadId = generateValidLessonId();

    try {
      // 1. Upload files with authenticated teacher token + extract text once
      const [{ uploadedFiles, totalSize }, extractionRes] = await Promise.all([
        uploadLessonFilesToStorage(
          filesToSave,
          batchUploadId,
          (percent) => setUploadProgress(percent),
          teacherToken
        ),
        extractLessonTextFromFiles(filesToSave, teacherToken),
      ]);

      setUploadProgress(94);

      if (isMultiSeparate) {
        const baseMs = Date.now();
        for (let i = 0; i < filesToSave.length; i += 1) {
          const originalFile = filesToSave[i];
          const uploadedInfo = uploadedFiles[i];
          const lessonId = generateValidLessonId();
          const key = getFileSelectionKey(originalFile);
          const customOrDerivedTitle = (
            perFileTitles[key] || deriveLessonTitleFromFileName(originalFile.name)
          ).trim();
          const perFileExtracted = extractSingleFileSectionFromCombined(
            extractionRes.extractedContent,
            originalFile.name,
            i
          );
          const orderedCreatedAt = new Date(
            baseMs + (filesToSave.length - i) * 1000
          ).toISOString();

          await createLessonInFirestore({
            id: lessonId,
            teacherId: teacher.id,
            teacherName: cleanTeacher,
            department: selectedDept,
            title: customOrDerivedTitle || deriveLessonTitleFromFileName(originalFile.name),
            files: [{ ...uploadedInfo, id: `${lessonId}_f_0` }],
            totalSize: originalFile.size,
            extractedContent: perFileExtracted,
            createdAt: orderedCreatedAt,
          });
        }
      } else {
        await createLessonInFirestore({
          id: batchUploadId,
          teacherId: teacher.id,
          teacherName: cleanTeacher,
          department: selectedDept,
          title: cleanTitle,
          files: uploadedFiles,
          totalSize,
          extractedContent: extractionRes.extractedContent,
        });
      }

      setUploadProgress(100);

      await loadTeacherLessons(teacher);

      setSuccessMsg(
        formatPublishedLessonsSuccess(isMultiSeparate ? filesToSave.length : 1)
      );
      setTitle('');
      setSelectedFiles([]);
      setPerFileTitles({});
      setUploadMode('separate');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ الدرس في قاعدة البيانات.'
      );
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  };

  const handleSplitExistingLesson = async (lesson: LessonSummary) => {
    if (!isLessonOwnedByTeacher(lesson, teacher)) {
      setErrorMsg('لا يمكنك تعديل أو تقسيم درس يخص مدرساً آخر.');
      return;
    }
    if (!lesson.files || lesson.files.length <= 1) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSplittingId(lesson.id);
    try {
      const created = await splitMultiFileLessonInFirestore(lesson, teacher.id);
      await loadTeacherLessons(teacher);
      setSuccessMsg(
        `تم فصل "${lesson.title}" إلى ${created.length} دروس مستقلة بنجاح مع الحفاظ على جميع الملفات دون حذف.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'حدث خطأ أثناء فصل الدرس إلى دروس مستقلة.'
      );
    } finally {
      setSplittingId(null);
    }
  };

  const handleDelete = async (lesson: LessonSummary) => {
    if (!isLessonOwnedByTeacher(lesson, teacher)) {
      setErrorMsg('لا يمكنك حذف درس يخص مدرساً آخر.');
      return;
    }
    setDeletingId(lesson.id);
    try {
      await deleteLessonInFirestore(lesson, teacherToken);
      setConfirmDeleteId(null);
      await loadTeacherLessons(teacher);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الدرس.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmBulkDelete = async () => {
    setBulkDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const deletedCount = await deleteAllLessonsInBulk({
        teacher,
        teacherToken,
      });
      setShowBulkDeleteConfirm(false);
      await loadTeacherLessons(teacher);
      setSuccessMsg(
        deletedCount > 0
          ? `تم حذف ${deletedCount} من الدروس وملفاتها نهائياً بنجاح.`
          : 'لا توجد دروس قديمة للحذف، الصفحة جاهزة للرفع الجديد.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الدروس القديمة.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const openEditModal = (lesson: LessonSummary) => {
    if (!isLessonOwnedByTeacher(lesson, teacher)) {
      setErrorMsg('لا يمكنك تعديل درس يخص مدرساً آخر.');
      return;
    }
    setEditingLesson(lesson);
    setEditTitle(lesson.title);
    setEditFiles([]);
    setErrorMsg(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLesson || !isLessonOwnedByTeacher(editingLesson, teacher)) return;
    if (!editTitle.trim()) return;

    setSavingEdit(true);
    try {
      let newFiles = undefined;
      let newTotalSize = undefined;
      let newExtractedContent = undefined;

      if (editFiles.length > 0) {
        const [{ uploadedFiles, totalSize }, extractionRes] = await Promise.all([
          uploadLessonFilesToStorage(editFiles, editingLesson.id, () => undefined, teacherToken),
          extractLessonTextFromFiles(editFiles, teacherToken),
        ]);
        newFiles = uploadedFiles;
        newTotalSize = totalSize;
        newExtractedContent = extractionRes.extractedContent;
      }

      const updatedRecord = await updateLessonInFirestore(
        editingLesson,
        {
          title: editTitle.trim(),
          teacherName: teacher.name,
          department: teacher.department,
          newFiles,
          newTotalSize,
          newExtractedContent,
        },
        teacherToken
      );

      await loadTeacherLessons(teacher);
      setEditingLesson(null);
      setSuccessMsg(`تم تحديث درس "${updatedRecord.title}" وحفظه بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء التعديل.');
    } finally {
      setSavingEdit(false);
    }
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
    return <FileIcon className="w-5 h-5 text-[#0A1F3D]" />;
  };

  const ownTotalBytes = lessons.reduce((acc, l) => acc + calculateLessonTotalSize(l), 0);
  const displayTotalMB = (ownTotalBytes / (1024 * 1024)).toFixed(2);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Protected Teacher Top Bar */}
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
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#0A1F3D]">
            أهلاً {teacher.name} - تخصص: {teacherDeptInfo.name}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            لوحتك الخاصة لرفع وإدارة دروسك في تخصص {teacherDeptInfo.name}
          </p>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="self-start sm:self-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span>خروج</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Upload Form Card */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7">
          <h2 className="text-xl font-extrabold text-[#0A1F3D] mb-5">نشر درس جديد</h2>

          {errorMsg && (
            <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handlePublish} className="space-y-5">
            {/* Authenticated Teacher Identity Badge (Auto-applied) */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0A1F3D] text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-[#0A1F3D] truncate">
                  المدرس:{' '}
                  <span dir="ltr" className="inline-block font-extrabold">
                    {teacher.name}
                  </span>
                </p>
                <p className="text-xs font-semibold text-slate-600 mt-0.5">
                  التخصص المعتمد: {teacherDeptInfo.name} · يظهر اسم حسابك تلقائياً
                </p>
              </div>
            </div>

            {(selectedFiles.length <= 1 || uploadMode === 'single') && (
              <div>
                <label htmlFor="lesson-title" className="block text-sm font-bold text-[#0A1F3D] mb-2">
                  عنوان الدرس
                </label>
                <input
                  id="lesson-title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="مثال: أساسيات تصميم الشعارات في إليستريتور"
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0A1F3D] focus:ring-2 focus:ring-[#0A1F3D]/15"
                />
              </div>
            )}

            <div>
              <span className="block text-sm font-bold text-[#0A1F3D] mb-2">ملفات الدرس</span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,image/*"
                onChange={(e) => handleFilesSelect(e.target.files)}
                className="hidden"
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFilesSelect(e.dataTransfer.files);
                }}
                className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                  isDragging
                    ? 'border-[#0A1F3D] bg-blue-50/50'
                    : 'border-slate-300 bg-slate-50 hover:border-[#0A1F3D]/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[56px] px-5 py-3.5 rounded-xl bg-white border border-slate-300 hover:border-[#0A1F3D] text-[#0A1F3D] font-bold text-base inline-flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer"
                >
                  <Upload className="w-5 h-5 shrink-0" />
                  <span>ارفع ملف الدرس</span>
                </button>
                <p className="text-xs text-slate-500 mt-3">
                  يمكنك اختيار أكثر من ملف معاً · يقبل PDF و Word و PNG و JPG و WEBP
                </p>

                {/* Multi-file upload mode options when > 1 file is selected */}
                {selectedFiles.length > 1 && (
                  <div className="mt-4 p-4 rounded-xl bg-white border border-slate-200 text-right space-y-2.5">
                    <p className="text-xs sm:text-sm font-extrabold text-[#0A1F3D]">
                      اختر طريقة نشر الملفات ({selectedFiles.length} ملفات):
                    </p>
                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                        uploadMode === 'separate'
                          ? 'border-[#0A1F3D] bg-blue-50/40'
                          : 'border-slate-200 bg-slate-50 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="upload-mode"
                        checked={uploadMode === 'separate'}
                        onChange={() => {
                          setUploadMode('separate');
                          setErrorMsg(null);
                        }}
                        className="mt-1 accent-[#0A1F3D]"
                      />
                      <div>
                        <span className="block text-xs sm:text-sm font-bold text-[#0A1F3D]">
                          اجعل كل ملف درس مستقل (الافتراضي)
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          يُنشئ {selectedFiles.length} دروس منفصلة، عنوان كل درس مأخوذ تلقائياً من اسم ملفه ويمكنك تعديله
                        </span>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                        uploadMode === 'single'
                          ? 'border-[#0A1F3D] bg-blue-50/40'
                          : 'border-slate-200 bg-slate-50 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="upload-mode"
                        checked={uploadMode === 'single'}
                        onChange={() => {
                          setUploadMode('single');
                          setErrorMsg(null);
                        }}
                        className="mt-1 accent-[#0A1F3D]"
                      />
                      <div>
                        <span className="block text-xs sm:text-sm font-bold text-[#0A1F3D]">
                          اجعلها درس واحد فيه كل الملفات
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          يجمع جميع الملفات المحددة داخل درس واحد فقط بعنوان واحد
                        </span>
                      </div>
                    </label>
                  </div>
                )}

                {selectedFiles.length > 0 && (
                  <div className="mt-4 space-y-2 text-right">
                    {selectedFiles.map((file, idx) => {
                      const fileKey = getFileSelectionKey(file);
                      return (
                        <div
                          key={`${fileKey}_${idx}`}
                          className="p-3 rounded-lg bg-white border border-slate-200 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderFileIcon(inferLessonFileType(file))}
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0A1F3D] truncate">
                                  {file.name}
                                </p>
                                <p className="text-xs text-slate-500 tabular-nums">
                                  {formatFileSize(file.size)}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveSelectedFile(idx)}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                              aria-label={`حذف ${file.name}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {selectedFiles.length > 1 && uploadMode === 'separate' && (
                            <div className="pt-2 border-t border-slate-100">
                              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                عنوان الدرس المستقل #{idx + 1}:
                              </label>
                              <input
                                type="text"
                                value={
                                  perFileTitles[fileKey] ??
                                  deriveLessonTitleFromFileName(file.name)
                                }
                                onChange={(e) =>
                                  setPerFileTitles((prev) => ({
                                    ...prev,
                                    [fileKey]: e.target.value,
                                  }))
                                }
                                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white text-xs sm:text-sm font-bold text-[#0A1F3D] focus:outline-none focus:border-[#0A1F3D]"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Firebase Storage Upload Progress Bar */}
            {uploadProgress !== null && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#0A1F3D]">
                  <span className="tabular-nums">جاري الرفع {uploadProgress}%...</span>
                  <span className="text-slate-500">حفظ سحابي في Firebase</span>
                </div>
                <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0A1F3D] transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[54px] px-6 py-3.5 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] disabled:opacity-70 text-white font-bold text-lg flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span className="tabular-nums">
                    {uploadProgress !== null ? `جاري الرفع ${uploadProgress}%...` : 'جاري الحفظ...'}
                  </span>
                </>
              ) : (
                <>
                  <Check className="w-5 h-5" />
                  <span>
                    {selectedFiles.length > 1 && uploadMode === 'separate'
                      ? `نشر ${selectedFiles.length} دروس مستقلة`
                      : 'نشر الدرس'}
                  </span>
                </>
              )}
            </button>

            <p className="text-xs text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
              ملاحظة: لا تحتاج لكتابة أسئلة أو شرح؛ بمجرد رفع الملفات يتم حفظها سحابياً في Firebase وتظهر لجميع الطلاب والمدرسين فوراً.
            </p>
          </form>
        </section>

        {/* Teacher's Own Lessons List (Strictly isolated to current teacher & department) */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-7">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-xl font-extrabold text-[#0A1F3D]">دروسك المرفوعة</h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold text-slate-600 mt-1 tabular-nums">
                <span>إجمالي دروسك: {lessons.length}</span>
                <span aria-hidden="true">·</span>
                <span>المساحة المستخدمة: {displayTotalMB} MB</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <span className="px-3.5 py-2 rounded-xl bg-slate-100 text-[#0A1F3D] text-xs font-extrabold">
                تخصص: {teacherDeptInfo.name}
              </span>
              {(lessons.length > 0 || legacyCount > 0) && (
                <button
                  type="button"
                  onClick={() => setShowBulkDeleteConfirm(true)}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف كل الدروس</span>
                </button>
              )}
            </div>
          </div>

          {loadingList ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-500 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-[#0A1F3D]" />
              <span className="text-sm font-semibold">جاري تحميل دروسك...</span>
            </div>
          ) : lessons.length === 0 ? (
            <div className="py-16 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
              <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
              <p className="text-base font-bold text-[#0A1F3D]">لا توجد دروس بعد</p>
              <p className="text-sm text-slate-500 mt-1">
                استخدم النموذج الجانبي لرفع أول درس في تخصص {teacherDeptInfo.name}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="divide-y divide-slate-200">
                {lessons.map((lesson) => {
                  const fileCount = lesson.files?.length || 1;
                  const lessonBytes = calculateLessonTotalSize(lesson);
                  const canManageLesson = isLessonOwnedByTeacher(lesson, teacher);

                  return (
                    <div key={lesson.id} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                            {renderFileIcon(lesson.fileType)}
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-base font-bold text-[#0A1F3D] truncate">
                              {lesson.title}
                            </h3>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 mt-1 tabular-nums">
                              <span className="font-semibold text-[#0A1F3D]">
                                {DEPARTMENT_MAP[lesson.department]?.name}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-slate-700">
                                المدرس: {lesson.teacherName}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{fileCount === 1 ? 'ملف واحد' : `${fileCount} ملفات`}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatFileSize(lessonBytes)}</span>
                              <span aria-hidden="true">·</span>
                              <span>شاهده {lesson.viewsCount || 0} طالب</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatDate(lesson.createdAt)}</span>
                            </div>
                          </div>
                        </div>

                        {/* Lesson Actions: View Files, Owner-only Split/Edit/Delete */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                          {confirmDeleteId === lesson.id && canManageLesson ? (
                            <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                              <span className="text-xs font-bold text-red-800 whitespace-nowrap">
                                تأكيد الحذف؟
                              </span>
                              <button
                                type="button"
                                disabled={deletingId === lesson.id}
                                onClick={() => handleDelete(lesson)}
                                className="min-h-[36px] px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer"
                              >
                                {deletingId === lesson.id ? 'جاري...' : 'نعم، احذف'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[36px] px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <>
                              {canManageLesson && fileCount > 1 && (
                                <button
                                  type="button"
                                  disabled={splittingId === lesson.id}
                                  onClick={() => handleSplitExistingLesson(lesson)}
                                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0A1F3D] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  {splittingId === lesson.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Layers className="w-4 h-4" />
                                  )}
                                  <span>فصل إلى {fileCount} دروس</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setViewingFilesLesson(lesson)}
                                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <FolderOpen className="w-4 h-4" />
                                <span>عرض الملفات</span>
                              </button>
                              {canManageLesson && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(lesson)}
                                    className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0A1F3D] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-4 h-4" />
                                    <span>تعديل</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(lesson.id)}
                                    className="min-h-[42px] px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                    <span>حذف الدرس</span>
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* View Lesson Files Modal */}
      {viewingFilesLesson && (
        <LessonFilesModal
          lesson={viewingFilesLesson}
          onClose={() => setViewingFilesLesson(null)}
        />
      )}

      {/* Edit Modal (Owner only, teacher identity & department fixed) */}
      {editingLesson && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-5">
              <h3 className="text-lg font-extrabold text-[#0A1F3D]">تعديل بيانات الدرس</h3>
              <button
                type="button"
                onClick={() => setEditingLesson(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-[#0A1F3D] mb-1.5">عنوان الدرس</label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 focus:outline-none focus:border-[#0A1F3D]"
                  required
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between">
                <span>المدرس: <strong className="text-[#0A1F3D]">{teacher.name}</strong></span>
                <span>التخصص: <strong className="text-[#0A1F3D]">{teacherDeptInfo.name}</strong></span>
              </div>

              <div>
                <label className="block text-sm font-bold text-[#0A1F3D] mb-1.5">
                  استبدال ملفات الدرس (اختياري)
                </label>
                <input
                  ref={editFileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,image/*"
                  onChange={(e) => setEditFiles(e.target.files ? Array.from(e.target.files) : [])}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => editFileInputRef.current?.click()}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-sm font-semibold text-[#0A1F3D] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {editFiles.length > 0
                      ? `تم اختيار ${editFiles.length} ملفات جديدة`
                      : 'اختر ملفات جديدة (أو اتركها كما هي)'}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingLesson(null)}
                  className="min-h-[44px] px-5 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold text-sm hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] px-6 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  {savingEdit && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>حفظ التعديلات</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Bulk Delete Confirmation Modal */}
      {showBulkDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-700 flex items-center justify-center mx-auto">
              <Trash2 className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h3 className="text-lg font-extrabold text-[#0A1F3D]">
                هل أنت متأكد أنك تريد حذف كل الدروس القديمة؟
              </h3>
              <p className="text-sm text-slate-600">
                سيتم حذف جميع الدروس القديمة وملفاتها المرفوعة نهائياً دفعة واحدة لتتمكن من رفع دروسك الجديدة بحسابك.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleConfirmBulkDelete}
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-70 text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                {bulkDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{bulkDeleting ? 'جاري الحذف...' : 'نعم، احذف الكل'}</span>
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setShowBulkDeleteConfirm(false)}
                className="min-h-[46px] px-6 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0A1F3D] font-bold text-sm cursor-pointer"
              >
                لا
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
