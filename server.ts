import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import type {
  DepartmentId,
  Lesson,
  LessonFileInfo,
  LessonFileType,
  QuizQuestion,
} from './src/types.ts';
import {
  createLesson,
  deleteLesson,
  getLessonById,
  listLessons,
  purgeLegacyLocalLessons,
  readUploadedFileBuffer,
  removeUploadedFile,
  saveUploadedBuffer,
  updateLesson,
} from './server/storage.ts';
import {
  ApiStatusError,
  chatWithLessonBot,
  extractMultipleLessonFiles,
  generateLessonExplanation,
  generateLessonQuiz,
  gradeLessonQuiz,
  isGeminiConfigured,
} from './server/gemini.ts';

const VALID_DEPARTMENTS = new Set<DepartmentId>([
  'graphics',
  'programming',
  'networks',
  'ai_systems',
]);

function isValidEnglishTeacherName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (/[\u0600-\u06FF]/.test(trimmed)) return false;
  return /[A-Za-z]/.test(trimmed) && /^[A-Za-z0-9\s._'-]+$/.test(trimmed);
}

const SESSION_SIGNING_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TEACHER_TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

interface TeacherTokenClaims {
  sub: string;
  name: string;
  department: DepartmentId;
  exp: number;
}

function signTeacherToken(teacher: {
  id: string;
  name: string;
  department: DepartmentId;
}): string {
  const claims: TeacherTokenClaims = {
    sub: teacher.id,
    name: teacher.name,
    department: teacher.department,
    exp: Date.now() + TEACHER_TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyTeacherTokenString(token: string): TeacherTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<TeacherTokenClaims>;
    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.name !== 'string' ||
      !VALID_DEPARTMENTS.has(decoded.department as DepartmentId) ||
      typeof decoded.exp !== 'number' ||
      decoded.exp < Date.now()
    ) {
      return null;
    }
    return decoded as TeacherTokenClaims;
  } catch {
    return null;
  }
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

function requireTeacherAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يجب تسجيل الدخول كمدرس أولاً.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const claims = verifyTeacherTokenString(token);
  if (!claims) {
    res.status(401).json({ error: 'انتهت جلسة المدرس، يرجى تسجيل الدخول مرة أخرى.' });
    return;
  }
  (req as express.Request & { teacherClaims?: TeacherTokenClaims }).teacherClaims = claims;
  next();
}

// Server-side quiz answer key cache keyed by quizSessionId so answers aren't exposed before grading
const quizSessions = new Map<
  string,
  { lessonId: string; questions: QuizQuestion[]; createdAt: number }
>();

function cleanupOldQuizSessions(): void {
  const cutoff = Date.now() - 1000 * 60 * 60 * 4; // 4 hours
  for (const [key, val] of quizSessions.entries()) {
    if (val.createdAt < cutoff) {
      quizSessions.delete(key);
    }
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB per file
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp'];
    const allowedMime =
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/msword' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.mimetype.startsWith('image/');

    if (allowedExt.includes(ext) || allowedMime) {
      cb(null, true);
    } else {
      cb(new Error('يرجى رفع ملفات بصيغة PDF أو Word (.docx) أو صور (PNG, JPG, WEBP).'));
    }
  },
});

const lessonUploadFields = upload.fields([
  { name: 'files', maxCount: 10 },
  { name: 'file', maxCount: 1 },
]);

function collectUploadedFiles(req: express.Request): Express.Multer.File[] {
  const collected: Express.Multer.File[] = [];
  const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (filesMap?.files) collected.push(...filesMap.files);
  if (filesMap?.file) collected.push(...filesMap.file);
  if (req.file) collected.push(req.file);
  return collected;
}

function getSafeExtension(originalName: string, mimeType: string): string {
  const ext = path.extname(originalName).toLowerCase();
  if (['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    return ext;
  }
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType.includes('wordprocessingml')) return '.docx';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  return '.jpg';
}

function decodeOriginalFilename(rawName: string): string {
  const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
  return /[\u0600-\u06FF]/.test(decoded) ? decoded : rawName;
}

