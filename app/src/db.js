'use strict';
const mysql = require('mysql2/promise');
const cfg = require('./config');

// Todas as queries usam placeholders (?) → imune a SQL injection.
// multipleStatements desligado → impede encadear queries maliciosas.
const pool = mysql.createPool({
  ...cfg.db,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  timezone: 'Z',
  multipleStatements: false,
  dateStrings: false,
});

async function waitForDb(retries = 40, delayMs = 3000) {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`[avcrew] À espera da base de dados (${i}/${retries})... ${err.code || err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error('Base de dados indisponível');
}

module.exports = { pool, waitForDb };
