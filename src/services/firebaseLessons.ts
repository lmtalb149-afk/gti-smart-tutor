import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getAggregateFromServer,
  getCountFromServer,
  getDocs,
  increment,
  limit,
  orderBy,
  type QueryDocumentSnapshot,
  query,
  setDoc,
  startAfter,
  sum,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase.ts';
import {
  DEPARTMENT_MAP,
  type DepartmentId,
  type DepartmentLessonContextItem,
  type LessonExplanation,
  type LessonFileInfo,
  type LessonFileType,
  type LessonSummary,
  type TeacherProfile,
} from '../types.ts';

export const LESSONS_COLLECTION = 'lessons';
export const TEACHERS_COLLECTION = 'teachers';
export const LESSONS_PAGE_SIZE = 10;
const MAX_EXTRACTED_CONTENT_CHARS = 250_000;
const MAX_SUMMARY_CHARS = 950;

export function normalizeTeacherName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

export function isLessonOwnedByTeacher(
  lesson: Pick<LessonSummary, 'teacherId' | 'teacherName' | 'department'>,
  teacher: TeacherProfile
): boolean {
  if (lesson.department !== teacher.department) return false;
  if (lesson.teacherId) {
    return lesson.teacherId === teacher.id;
  }
  return normalizeTeacherName(lesson.teacherName) === normalizeTeacherName(teacher.name);
}

export function containsArabicCharacters(value: string): boolean {
  return /[\u0600-\u06FF]/.test(value);
}

export function isValidEnglishTeacherName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (containsArabicCharacters(trimmed)) return false;
  return /[A-Za-z]/.test(trimmed) && /^[A-Za-z0-9\s._'-]+$/.test(trimmed);
}

export function isLegacyOrOldLesson(
  lesson: Pick<LessonSummary, 'title' | 'teacherId' | 'teacherName'>
): boolean {
  const title = String(lesson.title || '').trim();
  const teacherName = String(lesson.teacherName || '').trim();
  if (!teacherName || !lesson.teacherId) return true;
  if (containsArabicCharacters(teacherName)) return true;
  if (
    title.includes('اساسيات الذكاء الاصطناعي') ||
    title.includes('أساسيات الذكاء الاصطناعي')
  ) {
    return true;
  }
  return false;
}

export async function getTeachersCount(): Promise<number> {
  try {
    const snap = await getCountFromServer(collection(db, TEACHERS_COLLECTION));
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, TEACHERS_COLLECTION);
  }
}

