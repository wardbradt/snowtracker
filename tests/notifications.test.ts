import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ResortLeaderboardItem } from '../shared/types.ts';
import { evaluateResortAlert, getEffectiveRule, withResortRule } from '../src/components/PowderAlertModal.tsx';
import { nextAlert, notify } from '../src/utils/notify.ts';
import { shouldRefresh } from '../src/utils/useAutoRefresh.ts';
import { snowToInches } from '../src/utils/weather.ts';

const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const realNavigator = globalThis.navigator;
afterEach(() => {
  define('navigator', realNavigator);
  define('Notification', undefined);
});

/** Phone browsers have the class but refuse to construct it. */
class PhoneNotification {
  constructor() {
    throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.');
  }
}

test('on a phone the notification goes through the service worker', async () => {
  const shown: unknown[] = [];
  define('Notification', PhoneNotification);
  define('navigator', {
    serviceWorker: { getRegistration: async () => ({ active: {}, showNotification: async (...a: unknown[]) => shown.push(a) }) },
  });
  assert.equal(await notify('Alta', 'body', '/resort/alta'), true);
  assert.equal(shown.length, 1);
});

test('a notification that cannot be shown is reported instead of crashing the page', async () => {
  define('Notification', PhoneNotification);
  define('navigator', { serviceWorker: { getRegistration: async () => undefined } });
  assert.equal(await notify('Alta', 'body', '/'), false);
});

test('an open page reloads data once it is 30 minutes old, but does not hammer a failing server', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  const ago = (minutes: number) => now - minutes * 60_000;
  const at = (minutes: number) => new Date(ago(minutes)).toISOString();
  assert.equal(shouldRefresh(at(10), ago(10), now, true), false);
  assert.equal(shouldRefresh(at(31), ago(31), now, true), true);
  assert.equal(shouldRefresh(at(600), ago(2), now, true), false);
  assert.equal(shouldRefresh(at(600), ago(10), now, false), false);
  // A saved copy means that the last request failed, so it is tried again however new the copy is.
  assert.equal(shouldRefresh(at(10), ago(6), now, true, true), true);
  assert.equal(shouldRefresh(at(10), ago(2), now, true, true), false);
});

test('alert reasons and typed amounts follow the chosen units', () => {
  const item = { resort: { id: 'x' }, timeline: {}, snow48hIn: 10, snow5dIn: 0 } as ResortLeaderboardItem;
  assert.deepEqual(evaluateResortAlert(item, { min48hInches: 6, min5dInches: 12 }, 'metric').reasons, ['48h ≥ 15cm']);
  assert.ok(Math.abs(snowToInches(15, 'metric') - 5.9055) < 0.001);
  assert.equal(snowToInches(15), 15);
});

test('a resort keeps following the general limits, except for what was changed for it', () => {
  let config = withResortRule({ min48hInches: 8, min5dInches: 12 }, 'x', { enabled: false });
  config = withResortRule(config, 'x', { enabled: true, min5dInches: 20 });
  assert.deepEqual(getEffectiveRule('x', { ...config, min48hInches: 4 }), { enabled: true, min48hInches: 4, min5dInches: 20 });
  assert.deepEqual(getEffectiveRule('y', config), { enabled: true, min48hInches: 8, min5dInches: 12 });
});

test('a warning that comes after a snow alert is announced at once, the same storm only every six hours', () => {
  const hour = 3_600_000;
  const now = 1_000 * hour;
  const snow = nextAlert(undefined, ['48h'], now)!;
  assert.deepEqual(snow, { at: now, kinds: ['48h'] });
  assert.equal(nextAlert(snow, ['48h'], now + 5 * hour), null);
  const blizzard = nextAlert(snow, ['48h', 'Blizzard Warning'], now + hour)!;
  assert.deepEqual(blizzard, { at: now + hour, kinds: ['48h', 'Blizzard Warning'] });
  // A reason that comes and goes is not a new one.
  assert.equal(nextAlert(blizzard, ['48h'], now + 2 * hour), null);
  assert.equal(nextAlert(blizzard, ['Blizzard Warning'], now + 3 * hour), null);
  assert.deepEqual(nextAlert(blizzard, ['48h'], now + 7 * hour), { at: now + 7 * hour, kinds: ['48h'] });
  // Times saved by earlier versions keep their pause.
  assert.equal(nextAlert(now, ['48h'], now + hour), null);
  assert.ok(nextAlert(now, ['48h'], now + 6 * hour));
});
