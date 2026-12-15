import { ExamImage } from './ExamImage';
import { ExamMode } from './Exam';

/** Output shape of grading an exam item. */
export interface GradedResult {
  /** Score from 0 to 100. */
  score: number;
  /** Human-readable feedback string. */
  feedback: string;
  /** Nuance / extra commentary, may be null. */
  nuance: string | null;
  /** Concrete improvement suggestions. */
  improvements: string[];
}

/** Input for grading a written answer. */
export interface GradeWrittenInput {
  /** Normalized image data. */
  image: ExamImage;
  /** Stored reference explanation for the item. */
  reference: string | null;
  /** Bounded free-text answer from the learner. */
  answer: string | null;
}

/** Mapped answer per item, shared by written and test modes. */
export type GradedAnswer = {
  /** Selected option index, only used for test mode. */
  selectedIndex: number | null;
  /** Free-text answer, only used for written mode. */
  text: string | null;
  /** Stored reference explanation for the item (may be null). */
  reference: string | null;
  /** Correct option index, only used for test mode. */
  correctIndex: number | null;
};

/** Parameters for the shared grade method. */
export interface GradeInput {
  /** Images being graded (one per item). */
  images: ExamImage[];
  /** Exam mode, determines grading logic. */
  mode: ExamMode;
  /** Student answers, one per image. */
  answers: GradedAnswer[];
}

/** Port implemented by the ExamGrader infra class. */
export interface IExamGraderPort {
  /** Grades a written answer against the item image and stored reference. */
  gradeWritten(input: GradeWrittenInput): Promise<GradedResult>;

  /** Grades a test item from correct_index and the student's selected index. */
  gradeTest(correctIndex: number | null, selectedIndex: number | null): Promise<GradedResult>;

  /** Grades a `name` answer by normalized equality, with no AI call. */
  gradeName(reference: string | null, answer: string | null): Promise<GradedResult>;

  /** Grades an array of answers for a given mode (written or test).
   *  Pure function of stored data; no external API calls.
   */
  grade(input: GradeInput): Promise<GradedResult[]>;
}