async function parseApiJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    const text = (await res.text()).trim();
    if (!text) return {} as T;
    const lower = text.toLowerCase();
    if (lower.startsWith('<!') || lower.startsWith('<html') || lower.startsWith('the page c')) {
      return null;
    }
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function registerTeacherAccount(params: {
  name: string;
  password: string;
  department: DepartmentId;
}): Promise<{ teacher: TeacherProfile; token: string }> {
  const cleanName = params.name.trim().replace(/\s+/g, ' ').slice(0, 120);
  const normName = normalizeTeacherName(cleanName);
  if (!cleanName) {
    throw new Error('يرجى كتابة اسم المدرس بالإنجليزية (مثال: Amani).');
  }
  if (!isValidEnglishTeacherName(cleanName)) {
    throw new Error('لا يُسمح بالأسماء العربية، يرجى كتابة اسم المدرس بالإنجليزية فقط (مثال: Amani).');
  }
  if (params.password.trim().length < 4) {
    throw new Error('كلمة المرور يجب أن تكون 4 أحرف على الأقل.');
  }

  let existingSnap;
  try {
    existingSnap = await getDocs(
      query(collection(db, TEACHERS_COLLECTION), where('normalizedName', '==', normName))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, TEACHERS_COLLECTION);
  }

  if (!existingSnap.empty) {
    throw new Error('هذا الاسم مسجل من قبل، اضغط "تسجيل الدخول" للدخول بكلمة مرورك.');
  }

  const teacherId = generateValidLessonId();
  const hashRes = await fetch('/api/teachers/hash-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      teacherId,
      teacherName: cleanName,
      department: params.department,
      password: params.password,
    }),
  });
  const hashData = await parseApiJsonSafe<{
    passwordHash?: string;
    token?: string;
    error?: string;
  }>(hashRes);
  if (!hashData) {
    throw new Error('حدث خطأ في الاتصال بالخادم، حاول مرة أخرى.');
  }
  if (!hashRes.ok || !hashData.passwordHash || !hashData.token) {
    throw new Error(hashData.error || 'تعذر إنشاء حساب المدرس حالياً.');
  }

  const now = new Date().toISOString();
  const docPayload = {
    id: teacherId,
    name: cleanName,
    normalizedName: normName,
    passwordHash: hashData.passwordHash,
    department: params.department,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, TEACHERS_COLLECTION, teacherId), docPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${TEACHERS_COLLECTION}/${teacherId}`);
  }

  return {
    teacher: {
      id: teacherId,
      name: cleanName,
      department: params.department,
      createdAt: now,
    },
    token: hashData.token,
  };
}

export async function loginTeacherAccount(params: {
  name: string;
  password: string;
}): Promise<{ teacher: TeacherProfile; token: string }> {
  const cleanName = params.name.trim().replace(/\s+/g, ' ');
  const normName = normalizeTeacherName(cleanName);

  if (!cleanName || !params.password) {
    throw new Error('الاسم أو كلمة المرور غلط');
  }

  let snap;
  try {
    snap = await getDocs(
      query(collection(db, TEACHERS_COLLECTION), where('normalizedName', '==', normName))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, TEACHERS_COLLECTION);
  }

  if (snap.empty) {
    throw new Error('الاسم أو كلمة المرور غلط');
  }

  // Verify against matching teacher record(s)
  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const teacherId = String(data.id || docSnap.id);
    const teacherName = String(data.name || cleanName);
    const department = data.department as DepartmentId;
    const passwordHash = String(data.passwordHash || '');
    const createdAt = String(data.createdAt || new Date().toISOString());

    const verifyRes = await fetch('/api/teachers/verify-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        teacherId,
        teacherName,
        department,
        password: params.password,
        passwordHash,
      }),
    });
    if (verifyRes.ok) {
      const verifyData = await parseApiJsonSafe<{ valid?: boolean; token?: string }>(verifyRes);
      if (verifyData?.valid && verifyData.token) {
        return {
          teacher: {
            id: teacherId,
            name: teacherName,
            department,
            createdAt,
          },
          token: verifyData.token,
        };
      }
    }
  }

  throw new Error('الاسم أو كلمة المرور غلط');
}

export function inferLessonFileType(file: Pick<File, 'name' | 'type'>): LessonFileType {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.doc') ||
    lower.endsWith('.docx') ||
    file.type.includes('word') ||
    file.type === 'application/msword'
  ) {
    return 'word';
  }
  return 'image';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function calculateLessonTotalSize(lesson: Pick<LessonSummary, 'totalSize' | 'files'>): number {
  if (typeof lesson.totalSize === 'number' && lesson.totalSize > 0) {
    return lesson.totalSize;
  }
  if (Array.isArray(lesson.files) && lesson.files.length > 0) {
    return lesson.files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
  }
  return 0;
}

export function generateValidLessonId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `lesson_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function sanitizeStorageFileName(name: string): string {
  const cleaned = name
    .replace(/[^\w.\-\u0600-\u06FF]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 80) || 'file';
}

export function deriveLessonTitleFromFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '').replace(/\s+/g, ' ').trim();
  const clean = withoutExt || fileName.trim() || 'درس جديد';
  return clean.slice(0, 200);
}

const ARABIC_ORDINALS: Array<[RegExp, number]> = [
  [/الأول|الاول|اول/, 1],
  [/الثاني|الثانى|ثاني/, 2],
  [/الثالث|ثالث/, 3],
  [/الرابع|رابع/, 4],
  [/الخامس|خامس/, 5],
  [/السادس|سادس/, 6],
  [/السابع|سابع/, 7],
  [/الثامن|ثامن/, 8],
  [/التاسع|تاسع/, 9],
  [/العاشر|عاشر/, 10],
  [/الحادي\s*عشر/, 11],
  [/الثاني\s*عشر/, 12],
];

function extractNaturalOrderRank(name: string): number | null {
  const numMatch = name.match(/\d+/);
  if (numMatch) {
    const parsed = Number(numMatch[0]);
    if (Number.isFinite(parsed)) return parsed;
  }
  for (const [regex, rank] of ARABIC_ORDINALS) {
    if (regex.test(name)) return rank;
  }
  return null;
}

