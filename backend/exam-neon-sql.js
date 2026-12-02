// Neon repo verification — uses SqlTemplate tagged template with `new`
const { SqlTemplate } = require('@neondatabase/serverless');
const sqli = new SqlTemplate();

(async () => {
  try {
    // 1. Simple query
    const r1 = sqli`SELECT 1 AS test`;
    console.log('simple query rows:', r1.rows.length, '| data:', r1.rows[0]?.test);

    // 2. Insert + select + rollback
    await sqli`BEGIN`;
    try {
      const examInsert = await sqli`
        INSERT INTO exams (user_id, name, mode, item_count, skipped_count)
        VALUES ('test-user', 'Prueba Integración', 'written', 3, 0)
        RETURNING id, user_id, name, mode, item_count, skipped_count, created_at
      `;
      console.log('exam inserted id:', examInsert.rows[0].id);

      const itemInsert = await sqli`
        INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference)
        VALUES (${examInsert.rows[0].id}, 0, 'test-pub', 'jpg', NULL, NULL, NULL, NULL)
      `;
      console.log('item inserted');

      const readBack = await sqli`
        SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference
        FROM exam_items WHERE exam_id = ${examInsert.rows[0].id}
      `;
      console.log('read back items:', readBack.rows.length, 'rows');

      await sqli`ROLLBACK`;
      console.log('rolled back');

      const verify = await sqli`
        SELECT count(*) as c FROM exams WHERE user_id = 'test-user'
      `;
      console.log('verify gone:', verify.rows[0].c === 0 ? 'YES' : 'NO (leaked!)');
    } catch (e) {
      try { await sqli`ROLLBACK`; } catch (_) {}
      console.error('tx failed:', e.message);
    }

    // 3. find all by user (clean state)
    const findResult = await sqli`
      SELECT id, user_id, name, mode, item_count, skipped_count FROM exams LIMIT 5
    `;
    console.log('fresh exams (first 5):', findResult.rows.length, 'rows');

    console.log('all neon sql tests done');
  } catch (e) {
    console.error('HARNESS FAILED:', e);
  }
})();
