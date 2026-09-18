const nodemailer = require("nodemailer");
const config = require("../config");
const { query } = require("../db/postgres");

let transporter = null;

function getTransporter() {
  if (!config.email.enabled || !config.email.smtpUser || !config.email.smtpPass) return null;
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: config.email.smtpHost,
    port: config.email.smtpPort,
    secure: config.email.smtpPort === 465,
    auth: {
      user: config.email.smtpUser,
      pass: config.email.smtpPass
    }
  });
  return transporter;
}

async function getOwnerEmail() {
  if (config.email.ownerEmail) return config.email.ownerEmail;
  try {
    const { rows } = await query("SELECT value FROM settings WHERE key = 'ownerEmail'");
    if (rows.length > 0) return rows[0].value;
  } catch {}
  return null;
}

function getReportDate() {
  return getReportDateFor(new Date());
}

function getReportDateFor(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: config.email.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getZonedTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: config.email.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { hour: parseInt(values.hour, 10), minute: parseInt(values.minute, 10) };
}

function getScheduledTimeParts() {
  const [minute = "0", hour = "19"] = config.email.eodCron.split(" ");
  return { hour: parseInt(hour, 10), minute: parseInt(minute, 10) };
}

function getScheduledTimeLabel() {
  const { hour, minute } = getScheduledTimeParts();
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

async function getLastReportSentDate() {
  try {
    const { rows } = await query("SELECT value FROM settings WHERE key = 'lastDailyReportSentDate'");
    return rows[0]?.value || null;
  } catch {
    return null;
  }
}

async function markReportSent(reportDate) {
  await query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('lastDailyReportSentDate', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [reportDate]
  );
}

async function sendEodReport(reportDate = getReportDate(), options = {}) {
  const transport = getTransporter();
  if (!transport) {
    console.log("[Email] Skipping daily sheet: email not configured.");
    return;
  }

  const ownerEmail = await getOwnerEmail();
  if (!ownerEmail) {
    console.log("[Email] Skipping daily sheet: owner email not set.");
    return;
  }

  if (!options.force) {
    const lastSent = await getLastReportSentDate();
    if (lastSent === reportDate) {
      console.log(`[Email] Skipping daily sheet: already sent for ${reportDate}.`);
      return;
    }
  }

  const today = reportDate;
  const now = new Date().toLocaleString("en-GB", {
    timeZone: config.email.timezone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  try {
    // Daily sheet data
    const { rows: agents } = await query(`
      SELECT 
        u.name as agent_name,
        COUNT(a.id) as total_dialed,
        COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as connected,
        COUNT(CASE WHEN a.status IN ('not_answered','busy','wrong_number','not_interested') THEN 1 END) as not_responded,
        COUNT(CASE WHEN a.status = 'do_not_call' THEN 1 END) as dnc_count,
        COUNT(CASE WHEN a.status IN ('callback','interested') THEN 1 END) as enquiry,
        COUNT(CASE WHEN l.already_package ILIKE '%du%' THEN 1 END) as du_calls,
        COUNT(CASE WHEN l.already_package ILIKE '%etisalat%' OR l.already_package ILIKE '%etisalate%' THEN 1 END) as etisalat_calls,
        COUNT(CASE WHEN COALESCE(l.zone_name, l.area) ILIKE '%fne%' THEN 1 END) as fne_calls,
        COUNT(CASE WHEN COALESCE(l.zone_name, l.area) ILIKE '%town%' THEN 1 END) as town_calls,
        MODE() WITHIN GROUP (ORDER BY COALESCE(l.zone_name, l.area, '-')) as top_area
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id AND DATE(a.created_at) = $1
      LEFT JOIN leads l ON a.lead_id = l.id
      WHERE u.role = 'agent' AND u.active = true
      GROUP BY u.id, u.name
      ORDER BY total_dialed DESC
    `, [today]);

    const summary = {
      total_dialed: agents.reduce((s, r) => s + parseInt(r.total_dialed), 0),
      connected: agents.reduce((s, r) => s + parseInt(r.connected), 0),
      not_responded: agents.reduce((s, r) => s + parseInt(r.not_responded), 0),
      dnc_count: agents.reduce((s, r) => s + parseInt(r.dnc_count), 0),
      enquiry: agents.reduce((s, r) => s + parseInt(r.enquiry), 0),
      du_calls: agents.reduce((s, r) => s + parseInt(r.du_calls || 0), 0),
      etisalat_calls: agents.reduce((s, r) => s + parseInt(r.etisalat_calls || 0), 0),
      fne_calls: agents.reduce((s, r) => s + parseInt(r.fne_calls || 0), 0),
      town_calls: agents.reduce((s, r) => s + parseInt(r.town_calls || 0), 0)
    };

    // Lead Pipeline Summary (overall database health)
    const { rows: leadStats } = await query(`
      SELECT 
        COUNT(*) as total,
        COUNT(CASE WHEN status = 'new' THEN 1 END) as new_count,
        COUNT(CASE WHEN status = 'locked' THEN 1 END) as locked_count,
        COUNT(CASE WHEN status = 'converted' THEN 1 END) as converted_count,
        COUNT(CASE WHEN status = 'closed' THEN 1 END) as closed_count,
        COUNT(CASE WHEN status = 'do_not_call' THEN 1 END) as dnc_total,
        COUNT(CASE WHEN status IN ('retry_scheduled','callback_scheduled','in_progress') THEN 1 END) as pending_count
      FROM leads
    `);
    const ls = leadStats[0];

    // New leads added today
    const { rows: newLeadsToday } = await query(`
      SELECT COUNT(*) as count FROM leads WHERE DATE(created_at) = $1
    `, [today]);

    // DNCR today
    const { rows: dncList } = await query(`
      SELECT l.phone, l.zone_name, l.area, u.name as agent_name, a.note, a.created_at
      FROM attempts a
      JOIN leads l ON a.lead_id = l.id
      JOIN users u ON a.user_id = u.id
      WHERE a.status = 'do_not_call' AND DATE(a.created_at) = $1
      ORDER BY a.created_at DESC
      LIMIT 50
    `, [today]);

    // Top Zones today
    const { rows: topZonesToday } = await query(`
      SELECT l.zone_name, COUNT(a.id) as calls, 
             COUNT(CASE WHEN a.status IN ('interested','converted','callback') THEN 1 END) as positives
      FROM attempts a
      JOIN leads l ON a.lead_id = l.id
      WHERE DATE(a.created_at) = $1 AND l.zone_name IS NOT NULL
      GROUP BY l.zone_name
      ORDER BY calls DESC
      LIMIT 5
    `, [today]);

    const subject = `Daily Sheet Report - ${today}`;

    let html = `<div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;color:#16201d">`;
    html += `<div style="background:#0f766e;color:#fff;padding:20px;border-radius:8px 8px 0 0">`;
    html += `<h1 style="margin:0;font-size:22px">Daily Sheet Report</h1>`;
    html += `<p style="margin:6px 0 0 0;font-size:13px;opacity:0.9">${now} | Agent-wise Daily Production</p>`;
    html += `</div>`;
    html += `<div style="background:#fff;padding:20px;border:1px solid #dbe3df;border-top:none;border-radius:0 0 8px 8px">`;

    // Summary Cards
    html += `<h3 style="margin-top:0;color:#0f766e">Today Summary</h3>`;
    html += `<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:20px">`;
    const cards = [
      ["Total Dialed", summary.total_dialed, "#0f766e"],
      ["Connected", summary.connected, "#166534"],
      ["Not Responded", summary.not_responded, "#a15c07"],
      ["DNC", summary.dnc_count, "#b42318"],
      ["Enquiry", summary.enquiry, "#2563eb"]
    ];
    for (const [label, value, color] of cards) {
      html += `<div style="background:#f4f6f5;padding:12px;border-radius:6px;text-align:center">`;
      html += `<div style="font-size:20px;font-weight:700;color:${color}">${value}</div>`;
      html += `<div style="font-size:11px;color:#63716d;margin-top:4px">${label}</div>`;
      html += `</div>`;
    }
    html += `</div>`;

    // Lead Pipeline Summary
    html += `<h3 style="color:#0f766e">Lead Pipeline Summary</h3>`;
    html += `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px">`;
    const pipelineCards = [
      ["Total Leads", ls.total, "#0f766e"],
      ["New Today", newLeadsToday[0].count, "#2563eb"],
      ["Converted", ls.converted_count, "#166534"],
      ["Pending", ls.pending_count, "#a15c07"],
      ["Locked", ls.locked_count, "#7c3aed"],
      ["Closed", ls.closed_count, "#63716d"],
      ["DNC Total", ls.dnc_total, "#b42318"],
      ["Available (New)", ls.new_count, "#059669"]
    ];
    for (const [label, value, color] of pipelineCards) {
      html += `<div style="background:#f4f6f5;padding:10px;border-radius:6px;text-align:center">`;
      html += `<div style="font-size:18px;font-weight:700;color:${color}">${value}</div>`;
      html += `<div style="font-size:11px;color:#63716d;margin-top:4px">${label}</div>`;
      html += `</div>`;
    }
    html += `</div>`;

    // Top Zones Activity
    if (topZonesToday.length > 0) {
      html += `<h3 style="color:#0f766e">Top Zones Activity</h3>`;
      html += `<table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px;margin-bottom:20px">`;
      html += `<thead><tr style="background:#edf6f4;text-align:left">`;
      html += `<th>Zone Name</th><th>Total Calls</th><th>Positive Outcomes</th>`;
      html += `</tr></thead><tbody>`;
      for (const z of topZonesToday) {
        html += `<tr style="border-bottom:1px solid #dbe3df">`;
        html += `<td><strong>${z.zone_name}</strong></td>`;
        html += `<td>${z.calls}</td>`;
        html += `<td style="color:#166534">${z.positives}</td>`;
        html += `</tr>`;
      }
      html += `</tbody></table>`;
    }

    // Daily Sheet Table
    html += `<h3 style="color:#0f766e">Agent Daily Sheet</h3>`;
    html += `<div style="overflow-x:auto;">`;
    html += `<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:12px;margin-bottom:20px;white-space:nowrap;">`;
    html += `<thead><tr style="background:#edf6f4;text-align:left">`;
    html += `<th>Agent Name</th><th>Total Dialed</th><th>Conn.</th><th>No Resp.</th><th>DNC</th><th>Enq.</th><th>DU</th><th>Etisalat</th><th>FNE</th><th>Town</th><th>Top Area</th>`;
    html += `</tr></thead><tbody>`;
    for (const a of agents) {
      html += `<tr style="border-bottom:1px solid #dbe3df">`;
      html += `<td><strong>${a.agent_name}</strong></td>`;
      html += `<td>${a.total_dialed}</td>`;
      html += `<td style="color:#166534">${a.connected}</td>`;
      html += `<td style="color:#a15c07">${a.not_responded}</td>`;
      html += `<td style="color:#b42318">${a.dnc_count}</td>`;
      html += `<td style="color:#2563eb">${a.enquiry}</td>`;
      html += `<td>${a.du_calls}</td>`;
      html += `<td>${a.etisalat_calls}</td>`;
      html += `<td>${a.fne_calls}</td>`;
      html += `<td>${a.town_calls}</td>`;
      html += `<td style="font-size:10px;white-space:normal;max-width:150px">${a.top_area && a.top_area !== '-' ? a.top_area : '—'}</td>`;
      html += `</tr>`;
    }
    // Total row
    html += `<tr style="background:#f4f6f5;font-weight:700">`;
    html += `<td>TOTAL</td>`;
    html += `<td>${summary.total_dialed}</td>`;
    html += `<td>${summary.connected}</td>`;
    html += `<td>${summary.not_responded}</td>`;
    html += `<td>${summary.dnc_count}</td>`;
    html += `<td>${summary.enquiry}</td>`;
    html += `<td>${summary.du_calls}</td>`;
    html += `<td>${summary.etisalat_calls}</td>`;
    html += `<td>${summary.fne_calls}</td>`;
    html += `<td>${summary.town_calls}</td>`;
    html += `<td>—</td>`;
    html += `</tr>`;
    html += `</tbody></table></div>`;

    // DNCR Section
    if (dncList.length > 0) {
      html += `<h3 style="color:#b42318">DNC Numbers Added Today</h3>`;
      html += `<table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px;margin-bottom:20px">`;
      html += `<thead><tr style="background:#fef2f2;text-align:left">`;
      html += `<th>Phone</th><th>Area/Zone</th><th>Agent</th><th>Time</th><th>Note</th>`;
      html += `</tr></thead><tbody>`;
      for (const d of dncList) {
        const time = new Date(d.created_at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit" });
        const loc = d.zone_name ? `${d.area || ''} (${d.zone_name})` : (d.area || '—');
        html += `<tr style="border-bottom:1px solid #dbe3df">`;
        html += `<td><code>${d.phone}</code></td>`;
        html += `<td>${loc}</td>`;
        html += `<td>${d.agent_name}</td>`;
        html += `<td>${time}</td>`;
        html += `<td>${d.note || "—"}</td>`;
        html += `</tr>`;
      }
      html += `</tbody></table>`;
    } else {
      html += `<p style="color:#63716d;font-size:13px">No DNC numbers added today.</p>`;
    }

    html += `<div style="margin-top:20px;padding-top:14px;border-top:1px solid #dbe3df;font-size:11px;color:#63716d">`;
    html += `This daily sheet was automatically generated by LeadGuard Call Center CRM at ${getScheduledTimeLabel()} (${config.email.timezone}).<br>`;
    html += `For questions, contact your system administrator.`;
    html += `</div>`;
    html += `</div></div>`;

    await transport.sendMail({
      from: `"${config.email.fromName}" <${config.email.fromAddress}>`,
      to: ownerEmail,
      subject,
      html
    });

    await markReportSent(today);
    console.log(`[Email] Daily sheet sent to ${ownerEmail}`);
  } catch (err) {
    console.error("[Email] Failed to send daily sheet:", err.message);
  }
}

async function sendMissedEodReportIfNeeded() {
  const scheduled = getScheduledTimeParts();
  const now = getZonedTimeParts();
  const hasPassedToday = now.hour > scheduled.hour || (now.hour === scheduled.hour && now.minute >= scheduled.minute);
  const candidateDate = hasPassedToday
    ? getReportDate()
    : getReportDateFor(new Date(Date.now() - 24 * 60 * 60 * 1000));

  const lastSent = await getLastReportSentDate();
  if (lastSent === candidateDate) {
    console.log(`[Email] No missed daily sheet. Last sent date: ${lastSent}.`);
    return;
  }

  console.log(`[Email] Sending missed daily sheet for ${candidateDate}...`);
  await sendEodReport(candidateDate);
}

module.exports = { sendEodReport, sendMissedEodReportIfNeeded, getTransporter };