export function sortItemsByNaturalLessonOrder<T extends { name: string }>(items: T[]): T[] {
  return [...items]
    .map((item, originalIdx) => ({
      item,
      originalIdx,
      rank: extractNaturalOrderRank(item.name),
    }))
    .sort((a, b) => {
      if (a.rank !== null && b.rank !== null && a.rank !== b.rank) {
        return a.rank - b.rank;
      }
      if (a.rank !== null && b.rank === null) return -1;
      if (a.rank === null && b.rank !== null) return 1;
      return a.originalIdx - b.originalIdx;
    })
    .map((entry) => entry.item);
}

export function extractSingleFileSectionFromCombined(
  combinedText: string,
  fileName: string,
  fallbackIndex = 0
): string {
  const trimmed = combinedText.trim();
  if (!trimmed) return '';

  const sections = trimmed
    .split(/(?====\s*الملف\s+\d+\s*:)/g)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sections.length === 0) return trimmed;
  if (sections.length === 1 && !sections[0].startsWith('===')) {
    return sections[0];
  }

  const normalizedTarget = fileName.trim().toLowerCase();
  const matched =
    sections.find((sec) => {
      const firstLineEnd = sec.indexOf('\n');
      const header = (firstLineEnd >= 0 ? sec.slice(0, firstLineEnd) : sec).toLowerCase();
      return header.includes(normalizedTarget);
    }) || sections[fallbackIndex];

  if (!matched) return trimmed;
  return matched.replace(/^===\s*الملف\s+\d+\s*:[^\n]*===\s*\n?/, '').trim();
}

function uploadFileViaFirebaseStorage(
  file: File,
  storagePath: string,
  onFileProgress: (fraction: number) => void
): Promise<{ downloadUrl: string; storagePath: string }> {
  return new Promise((resolve, reject) => {
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type || 'application/octet-stream',
    });

    let settled = false;
    let sawProgress = false;

    const stallTimer = window.setTimeout(() => {
      if (!settled && !sawProgress) {
        settled = true;
        try {
          task.cancel();
        } catch {
          // ignore
        }
        reject(new Error('storage_timeout'));
      }
    }, 8000);

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.bytesTransferred > 0) {
          sawProgress = true;
        }
        const total = snapshot.totalBytes || file.size || 1;
        onFileProgress(Math.min(1, snapshot.bytesTransferred / total));
      },
      (error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(stallTimer);
        reject(error);
      },
      async () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(stallTimer);
        try {
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve({ downloadUrl, storagePath });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

function uploadFileViaServerFallback(
  file: File,
  onFileProgress: (fraction: number) => void,
  teacherToken?: string
): Promise<{ downloadUrl: string; storedFileName: string }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload');
    if (teacherToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${teacherToken}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onFileProgress(Math.min(1, event.loaded / event.total));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as {
            downloadUrl: string;
            storedFileName: string;
          };
          resolve(data);
        } catch {
          reject(new Error('استجابة غير صالحة من الخادم أثناء رفع الملف.'));
        }
      } else {
        try {
          const errData = JSON.parse(xhr.responseText) as { error?: string };
          reject(new Error(errData.error || 'تعذر رفع الملف.'));
        } catch {
          reject(new Error('تعذر رفع الملف إلى الخادم.'));
        }
      }
    };

    xhr.onerror = () => {
      reject(new Error('تعذر الاتصال بالخادم أثناء رفع الملف.'));
    };

    xhr.send(formData);
  });
}

