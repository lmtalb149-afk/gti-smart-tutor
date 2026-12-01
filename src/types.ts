export type DepartmentId = 'graphics' | 'programming' | 'networks' | 'ai_systems';

export interface DepartmentInfo {
  id: DepartmentId;
  name: string;
  shortDesc: string;
  botTitle: string;
  topics: string;
  imageUrl: string;
}

export const DEPARTMENTS: DepartmentInfo[] = [
  {
    id: 'graphics',
    name: 'جرافيكس',
    shortDesc: 'فوتوشوب، إليستريتور، وتصميم الشعارات والهوية البصرية',
    botTitle: 'مدرس الجرافيكس الذكي',
    topics: 'Photoshop · Illustrator · تصميم الشعارات',
    imageUrl: '/src/assets/images/dept_graphics_1796082031865.jpg',
  },
  {
    id: 'programming',
    name: 'برمجة',
    shortDesc: 'شرح الكود سطر سطر مع أمثلة تطبيقية عملية',
    botTitle: 'مدرس البرمجة الذكي',
    topics: 'خوارزميات · كتابة الأكواد · تطبيقات عملية',
    imageUrl: '/src/assets/images/dept_programming_1796082032004.jpg',
  },
  {
    id: 'networks',
    name: 'شبكات',
    shortDesc: 'CCNA والألياف الضوئية Fiber وشبكات 5G بأمثلة واقعية',
    botTitle: 'مهندس الشبكات الذكي',
    topics: 'CCNA · Fiber · 5G',
    imageUrl: '/src/assets/images/dept_networks_1796082032297.jpg',
  },
  {
    id: 'ai_systems',
    name: 'أنظمة وذكاء اصطناعي',
    shortDesc: 'ICDL والأنظمة المحاسبية وتطبيقات الذكاء الاصطناعي',
    botTitle: 'مدرس الأنظمة والذكاء الاصطناعي',
    topics: 'ICDL · الأنظمة المحاسبية · الذكاء الاصطناعي',
    imageUrl: '/src/assets/images/dept_ai_systems_1796082032819.jpg',
  },
];

export const DEPARTMENT_MAP: Record<DepartmentId, DepartmentInfo> = {
  graphics: DEPARTMENTS[0],
  programming: DEPARTMENTS[1],
  networks: DEPARTMENTS[2],
  ai_systems: DEPARTMENTS[3],
};

export type LessonFileType = 'pdf' | 'word' | 'image';

export interface LessonFileInfo {
  id?: string;
  name: string;
  size: number;
  fileType: LessonFileType;
  mimeType: string;
  downloadUrl?: string;
  storagePath?: string;
  storedFileName?: string;
}

export interface TeacherProfile {
  id: string;
  name: string;
  department: DepartmentId;
  createdAt: string;
}

export interface Lesson {
  id: string;
  teacherId?: string;
  teacherName: string;
  department: DepartmentId;
  title: string;
  summary: string;
  totalSize: number;
  fileName: string;
  fileType: LessonFileType;
  mimeType: string;
  storedFileName?: string;
  files: LessonFileInfo[];
  extractedContent: string;
  viewsCount: number;
  cachedExplanation?: LessonExplanation;
  createdAt: string;
  updatedAt: string;
}

export type LessonSummary = Omit<Lesson, 'storedFileName'> & {
  contentPreview: string;
};

export interface DepartmentLessonContextItem {
  id: string;
  title: string;
  teacherName: string;
  department: DepartmentId;
  summary: string;
  extractedContent: string;
  createdAt: string;
  viewsCount: number;
}

export interface ExplanationPoint {
  title: string;
  explanation: string;
  pageRef?: string;
  codeExample?: string;
}

export interface LessonExplanation {
  introduction: string;
  points: ExplanationPoint[];
  example: {
    text: string;
    codeExample?: string;
  };
  summary: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}

export type QuizQuestionType = 'mcq';

export interface QuizQuestion {
  id: string;
  number: number;
  type: QuizQuestionType;
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  pageRef: string;
}

export type PublicQuizQuestion = QuizQuestion;

export interface QuestionGradeResult {
  questionId: string;
  number: number;
  type: QuizQuestionType;
  question: string;
  studentAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  pointsAwarded: number;
  feedback: string;
  reviewReference: string;
}

export interface QuizGradingResponse {
  totalScore: number;
  maxScore: number;
  overallFeedback: string;
  results: QuestionGradeResult[];
}
