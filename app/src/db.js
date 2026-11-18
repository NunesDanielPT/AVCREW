'use strict';
const mysql = require('mysql2/promise');
const cfg = require('./config');

const common = {
  waitForConnections: true,
  charset: 'utf8mb4',
  timezone: 'Z',
};

// Base da plataforma (empresas, Super Admin, sessões). Sem multi-statements.
const pool = mysql.createPool({ ...common, ...cfg.db, connectionLimit: 10, multipleStatements: false });

// Provisionador: só cria/migra/apaga bases de empresas. multipleStatements apenas
// para correr os ficheiros de migração do próprio código (nunca dados do utilizador).
const provPool = mysql.createPool({ ...common, ...cfg.provisioner, connectionLimit: 2, multipleStatements: true });

// Ligação de uma empresa: cada uma tem o seu utilizador MySQL, que só vê a sua base.
function createTenantPool({ database, user, password }) {
  return mysql.createPool({
    ...common, host: cfg.db.host, port: cfg.db.port, database, user, password,
    connectionLimit: 5, multipleStatements: false,
  });
}

async function waitForDb(retries = 40, delayMs = 3000) {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query('SELECT 1');
      await provPool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`[avcrew] À espera da base de dados (${i}/${retries})... ${err.code || err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error('Base de dados indisponível');
}

module.exports = { pool, provPool, createTenantPool, waitForDb };