export async function uploadLessonFilesToStorage(
  files: File[],
  lessonId: string,
  onProgress: (percent: number) => void,
  teacherToken?: string
): Promise<{ uploadedFiles: LessonFileInfo[]; totalSize: number }> {
  const totalBytes = Math.max(
    1,
    files.reduce((acc, f) => acc + Math.max(1, f.size), 0)
  );
  const fileProgress = new Array<number>(files.length).fill(0);

  const reportAggregate = () => {
    let loaded = 0;
    for (let i = 0; i < files.length; i += 1) {
      loaded += fileProgress[i] * Math.max(1, files[i].size);
    }
    const pct = Math.min(92, Math.max(2, Math.round((loaded / totalBytes) * 88)));
    onProgress(pct);
  };

  onProgress(2);

  const uploadedFiles: LessonFileInfo[] = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const safeName = sanitizeStorageFileName(file.name);
    const storagePath = `lessons/${lessonId}/${i}_${Date.now()}_${safeName}`;
    const fileType = inferLessonFileType(file);
    const mimeType = (file.type || 'application/octet-stream').slice(0, 120);

    let downloadUrl = '';
    let finalStoragePath: string | undefined;
    let storedFileName: string | undefined;

    try {
      const storageRes = await uploadFileViaFirebaseStorage(file, storagePath, (frac) => {
        fileProgress[i] = frac;
        reportAggregate();
      });
      downloadUrl = storageRes.downloadUrl;
      finalStoragePath = storageRes.storagePath;
    } catch {
      // If Firebase Storage bucket/CORS is restricted on this project, transparently use persistent HTTP file storage
      fileProgress[i] = 0;
      reportAggregate();
      const serverRes = await uploadFileViaServerFallback(
        file,
        (frac) => {
          fileProgress[i] = frac;
          reportAggregate();
        },
        teacherToken
      );
      downloadUrl = serverRes.downloadUrl;
      storedFileName = serverRes.storedFileName;
    }

    fileProgress[i] = 1;
    reportAggregate();

    const item: LessonFileInfo = {
      id: `${lessonId}_f_${i}`,
      name: file.name.slice(0, 255),
      size: file.size,
      fileType,
      mimeType,
      downloadUrl,
    };
    if (finalStoragePath) item.storagePath = finalStoragePath;
    if (storedFileName) item.storedFileName = storedFileName;

    uploadedFiles.push(item);
  }

  return {
    uploadedFiles,
    totalSize: files.reduce((acc, f) => acc + f.size, 0),
  };
}

export async function extractLessonTextFromFiles(
  files: File[],
  teacherToken?: string
): Promise<{
  extractedContent: string;
  summaryPreview?: string;
}> {
  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  if (totalBytes > 45 * 1024 * 1024) {
    return { extractedContent: '' };
  }

  try {
    const formData = new FormData();
    for (const file of files) {
      formData.append('files', file);
    }
    const headers: Record<string, string> = {};
    if (teacherToken) {
      headers.Authorization = `Bearer ${teacherToken}`;
    }
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers,
      body: formData,
    });
    if (!res.ok) {
      return { extractedContent: '' };
    }
    const data = await parseApiJsonSafe<{
      combinedText?: string;
      contentPreview?: string;
    }>(res);
    if (!data) {
      return { extractedContent: '' };
    }
    const cleanText = String(data.combinedText || '').slice(0, MAX_EXTRACTED_CONTENT_CHARS);
    return {
      extractedContent: cleanText,
      summaryPreview: data.contentPreview,
    };
  } catch {
    return { extractedContent: '' };
  }
}

function mapSnapshotToLessonSummary(
  docSnap: QueryDocumentSnapshot<DocumentData>
): LessonSummary {
  const raw = docSnap.data();
  const files: LessonFileInfo[] = Array.isArray(raw.files)
    ? raw.files.map((f: Record<string, unknown>) => ({
        id: typeof f.id === 'string' ? f.id : undefined,
        name: String(f.name || ''),
        size: Number(f.size || 0),
        fileType: (f.fileType as LessonFileType) || 'pdf',
        mimeType: String(f.mimeType || 'application/octet-stream'),
        downloadUrl: typeof f.downloadUrl === 'string' ? f.downloadUrl : undefined,
        storagePath: typeof f.storagePath === 'string' ? f.storagePath : undefined,
        storedFileName: typeof f.storedFileName === 'string' ? f.storedFileName : undefined,
      }))
    : [];

  const extractedContent = String(raw.extractedContent || '');
  const summary = String(raw.summary || '');

  return {
    id: String(raw.id || docSnap.id),
    teacherId: typeof raw.teacherId === 'string' ? raw.teacherId : undefined,
    teacherName: String(raw.teacherName || ''),
    department: raw.department as DepartmentId,
    title: String(raw.title || ''),
    summary,
    totalSize: Number(raw.totalSize || 0),
    fileName: String(raw.fileName || files[0]?.name || ''),
    fileType: (raw.fileType as LessonFileType) || files[0]?.fileType || 'pdf',
    mimeType: String(raw.mimeType || files[0]?.mimeType || 'application/pdf'),
    files,
    extractedContent,
    viewsCount: Number.isFinite(Number(raw.viewsCount)) ? Number(raw.viewsCount) : 0,
    cachedExplanation: raw.cachedExplanation as LessonExplanation | undefined,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
    contentPreview:
      summary ||
      extractedContent.slice(0, 140).replace(/\s+/g, ' ').trim(),
  };
}

