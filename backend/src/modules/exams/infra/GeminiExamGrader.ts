import { AppError } from '../../../core/errors/AppError';
import { ExamImage } from '../../../modules/exams/domain/ExamImage';
import { IExamGraderPort, GradedResult, GradedAnswer } from '../../../modules/exams/domain/IExamGraderPort';
import { ExamMode } from '../../../modules/exams/domain/Exam';

/** Lowercase, strip diacritics/punctuation and a leading article. */
export function normalizeExamName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/^(el|la|los|las)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Pure-function grader that does NOT call any external model or API. */
export class GeminiExamGrader implements IExamGraderPort {

  /** Grades a `name` answer: exact match after normalization, no AI call. */
  async gradeName(reference: string | null, answer: string | null): Promise<GradedResult> {
    if (!reference || !answer) {
      return Promise.resolve({
        score: 0,
        feedback: 'No respondiste este ítem.',
        nuance: null,
        improvements: ['Escribí el nombre de lo que muestra la imagen.'],
      });
    }

    if (normalizeExamName(reference) === normalizeExamName(answer)) {
      return Promise.resolve({
        score: 100,
        feedback: 'Nombre correcto',
        nuance: null,
        improvements: [],
      });
    }

    return Promise.resolve({
      score: 0,
      feedback: `El nombre correcto es «${reference}».`,
      nuance: null,
      improvements: ['Compará tu respuesta con el nombre correcto.'],
    });
  }

  /** Grades a written answer against the item image and stored reference. */
  async gradeWritten(input: { image: ExamImage; reference: string | null; answer: string | null }): Promise<GradedResult> {
    const { reference, answer } = input;
    if (!reference) {
      return Promise.resolve({
        score: 0,
        feedback: 'No hay referencia guardada para este ítem.',
        nuance: null,
        improvements: [],
      });
    }

    if (!answer) {
      return Promise.resolve({
        score: 0,
        feedback: 'No respondiste este ítem.',
        nuance: 'Escribí tu respuesta basándote en la imagen.',
        improvements: ['Mirá la imagen con atención y escribí qué ves.'],
      });
    }

    // Simple word-overlap heuristic
    const refWords = reference.toLowerCase().split(/\s+/).filter(w => w.length > 1);
    const studentLower = answer.toLowerCase();
    const matched = refWords.filter(w => studentLower.includes(w));
    const overlapPct = refWords.length > 0 ? Math.round((matched.length / refWords.length) * 100) : 0;
    const cappedScore = Math.min(overlapPct, 100);

    let feedback: string;
    let nuance: string | null;
    const improvements: string[] = [];

    if (cappedScore >= 80) {
      feedback = `Respuesta muy completa (${cappedScore}% de coincidencia con la referencia).`;
      nuance = 'Cubriste los puntos clave de la referencia.';
      const missing = refWords.filter(w => !studentLower.includes(w));
      if (missing.length > 0) {
        improvements.push(`Incluí estas palabras clave: ${missing.slice(0, 3).join(', ')}.`);
      }
    } else if (cappedScore >= 50) {
      feedback = `Parcialmente completo (${cappedScore}% de coincidencia).`;
      nuance = 'Algunos conceptos están bien pero te faltó cobertura.';
      const missing = refWords.filter(w => !studentLower.includes(w));
      if (missing.length > 0) {
        improvements.push(`Probá mencionar: ${missing.slice(0, 3).join(', ')}.`);
      }
    } else {
      feedback = `Poco relacionado con la referencia (${cappedScore}% de coincidencia).`;
      nuance = 'La respuesta no aborda los puntos clave de la imagen.';
      improvements.push('Focá tu respuesta en lo que muestra la imagen y escribí 2-3 oraciones específicas.');
      improvements.push('Compará con la referencia guardada después de completar el examen.');
    }

    return Promise.resolve({ score: cappedScore, feedback, nuance, improvements });
  }

  /** Grades a test item from correct_index and the student's selected index. */
  async gradeTest(correctIndex: number | null, selectedIndex: number | null): Promise<GradedResult> {
    if (correctIndex === null || selectedIndex === null) {
      return Promise.resolve({
        score: 0,
        feedback: 'No hay suficientes datos para calificar.',
        nuance: 'Verificá que la pregunta tenga opciones y que seleccionaste una.',
        improvements: ['Confirmá que la imagen tiene 4 opciones (a, b, c, d) y que elegiste una.'],
      });
    }

    if (selectedIndex === correctIndex) {
      return Promise.resolve({
        score: 100,
        feedback: 'Respuesta correcta',
        nuance: 'La opción seleccionada coincide con la clave',
        improvements: [],
      });
    }

    return Promise.resolve({
      score: 0,
      feedback: 'Respuesta incorrecta',
      nuance: 'La opción seleccionada no coincide con la clave correcta',
      improvements: ['Revisá que la opción elegida sea la correcta según el contenido de la imagen'],
    });
  }

  /** Grades an array of answers for a given mode (written or test). */
  async grade(input: { images: ExamImage[], mode: ExamMode; answers: GradedAnswer[] }): Promise<GradedResult[]> {
    const results: GradedResult[] = [];
    for (let i = 0; i < input.answers.length; i += 1) {
      const ans = input.answers[i];
      const image = input.images[i];
      if (input.mode === 'written') {
        results.push(await this.gradeWritten({ image, reference: ans.reference, answer: ans.text }));
      } else if (input.mode === 'name') {
        results.push(await this.gradeName(ans.reference, ans.text));
      } else {
        results.push(await this.gradeTest(ans.correctIndex, ans.selectedIndex));
      }
    }
    return results;
  }
}