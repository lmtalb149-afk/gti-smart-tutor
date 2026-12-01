import { GoogleGenAI, Type } from '@google/genai';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import type {
  ChatMessage,
  DepartmentId,
  Lesson,
  LessonExplanation,
  LessonFileType,
  QuizGradingResponse,
  QuizQuestion,
} from '../src/types.ts';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export class ApiStatusError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getResolvedGeminiApiKey(): string {
  const candidates = [
    process.env.VITE_GEMINI_API_KEY,
    process.env.GEMINI_API_KEY,
  ];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (trimmed && trimmed !== 'MY_GEMINI_API_KEY') {
      return trimmed;
    }
  }
  return '';
}

export function isGeminiConfigured(): boolean {
  return getResolvedGeminiApiKey().length > 0;
}

function getAiClient(): GoogleGenAI {
  const apiKey = getResolvedGeminiApiKey();
  if (!apiKey) {
    throw new ApiStatusError(
      503,
      'خدمة الشرح غير مفعلة، تواصل مع المدرس'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('quota') ||
    msg.includes('rate-limit')
  );
}

function formatFriendlyGeminiError(err: unknown): ApiStatusError {
  if (err instanceof ApiStatusError) return err;
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (isQuotaOrRateLimitError(err)) {
    return new ApiStatusError(
      429,
      'تم تجاوز الحد المسموح للطلبات في الدقيقة على الباقة المجانية. انتظر نصف دقيقة ثم أعد المحاولة، أو قم بترقية مفتاح API من لوحة Settings > Secrets.'
    );
  }
  if (
    rawMsg.includes('403') ||
    rawMsg.includes('PERMISSION_DENIED') ||
    rawMsg.includes('API_KEY_INVALID')
  ) {
    return new ApiStatusError(
      403,
      'مفتاح GEMINI_API_KEY غير صالح أو غير مفعل. يرجى التحقق من المفتاح في لوحة Settings > Secrets.'
    );
  }
  if (rawMsg.includes('404') || rawMsg.includes('NOT_FOUND')) {
    return new ApiStatusError(404, 'النموذج المطلوب غير متاح حالياً. يرجى المحاولة لاحقاً.');
  }
  return new ApiStatusError(
    500,
    err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمساعد الذكي.'
  );
}

async function generateWithModelFallback<T>(
  runner: (model: string) => Promise<T>
): Promise<T> {
  const modelsToTry = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastErr: unknown;

  for (let m = 0; m < modelsToTry.length; m += 1) {
    const model = modelsToTry[m];
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      try {
        return await runner(model);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE');
        if (isTransient && attempt === 0) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        // On 429 rate-limit, immediately fall back to the next free-tier model if available
        if (isQuotaOrRateLimitError(err) && m < modelsToTry.length - 1) {
          break;
        }
        throw formatFriendlyGeminiError(err);
      }
    }
  }

  throw formatFriendlyGeminiError(lastErr);
}

function getDepartmentSystemPersona(department: DepartmentId): string {
  switch (department) {
    case 'graphics':
      return `أنت مدرس جرافيكس محترف في معهد GTI للتدريب والتأهيل في صنعاء.
تخصصك هو شرح برامج الفوتوشوب (Photoshop) والإليستريتور (Illustrator) وتصميم الشعارات والهوية البصرية.
اشرح المفاهيم التصميمية وأدوات التصميم بناءً على محتوى الدرس المرفوع فقط.`;
    case 'programming':
      return `أنت مدرس برمجة محترف في معهد GTI للتدريب والتأهيل في صنعاء.
تخصصك هو شرح البرمجة والأكواد سطر سطر، وتوضيح منطق التنفيذ مع إعطاء أمثلة كود عملية مستندة على محتوى الدرس المرفوع فقط.`;
    case 'networks':
      return `أنت مهندس شبكات محترف في معهد GTI للتدريب والتأهيل في صنعاء.
تخصصك هو شرح شبكات CCNA والألياف الضوئية (Fiber) وشبكات الجيل الخامس (5G) بأمثلة واقعية قريبة من بيئة العمل في اليمن، مع الالتزام الكامل بمحتوى الدرس المرفوع فقط.`;
    case 'ai_systems':
      return `أنت مدرس أنظمة وذكاء اصطناعي محترف في معهد GTI للتدريب والتأهيل في صنعاء.
تخصصك هو شرح الرخصة الدولية لقيادة الحاسوب (ICDL) والأنظمة المحاسبية والذكاء الاصطناعي بأسلوب عملي مبسط، مع الالتزام الكامل بمحتوى الدرس المرفوع فقط.`;
  }
}

