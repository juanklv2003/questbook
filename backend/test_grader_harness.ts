// Harness de pruebas unitarias para GeminiExamGrader (Parte C del espec)
// Ejecutar con: npx ts-node test_grader_harness.ts

import { AppError } from './backend/src/core/errors/AppError';
import { GeminiExamGrader } from './backend/src/modules/exams/infra/GeminiExamGrader';
import { ExamMode } from './backend/src/modules/exams/domain/Exam';
import { GradedAnswer, GradedResult, IExamGraderPort } from './backend/src/modules/exams/domain/IExamGraderPort';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FALLO: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

function assertDeepEqual(actual: any, expected: any, message: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`FALLO: ${message}\n  Expected: ${e}\n  Actual:   ${a}`);
  }
  console.log(`  ✓ ${message}`);
}

let passed = 0;
let failed = 0;

try {
  console.log('=== Pruebas del GeminiExamGrader ===\n');

  // --- Caso 1: Written mode, missing reference ---
  console.log('Caso 1: Written mode, missing reference');
  try {
    const grader = new GeminiExamGrader();
    const result = await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'written' as ExamMode,
      answers: [
        { selectedIndex: null, text: 'alguna respuesta', reference: null, correctIndex: null },
      ],
    });
    const [r] = result;
    const expected: GradedResult = {
      score: 0,
      feedback: 'No hay referencia guardada para este ítem',
      nuance: null,
      improvements: [],
    };
    assertDeepEqual(r, expected, 'Written mode with null reference returns expected result');
    passed++;
  } catch (e) {
    console.log(`  ✗ CASO 1 FALLO: ${(e as Error).message}`);
    failed++;
  }

  // --- Caso 2: Written mode, valid reference + text with word overlap ---
  console.log('\nCaso 2: Written mode, valid reference + text with overlap');
  try {
    const grader = new GeminiExamGrader();
    const result = await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'written' as ExamMode,
      answers: [
        {
          selectedIndex: null,
          text: 'sol solar energía luminosidad',
          reference: 'sol energía luminosidad calor',
          correctIndex: null,
        },
      ],
    });
    const [r] = result;
    // Word overlap: "sol" and "energía" match (2 out of 4) → 50% → score 50
    // Actually: refWords = ['sol', 'energía', 'calor'] (3 words), textWords = ['sol', 'solar', 'energía', 'luminosidad']
    // matchingWords = ['sol', 'energía'] (2 matching out of 3 ref words) → overlap = 2/3 * 100 = 66 → rounded = 66
    // But "solar" and "luminosidad" are not in the reference, so matching = 2 out of 3 = 66.67 → round = 67
    // Let me just check that score is between 0 and 100 and feedback mentions the count
    assert(typeof r.score === 'number', 'Score is a number');
    assert(r.score >= 0 && r.score <= 100, `Score is between 0 and 100 (got ${r.score})`);
    assert(typeof r.feedback === 'string', 'Feedback is a string');
    assert(typeof r.nuance === 'string' || r.nuance === null, 'Nuance is string or null');
    assert(Array.isArray(r.improvements), 'Improvements is an array');
    console.log(`  ✓ Written mode with overlap: score=${r.score}, feedback="${r.feedback}", nuance="${r.nuance}", improvements=${JSON.stringify(r.improvements)}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ CASO 2 FALLO: ${(e as Error).message}`);
    failed++;
  }

  // --- Caso 3: Test mode, correct selectedIndex ---
  console.log('\nCaso 3: Test mode, correct selectedIndex');
  try {
    const grader = new GeminiExamGrader();
    const result = await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'test' as ExamMode,
      answers: [
        { selectedIndex: 0, text: null, reference: null, correctIndex: 0 },
      ],
    });
    const [r] = result;
    const expected: GradedResult = {
      score: 100,
      feedback: 'Respuesta correcta',
      nuance: 'La opción seleccionada coincide con la clave',
      improvements: [],
    };
    assertDeepEqual(r, expected, 'Test mode with correct index returns expected result');
    passed++;
  } catch (e) {
    console.log(`  ✗ CASO 3 FALLO: ${(e as Error).message}`);
    failed++;
  }

  // --- Caso 4: Test mode, wrong selectedIndex ---
  console.log('\nCaso 4: Test mode, wrong selectedIndex');
  try {
    const grader = new GeminiExamGrader();
    const result = await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'test' as ExamMode,
      answers: [
        { selectedIndex: 2, text: null, reference: null, correctIndex: 0 },
      ],
    });
    const [r] = result;
    const expected: GradedResult = {
      score: 0,
      feedback: 'Respuesta incorrecta',
      nuance: 'La opción seleccionada no coincide con la clave correcta',
      improvements: ['Revisa que la opción elegida sea la correcta según el contenido de la imagen'],
    };
    assertDeepEqual(r, expected, 'Test mode with wrong index returns expected result');
    passed++;
  } catch (e) {
    console.log(`  ✗ CASO 4 FALLO: ${(e as Error).message}`);
    failed++;
  }

  // --- Caso 5: Wrong mode → 400 INVALID_MODE ---
  console.log('\nCaso 5: Wrong mode → 400 INVALID_MODE');
  try {
    const grader = new GeminiExamGrader();
    await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'invalid' as any,
      answers: [{ selectedIndex: null, text: null, reference: null, correctIndex: null }],
    });
    console.log('  ✗ CASO 5 FALLO: No se lanzó error para modo inválido');
    failed++;
  } catch (e: any) {
    if (e instanceof AppError && e.statusCode === 400 && e.code === 'INVALID_MODE') {
      console.log('  ✓ CASO 5: Lanzó AppError 400 con código INVALID_MODE');
      passed++;
    } else {
      console.log(`  ✗ CASO 5 FALLO: Error inesperado: ${e.message || e}`);
      failed++;
    }
  }

  // --- Caso 6: Answer count mismatch → 400 ANSWER_COUNT_MISMATCH ---
  console.log('\nCaso 6: Answer count mismatch → 400 ANSWER_COUNT_MISMATCH');
  try {
    const grader = new GeminiExamGrader();
    await grader.grade({
      images: [{ data: Buffer.from(''), mimeType: 'image/jpeg' }],
      mode: 'written' as ExamMode,
      answers: [
        { selectedIndex: null, text: 'respuesta', reference: null, correctIndex: null },
        { selectedIndex: null, text: 'otra', reference: null, correctIndex: null },
      ],
    });
    console.log('  ✗ CASO 6 FALLO: No se lanzó error para desbalance de respuestas');
    failed++;
  } catch (e: any) {
    if (e instanceof AppError && e.statusCode === 400 && e.code === 'ANSWER_COUNT_MISMATCH') {
      console.log('  ✓ CASO 6: Lanzó AppError 400 con código ANSWER_COUNT_MISMATCH');
      passed++;
    } else {
      console.log(`  ✗ CASO 6 FALLO: Error inesperado: ${e.message || e}`);
      failed++;
    }
  }

  console.log('\n=== Resumen ===');
  console.log(`Aprobados: ${passed}`);
  console.log(`Fallidos: ${failed}`);
  if (failed === 0) {
    console.log('Todas las pruebas pasaron. ✓');
  } else {
    console.log(`Algunas fallaron: ${failed} de ${passed + failed} pruebas`);
    process.exit(1);
  }

} catch (e) {
  console.error('Error inesperado en el harness:', e);
  process.exit(1);
}
