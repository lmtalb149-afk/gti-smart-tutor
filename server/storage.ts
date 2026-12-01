import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { DepartmentId, Lesson, LessonSummary } from '../src/types.ts';

const DATA_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'gti-data')
  : path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const LESSONS_FILE = path.resolve(DATA_DIR, 'lessons.json');

function ensureStorageDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(LESSONS_FILE)) {
    fs.writeFileSync(LESSONS_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
}

export function saveUploadedBuffer(buffer: Buffer, safeExtension: string): string {
  ensureStorageDirs();
  const storedFileName = `${crypto.randomUUID()}${safeExtension}`;
  const resolvedPath = path.resolve(UPLOADS_DIR, storedFileName);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('مسار الملف غير صالح');
  }
  fs.writeFileSync(resolvedPath, buffer);
  return storedFileName;
}

export function removeUploadedFile(storedFileName: string): void {
  if (!storedFileName) return;
  ensureStorageDirs();
  const baseName = path.basename(storedFileName);
  const resolvedPath = path.resolve(UPLOADS_DIR, baseName);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
    return;
  }
  if (fs.existsSync(resolvedPath)) {
    fs.unlinkSync(resolvedPath);
  }
}

export function readUploadedFileBuffer(storedFileName: string): Buffer | null {
  if (!storedFileName) return null;
  ensureStorageDirs();
  const baseName = path.basename(storedFileName);
  const resolvedPath = path.resolve(UPLOADS_DIR, baseName);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolvedPath)) return null;
  return fs.readFileSync(resolvedPath);
}

export function readAllLessons(): Lesson[] {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(LESSONS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as Lesson[];
  } catch {
    return [];
  }
}

function writeAllLessons(lessons: Lesson[]): void {
  ensureStorageDirs();
  fs.writeFileSync(LESSONS_FILE, JSON.stringify(lessons, null, 2), 'utf-8');
}

export function listLessons(department?: DepartmentId): LessonSummary[] {
  const all = readAllLessons();
  const filtered = department ? all.filter((l) => l.department === department) : all;
  const sorted = [...filtered].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return sorted.map(({ extractedContent, storedFileName: _stored, ...rest }) => ({
    ...rest,
    contentPreview: extractedContent.slice(0, 140).replace(/\s+/g, ' ').trim(),
    extractedContent,
  }));
}

export function getLessonById(id: string): Lesson | undefined {
  const all = readAllLessons();
  return all.find((l) => l.id === id);
}

export function createLesson(lesson: Lesson): Lesson {
  const all = readAllLessons();
  const existingIdx = all.findIndex((l) => l.id === lesson.id);
  if (existingIdx >= 0) {
    all[existingIdx] = lesson;
  } else {
    all.unshift(lesson);
  }
  writeAllLessons(all);
  return lesson;
}

export function updateLesson(
  id: string,
  updates: Partial<
    Pick<
      Lesson,
      | 'title'
      | 'teacherName'
      | 'department'
      | 'fileName'
      | 'fileType'
      | 'mimeType'
      | 'storedFileName'
      | 'files'
      | 'extractedContent'
      | 'cachedExplanation'
    >
  >
): Lesson | undefined {
  const all = readAllLessons();
  const index = all.findIndex((l) => l.id === id);
  if (index === -1) return undefined;

  const existing = all[index];
  if (updates.files && existing.files) {
    const nextNames = new Set(updates.files.map((f) => f.storedFileName).filter(Boolean));
    for (const oldFile of existing.files) {
      if (oldFile.storedFileName && !nextNames.has(oldFile.storedFileName)) {
        removeUploadedFile(oldFile.storedFileName);
      }
    }
  } else if (
    updates.storedFileName &&
    existing.storedFileName &&
    updates.storedFileName !== existing.storedFileName
  ) {
    removeUploadedFile(existing.storedFileName);
  }

  const updated: Lesson = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeAllLessons(all);
  return updated;
}

export function deleteLesson(id: string): boolean {
  const all = readAllLessons();
  const target = all.find((l) => l.id === id);
  if (!target) return false;

  if (target.storedFileName) {
    removeUploadedFile(target.storedFileName);
  }
  if (target.files) {
    for (const f of target.files) {
      if (f.storedFileName) {
        removeUploadedFile(f.storedFileName);
      }
    }
  }
  const next = all.filter((l) => l.id !== id);
  writeAllLessons(next);
  return true;
}

export function purgeLegacyLocalLessons(purgeAll = false): {
  deletedLessons: number;
  deletedFiles: number;
} {
  const all = readAllLessons();
  let deletedLessons = 0;
  let deletedFiles = 0;
  const kept: Lesson[] = [];

  for (const lesson of all) {
    const title = String(lesson.title || '');
    const teacherName = String(lesson.teacherName || '').trim();
    const isArabicTeacher = /[\u0600-\u06FF]/.test(teacherName);
    const isOldTitle =
      title.includes('اساسيات الذكاء الاصطناعي') ||
      title.includes('أساسيات الذكاء الاصطناعي');
    const shouldDelete =
      purgeAll || !teacherName || isArabicTeacher || isOldTitle || !lesson.teacherId;

    if (shouldDelete) {
      deletedLessons += 1;
      if (lesson.storedFileName) {
        removeUploadedFile(lesson.storedFileName);
        deletedFiles += 1;
      }
      if (lesson.files) {
        for (const f of lesson.files) {
          if (f.storedFileName) {
            removeUploadedFile(f.storedFileName);
            deletedFiles += 1;
          }
        }
      }
    } else {
      kept.push(lesson);
    }
  }

  writeAllLessons(kept);

  // Also remove orphaned files on disk not referenced by any kept lesson
  ensureStorageDirs();
  const keptFiles = new Set<string>();
  for (const lesson of kept) {
    if (lesson.storedFileName) keptFiles.add(path.basename(lesson.storedFileName));
    if (lesson.files) {
      for (const f of lesson.files) {
        if (f.storedFileName) keptFiles.add(path.basename(f.storedFileName));
      }
    }
  }
  if (fs.existsSync(UPLOADS_DIR)) {
    for (const entry of fs.readdirSync(UPLOADS_DIR)) {
      if (!keptFiles.has(entry)) {
        removeUploadedFile(entry);
        deletedFiles += 1;
      }
    }
  }

  return { deletedLessons, deletedFiles };
}

