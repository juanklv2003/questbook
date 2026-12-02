import { IExamGraderPort } from '../../../modules/exams/domain/IExamGraderPort';
import { ExamImage } from '../../../modules/exams/domain/ExamImage';

/** Heuristic exam grader that does NOT call an external model or API. */
export class ExamGrader {

  gradeWritten(
    _image: ExamImage,
    reference: string | null,
    text: string | null
  ): Promise<{ score: number; feedback: string; nuance: string | null; improvements: string[] }> {
    return Promise.resolve({
      score: 0,
      feedback: 'No implementado',
      nuance: null,
      improvements: [],
    });
  }

  gradeTest(
    correctIndex: number | null,
    selectedIndex: number | null
  ): Promise<{ score: number; feedback: string; nuance: string | null; improvements: string[] }> {
    return Promise.resolve({
      score: 0,
      feedback: 'No implementado',
      nuance: null,
      improvements: [],
    });
  }
}