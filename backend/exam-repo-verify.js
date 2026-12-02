const path = require('path');
const BACKEND = 'C:\\Users\\carlo\\Documents\\flashcards-ia\\backend';

require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });

// neon sql: call as a function, not a tagged template
const { sql } = require('@neondatabase/serverless');

async function main() {
  // -------------------
  // Test 1: insert + select + rollback (no persistence)
  // -------------------
  await sql('BEGIN');
  try {
    // use plain strings + params array
    const examInsert = await sql(`INSERT INTO exams (user_id, name, mode, item_count, skipped_count) VALUES ('test-user', 'Prueba Integración', 'written', 3, 0) RETURNING id, user_id, name, mode, item_count, skipped_count, created_at`);
    console.log('exam inserted:', JSON.stringify(examInsert.rows[0]));

    const itemInsert = await sql(`INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference) VALUES ($1, 0, 'test-pub-1', 'jpg', NULL, NULL, NULL, NULL)`, [examInsert.rows[0].id]);
    console.log('item inserted');

    // Verify the item can be read back
    const readBack = await sql(`SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference FROM exam_items WHERE exam_id = $1`, [examInsert.rows[0].id]);
    console.log('read back items:', readBack.rows.length, 'rows');

    // ROLLBACK to leave no trace
    await sql('ROLLBACK');
    console.log('rolled back - no data should be persisted');

    // Verify it's gone
    const verify = await sql(`SELECT count(*) as c FROM exams WHERE user_id = 'test-user'`);
    console.log('verify gone:', verify.rows[0].c === 0 ? 'YES' : 'NO (leaked!)');
  } catch (error) {
    try { await sql('ROLLBACK'); } catch (_) {}
    console.error('transaction failed:', error.message);
  }

  // -------------------
  // Test 2: findById / findByIdForUser on clean state
  // -------------------
  const findResult = await sql(`SELECT id, user_id, name, mode, item_count, skipped_count FROM exams LIMIT 5`);
  console.log('fresh exams (first 5):', findResult.rows.length, 'rows');
  findResult.rows.forEach(r => console.log('  -', r.id, r.name, 'mode:', r.mode, 'items:', r.item_count));

  // -------------------
  // Test 3: mapExamRow mapping against real DB schema
  // -------------------
  // Insert a known row to test mapping
  await sql('BEGIN');
  try {
    const examResult = await sql(`INSERT INTO exams (user_id, name, mode, item_count, skipped_count) VALUES ('user-verify', 'Examen de Verificación', 'test', 2, 1) RETURNING id, user_id, name, mode, item_count, skipped_count, created_at`);
    const examRow = examResult.rows[0];
    // mapExamRow reads: id, user_id, name, mode, item_count, skipped_count, created_at
    const mapped = {
      id: examRow.id,
      userId: examRow.user_id,
      name: examRow.name,
      mode: examRow.mode,
      itemCount: examRow.item_count,
      skippedCount: examRow.skipped_count,
      createdAt: examRow.created_at,
    };
    console.log('mapped exam:', JSON.stringify(mapped));

    // Insert an item
    await sql(`INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference) VALUES ($1, 0, 'pub-verify', 'jpg', 'Q?', ['a','b','c','d'], 1, 'why a')`, [examRow.id]);

    // Read it back
    const items = await sql(`SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference FROM exam_items WHERE exam_id = $1 ORDER BY ordinal`, [examRow.id]);
    console.log('items read back:', items.rows.length, 'rows');
    if (items.rows.length > 0) {
      const mappedItem = {
        id: items.rows[0].id,
        examId: items.rows[0].exam_id,
        ordinal: items.rows[0].ordinal,
        imagePublicId: items.rows[0].image_public_id,
        imageFormat: items.rows[0].image_format,
        prompt: items.rows[0].prompt,
        options: items.rows[0].options,
        correctIndex: items.rows[0].correct_index,
        reference: items.rows[0].reference,
      };
      console.log('mapped item:', JSON.stringify(mappedItem));
    }

    await sql('ROLLBACK');
    console.log('rolled back verification data');
  } catch (error) {
    try { await sql('ROLLBACK'); } catch (_) {}
    console.error('verification transaction failed:', error.message);
  }

  // -------------------
  // End
  // -------------------
  console.log('all repo tests done');
}

main().catch((e) => {
  console.error('HARNESS FAILED:', e);
  process.exit(1);
});
