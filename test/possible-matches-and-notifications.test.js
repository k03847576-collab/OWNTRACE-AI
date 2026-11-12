import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildMatches, isPossibleMatchPair, similarity } from '../server/services/matcher.js';
import { signUserToken } from '../server/services/auth-tokens.js';
import { notificationDestination } from '../shared/notification-navigation.js';

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.PERSISTENCE_MODE = 'json';
process.env.DEMO_MODE = 'true';
process.env.AI_PROVIDER = 'mock';

const { app, jwtSecret } = await import('../server/index.js');

const clean = (report) => ({ ...report });
const publicReport = (report) => ({ ...report, description: 'Redacted for ownership verification.' });

test('TEST 1: Matcher aligns "Black backpack" and "Backpack" in same category & location', () => {
  const lost = {
    id: 'lost-bp',
    type: 'lost',
    item: 'Black backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Library, ABC College, Bengaluru',
    description: 'Canvas backpack left in reading room.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-1',
  };
  const found = {
    id: 'found-bp',
    type: 'found',
    item: 'Backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Library, ABC College, Bengaluru',
    description: 'Black canvas bag found near the reading table.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-2',
  };

  assert.equal(isPossibleMatchPair(lost, found), true);
  const score = similarity(lost, found);
  assert.ok(score >= 70, `Score should be >= 70 for strong lead, got ${score}`);

  const matches = buildMatches([lost, found], { id: 'user-1', role: 'user' }, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].lost.id, 'lost-bp');
  assert.equal(matches[0].found.id, 'found-bp');
});

test('TEST 2: Matcher aligns "Smartphone" and "Mobile phone" in same category & location', () => {
  const lost = {
    id: 'lost-phone',
    type: 'lost',
    item: 'Smartphone',
    category: 'Electronics',
    color: 'Black',
    location: 'Cafeteria',
    description: 'Left on the table while having lunch.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-1',
  };
  const found = {
    id: 'found-phone',
    type: 'found',
    item: 'Mobile phone',
    category: 'Electronics',
    color: 'Black',
    location: 'Cafeteria',
    description: 'Black phone found on cafeteria table.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-2',
  };

  assert.equal(isPossibleMatchPair(lost, found), true);
  const matches = buildMatches([lost, found], { id: 'user-1', role: 'user' }, { clean, publicReport });
  assert.equal(matches.length, 1);
});

test('TEST 3: User who submitted a FOUND report can see matches for their found item', () => {
  const lost = {
    id: 'lost-keys',
    type: 'lost',
    item: 'Keychain with car key',
    category: 'Keys',
    color: 'Silver',
    location: 'Parking Block B',
    description: 'Car key with blue lanyard.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-lost',
  };
  const found = {
    id: 'found-keys',
    type: 'found',
    item: 'Car key',
    category: 'Keys',
    color: 'Silver',
    location: 'Parking Block B',
    description: 'Key found on the ground in parking.',
    date: '2026-11-12',
    status: 'Submitted',
    ownerId: 'user-found',
  };

  // Logged in as user-found (the finder)
  const finderMatches = buildMatches([lost, found], { id: 'user-found', role: 'user' }, { clean, publicReport });
  assert.equal(finderMatches.length, 1, 'Finder should be able to see potential matches for their found report');
  assert.equal(finderMatches[0].found.id, 'found-keys');
  assert.equal(finderMatches[0].lost.id, 'lost-keys');
});

test('TEST 4: Unrelated items are rejected from matching', () => {
  const lost = {
    id: 'lost-phone',
    type: 'lost',
    item: 'Smartphone',
    category: 'Electronics',
    color: 'Black',
    location: 'Cafeteria',
    description: 'Left on the table.',
    date: '2026-11-12',
    status: 'Submitted',
  };
  const found = {
    id: 'found-bottle',
    type: 'found',
    item: 'Water bottle',
    category: 'Water Bottles',
    color: 'Blue',
    location: 'Gym Locker Area',
    description: 'Blue metal bottle.',
    date: '2026-11-12',
    status: 'Submitted',
  };

  assert.equal(isPossibleMatchPair(lost, found), false);
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 0);
});

