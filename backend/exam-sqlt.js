const m = require('@neondatabase/serverless');
const SqlT = m.SqlTemplate;
console.log('SqlTemplate prototype:', SqlT.prototype?.constructor.name);
console.log('SqlTemplate keys:', Object.getOwnPropertyNames(SqlT));
console.log('is class?:', typeof SqlT === 'function');
if (typeof SqlT === 'function') {
  try {
    const inst = new SqlT();
    console.log('instance created ok');
    const r = inst`SELECT 1`;
    console.log('tagged result:', r);
  } catch(e) { console.log('new err:', e.message); }
  try {
    const r = SqlT`SELECT 1`;
    console.log('tagged without new:', r);
  } catch(e) { console.log('without new err:', e.message); }
}
// also check exports
console.log('all exports:', Object.keys(m).join(', '));