async function processMultipleFiles(uploadedFiles: Express.Multer.File[]): Promise<{
  filesInfo: LessonFileInfo[];
  combinedText: string;
  primaryFileName: string;
  primaryFileType: LessonFileType;
  primaryMimeType: string;
  primaryStoredFileName: string;
  warning?: string;
}> {
  const decodedNames = uploadedFiles.map((f) => decodeOriginalFilename(f.originalname));
  const extractionResult = await extractMultipleLessonFiles(
    uploadedFiles.map((file, idx) => ({
      buffer: file.buffer,
      mimeType: file.mimetype,
      originalName: decodedNames[idx],
    }))
  );

  const filesInfo: LessonFileInfo[] = uploadedFiles.map((file, idx) => {
    const displayName = decodedNames[idx];
    const safeExt = getSafeExtension(displayName, file.mimetype);
    const storedFileName = saveUploadedBuffer(file.buffer, safeExt);
    const fileType = extractionResult.perFileTypes[idx];

    return {
      name: displayName,
      size: file.size,
      fileType,
      mimeType: file.mimetype,
      storedFileName,
    };
  });

  const first = filesInfo[0];
  return {
    filesInfo,
    combinedText: extractionResult.combinedText,
    primaryFileName:
      filesInfo.length > 1 ? `${first.name} (+${filesInfo.length - 1})` : first.name,
    primaryFileType: first.fileType,
    primaryMimeType: first.mimeType,
    primaryStoredFileName: first.storedFileName || '',
    warning: extractionResult.warning,
  };
}

async function resolveLessonForAi(req: express.Request): Promise<Lesson | undefined> {
  const id = String(req.params.id || '');
  const existing = getLessonById(id);

  // If saved on disk and extraction was previously deferred due to quota, retry local/batched extraction now
  if (
    existing &&
    existing.extractedContent.includes('سيتم تحليله بالذكاء الاصطناعي عند الفتح') &&
    existing.files &&
    existing.files.length > 0
  ) {
    const fileInputs = existing.files
      .map((f) => {
        const buf = f.storedFileName ? readUploadedFileBuffer(f.storedFileName) : null;
        return buf ? { buffer: buf, mimeType: f.mimeType, originalName: f.name } : null;
      })
      .filter((x): x is { buffer: Buffer; mimeType: string; originalName: string } => x !== null);

    if (fileInputs.length > 0) {
      const reExtracted = await extractMultipleLessonFiles(fileInputs);
      if (!reExtracted.warning && reExtracted.combinedText.trim().length > 20) {
        const updated = updateLesson(existing.id, {
          extractedContent: reExtracted.combinedText,
        });
        if (updated) return updated;
      }
    }
  }

  if (existing && existing.extractedContent && existing.extractedContent.trim().length > 20) {
    return existing;
  }

  // Fallback to client-provided lesson record from Firestore
  const bodyLesson = req.body?.lesson;
  if (
    bodyLesson &&
    typeof bodyLesson === 'object' &&
    typeof bodyLesson.title === 'string' &&
    typeof bodyLesson.teacherName === 'string' &&
    VALID_DEPARTMENTS.has(bodyLesson.department)
  ) {
    const fallbackContent =
      typeof bodyLesson.extractedContent === 'string' && bodyLesson.extractedContent.trim()
        ? bodyLesson.extractedContent
        : existing?.extractedContent ||
          `عنوان الدرس: ${bodyLesson.title}\nاسم المدرس: ${bodyLesson.teacherName}\nالملفات المرفقة: ${(
            bodyLesson.files || []
          )
            .map((f: { name?: string }) => f.name)
            .filter(Boolean)
            .join('، ')}`;

    return {
      id: id || String(bodyLesson.id || crypto.randomUUID()),
      title: bodyLesson.title,
      teacherName: bodyLesson.teacherName,
      department: bodyLesson.department,
      summary: String(bodyLesson.summary || ''),
      totalSize: Number(bodyLesson.totalSize || 0),
      fileName: String(bodyLesson.fileName || ''),
      fileType: bodyLesson.fileType || 'pdf',
      mimeType: String(bodyLesson.mimeType || 'application/pdf'),
      storedFileName: existing?.storedFileName || '',
      files: Array.isArray(bodyLesson.files) ? bodyLesson.files : existing?.files || [],
      extractedContent: fallbackContent,
      viewsCount: Number(bodyLesson.viewsCount || 0),
      createdAt: String(bodyLesson.createdAt || new Date().toISOString()),
      updatedAt: String(bodyLesson.updatedAt || new Date().toISOString()),
    };
  }

  return existing;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'حدث خطأ غير متوقع في الخادم.';
}

