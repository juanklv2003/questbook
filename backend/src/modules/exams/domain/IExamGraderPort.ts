import { ExamImage } from './ExamImage';

export interface WrittenGrade {
  /** 0-100; a result, never a pass/fail verdict. */
  score: number;
  feedback: string;
  /** What the learner missed or confused, in the grader's words. */
  nuance: string;
  /** Concrete improvement points. */
  improvements: string[];
}

export interface GradeWrittenInput {
  image: ExamImage;
  /** Stored reference explanation for the item. */
  reference: string;
  /** Bounded free-text answer from the learner. */
  answer: string;
}

export interface IExamGraderPort {
  /** Grades a written answer against the item image and stored reference. */
  gradeWritten(input: GradeWrittenInput): Promise<WrittenGrade>;
}
