import React, { useState } from 'react';
import {
  Download,
  Eye,
  File as FileIcon,
  FileText,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import type { LessonFileInfo, LessonSummary } from '../types.ts';
import { formatFileSize } from '../services/firebaseLessons.ts';

interface LessonFilesModalProps {
  lesson?: LessonSummary;
  departmentLessons?: LessonSummary[];
  departmentName?: string;
  onClose: () => void;
}

interface DisplayFileItem {
  file: LessonFileInfo;
  lessonTitle: string;
}

export const LessonFilesModal: React.FC<LessonFilesModalProps> = ({
  lesson,
  departmentLessons,
  departmentName,
  onClose,
}) => {
  const isDepartmentDownloadOnly = Array.isArray(departmentLessons);

  const displayItems: DisplayFileItem[] = isDepartmentDownloadOnly
    ? (departmentLessons || []).flatMap((deptLesson) => {
        const list =
          deptLesson.files && deptLesson.files.length > 0
            ? deptLesson.files
            : [
                {
                  name: deptLesson.fileName,
                  size: deptLesson.totalSize || 0,
                  fileType: deptLesson.fileType,
                  mimeType: deptLesson.mimeType,
                },
              ];
        return list.map((file) => ({
          file,
          lessonTitle: deptLesson.title,
        }));
      })
    : lesson
    ? (lesson.files && lesson.files.length > 0
        ? lesson.files
        : [
            {
              name: lesson.fileName,
              size: lesson.totalSize || 0,
              fileType: lesson.fileType,
              mimeType: lesson.mimeType,
            },
          ]
      ).map((file) => ({
        file,
        lessonTitle: lesson.title,
      }))
    : [];

  const [previewFile, setPreviewFile] = useState<LessonFileInfo | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingFileKey, setLoadingFileKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleOpenFile = (file: LessonFileInfo) => {
    setErrorMsg(null);
    if (!file.downloadUrl) {
      setErrorMsg('رابط الملف غير متوفر.');
      return;
    }
    setPreviewFile(file);
    setPreviewUrl(file.downloadUrl);
  };

  const handleDownloadFile = async (file: LessonFileInfo, idx: number) => {
    if (!file.downloadUrl) {
      setErrorMsg('رابط التحميل غير متوفر.');
      return;
    }
    const key = `dl_${file.name}_${idx}`;
    setLoadingFileKey(key);
    setErrorMsg(null);
    try {
      const res = await fetch(file.downloadUrl);
      if (!res.ok) throw new Error('تعذر تحميل الملف.');
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
    } catch {
      const a = document.createElement('a');
      a.href = file.downloadUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setLoadingFileKey(null);
    }
  };

  const renderIcon = (fileType: LessonFileInfo['fileType']) => {
    if (fileType === 'image') return <ImageIcon className="w-5 h-5 text-blue-700 shrink-0" />;
    if (fileType === 'pdf') return <FileText className="w-5 h-5 text-red-700 shrink-0" />;
    return <FileIcon className="w-5 h-5 text-[#0A1F3D] shrink-0" />;
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-[#0A1F3D] truncate">
              {isDepartmentDownloadOnly
                ? `ملفات دروس قسم ${departmentName || ''}`
                : `ملفات الدرس: ${lesson?.title || ''}`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {isDepartmentDownloadOnly
                ? `إجمالي الملفات: ${displayItems.length} · للتحميل فقط`
                : `عدد الملفات: ${displayItems.length} · محفوظة سحابياً في Firebase`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm font-semibold">
              {errorMsg}
            </div>
          )}

          {displayItems.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm font-semibold">
              لا توجد ملفات متاحة للتحميل حالياً.
            </div>
          ) : (
            <div className="space-y-2.5">
              {displayItems.map(({ file, lessonTitle }, idx) => {
                const openKey = `${file.name}_${idx}`;
                const dlKey = `dl_${file.name}_${idx}`;
                const hasRemoteUrl = Boolean(file.downloadUrl);

                return (
                  <div
                    key={openKey}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        {renderIcon(file.fileType)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0A1F3D] truncate">{file.name}</p>
                        <p className="text-xs text-slate-600 mt-0.5 truncate">
                          الدرس: <span className="font-semibold">{lessonTitle}</span>
                          {file.size > 0 ? ` · ${formatFileSize(file.size)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {!isDepartmentDownloadOnly && (
                        <button
                          type="button"
                          disabled={!hasRemoteUrl}
                          onClick={() => handleOpenFile(file)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:border-[#0A1F3D] disabled:opacity-50 text-[#0A1F3D] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                          <span>فتح</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!hasRemoteUrl || loadingFileKey === dlKey}
                        onClick={() => handleDownloadFile(file, idx)}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A1F3D] hover:bg-[#112E58] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {loadingFileKey === dlKey ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        <span>تحميل</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Teacher Inline Preview Area (disabled in student download-only mode) */}
          {!isDepartmentDownloadOnly && previewFile && previewUrl && (
            <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-100">
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0A1F3D] truncate">
                  معاينة: {previewFile.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewUrl(null);
                    setPreviewFile(null);
                  }}
                  className="text-xs font-bold text-slate-600 hover:text-[#0A1F3D] cursor-pointer"
                >
                  إغلاق المعاينة
                </button>
              </div>

              {previewFile.fileType === 'image' ? (
                <div className="p-4 flex justify-center bg-slate-900/5">
                  <img
                    src={previewUrl}
                    alt={previewFile.name}
                    className="max-h-[420px] rounded-xl object-contain"
                  />
                </div>
              ) : previewFile.fileType === 'pdf' ? (
                <iframe
                  src={previewUrl}
                  title={previewFile.name}
                  className="w-full h-[460px] bg-white"
                />
              ) : (
                <div className="p-8 text-center bg-white">
                  <FileIcon className="w-10 h-10 text-[#0A1F3D] mx-auto mb-3" />
                  <p className="text-sm font-bold text-[#0A1F3D] mb-2">
                    ملف Word جاهز للتحميل: {previewFile.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownloadFile(previewFile, 0)}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A1F3D] text-white text-sm font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>تحميل الملف الآن</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
