'use strict';
// Notificações do utilizador autenticado (só as suas)
const express = require('express');
const { requireTenantAuth } = require('../middleware');

const router = express.Router();
router.use(requireTenantAuth);

router.get('/', async (req, res, next) => {
  try {
    const [[{ unread }]] = await req.tpool.execute(
      'SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
    const [items] = await req.tpool.execute(
      `SELECT id, kind, title, body, link, created_at, read_at FROM notifications
        WHERE user_id = ? ORDER BY read_at IS NULL DESC, created_at DESC LIMIT 50`, [req.user.id]);
    res.json({ unread, items });
  } catch (err) { next(err); }
});

// Marca como lida(s): { id } para uma, sem id para todas
router.post('/read', async (req, res, next) => {
  try {
    const id = req.body && req.body.id !== undefined ? Number(req.body.id) : null;
    if (id !== null && (!Number.isInteger(id) || id <= 0)) return res.status(400).json({ error: 'BAD_ID' });
    if (id) {
      await req.tpool.execute('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND read_at IS NULL', [id, req.user.id]);
    } else {
      await req.tpool.execute('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