function buildStrictBaseInstruction(lesson: Lesson): string {
  return `أنت بوت معهد GTI للتدريب والتأهيل في صنعاء، واسمك "مدرس GTI الذكي".
${getDepartmentSystemPersona(lesson.department)}

القواعد الصارمة التي لا يجوز مخالفتها أبداً:
1. التزم حصرياً ومئة بالمئة بمحتوى الدرس المرفوع أدناه فقط (عنوان الدرس: "${lesson.title}"، المدرس: "${lesson.teacherName}").
2. يُمنع منعاً باتاً جلب معلومات أو مواضيع من خارج الدرس المرفوع أو خلط دروس الأقسام الأخرى.
3. اشرح بلهجة يمنية بسيطة ومحترمة وقريبة من الطالب، وبأسلوب سهل ومرتب خطوة خطوة.
4. استخدم أمثلة واقعية من اليمن (مثل المشاريع المحلية في صنعاء، المحلات التجارية، شركات الاتصالات، أو بيئة العمل اليمنية) لتقريب المعنى دون الخروج عن موضوع الدرس.
5. عند الإشارة لأي فقرة، اذكر رقم الصفحة أو القسم الموجود في النص (مثل: صفحة 1 أو قسم 2).`;
}

export interface FileInputForExtraction {
  buffer: Buffer;
  mimeType: string;
  originalName: string;
}

function inferType(originalName: string, mimeType: string): LessonFileType {
  const lower = originalName.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.doc') ||
    lower.endsWith('.docx') ||
    mimeType.includes('word') ||
    mimeType === 'application/msword'
  ) {
    return 'word';
  }
  return 'image';
}

async function extractPdfTextLocally(buffer: Buffer): Promise<string | null> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: false });
    if (Array.isArray(text)) {
      const pages = text
        .map((pageStr, idx) => {
          const clean = String(pageStr || '').trim();
          return clean ? `[صفحة ${idx + 1}]\n${clean}` : '';
        })
        .filter(Boolean);
      const joined = pages.join('\n\n').trim();
      // If PDF has enough selectable text (>= 40 chars), no Gemini call is needed!
      return joined.replace(/\[صفحة \d+\]/g, '').trim().length >= 40 ? joined : null;
    }
    const single = String(text || '').trim();
    return single.length >= 40 ? `[صفحة 1]\n${single}` : null;
  } catch {
    return null;
  }
}