function sendRouteError(res: express.Response, err: unknown, label: string): void {
  const status = err instanceof ApiStatusError ? err.statusCode : 500;
  if (status >= 500) {
    console.error(`${label}:`, err);
  }
  res.status(status).json({ error: getErrorMessage(err) });
}

export async function createApp(): Promise<express.Express> {
  const app = express();

  app.use(express.json({ limit: '4mb' }));

  // Check whether Gemini AI service has a valid API key configured on the server
  app.get('/api/ai/status', (_req, res) => {
    res.json({ configured: isGeminiConfigured() });
  });

  // Teacher auth helper routes: scrypt password hashing + timing-safe verification + HMAC session token
  app.post('/api/teachers/hash-password', (req, res) => {
    const teacherId = String(req.body?.teacherId || '').trim();
    const teacherName = String(req.body?.teacherName || '').trim();
    const department = String(req.body?.department || '').trim() as DepartmentId;
    const password = String(req.body?.password || '');

    if (!teacherId || !/^[a-zA-Z0-9_\-]+$/.test(teacherId) || teacherId.length > 128) {
      return res.status(400).json({ error: 'معرف المدرس غير صالح.' });
    }
    if (!isValidEnglishTeacherName(teacherName)) {
      return res.status(400).json({
        error: 'يرجى كتابة اسم المدرس بالإنجليزية فقط (مثال: Amani).',
      });
    }
    if (!VALID_DEPARTMENTS.has(department)) {
      return res.status(400).json({ error: 'يرجى اختيار التخصص الصحيح.' });
    }
    if (password.trim().length < 4 || password.length > 128) {
      return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
    }

    const passwordHash = hashPasswordScrypt(password);
    const token = signTeacherToken({ id: teacherId, name: teacherName, department });
    res.json({ passwordHash, token });
  });

  app.post('/api/teachers/verify-password', (req, res) => {
    const teacherId = String(req.body?.teacherId || '').trim();
    const teacherName = String(req.body?.teacherName || '').trim();
    const department = String(req.body?.department || '').trim() as DepartmentId;
    const password = String(req.body?.password || '');
    const passwordHash = String(req.body?.passwordHash || '');

    if (
      !teacherId ||
      !teacherName ||
      !VALID_DEPARTMENTS.has(department) ||
      !password ||
      !passwordHash
    ) {
      return res.status(401).json({ valid: false, error: 'الاسم أو كلمة المرور غلط' });
    }

    const valid = verifyPasswordScrypt(password, passwordHash);
    if (!valid) {
      return res.status(401).json({ valid: false, error: 'الاسم أو كلمة المرور غلط' });
    }

    const token = signTeacherToken({ id: teacherId, name: teacherName, department });
    res.json({ valid: true, token });
  });

  // List lessons (optionally filtered strictly by department, sorted newest to oldest)
  app.get('/api/lessons', (req, res) => {
    const dept = req.query.department as string | undefined;
    if (dept && !VALID_DEPARTMENTS.has(dept as DepartmentId)) {
      return res.status(400).json({ error: 'القسم المطلوب غير صالح.' });
    }
    const lessons = listLessons(dept as DepartmentId | undefined);
    res.json({ lessons });
  });

  // Extract text from lesson files for Firestore AI context (requires authenticated teacher)
  app.post('/api/extract', requireTeacherAuth, lessonUploadFields, async (req, res) => {
    try {
      const uploadedFiles = collectUploadedFiles(req);
      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'لم يتم إرفاق ملفات لاستخراج النص.' });
      }
      const decodedNames = uploadedFiles.map((f) => decodeOriginalFilename(f.originalname));
      const extraction = await extractMultipleLessonFiles(
        uploadedFiles.map((file, idx) => ({
          buffer: file.buffer,
          mimeType: file.mimetype,
          originalName: decodedNames[idx],
        }))
      );
      res.json({
        combinedText: extraction.combinedText,
        contentPreview: extraction.combinedText.slice(0, 140).replace(/\s+/g, ' ').trim(),
        perFileTypes: extraction.perFileTypes,
        warning: extraction.warning,
      });
    } catch (err) {
      sendRouteError(res, err, 'Extract text error');
    }
  });

  // Persistent HTTP file upload/download endpoints (upload requires authenticated teacher)
  app.post('/api/files/upload', requireTeacherAuth, upload.single('file'), (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'يرجى اختيار ملف للرفع.' });
      }
      const displayName = decodeOriginalFilename(file.originalname);
      const safeExt = getSafeExtension(displayName, file.mimetype);
      const storedFileName = saveUploadedBuffer(file.buffer, safeExt);
      res.status(201).json({
        storedFileName,
        downloadUrl: `/api/files/${encodeURIComponent(storedFileName)}`,
      });
    } catch (err) {
      sendRouteError(res, err, 'File upload error');
    }
  });

  app.get('/api/files/:storedName', (req, res) => {
    const rawName = String(req.params.storedName || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    const buf = readUploadedFileBuffer(rawName);
    if (!buf) {
      return res.status(404).json({ error: 'الملف غير موجود.' });
    }
    const ext = path.extname(rawName).toLowerCase();
    const mime =
      ext === '.pdf'
        ? 'application/pdf'
        : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : ext === '.doc'
        ? 'application/msword'
        : 'application/octet-stream';

    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buf);
  });

  app.delete('/api/files/:storedName', requireTeacherAuth, (req, res) => {
    const rawName = String(req.params.storedName || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    removeUploadedFile(rawName);
    res.json({ success: true });
  });

  // Upload and publish a new lesson (requires authenticated teacher)
  app.post('/api/lessons', requireTeacherAuth, lessonUploadFields, async (req, res) => {
    try {
      const teacherName = String(req.body.teacherName || '').trim();
      const department = String(req.body.department || '').trim() as DepartmentId;
      const title = String(req.body.title || '').trim();
      const clientLessonId = String(req.body.id || '').trim();
      const uploadedFiles = collectUploadedFiles(req);

      if (!teacherName) {
        return res.status(400).json({ error: 'يرجى كتابة اسم المدرس.' });
      }
      if (!VALID_DEPARTMENTS.has(department)) {
        return res.status(400).json({ error: 'يرجى اختيار القسم الصحيح.' });
      }
      if (!title) {
        return res.status(400).json({ error: 'يرجى كتابة عنوان الدرس.' });
      }
      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'يرجى رفع ملف الدرس (PDF أو Word أو صورة).' });
      }

      const processed = await processMultipleFiles(uploadedFiles);
      const now = new Date().toISOString();

      const created = createLesson({
        id: clientLessonId || crypto.randomUUID(),
        teacherName,
        department,
        title,
        summary: `درس "${title}"`,
        totalSize: processed.filesInfo.reduce((acc, f) => acc + f.size, 0),
        fileName: processed.primaryFileName,
        fileType: processed.primaryFileType,
        mimeType: processed.primaryMimeType,
        storedFileName: processed.primaryStoredFileName,
        files: processed.filesInfo,
        extractedContent: processed.combinedText,
        viewsCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      const { storedFileName: _s, ...summary } = created;
      res.status(201).json({
        lesson: {
          ...summary,
          contentPreview: created.extractedContent.slice(0, 140).replace(/\s+/g, ' ').trim(),
        },
      });
    } catch (err) {
      console.error('Upload lesson error:', err);
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  // Update lesson metadata or replace files (requires authenticated teacher)
  app.put('/api/lessons/:id', requireTeacherAuth, lessonUploadFields, async (req, res) => {
    try {
      const id = String(req.params.id || '');
      const existing = getLessonById(id);
      const uploadedFiles = collectUploadedFiles(req);

      const teacherName = String(req.body.teacherName ?? existing?.teacherName ?? '').trim();
      const department = String(
        req.body.department ?? existing?.department ?? ''
      ).trim() as DepartmentId;
      const title = String(req.body.title ?? existing?.title ?? '').trim();

      if (!teacherName || !title || !VALID_DEPARTMENTS.has(department)) {
        return res.status(400).json({ error: 'تأكد من تعبئة اسم المدرس وعنوان الدرس والقسم.' });
      }

      if (!existing) {
        // Lesson existed in localStorage only; recreate cleanly on server if needed
        const now = new Date().toISOString();
        const processed =
          uploadedFiles.length > 0 ? await processMultipleFiles(uploadedFiles) : null;
        const recreated = createLesson({
          id,
          teacherName,
          department,
          title,
          summary: `درس "${title}"`,
          totalSize: processed?.filesInfo.reduce((acc, f) => acc + f.size, 0) || 0,
          fileName: processed?.primaryFileName || String(req.body.fileName || title),
          fileType: processed?.primaryFileType || 'pdf',
          mimeType: processed?.primaryMimeType || 'application/pdf',
          storedFileName: processed?.primaryStoredFileName || '',
          files: processed?.filesInfo || [],
          extractedContent: processed?.combinedText || '',
          viewsCount: 0,
          createdAt: now,
          updatedAt: now,
        });
        const { storedFileName: _s, ...summary } = recreated;
        return res.json({
          lesson: {
            ...summary,
            contentPreview: recreated.extractedContent.slice(0, 140).replace(/\s+/g, ' ').trim(),
          },
        });
      }

      let fileUpdates: Partial<Lesson> = {};
      if (uploadedFiles.length > 0) {
        const processed = await processMultipleFiles(uploadedFiles);
        fileUpdates = {
          fileName: processed.primaryFileName,
          fileType: processed.primaryFileType,
          mimeType: processed.primaryMimeType,
          storedFileName: processed.primaryStoredFileName,
          files: processed.filesInfo,
          extractedContent: processed.combinedText,
        };
      }

      const updated = updateLesson(id, {
        teacherName,
        department,
        title,
        ...fileUpdates,
      });

      if (!updated) {
        return res.status(404).json({ error: 'تعذر تحديث الدرس.' });
      }

      const { storedFileName: _s, ...summary } = updated;
      res.json({
        lesson: {
          ...summary,
          contentPreview: updated.extractedContent.slice(0, 140).replace(/\s+/g, ' ').trim(),
        },
      });
    } catch (err) {
      console.error('Update lesson error:', err);
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  // Bulk purge legacy local lessons and orphaned uploaded files (requires authenticated teacher)
  app.post('/api/lessons/purge-legacy', requireTeacherAuth, (req, res) => {
    const purgeAll = Boolean(req.body?.purgeAll);
    const result = purgeLegacyLocalLessons(purgeAll);
    res.json({ success: true, ...result });
  });

  // Delete lesson (requires authenticated teacher)
  app.delete('/api/lessons/:id', requireTeacherAuth, (req, res) => {
    const id = String(req.params.id || '');
    deleteLesson(id);
    res.json({ success: true });
  });

  // Student: Explain selected lesson simply (intro, points, example, summary)
  app.post('/api/lessons/:id/explain', async (req, res) => {
    try {
      const lesson = await resolveLessonForAi(req);
      if (!lesson) {
        return res.status(404).json({ error: 'الدرس غير موجود.' });
      }
      const cached = lesson.cachedExplanation as unknown as
        | { introduction?: unknown; points?: unknown }
        | undefined;
      if (
        cached &&
        typeof cached.introduction === 'string' &&
        Array.isArray(cached.points)
      ) {
        return res.json({ explanation: lesson.cachedExplanation });
      }
      const explanation = await generateLessonExplanation(lesson);
      updateLesson(lesson.id, { cachedExplanation: explanation });
      res.json({ explanation });
    } catch (err) {
      sendRouteError(res, err, 'Explain lesson error');
    }
  });

  // Student: Ask Bot (WhatsApp-style Q&A strictly from this selected lesson only)
  app.post('/api/lessons/:id/chat', async (req, res) => {
    try {
      const lesson = await resolveLessonForAi(req);
      if (!lesson) {
        return res.status(404).json({ error: 'الدرس غير موجود.' });
      }
      const studentName = String(req.body.studentName || 'طالبنا').trim();
      const message = String(req.body.message || '').trim();
      const history = Array.isArray(req.body.history) ? req.body.history : [];

      if (!message) {
        return res.status(400).json({ error: 'يرجى كتابة سؤالك أولاً.' });
      }

      const safeHistory = history
        .filter(
          (item: unknown): item is { role: 'user' | 'model'; text: string } =>
            typeof item === 'object' &&
            item !== null &&
            ((item as { role?: string }).role === 'user' ||
              (item as { role?: string }).role === 'model') &&
            typeof (item as { text?: unknown }).text === 'string'
        )
        .slice(-16);

      const reply = await chatWithLessonBot(
        lesson,
        studentName,
        safeHistory,
        message
      );
      res.json({ reply });
    } catch (err) {
      sendRouteError(res, err, 'Chat error');
    }
  });

  // Student: Generate 5-question MCQ quiz strictly from selected lesson
  app.post('/api/lessons/:id/quiz', async (req, res) => {
    try {
      cleanupOldQuizSessions();
      const lesson = await resolveLessonForAi(req);
      if (!lesson) {
        return res.status(404).json({ error: 'الدرس غير موجود.' });
      }
      const questions = await generateLessonQuiz(lesson);
      const quizSessionId = crypto.randomUUID();
      quizSessions.set(quizSessionId, {
        lessonId: lesson.id,
        questions,
        createdAt: Date.now(),
      });

      res.json({ quizSessionId, questions });
    } catch (err) {
      sendRouteError(res, err, 'Quiz generation error');
    }
  });

  // Student: Grade quiz out of 10 with review references
  app.post('/api/lessons/:id/grade', async (req, res) => {
    try {
      const lesson = await resolveLessonForAi(req);
      if (!lesson) {
        return res.status(404).json({ error: 'الدرس غير موجود.' });
      }
      const quizSessionId = String(req.body.quizSessionId || '');
      const studentName = String(req.body.studentName || 'طالبنا').trim();
      const answers =
        typeof req.body.answers === 'object' && req.body.answers !== null
          ? (req.body.answers as Record<string, string>)
          : {};

      const session = quizSessions.get(quizSessionId);
      if (!session || session.lessonId !== lesson.id) {
        return res.status(400).json({ error: 'انتهت جلسة الاختبار، يرجى إنشاء اختبار جديد.' });
      }

      const grading = await gradeLessonQuiz(lesson, studentName, session.questions, answers);
      res.json({ grading });
    } catch (err) {
      sendRouteError(res, err, 'Quiz grading error');
    }
  });

  // Multer / express error handler
  app.use(
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res
            .status(400)
            .json({ error: 'حجم أحد الملفات كبير جداً. الحد الأقصى المسموح هو 20 ميجابايت.' });
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return res.status(400).json({ error: 'الحد الأقصى هو 10 ملفات في المرة الواحدة.' });
        }
        return res.status(400).json({ error: err.message });
      }
      if (err instanceof Error) {
        return res.status(400).json({ error: err.message });
      }
      next(err);
    }
  );

  // Vite middleware for dev, static dist for standalone Node production (skip on Vercel serverless)
  const isVercel = Boolean(process.env.VERCEL);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isVercel) {
    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        const indexHtml = path.resolve(distDir, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.sendFile(indexHtml);
        } else {
          res.status(404).send('Build not found');
        }
      });
    }
  }

  return app;
}

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT) || 3000;
  createApp().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`GTI Smart Tutor server running on http://0.0.0.0:${PORT}`);
    });
  });
}
