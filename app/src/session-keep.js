'use strict';
// Quanto tempo a sessão fica aberta sem uso (escolha de cada utilizador em Conta → Sessão).
// 43200 = "manter sessão iniciada" (30 dias sem uso; renova-se sempre que a app é usada).
const SESSION_KEEP = [30, 60, 120, 480, 43200];
const KEEP_FOREVER = 43200;
const ABSOLUTE_FOREVER_MS = 90 * 864e5; // mesmo "sempre" volta a pedir o login ao fim de 90 dias

// Por omissão (sem escolha do utilizador): manter a sessão iniciada
const DEFAULT_KEEP = KEEP_FOREVER;

module.exports = { SESSION_KEEP, KEEP_FOREVER, ABSOLUTE_FOREVER_MS, DEFAULT_KEEP };