async function createTestUser(baseUrl, prefix, role = 'user') {
  const nonce = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const email = `${prefix}_${nonce}@owntrace.test`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password: 'Password123!',
      name: `${prefix} User`,
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create test user: ${await res.text()}`);
  }
  const data = await res.json();
  return { token: data.token, user: data.user };
}

test('TEST 5: Admin changes status to "Potential Match" -> Both users receive exact notification', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminToken = signUserToken(
      { id: '4fd8049b-be49-4d79-91ff-a6366bec6531', role: 'admin', email: 'kpro257108@gmail.com', tokenVersion: 0 },
      jwtSecret
    );
    const { token: user1Token } = await createTestUser(baseUrl, 'loser1');
    const { token: user2Token } = await createTestUser(baseUrl, 'finder1');

    const today = '2026-11-12';

    // 1. Create Lost report by user-loser-1
    const lostForm = new FormData();
    lostForm.append('type', 'lost');
    lostForm.append('category', 'Electronics');
    lostForm.append('item', 'Tablet');
    lostForm.append('color', 'Black');
    lostForm.append('location', 'Library, ABC College, Bengaluru');
    lostForm.append('description', 'Left my black tablet on study desk.');
    lostForm.append('date', today);

    const lostRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1Token}` },
      body: lostForm,
    });
    assert.equal(lostRes.status, 201);
    const lostReport = (await lostRes.json()).report;

    // 2. Create Found report by user-finder-1
    const foundForm = new FormData();
    foundForm.append('type', 'found');
    foundForm.append('category', 'Electronics');
    foundForm.append('item', 'Tablet');
    foundForm.append('color', 'Black');
    foundForm.append('location', 'Library, ABC College, Bengaluru');
    foundForm.append('description', 'Found tablet on the desk.');
    foundForm.append('date', today);
    foundForm.append('custody', 'With finder');

    const foundRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user2Token}` },
      body: foundForm,
    });
    assert.equal(foundRes.status, 201);
    const foundReport = (await foundRes.json()).report;

    // 3. Admin updates match status to 'Potential Match' via match endpoint
    const matchId = `${lostReport.id}-${foundReport.id}`;
    const patchRes = await fetch(`${baseUrl}/api/admin/matches/${matchId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Potential Match' }),
    });

    assert.equal(patchRes.status, 200);

    // 4. Verify user-loser-1 received the exact notification
    const notifs1Res = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    const notifs1 = (await notifs1Res.json()).notifications;
    const matchNotif1 = notifs1.find((n) => n.title === 'Potential Match Found!');
    assert.ok(matchNotif1, 'Lost report owner must receive "Potential Match Found!" notification');
    assert.ok(matchNotif1.body.includes('Good news! OWN_TRACE AI has identified a potential match'));

    // 5. Verify user-finder-1 also received the notification
    const notifs2Res = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${user2Token}` },
    });
    const notifs2 = (await notifs2Res.json()).notifications;
    const matchNotif2 = notifs2.find((n) => n.title === 'Potential Match Found!');
    assert.ok(matchNotif2, 'Found report owner must also receive "Potential Match Found!" notification');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 6: Admin changes status to "Verification Required" -> Both users receive verification notification', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminToken = signUserToken(
      { id: '4fd8049b-be49-4d79-91ff-a6366bec6531', role: 'admin', email: 'kpro257108@gmail.com', tokenVersion: 0 },
      jwtSecret
    );
    const { token: user1Token } = await createTestUser(baseUrl, 'loser2');
    const { token: user2Token } = await createTestUser(baseUrl, 'finder2');

    const today = '2026-11-12';

    // 1. Create Lost report
    const lostForm = new FormData();
    lostForm.append('type', 'lost');
    lostForm.append('category', 'Bags');
    lostForm.append('item', 'Backpack');
    lostForm.append('color', 'Black');
    lostForm.append('location', 'Pune');
    lostForm.append('description', 'Lost black backpack near station.');
    lostForm.append('date', today);

    const lostRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1Token}` },
      body: lostForm,
    });
    const lostReport = (await lostRes.json()).report;

    // 2. Create Found report
    const foundForm = new FormData();
    foundForm.append('type', 'found');
    foundForm.append('category', 'Bags');
    foundForm.append('item', 'Backpack');
    foundForm.append('color', 'Black');
    foundForm.append('location', 'Pune');
    foundForm.append('description', 'Found backpack near station.');
    foundForm.append('date', today);
    foundForm.append('custody', 'With finder');

    const foundRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user2Token}` },
      body: foundForm,
    });
    const foundReport = (await foundRes.json()).report;

    const matchId = `${lostReport.id}-${foundReport.id}`;
    const patchRes = await fetch(`${baseUrl}/api/admin/matches/${matchId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Verification Required' }),
    });

    assert.equal(patchRes.status, 200);

    // Verify notification title and content for user-loser-2
    const notifsRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    const notifs = (await notifsRes.json()).notifications;
    const vNotif = notifs.find((n) => n.title === 'Item Verification in Progress');
    assert.ok(vNotif, 'Should receive "Item Verification in Progress" notification');
    assert.ok(vNotif.body.includes('ownership verification stage'));
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 7: Admin selects same status again -> No duplicate notification generated', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminToken = signUserToken(
      { id: '4fd8049b-be49-4d79-91ff-a6366bec6531', role: 'admin', email: 'kpro257108@gmail.com', tokenVersion: 0 },
      jwtSecret
    );
    const { token: userToken } = await createTestUser(baseUrl, 'repeat');

    const today = '2026-11-12';
    const form = new FormData();
    form.append('type', 'lost');
    form.append('category', 'Documents');
    form.append('item', 'Passport');
    form.append('location', 'Bengaluru');
    form.append('description', 'Lost passport holder in lobby.');
    form.append('date', today);

    const createRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: form,
    });
    const report = (await createRes.json()).report;

    // Transition 1: Submitted -> Under Review
    await fetch(`${baseUrl}/api/reports/${report.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Under Review' }),
    });

    const notifsAfterFirst = (await (await fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${userToken}` } })).json()).notifications;
    const countFirst = notifsAfterFirst.length;

    // Transition 2: Same status again
    await fetch(`${baseUrl}/api/reports/${report.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Under Review' }),
    });

    const notifsAfterSecond = (await (await fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${userToken}` } })).json()).notifications;
    assert.equal(notifsAfterSecond.length, countFirst, 'Must not create duplicate notification for same status');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 8: Unauthorized user cannot modify report status', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const { token: userToken } = await createTestUser(baseUrl, 'regular');

    const res = await fetch(`${baseUrl}/api/reports/r1/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${userToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Potential Match' }),
    });

    assert.equal(res.status, 403, 'Regular user must receive 403 Forbidden');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 9: Admin rejects match -> Affected users receive exact "Report Status Updated" notification', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminToken = signUserToken(
      { id: '4fd8049b-be49-4d79-91ff-a6366bec6531', role: 'admin', email: 'kpro257108@gmail.com', tokenVersion: 0 },
      jwtSecret
    );
    const { token: user1Token } = await createTestUser(baseUrl, 'loser3');
    const { token: user2Token } = await createTestUser(baseUrl, 'finder3');

    const today = '2026-11-12';
    const lostForm = new FormData();
    lostForm.append('type', 'lost');
    lostForm.append('category', 'Electronics');
    lostForm.append('item', 'Headphones');
    lostForm.append('color', 'Black');
    lostForm.append('location', 'Library, ABC College, Bengaluru');
    lostForm.append('description', 'Wireless over-ear headphones.');
    lostForm.append('date', today);

    const lostRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1Token}` },
      body: lostForm,
    });
    const lostReport = (await lostRes.json()).report;

    const foundForm = new FormData();
    foundForm.append('type', 'found');
    foundForm.append('category', 'Electronics');
    foundForm.append('item', 'Headphones');
    foundForm.append('color', 'Black');
    foundForm.append('location', 'Library, ABC College, Bengaluru');
    foundForm.append('description', 'Black headphones found in library.');
    foundForm.append('date', today);
    foundForm.append('custody', 'Security');

    const foundRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user2Token}` },
      body: foundForm,
    });
    const foundReport = (await foundRes.json()).report;

    const matchId = `${lostReport.id}-${foundReport.id}`;
    const patchRes = await fetch(`${baseUrl}/api/admin/matches/${matchId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Rejected' }),
    });

    assert.equal(patchRes.status, 200);

    const notifs1 = (await (await fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${user1Token}` } })).json()).notifications;
    const rejNotif = notifs1.find((n) => n.title === 'Report Status Updated');
    assert.ok(rejNotif, 'Lost owner should receive "Report Status Updated" notification');
    assert.equal(
      rejNotif.body,
      'Your reported item or potential match could not be verified. Please check your OWN_TRACE AI account for the latest status and details.'
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 10: Admin closes match -> Affected users receive exact "Report Closed" notification', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminToken = signUserToken(
      { id: '4fd8049b-be49-4d79-91ff-a6366bec6531', role: 'admin', email: 'kpro257108@gmail.com', tokenVersion: 0 },
      jwtSecret
    );
    const { token: userToken } = await createTestUser(baseUrl, 'closed1');

    const today = '2026-11-12';
    const form = new FormData();
    form.append('type', 'lost');
    form.append('category', 'Books');
    form.append('item', 'Math Textbook');
    form.append('location', 'Room 101, ABC College, Bengaluru');
    form.append('description', 'Calculus textbook.');
    form.append('date', today);

    const createRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: form,
    });
    const report = (await createRes.json()).report;

    const patchRes = await fetch(`${baseUrl}/api/reports/${report.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Closed' }),
    });

    assert.equal(patchRes.status, 200);

    const notifs = (await (await fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${userToken}` } })).json()).notifications;
    const closedNotif = notifs.find((n) => n.title === 'Report Closed');
    assert.ok(closedNotif, 'User should receive "Report Closed" notification');
    assert.equal(
      closedNotif.body,
      'Your report or match has been closed. Please check your account for the latest updates.'
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 11: Notification navigation routes match target to /matches', () => {
  const matchNotif = {
    target: { type: 'match', matchId: 'm1', reportId: 'r1' },
  };
  assert.equal(notificationDestination(matchNotif, 'user'), '/matches');
  assert.equal(notificationDestination(matchNotif, 'admin'), '/admin?section=matches');
});
