'use strict';
const pool = require('../config/db');

// ── GET /api/notifications ────────────────────────────────────────────────────
const getNotifications = async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    const result = await pool.query(
      `SELECT notification_id, type, title, body, meta, channel, is_read, created_at, read_at
       FROM notifications WHERE recipient_id = $1
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.id, parseInt(limit), offset]
    );

    const unreadRes = await pool.query(
      'SELECT COUNT(*) FROM notifications WHERE recipient_id = $1 AND is_read = FALSE', [req.user.id]
    );

    res.json({ notifications: result.rows, unread_count: parseInt(unreadRes.rows[0].count) });
  } catch (err) {
    console.error('getNotifications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/notifications/read-all ────────────────────────────────────────
const markAllRead = async (req, res) => {
  try {
    await pool.query(
      'UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE recipient_id = $1 AND is_read = FALSE',
      [req.user.id]
    );
    res.json({ message: 'All notifications marked as read.' });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/notifications/:id/read ────────────────────────────────────────
const markOneRead = async (req, res) => {
  try {
    await pool.query(
      'UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE notification_id = $1 AND recipient_id = $2',
      [req.params.id, req.user.id]
    );
    res.json({ message: 'Notification marked as read.' });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/notifications/:id ────────────────────────────────────────────
const deleteNotification = async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM notifications WHERE notification_id = $1 AND recipient_id = $2 RETURNING notification_id',
      [req.params.id, req.user.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ message: 'Notification deleted.' });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/notifications  (clear all read) ───────────────────────────────
const clearReadNotifications = async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM notifications WHERE recipient_id = $1 AND is_read = TRUE',
      [req.user.id]
    );
    res.json({ message: `${result.rowCount} notification(s) cleared.` });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { getNotifications, markAllRead, markOneRead, deleteNotification, clearReadNotifications };