function sanitizeFilesForFirestore(files: LessonFileInfo[]): Record<string, unknown>[] {
  return files.slice(0, 10).map((f, idx) => {
    const clean: Record<string, unknown> = {
      id: String(f.id || `file_${idx}`),
      name: String(f.name || 'file').slice(0, 255),
      size: Number(f.size) || 0,
      fileType: f.fileType,
      mimeType: String(f.mimeType || 'application/octet-stream').slice(0, 120),
      downloadUrl: String(f.downloadUrl || ''),
    };
    if (f.storagePath) clean.storagePath = f.storagePath;
    if (f.storedFileName) clean.storedFileName = f.storedFileName;
    return clean;
  });
}

export async function createLessonInFirestore(params: {
  id: string;
  teacherId: string;
  teacherName: string;
  department: DepartmentId;
  title: string;
  files: LessonFileInfo[];
  totalSize: number;
  extractedContent: string;
  createdAt?: string;
}): Promise<LessonSummary> {
  const now = params.createdAt || new Date().toISOString();
  const cleanTitle = params.title.trim().slice(0, 200);
  const cleanTeacher = params.teacherName.trim().slice(0, 120);
  const firstFile = params.files[0];
  const fileName = (
    params.files.length > 1
      ? `${firstFile.name} (+${params.files.length - 1})`
      : firstFile.name
  ).slice(0, 255);

  const summary = `درس "${cleanTitle}" · قسم ${DEPARTMENT_MAP[params.department].name} · المدرس: ${cleanTeacher} · عدد الملفات: ${params.files.length}`.slice(
    0,
    MAX_SUMMARY_CHARS
  );

  const cleanExtracted = (
    params.extractedContent.trim() ||
    `${summary}\nالملفات المرفقة: ${params.files.map((f) => f.name).join('، ')}`
  ).slice(0, MAX_EXTRACTED_CONTENT_CHARS);

  const payload = {
    id: params.id,
    teacherId: params.teacherId,
    title: cleanTitle,
    teacherName: cleanTeacher,
    department: params.department,
    summary,
    totalSize: Math.max(0, Math.round(params.totalSize)),
    fileName,
    fileType: firstFile.fileType,
    mimeType: String(firstFile.mimeType || 'application/octet-stream').slice(0, 120),
    files: sanitizeFilesForFirestore(params.files),
    extractedContent: cleanExtracted,
    viewsCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, LESSONS_COLLECTION, params.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${LESSONS_COLLECTION}/${params.id}`);
  }

  return {
    ...payload,
    files: params.files,
    contentPreview: summary,
  };
}

/**
 * Splits an existing multi-file lesson into separate standalone lessons (1 file per lesson),
 * deriving each lesson title from its file name, preserving all stored files intact.
 */
export async function splitMultiFileLessonInFirestore(
  lesson: LessonSummary,
  ownerTeacherId?: string
): Promise<LessonSummary[]> {
  const rawFiles = lesson.files || [];
  if (rawFiles.length <= 1) {
    return [lesson];
  }

  const resolvedTeacherId = ownerTeacherId || lesson.teacherId;
  if (!resolvedTeacherId) {
    throw new Error('يجب تسجيل الدخول كصاحب الدرس لتقسيمه.');
  }

  const orderedFiles = sortItemsByNaturalLessonOrder(rawFiles);
  const baseMs = Number.isFinite(new Date(lesson.createdAt).getTime())
    ? new Date(lesson.createdAt).getTime()
    : Date.now();

  const createdLessons: LessonSummary[] = [];

  for (let i = 0; i < orderedFiles.length; i += 1) {
    const file = orderedFiles[i];
    const newId = generateValidLessonId();
    const derivedTitle = deriveLessonTitleFromFileName(file.name);
    // Keep lesson #1 newest in the batch so createdAt DESC shows Lesson 1, 2, ..., N in order
    const createdAt = new Date(baseMs + (orderedFiles.length - i) * 1000).toISOString();
    const singleFileInfo: LessonFileInfo = {
      ...file,
      id: `${newId}_f_0`,
    };
    const perFileText = extractSingleFileSectionFromCombined(
      lesson.extractedContent || '',
      file.name,
      i
    );

    const created = await createLessonInFirestore({
      id: newId,
      teacherId: resolvedTeacherId,
      teacherName: lesson.teacherName,
      department: lesson.department,
      title: derivedTitle,
      files: [singleFileInfo],
      totalSize: Number(file.size) || 0,
      extractedContent: perFileText,
      createdAt,
    });
    createdLessons.push(created);
  }

  // Delete ONLY the old combined Firestore document (do NOT delete the underlying uploaded files!)
  try {
    await deleteDoc(doc(db, LESSONS_COLLECTION, lesson.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${LESSONS_COLLECTION}/${lesson.id}`);
  }

  return createdLessons;
}

