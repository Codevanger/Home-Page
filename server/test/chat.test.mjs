import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../dist/main.js';
import { client } from './http.mjs';

process.env.CHAT_DB = ':memory:';
const identity = { footprint: 'a'.repeat(64) };

test('browser sessions, collisions, presence and private delivery', async (t) => {
  const app = await createApp();
  await app.init();
  const a = client(app),
    b = client(app),
    c = client(app);
  const streams = [];
  t.after(async () => {
    streams.forEach((s) => s.close());
    await new Promise((resolve) => setImmediate(resolve));
    await app.close();
  });
  assert.equal((await a('/api/users')).status, 401);
  assert.equal(
    (await a('/api/session', identity, { 'x-home-page': '' })).status,
    403,
  );
  const alice = await a('/api/session', identity);
  assert.match(alice.set, /HttpOnly/);
  const bob = (await b('/api/session', identity)).data;
  await c('/api/session', identity);
  const me = alice.data.uin;
  assert.match(String(me), /^[1-9]\d{8}$/);
  assert.notEqual(me, bob.uin);
  assert.equal(
    (await a('/api/session', { footprint: 'b'.repeat(64) })).data.uin,
    me,
  );
  assert.equal((await b('/api/profile', { name: '<svg>' })).status, 400);
  await b('/api/profile', { name: 'Игорь' });
  assert.equal((await a('/api/users?q=игор')).data.users[0].uin, bob.uin);
  assert.equal(
    (await a('/api/users?q=' + bob.uin)).data.users[0].name,
    'Игорь',
  );
  const first = await b('/api/events');
  const sender = await a('/api/events');
  streams.push(first, await b('/api/events'), sender, await c('/api/events'));
  assert.equal((await a('/api/users?online=1')).data.online, 2);
  first.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await a('/api/users?online=1')).data.online, 2);
  const outgoing = '/api/messages/' + bob.uin,
    incoming = '/api/messages/' + me;
  assert.equal((await a(outgoing, { text: ' ' })).status, 400);
  assert.equal((await a(incoming, { text: 'self' })).status, 400);
  assert.equal((await a(outgoing, { text: 'x'.repeat(2001) })).status, 400);
  assert.equal(
    (await a(outgoing, { text: 'hello', sender: bob.uin })).data.sender,
    me,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(streams[1].read().includes('"peer":' + me));
  assert.ok(streams[1].read().includes('"incoming":true'));
  assert.ok(sender.read().includes('"peer":' + bob.uin));
  assert.ok(sender.read().includes('"incoming":false'));
  assert.ok(!streams[3].read().includes('"peer":' + me));
  assert.equal((await c(incoming)).data.messages.length, 0);
  assert.equal((await b(incoming)).data.messages[0].text, 'hello');
  assert.equal((await b('/api/users')).data.unread, 1);
  await b(incoming + '/read', { through: 1 });
  assert.equal((await b('/api/users')).data.unread, 0);
  assert.equal(streams[1].read().match(/"incoming":true/g)?.length, 1);
  for (let i = 0; i < 50; i++) await a(outgoing, { text: 'message ' + i });
  const page = (await b(incoming)).data;
  assert.equal(page.messages.length, 50);
  assert.ok(page.more);
  assert.equal(
    (await b(incoming + '?before=' + page.messages[0].id)).data.messages[0]
      .text,
    'hello',
  );
  streams.pop().close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await a('/api/users?online=1')).data.online, 1);
  assert.ok(Math.abs((await a('/api/time')).data.now - Date.now()) < 1000);
});

test('SQLite restores identities and history but never stale presence', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'hp-test-'));
  process.env.CHAT_DB = join(dir, 'chat.sqlite');
  let app = await createApp();
  t.after(async () => {
    await app.close();
    process.env.CHAT_DB = ':memory:';
    rmSync(dir, { recursive: true, force: true });
  });
  await app.init();
  const a = client(app);
  const alice = await a('/api/session', identity);
  const bob = await client(app)('/api/session', identity);
  const cookie = alice.set.split(';')[0];
  const path = '/api/messages/' + bob.data.uin;
  await a(path, { text: 'persistent' });
  await app.close();
  app = await createApp();
  await app.init();
  const restored = client(app);
  assert.equal(
    (await restored('/api/session', identity, { cookie })).data.uin,
    alice.data.uin,
  );
  assert.equal((await restored(path)).data.messages[0].text, 'persistent');
  assert.equal((await restored('/api/users')).data.online, 0);
});
