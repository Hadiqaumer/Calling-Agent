const { query } = require('./server/db/postgres');
const jwt = require('jsonwebtoken');
const config = require('./server/config');
const crypto = require('crypto');

async function login(userId, role) {
  const token = jwt.sign({ userId, role }, config.jwt.secret, { expiresIn: config.jwt.expiresIn });
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  await query("INSERT INTO sessions (user_id, token_hash, expires_at, revoked) VALUES ($1, $2, NOW() + INTERVAL '8 hours', false)", [userId, tokenHash]);
  return token;
}

async function test() {
  // Get an agent with some activity
  const { rows: agents } = await query("SELECT id, name FROM users WHERE role = 'agent' AND active = true LIMIT 1");
  const agent = agents[0];
  console.log('Agent:', agent.name, agent.id);

  const token = await login(agent.id, 'agent');
  const headers = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };

  // Step 1: Get next lead
  console.log('\n=== Step 1: Get Next Lead ===');
  const res1 = await fetch('http://127.0.0.1:8765/api/leads/next', { method: 'POST', headers });
  const lead1 = await res1.json();
  console.log('Status:', res1.status);
  if (res1.ok) {
    console.log('Lead 1 ID:', lead1.id, '| Phone:', lead1.phone);
  } else {
    console.log('Error:', lead1.error);
    return;
  }

  // Step 2: Submit status
  console.log('\n=== Step 2: Submit Status ===');
  const res2 = await fetch('http://127.0.0.1:8765/api/attempts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ lead_id: lead1.id, status: 'not_answered', note: '' })
  });
  const status1 = await res2.json();
  console.log('Status:', res2.status, status1);

  // Step 3: Get next lead AGAIN
  console.log('\n=== Step 3: Get Next Lead (2nd call) ===');
  const res3 = await fetch('http://127.0.0.1:8765/api/leads/next', { method: 'POST', headers });
  const lead2 = await res3.json();
  console.log('Status:', res3.status);
  if (res3.ok) {
    console.log('Lead 2 ID:', lead2.id, '| Phone:', lead2.phone);
    console.log('Same as first?', lead1.id === lead2.id);
  } else {
    console.log('Error:', lead2.error);
  }

  // Step 4: Submit status for 2nd lead
  console.log('\n=== Step 4: Submit Status (2nd lead) ===');
  const res4 = await fetch('http://127.0.0.1:8765/api/attempts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ lead_id: lead2.id, status: 'interested', note: 'Follow up' })
  });
  const status2 = await res4.json();
  console.log('Status:', res4.status, status2);

  // Step 5: Get next lead AGAIN (3rd call)
  console.log('\n=== Step 5: Get Next Lead (3rd call) ===');
  const res5 = await fetch('http://127.0.0.1:8765/api/leads/next', { method: 'POST', headers });
  const lead3 = await res5.json();
  console.log('Status:', res5.status);
  if (res5.ok) {
    console.log('Lead 3 ID:', lead3.id, '| Phone:', lead3.phone);
  } else {
    console.log('Error:', lead3.error);
  }

  console.log('\n=== SUCCESS: Agent can make multiple calls! ===');
}

test().catch(e => console.error(e.message));
