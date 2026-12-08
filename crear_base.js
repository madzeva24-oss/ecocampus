'use strict';
// Crea la base de datos ejecutando los dos scripts SQL.  Uso:  npm run db
const mysql = require('mysql2/promise'), fs = require('fs'), path = require('path');
const { DB_HOST = 'localhost', DB_PORT = 3306, DB_USER = 'root', DB_PASS = '' } = process.env;

(async () => {
  const conn = await mysql.createConnection({
    host: DB_HOST, port: +DB_PORT, user: DB_USER, password: DB_PASS, allowPublicKeyRetrieval: true, multipleStatements: true, charset: 'utf8mb4' });
  for (const f of ['01_schema_ddl.sql', '02_data_dml.sql']) {
    await conn.query(fs.readFileSync(path.join(__dirname, '..', 'relacional', f), 'utf8'));
    console.log('✓ Ejecutado ' + f);
  }
  await conn.end();
  console.log('Base de datos "ecocampus" lista. Ya puedes usar: npm start');
})().catch(e => { console.error('✗ ' + e.message); process.exit(1); });