export interface PaginatedLessonsResult {
  lessons: LessonSummary[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

/**
 * Fetches 10 lessons at a time ordered newest-to-oldest using single-field `createdAt` index
 * so no Firestore composite index deployment is ever required.
 */
export async function fetchLessonsPage(options: {
  department?: DepartmentId | 'all';
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  pageSize?: number;
}): Promise<PaginatedLessonsResult> {
  const { department = 'all', cursor = null, pageSize = LESSONS_PAGE_SIZE } = options;

  try {
    if (department === 'all') {
      const q = cursor
        ? query(
            collection(db, LESSONS_COLLECTION),
            orderBy('createdAt', 'desc'),
            startAfter(cursor),
            limit(pageSize + 1)
          )
        : query(
            collection(db, LESSONS_COLLECTION),
            orderBy('createdAt', 'desc'),
            limit(pageSize + 1)
          );

      const snap = await getDocs(q);
      const hasMore = snap.docs.length > pageSize;
      const pageDocs = snap.docs.slice(0, pageSize);
      return {
        lessons: pageDocs.map(mapSnapshotToLessonSummary),
        nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
        hasMore,
      };
    }

    // Filtered by department without requiring a composite index:
    // iterate newest-to-oldest batches and collect up to pageSize + 1 matching docs.
    const matchedDocs: QueryDocumentSnapshot<DocumentData>[] = [];
    let batchCursor = cursor;
    let exhausted = false;
    const batchSize = 25;

    while (matchedDocs.length < pageSize + 1 && !exhausted) {
      const q = batchCursor
        ? query(
            collection(db, LESSONS_COLLECTION),
            orderBy('createdAt', 'desc'),
            startAfter(batchCursor),
            limit(batchSize)
          )
        : query(
            collection(db, LESSONS_COLLECTION),
            orderBy('createdAt', 'desc'),
            limit(batchSize)
          );

      const snap = await getDocs(q);
      if (snap.empty) {
        exhausted = true;
        break;
      }

      for (const docSnap of snap.docs) {
        if (docSnap.data().department === department) {
          matchedDocs.push(docSnap);
          if (matchedDocs.length >= pageSize + 1) {
            break;
          }
        }
      }

      if (snap.docs.length < batchSize) {
        exhausted = true;
      } else {
        batchCursor = snap.docs[snap.docs.length - 1];
      }
    }

    const hasMore = matchedDocs.length > pageSize;
    const pageDocs = matchedDocs.slice(0, pageSize);

    return {
      lessons: pageDocs.map(mapSnapshotToLessonSummary),
      nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

export async function getTotalLessonsStats(): Promise<{
  totalLessons: number;
  totalBytes: number;
  totalMB: string;
}> {
  try {
    const countSnap = await getCountFromServer(collection(db, LESSONS_COLLECTION));
    const totalLessons = countSnap.data().count;

    let totalBytes = 0;
    try {
      const aggSnap = await getAggregateFromServer(collection(db, LESSONS_COLLECTION), {
        totalBytes: sum('totalSize'),
      });
      totalBytes = Number(aggSnap.data().totalBytes || 0);
    } catch {
      totalBytes = 0;
    }

    return {
      totalLessons,
      totalBytes,
      totalMB: (totalBytes / (1024 * 1024)).toFixed(2),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

export async function getDepartmentLessonsCount(department: DepartmentId): Promise<number> {
  try {
    const q = query(
      collection(db, LESSONS_COLLECTION),
      where('department', '==', department)
    );
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

export async function incrementLessonViews(lessonId: string): Promise<void> {
  const path = `${LESSONS_COLLECTION}/${lessonId}`;
  try {
    await updateDoc(doc(db, LESSONS_COLLECTION, lessonId), {
      viewsCount: increment(1),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cacheLessonExplanationInFirestore(
  lessonId: string,
  explanation: LessonExplanation
): Promise<void> {
  const path = `${LESSONS_COLLECTION}/${lessonId}`;
  try {
    await updateDoc(doc(db, LESSONS_COLLECTION, lessonId), {
      cachedExplanation: explanation,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLessonInFirestore(
  existing: LessonSummary,
  updates: {
    title: string;
    teacherName: string;
    department: DepartmentId;
    newFiles?: LessonFileInfo[];
    newTotalSize?: number;
    newExtractedContent?: string;
  },
  teacherToken?: string
): Promise<LessonSummary> {
  const path = `${LESSONS_COLLECTION}/${existing.id}`;
  const cleanTitle = updates.title.trim().slice(0, 200);
  const cleanTeacher = updates.teacherName.trim().slice(0, 120);
  const nextFiles = updates.newFiles && updates.newFiles.length > 0 ? updates.newFiles : existing.files;
  const firstFile = nextFiles[0];
  const nextTotalSize =
    typeof updates.newTotalSize === 'number'
      ? updates.newTotalSize
      : calculateLessonTotalSize(existing);

  const fileName = (
    nextFiles.length > 1
      ? `${firstFile.name} (+${nextFiles.length - 1})`
      : firstFile.name
  ).slice(0, 255);

  const summary = `درس "${cleanTitle}" · قسم ${DEPARTMENT_MAP[existing.department].name} · المدرس: ${cleanTeacher} · عدد الملفات: ${nextFiles.length}`.slice(
    0,
    MAX_SUMMARY_CHARS
  );

  const nextExtracted = (
    updates.newExtractedContent !== undefined
      ? updates.newExtractedContent.trim() || summary
      : existing.extractedContent
  ).slice(0, MAX_EXTRACTED_CONTENT_CHARS);

  const now = new Date().toISOString();

  const updatePayload: Record<string, unknown> = {
    title: cleanTitle,
    teacherName: cleanTeacher,
    summary,
    totalSize: Math.max(0, Math.round(nextTotalSize)),
    fileName,
    fileType: firstFile.fileType,
    mimeType: String(firstFile.mimeType || 'application/octet-stream').slice(0, 120),
    files: sanitizeFilesForFirestore(nextFiles),
    extractedContent: nextExtracted,
    updatedAt: now,
  };

  if (updates.newFiles && updates.newFiles.length > 0) {
    updatePayload.cachedExplanation = deleteField();
  }

  try {
    await updateDoc(doc(db, LESSONS_COLLECTION, existing.id), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  // Delete replaced old files in background
  if (updates.newFiles && updates.newFiles.length > 0) {
    await cleanupLessonFiles(existing.files, teacherToken);
  }

  return {
    ...existing,
    title: cleanTitle,
    teacherName: cleanTeacher,
    summary,
    totalSize: Math.max(0, Math.round(nextTotalSize)),
    fileName,
    fileType: firstFile.fileType,
    mimeType: String(firstFile.mimeType || 'application/octet-stream').slice(0, 120),
    files: nextFiles,
    extractedContent: nextExtracted,
    cachedExplanation: updates.newFiles?.length ? undefined : existing.cachedExplanation,
    updatedAt: now,
    contentPreview: summary,
  };
}

async function cleanupLessonFiles(files: LessonFileInfo[], teacherToken?: string): Promise<void> {
  for (const f of files) {
    if (f.storagePath) {
      try {
        await deleteObject(ref(storage, f.storagePath));
      } catch {
        // Ignore if file already deleted or storage rules prohibit delete
      }
    }
    if (f.storedFileName) {
      const headers: Record<string, string> = {};
      if (teacherToken) headers.Authorization = `Bearer ${teacherToken}`;
      fetch(`/api/files/${encodeURIComponent(f.storedFileName)}`, {
        method: 'DELETE',
        headers,
      }).catch(() => undefined);
    }
  }
}

export async function deleteLessonInFirestore(
  lesson: LessonSummary,
  teacherToken?: string
): Promise<void> {
  const path = `${LESSONS_COLLECTION}/${lesson.id}`;
  try {
    await deleteDoc(doc(db, LESSONS_COLLECTION, lesson.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  await cleanupLessonFiles(lesson.files || [], teacherToken);
}

/**
 * Finds any old/legacy lessons remaining in Firestore (missing teacherId/teacherName,
 * Arabic teacherName, or "اساسيات الذكاء الاصطناعي").
 */
export async function fetchLegacyOldLessons(): Promise<LessonSummary[]> {
  try {
    const snap = await getDocs(collection(db, LESSONS_COLLECTION));
    return snap.docs
      .map(mapSnapshotToLessonSummary)
      .filter((lesson) => isLegacyOrOldLesson(lesson));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

/**
 * Deletes all old/legacy lessons AND the authenticated teacher's lessons (plus all attached files)
 * in a single bulk operation.
 */
export async function deleteAllLessonsInBulk(params: {
  teacher: TeacherProfile;
  teacherToken: string;
}): Promise<number> {
  let allDocs: LessonSummary[] = [];
  try {
    const snap = await getDocs(collection(db, LESSONS_COLLECTION));
    allDocs = snap.docs.map(mapSnapshotToLessonSummary);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }

  const targets = allDocs.filter(
    (lesson) =>
      isLegacyOrOldLesson(lesson) || isLessonOwnedByTeacher(lesson, params.teacher)
  );

  for (const lesson of targets) {
    await deleteLessonInFirestore(lesson, params.teacherToken);
  }

  // Also purge any server-side legacy lessons.json entries and orphaned local upload files
  try {
    await fetch('/api/lessons/purge-legacy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.teacherToken}`,
      },
      body: JSON.stringify({ purgeAll: false }),
    });
  } catch {
    // ignore if offline
  }

  return targets.length;
}

/**
 * Fetches ONLY lessons belonging to the authenticated teacher in their own specialty.
 */
export async function fetchTeacherOwnLessons(teacher: TeacherProfile): Promise<LessonSummary[]> {
  try {
    const q = query(
      collection(db, LESSONS_COLLECTION),
      where('department', '==', teacher.department)
    );
    const snap = await getDocs(q);
    const items = snap.docs
      .map(mapSnapshotToLessonSummary)
      .filter((lesson) => isLessonOwnedByTeacher(lesson, teacher));
    items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

/**
 * Fetches all lessons in a specific department from Firestore so the AI bot
 * has global awareness across all teachers in that department.
 */
export async function fetchDepartmentLessonsForBot(
  department: DepartmentId
): Promise<DepartmentLessonContextItem[]> {
  try {
    const q = query(
      collection(db, LESSONS_COLLECTION),
      where('department', '==', department)
    );
    const snap = await getDocs(q);
    const items: DepartmentLessonContextItem[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: String(d.id || docSnap.id),
        title: String(d.title || ''),
        teacherName: String(d.teacherName || ''),
        department: d.department as DepartmentId,
        summary: String(d.summary || ''),
        extractedContent: String(d.extractedContent || ''),
        createdAt: String(d.createdAt || ''),
        viewsCount: Number(d.viewsCount || 0),
      };
    });

    items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    // Keep total context compact enough for API transfer while preserving full coverage
    const maxTotalChars = 180_000;
    const perLessonCap =
      items.length > 0 ? Math.max(2500, Math.floor(maxTotalChars / items.length)) : maxTotalChars;

    return items.map((item) => ({
      ...item,
      extractedContent: item.extractedContent.slice(0, perLessonCap),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}

/**
 * Fetches all lessons in a specific department ordered newest-to-oldest
 * for the student lesson picker and department files list (metadata only, no file downloads).
 */
export async function fetchAllDepartmentLessons(
  department: DepartmentId
): Promise<LessonSummary[]> {
  try {
    const q = query(
      collection(db, LESSONS_COLLECTION),
      where('department', '==', department)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map(mapSnapshotToLessonSummary);
    items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LESSONS_COLLECTION);
  }
}
