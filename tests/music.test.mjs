import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  program,
  synthesize,
  RATE,
  TRACK,
  PHRASE,
} from '../util/classes/live/music.ts';
import { serverOffset } from '../util/classes/live/radio.ts';

test('joining mid-track produces the same samples independent of listener history', () => {
  const start = 1800000001;
  const first = program(start);
  const later = program(start + 5.25);
  assert.equal(later.position - first.position, 5.25);
  assert.equal(first.title, later.title);
  const music = synthesize(first.phrase);
  const next = synthesize(first.phrase + 1);
  assert.deepEqual(synthesize(later.phrase), music);
  assert.notDeepEqual(next, music);
  assert.ok(music.some((x) => Math.abs(x) > 0.05));
  assert.ok(music.every((x) => Number.isFinite(x) && Math.abs(x) <= 1));
  assert.equal(music.length, PHRASE * RATE);
  assert.equal(program(start - first.position + TRACK).position, 0);
});

test('two listeners with different local clocks estimate the same time using the fastest response', async (t) => {
  let time = 0;
  let clock = 0;
  let delays = [];
  t.mock.method(performance, 'now', () => time);
  t.mock.method(globalThis, 'fetch', async () => {
    const rtt = delays.shift();
    const now = time + clock + (rtt === 12 ? 6 : rtt * 0.9);
    time += rtt;
    return { ok: true, json: async () => ({ now }) };
  });
  const listeners = [];
  for (const local of [1300, 600000]) {
    time = local;
    clock = 1800000000000 - local;
    delays = [100, 12, 240];
    const offset = await serverOffset();
    listeners.push(program((time + offset) / 1000));
  }
  assert.deepEqual(listeners[0], listeners[1]);
  assert.ok(Math.abs(listeners[0].position - 0.352) < 0.001);
});