async function extractWordTextLocally(
  buffer: Buffer,
  mimeType: string,
  originalName: string
): Promise<string | null> {
  const lowerName = originalName.toLowerCase();
  if (
    lowerName.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const raw = (result.value || '').trim();
    if (!raw || raw.length < 15) return null;

    const paragraphs = raw.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    let pageNum = 1;
    for (const para of paragraphs) {
      if ((current + '\n' + para).length > 1600 && current.length > 0) {
        chunks.push(`[صفحة ${pageNum}]\n${current}`);
        pageNum += 1;
        current = para;
      } else {
        current = current ? `${current}\n${para}` : para;
      }
    }
    if (current) {
      chunks.push(`[صفحة ${pageNum}]\n${current}`);
    }
    return chunks.join('\n\n');
  }

  // Legacy .doc fallback
  const utf8 = buffer
    .toString('utf-8')
    .replace(/[^\u0600-\u06FF\w\s.,:;!?()\-\n/\\+=*{}[\]"'<>@#$%&]/g, ' ');
  const cleaned = utf8.replace(/\s{3,}/g, '\n').trim();
  return cleaned.length >= 40 ? `[صفحة 1]\n${cleaned}` : null;
}

/**
 * Extracts text from multiple lesson files using zero-quota local parsers first
 * (unpdf for PDFs, mammoth for Word), and batches any remaining scanned PDFs or images
 * into a SINGLE Gemini call so free-tier RPM limits are respected.
 */
export async function extractMultipleLessonFiles(
  inputs: FileInputForExtraction[]
): Promise<{
  perFileTypes: LessonFileType[];
  combinedText: string;
  warning?: string;
}> {
  const perFileTypes: LessonFileType[] = inputs.map((f) =>
    inferType(f.originalName, f.mimeType)
  );
  const extractedMap = new Map<number, string>();
  const multimodalPending: Array<{
    index: number;
    originalName: string;
    mimeType: string;
    data: string;
  }> = [];

  for (let i = 0; i < inputs.length; i += 1) {
    const item = inputs[i];
    const fileType = perFileTypes[i];

    if (fileType === 'word') {
      try {
        const text = await extractWordTextLocally(
          item.buffer,
          item.mimeType,
          item.originalName
        );
        if (text) {
          extractedMap.set(i, text);
          continue;
        }
      } catch {
        // Fall through to fallback note
      }
      extractedMap.set(i, `[صفحة 1]\nملف وورد: ${item.originalName}`);
    } else if (fileType === 'pdf') {
      const localPdfText = await extractPdfTextLocally(item.buffer);
      if (localPdfText) {
        extractedMap.set(i, localPdfText);
      } else {
        // Scanned / image-based PDF -> queue for single batched Gemini call
        multimodalPending.push({
          index: i,
          originalName: item.originalName,
          mimeType: 'application/pdf',
          data: item.buffer.toString('base64'),
        });
      }
    } else {
      // Image file -> queue for single batched Gemini call
      const lower = item.originalName.toLowerCase();
      const normalizedMime = item.mimeType.startsWith('image/')
        ? item.mimeType
        : lower.endsWith('.png')
        ? 'image/png'
        : lower.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';

      multimodalPending.push({
        index: i,
        originalName: item.originalName,
        mimeType: normalizedMime,
        data: item.buffer.toString('base64'),
      });
    }
  }

  let warning: string | undefined;

  if (multimodalPending.length > 0) {
    try {
      const ai = getAiClient();
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];

      for (const pending of multimodalPending) {
        parts.push({
          text: `--- الملف (${pending.originalName}) ---`,
        });
        parts.push({
          inlineData: {
            mimeType: pending.mimeType,
            data: pending.data,
          },
        });
      }

      parts.push({
        text: `اقرأ جميع الملفات/الصور المرفقة أعلاه بدقة متناهية.
استخرج كل النصوص، العناوين، التعريفات، القوائم، الجداول، والأكواد البرمجية الموجودة في كل ملف كما هي، واكتب قبل كل ملف هذا السطر تماماً:
--- الملف (<اسم الملف كما ورد أعلاه>) ---
مع تقسيم الصفحات داخل كل ملف بعلامات مثل [صفحة 1] و [صفحة 2].`,
      });

      const response = await generateWithModelFallback((model) =>
        ai.models.generateContent({
          model,
          contents: { parts },
        })
      );

      const batchText = (response.text ?? '').trim();
      if (batchText) {
        for (let j = 0; j < multimodalPending.length; j += 1) {
          const current = multimodalPending[j];
          const escapedName = current.originalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const markerRegex = new RegExp(`---\\s*الملف\\s*\\(${escapedName}\\)\\s*---`, 'i');
          const match = markerRegex.exec(batchText);

          if (match) {
            const startPos = match.index + match[0].length;
            let endPos = batchText.length;
            for (let k = j + 1; k < multimodalPending.length; k += 1) {
              const nextEscaped = multimodalPending[k].originalName.replace(
                /[.*+?^${}()|[\]\\]/g,
                '\\$&'
              );
              const nextMatch = new RegExp(
                `---\\s*الملف\\s*\\(${nextEscaped}\\)\\s*---`,
                'i'
              ).exec(batchText.slice(startPos));
              if (nextMatch) {
                endPos = startPos + nextMatch.index;
                break;
              }
            }
            const sliceText = batchText.slice(startPos, endPos).trim();
            extractedMap.set(
              current.index,
              sliceText || `ملف مرفق: ${current.originalName}`
            );
          } else if (j === 0) {
            extractedMap.set(current.index, batchText);
          } else {
            extractedMap.set(
              current.index,
              `ملف مرفق: ${current.originalName} (ضمن الدفعة المرفوعة)`
            );
          }
        }
      }
    } catch (err) {
      warning = formatFriendlyGeminiError(err).message;
      for (const pending of multimodalPending) {
        extractedMap.set(
          pending.index,
          `[صفحة 1]\nملف مرفق: ${pending.originalName} (سيتم تحليله بالذكاء الاصطناعي عند الفتح)`
        );
      }
    }
  }

  const orderedParts = inputs.map((item, idx) => {
    const content = extractedMap.get(idx) || `ملف مرفق: ${item.originalName}`;
    return inputs.length > 1
      ? `=== الملف ${idx + 1}: ${item.originalName} ===\n${content}`
      : content;
  });

  return {
    perFileTypes,
    combinedText: orderedParts.join('\n\n'),
    warning,
  };
}

export async function generateLessonExplanation(lesson: Lesson): Promise<LessonExplanation> {
  const ai = getAiClient();
  const extraProgrammingNote =
    lesson.department === 'programming'
      ? 'بما أن القسم برمجة، اشرح أي كود وارد في الدرس سطراً بسطر، وضع مثالاً برمجياً واضحاً في حقل codeExample عندما يوجد كود.'
      : 'اجعل حقل codeExample فارغاً إلا إذا ورد أمر أو صيغة تقنية في الدرس (مثل أوامر شبكات CCNA أو دوال Excel).';

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `اشرح الدرس المختار التالي فقط للطالب بطريقة بسيطة جداً وواضحة مثل ما يشرح المدرس لطالب، وقسّمه إلى: (مقدمة، شرح النقاط، مثال، خلاصة)، بالاعتماد حصرياً على نص الدرس المرفوع أدناه:

--- نص الدرس ("${lesson.title}") ---
${lesson.extractedContent}
--- نهاية نص الدرس ---`,
      config: {
        systemInstruction: `${buildStrictBaseInstruction(lesson)}
${extraProgrammingNote}
التزم بالهيكل التالي حرفياً دون الخروج عن الدرس المختار:
1. introduction (مقدمة): مقدمة بسيطة وودودة تمهّد لموضوع هذا الدرس فقط.
2. points (شرح النقاط): قائمة نقاط الدرس الأساسية مشروحة ببساطة مثل شرح المدرس لطالبه، مع رقم الصفحة/الجزء إن وُجد.
3. example (مثال): مثال عملي واحد واضح ومرتبط بالدرس المختار (مع كود تطبيقي إن وجد في الدرس).
4. summary (خلاصة): خلاصة قصيرة ومركزة لأهم ما تعلمه الطالب في هذا الدرس فقط.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            introduction: {
              type: Type.STRING,
              description: 'مقدمة مبسطة ومشجعة عن الدرس المختار فقط',
            },
            points: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING, description: 'عنوان النقطة' },
                  explanation: {
                    type: Type.STRING,
                    description: 'شرح النقطة ببساطة مثل ما يشرح المدرس لطالب',
                  },
                  pageRef: {
                    type: Type.STRING,
                    description: 'المرجع في الدرس مثل: صفحة 1',
                  },
                  codeExample: {
                    type: Type.STRING,
                    description: 'مثال كود أو أمر من الدرس إن وجد، وإلا نص فارغ',
                  },
                },
                required: ['title', 'explanation'],
              },
            },
            example: {
              type: Type.OBJECT,
              properties: {
                text: {
                  type: Type.STRING,
                  description: 'مثال عملي واضح من واقعنا في اليمن يوضح فكرة الدرس المختار',
                },
                codeExample: {
                  type: Type.STRING,
                  description: 'مثال كود تطبيقي مرتبط بالمثال إن وجد في الدرس، وإلا نص فارغ',
                },
              },
              required: ['text'],
            },
            summary: {
              type: Type.STRING,
              description: 'خلاصة مركزة لأهم أفكار الدرس المختار فقط',
            },
          },
          required: ['introduction', 'points', 'example', 'summary'],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as LessonExplanation;
  return parsed;
}

export async function chatWithLessonBot(
  lesson: Lesson,
  studentName: string,
  history: Pick<ChatMessage, 'role' | 'text'>[],
  userMessage: string
): Promise<string> {
  const ai = getAiClient();

  const systemInstruction = `${buildStrictBaseInstruction(lesson)}

أنت الآن في محادثة مباشرة مع الطالب "${studentName}" حول **هذا الدرس المختار فقط**:
- عنوان الدرس: "${lesson.title}"
- المدرس: "${lesson.teacherName}"

تعليمات المحادثة الصارمة (ممنوع مخالفتها):
1. أنت تتكلم الآن عن درس "${lesson.title}" فقط لا غير. يُمنع منعاً باتاً خلط هذا الدرس مع أي درس آخر أو الإجابة بمعلومات من خارج نص هذا الدرس.
2. أجب على سؤال الطالب بالاعتماد على نص الدرس المرفوع أدناه فقط بأسلوب مبسط وواضح مثل شرح المدرس للطالب.
3. إذا سأل الطالب أي سؤال خارج محتوى هذا الدرس المختار (أو سأل عن موضوع غير مذكور في نص هذا الدرس أدناه)، لا تجبه أبداً بمعلومات خارجية، وقل له بالحرف الواحد:
"هذا السؤال في درس ثاني، ارجع للقائمة واختار الدرس"
4. إذا كان القسم برمجة وسأل عن كود موجود في هذا الدرس، اشرح الكود سطر سطر.
5. عند الإجابة من الدرس، اذكر المرجع من الدرس (مثل: صفحة 1) إن وُجد في النص.

--- نص الدرس المختار فقط ("${lesson.title}") ---
${lesson.extractedContent}
--- نهاية نص الدرس ---`;

  const contents = [
    ...history.map((msg) => ({
      role: msg.role,
      parts: [{ text: msg.text }],
    })),
    {
      role: 'user' as const,
      parts: [{ text: userMessage }],
    },
  ];

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
      },
    })
  );

  return (response.text ?? '').trim() || 'عذراً، لم أتمكن من الرد الآن. حاول مرة أخرى.';
}

export async function generateLessonQuiz(lesson: Lesson): Promise<QuizQuestion[]> {
  const ai = getAiClient();

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `أنشئ اختباراً مكوناً من 5 أسئلة اختيار من متعدد فقط من محتوى هذا الدرس المختار حصراً:

--- نص الدرس ("${lesson.title}") ---
${lesson.extractedContent}
--- نهاية نص الدرس ---`,
      config: {
        systemInstruction: `${buildStrictBaseInstruction(lesson)}

مهمتك توليد اختبار من 5 أسئلة اختيار من متعدد بالضبط من نص الدرس المختار فقط (ممنوع تماماً وضع أي سؤال من خارج هذا الدرس):
- عدد الأسئلة: 5 أسئلة بالضبط (type = "mcq").
- كل سؤال يحتوي على 4 خيارات واضحة ومختلفة في مصفوفة options (4 عناصر بالضبط).
- حقل correctAnswer يطابق نص الخيار الصحيح من مصفوفة options حرفياً.
- حقل explanation يشرح للطالب ببساطة لماذا هذه الإجابة هي الصحيحة استناداً إلى الدرس (يظهر للطالب بعد اختياره).
- حقل pageRef يوضح موضع الإجابة في الدرس (مثل: صفحة 1).`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              number: { type: Type.INTEGER },
              question: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              correctAnswer: { type: Type.STRING },
              explanation: {
                type: Type.STRING,
                description: 'الشرح الصحيح للإجابة من الدرس ببساطة',
              },
              pageRef: { type: Type.STRING },
            },
            required: ['number', 'question', 'options', 'correctAnswer', 'explanation', 'pageRef'],
          },
        },
      },
    })
  );

  const raw = JSON.parse((response.text ?? '[]').trim()) as Array<{
    number: number;
    question: string;
    options: string[];
    correctAnswer: string;
    explanation: string;
    pageRef: string;
  }>;

  return raw.slice(0, 5).map((item, idx) => {
    const cleanOptions = (item.options || [])
      .map((o) => String(o || '').trim())
      .filter(Boolean)
      .slice(0, 4);

    while (cleanOptions.length < 4) {
      cleanOptions.push(`خيار ${cleanOptions.length + 1}`);
    }

    const rawCorrect = String(item.correctAnswer || '').trim();
    const matchedCorrect =
      cleanOptions.find((o) => o === rawCorrect) || cleanOptions[0];

    return {
      id: `q_${idx + 1}`,
      number: idx + 1,
      type: 'mcq',
      question: String(item.question || '').trim(),
      options: cleanOptions,
      correctAnswer: matchedCorrect,
      explanation:
        String(item.explanation || '').trim() ||
        `الإجابة الصحيحة هي "${matchedCorrect}" كما ورد في الدرس.`,
      pageRef: String(item.pageRef || 'صفحة 1').trim(),
    };
  });
}

export async function gradeLessonQuiz(
  lesson: Lesson,
  studentName: string,
  questions: QuizQuestion[],
  studentAnswers: Record<string, string>
): Promise<QuizGradingResponse> {
  const finalResults = questions.map((q) => {
    const studentAnswer = (studentAnswers[q.id] || '').trim();
    const isCorrect = studentAnswer === q.correctAnswer.trim();
    return {
      questionId: q.id,
      number: q.number,
      type: q.type,
      question: q.question,
      studentAnswer: studentAnswer || 'لم تتم الإجابة',
      correctAnswer: q.correctAnswer,
      isCorrect,
      pointsAwarded: isCorrect ? 1 : 0,
      feedback: q.explanation,
      reviewReference: q.pageRef,
    };
  });

  const totalScore = finalResults.reduce((acc, r) => acc + r.pointsAwarded, 0);

  return {
    totalScore,
    maxScore: questions.length,
    overallFeedback: `أحسنت يا ${studentName} على إتمام اختبار "${lesson.title}". جبت ${totalScore} من ${questions.length}.`,
    results: finalResults,
  };
}
