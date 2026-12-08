'use strict';
// ذخیره سشن‌ها در MySQL (به‌جای MemoryStore که برای production مناسب نیست و با ری‌استارت پاک می‌شود).
const session = require('express-session');

class MySQLSessionStore extends session.Store {
  /**
   * @param {import('mysql2/promise').Pool} pool
   * @param {{ttlMs:number, cleanupIntervalMs?:number}} opts
   */
  constructor(pool, { ttlMs, cleanupIntervalMs = 15 * 60 * 1000 }) {
    super();
    this.pool = pool;
    this.ttlMs = ttlMs;
    this.timer = setInterval(() => this.prune().catch(() => {}), cleanupIntervalMs);
    this.timer.unref();
  }

  expiresAt(sess) {
    const exp = sess && sess.cookie && sess.cookie.expires;
    return exp ? new Date(exp).getTime() : Date.now() + this.ttlMs;
  }

  get(sid, cb) {
    this.pool.query('SELECT data FROM sessions WHERE sid = ? AND expires > ?', [sid, Date.now()])
      .then(([rows]) => {
        if (!rows[0]) return cb(null, null);
        try { cb(null, JSON.parse(rows[0].data)); } catch (err) { cb(err); }
      })
      .catch(cb);
  }

  set(sid, sess, cb = () => {}) {
    const data = JSON.stringify(sess);
    const expires = this.expiresAt(sess);
    this.pool.query(
      'INSERT INTO sessions (sid, expires, data) VALUES (?,?,?) ON DUPLICATE KEY UPDATE expires = ?, data = ?',
      [sid, expires, data, expires, data])
      .then(() => cb(null), cb);
  }

  touch(sid, sess, cb = () => {}) {
    this.pool.query('UPDATE sessions SET expires = ? WHERE sid = ?', [this.expiresAt(sess), sid])
      .then(() => cb(null), cb);
  }

  destroy(sid, cb = () => {}) {
    this.pool.query('DELETE FROM sessions WHERE sid = ?', [sid]).then(() => cb(null), cb);
  }

  prune() {
    return this.pool.query('DELETE FROM sessions WHERE expires <= ?', [Date.now()]);
  }

  close() {
    clearInterval(this.timer);
  }
}

module.exports = { MySQLSessionStore };
