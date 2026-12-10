const { query } = require("../db/postgres");

async function notifyOverdueCallbacks(io) {
  const { rows } = await query(`
    WITH overdue_callbacks AS (
      SELECT DISTINCT ON (l.id)
        a.id AS attempt_id,
        a.user_id,
        l.phone,
        a.note,
        u.name AS agent_name
      FROM leads l
      JOIN LATERAL (
        SELECT id, user_id, status, callback_at, note
        FROM attempts
        WHERE lead_id = l.id
        ORDER BY created_at DESC
        LIMIT 1
      ) a ON true
      LEFT JOIN users u ON u.id = a.user_id
      WHERE l.status = 'callback_scheduled'
        AND l.assigned_to = a.user_id
        AND a.status = 'callback'
        AND a.callback_at < (NOW() AT TIME ZONE 'Asia/Karachi')
      ORDER BY l.id, a.callback_at DESC
    ),
    new_notifications AS (
      INSERT INTO callback_overdue_notifications (attempt_id)
      SELECT attempt_id
      FROM overdue_callbacks
      ON CONFLICT (attempt_id) DO NOTHING
      RETURNING attempt_id
    )
    INSERT INTO security_alerts (severity, user_id, message)
    SELECT
      'warning',
      overdue.user_id,
      'Callback overdue: ' || COALESCE(overdue.agent_name, 'Agent')
        || ' did not update ' || overdue.phone
        || '. Reason: ' || COALESCE(NULLIF(overdue.note, ''), 'Not provided')
    FROM overdue_callbacks overdue
    JOIN new_notifications notification USING (attempt_id)
    RETURNING id, user_id, message, created_at
  `);

  if (rows.length > 0) {
    const callbackCount = rows.length;
    io.emit("callback_overdue_alert", {
      message: `${callbackCount} callback${callbackCount === 1 ? "" : "s"} overdue. Open Follow-ups to review.`
    });
  }
}

module.exports = { notifyOverdueCallbacks };
