import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AlertNotificationCoordinator,
  AlertSoundEngineLike,
  AudioUnlockState,
  buildAlertTriggerId,
  CoalescedAlertToast,
  detectNewlyTriggeredAlerts,
  WebAudioAlertSoundEngine,
} from '../alertSoundManager';
import { showDesktopAlertNotification } from '../desktopNotification';

function createStubSoundEngine(initialState: AudioUnlockState = 'unlocked') {
  let state: AudioUnlockState = initialState;
  const playedVolumes: number[] = [];
  const engine: AlertSoundEngineLike = {
    getState: () => state,
    unlock: async () => {
      state = 'unlocked';
      return true;
    },
    playChime: (vol: number) => {
      if (state !== 'unlocked' || vol <= 0) return false;
      playedVolumes.push(vol);
      return true;
    },
  };
  return { engine, playedVolumes, setState: (s: AudioUnlockState) => { state = s; } };
}

describe('alertSoundManager & desktopNotification (Part 1)', () => {
  it('plays sound once per unique triggerId and ignores duplicate/reconnected messages', () => {
    const sound = createStubSoundEngine('unlocked');
    const toasts: CoalescedAlertToast[] = [];
    const coord = new AlertNotificationCoordinator({
      soundEngine: sound.engine,
      coalesceWindowMs: 1000,
      nowMs: () => 10_000,
      isDocumentHidden: () => false,
      getPreferences: () => ({ notifyInApp: true, notifySound: true, notifySoundVolume: 75 }),
      onToast: (t) => toasts.push(t),
      onDesktopNotification: () => {},
    });

    const first = coord.handleIncomingAlert({
      triggerId: 'alert-1:1',
      alertId: 'alert-1',
      symbol: 'BTC/USD',
      condition: 'Crossing Up',
      triggeredPrice: '95100',
      message: 'BTC/USD Crossing Up 95000',
    });
    const duplicate = coord.handleIncomingAlert({
      triggerId: 'alert-1:1',
      alertId: 'alert-1',
      symbol: 'BTC/USD',
      condition: 'Crossing Up',
      triggeredPrice: '95100',
      message: 'BTC/USD Crossing Up 95000',
    });

    assert.equal(first.deduped, false);
    assert.equal(first.soundPlayed, true);
    assert.equal(duplicate.deduped, true);
    assert.equal(duplicate.soundPlayed, false);
    assert.deepEqual(sound.playedVolumes, [75]);
    assert.equal(toasts.length, 1);
  });

  it('plays nothing when sound is muted or volume is 0', () => {
    const sound = createStubSoundEngine('unlocked');
    const toasts: CoalescedAlertToast[] = [];
    const coord = new AlertNotificationCoordinator({
      soundEngine: sound.engine,
      nowMs: () => 10_000,
      isDocumentHidden: () => false,
      getPreferences: () => ({ notifyInApp: true, notifySound: false, notifySoundVolume: 80 }),
      onToast: (t) => toasts.push(t),
      onDesktopNotification: () => {},
    });

    const res = coord.handleIncomingAlert({
      triggerId: 'alert-muted:1',
      alertId: 'alert-muted',
      symbol: 'ETH/USD',
      message: 'ETH/USD Crossing Down 3000',
    });

    assert.equal(res.soundPlayed, false);
    assert.equal(sound.playedVolumes.length, 0);
    assert.equal(toasts.length, 1);
  });

  it('coalesces multiple distinct alerts within 1 second into one sound and one burst toast ID', () => {
    const sound = createStubSoundEngine('unlocked');
    const toastsById = new Map<string, CoalescedAlertToast>();
    let now = 20_000;

    const coord = new AlertNotificationCoordinator({
      soundEngine: sound.engine,
      coalesceWindowMs: 1000,
      nowMs: () => now,
      isDocumentHidden: () => false,
      getPreferences: () => ({ notifyInApp: true, notifySound: true, notifySoundVolume: 60 }),
      onToast: (t) => toastsById.set(t.id, t),
      onDesktopNotification: () => {},
    });

    coord.handleIncomingAlert({ triggerId: 't1', alertId: 'a1', symbol: 'BTC/USD', message: 'BTC hit' });
    now += 250;
    coord.handleIncomingAlert({ triggerId: 't2', alertId: 'a2', symbol: 'ETH/USD', message: 'ETH hit' });
    now += 250;
    coord.handleIncomingAlert({ triggerId: 't3', alertId: 'a3', symbol: 'XAU/USD', message: 'XAU hit' });

    // Only ONE chime played and ONE toast card (updated in-place with count=3)
    assert.equal(sound.playedVolumes.length, 1);
    assert.equal(toastsById.size, 1);
    const mergedToast = Array.from(toastsById.values())[0];
    assert.equal(mergedToast.count, 3);
    assert.equal(mergedToast.title, '3 Price Alerts Triggered');
    assert.ok(mergedToast.description.includes('BTC/USD'));
    assert.ok(mergedToast.description.includes('XAU/USD'));

    // After 1s window expires, a new alert starts a fresh burst and plays sound again
    now += 1100;
    coord.handleIncomingAlert({ triggerId: 't4', alertId: 'a4', symbol: 'NVDA', message: 'NVDA hit' });
    assert.equal(sound.playedVolumes.length, 2);
    assert.equal(toastsById.size, 2);
  });

  it('fires desktop notification only when tab is hidden and clicking focuses window + opens chart', () => {
    const sound = createStubSoundEngine('unlocked');
    const desktopPayloads: Array<{ title: string; body: string; symbol: string; tag: string }> = [];
    let hidden = false;

    const coord = new AlertNotificationCoordinator({
      soundEngine: sound.engine,
      nowMs: () => 30_000,
      isDocumentHidden: () => hidden,
      getPreferences: () => ({ notifyInApp: true, notifySound: true, notifySoundVolume: 70 }),
      onToast: () => {},
      onDesktopNotification: (p) => desktopPayloads.push(p),
    });

    // Tab visible -> no desktop notification
    coord.handleIncomingAlert({
      triggerId: 'vis-1',
      alertId: 'a1',
      symbol: 'BTC/USD',
      condition: 'Crossing Up',
      triggeredPrice: '96000',
      message: 'BTC hit',
    });
    assert.equal(desktopPayloads.length, 0);

    // Tab hidden -> desktop notification fires
    hidden = true;
    coord.handleIncomingAlert({
      triggerId: 'hid-1',
      alertId: 'a2',
      symbol: 'XAU/USD',
      condition: 'Crossing Up',
      triggeredPrice: '3780',
      message: 'XAU hit',
    });
    assert.equal(desktopPayloads.length, 1);
    assert.equal(desktopPayloads[0].symbol, 'XAU/USD');

    // Verify showDesktopAlertNotification click focuses window and opens chart
    let focused = false;
    let openedSymbol = '';
    let closed = false;
    class FakeNotification {
      static permission: 'granted' | 'denied' | 'default' = 'granted';
      static requestPermission = async () => 'granted' as const;
      onclick: (() => void) | null = null;
      constructor(public title: string, public options?: { body?: string; tag?: string }) {}
      close() {
        closed = true;
      }
    }
    const notif = showDesktopAlertNotification({
      title: desktopPayloads[0].title,
      body: desktopPayloads[0].body,
      symbol: desktopPayloads[0].symbol,
      tag: desktopPayloads[0].tag,
      focusWindow: () => { focused = true; },
      onFocusChart: (sym) => { openedSymbol = sym; },
      ctorOverride: FakeNotification,
    });
    assert.ok(notif);
    notif.onclick?.();
    assert.equal(focused, true);
    assert.equal(openedSymbol, 'XAU/USD');
    assert.equal(closed, true);
  });

  it('tracks locked -> unlocked WebAudio state transition cleanly', async () => {
    let ctxState: 'suspended' | 'running' = 'suspended';
    let oscStarted = 0;

    const fakeCtx = {
      get state() {
        return ctxState;
      },
      currentTime: 0,
      destination: {} as AudioNode,
      resume: async () => {
        ctxState = 'running';
      },
      createOscillator: () =>
        ({
          type: 'sine',
          frequency: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {
            oscStarted += 1;
          },
          stop: () => {},
        }) as unknown as OscillatorNode,
      createGain: () =>
        ({
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        }) as unknown as GainNode,
    };

    const engine = new WebAudioAlertSoundEngine(() => fakeCtx);
    assert.equal(engine.getState(), 'locked');

    // While locked (suspended), playChime returns false without throwing
    assert.equal(engine.playChime(70), false);
    assert.equal(oscStarted, 0);

    // Explicit unlock transitions state to 'unlocked' and enables playback
    const unlocked = await engine.unlock();
    assert.equal(unlocked, true);
    assert.equal(engine.getState(), 'unlocked');
    assert.equal(engine.playChime(70), true);
    assert.equal(oscStarted, 2); // two-tone chime
  });

  it('replays chime after auto-resuming an idle suspended AudioContext once previously unlocked', async () => {
    let ctxState: 'suspended' | 'running' = 'running';
    let oscStarted = 0;

    const fakeCtx = {
      get state() {
        return ctxState;
      },
      currentTime: 0,
      destination: {} as AudioNode,
      resume: async () => {
        ctxState = 'running';
      },
      createOscillator: () =>
        ({
          type: 'triangle',
          frequency: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {
            oscStarted += 1;
          },
          stop: () => {},
        }) as unknown as OscillatorNode,
      createGain: () =>
        ({
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        }) as unknown as GainNode,
    };

    const engine = new WebAudioAlertSoundEngine(() => fakeCtx);
    await engine.unlock();
    // Simulate Chrome auto-suspending an idle AudioContext before an alert triggers
    ctxState = 'suspended';
    assert.equal(engine.playChime(80), true);
    await Promise.resolve();
    assert.equal(oscStarted, 2);
  });

  it('detects newly triggered alerts from serverless polling, ignores seeded history, and dedupes with WS', () => {
    const sound = createStubSoundEngine('unlocked');
    const toasts: CoalescedAlertToast[] = [];
    const coord = new AlertNotificationCoordinator({
      soundEngine: sound.engine,
      nowMs: () => 50_000,
      isDocumentHidden: () => false,
      getPreferences: () => ({ notifyInApp: true, notifySound: true, notifySoundVolume: 85 }),
      onToast: (t) => toasts.push(t),
      onDesktopNotification: () => {},
    });

    const oldTriggered = {
      id: 'a-old',
      symbol: 'EUR/USD',
      condition: 'Crossing Up',
      targetPrice: 1.08,
      status: 'Triggered',
      version: 2,
      triggeredAt: '2026-12-23T09:00:00Z',
    };
    const newlyTriggered = {
      id: 'a-new',
      symbol: 'GBP/USD',
      condition: 'Crossing Up',
      targetPrice: 1.27688,
      status: 'Triggered',
      version: 2,
      triggeredAt: '2026-12-24T09:32:00Z',
    };

    // Seed pre-existing triggered alert on bootstrap so page reload never replays sound
    coord.seedSeenTrigger(buildAlertTriggerId(oldTriggered));

    const detected = detectNewlyTriggeredAlerts([oldTriggered, newlyTriggered], (id) =>
      coord.hasSeenTrigger(id)
    );
    assert.equal(detected.length, 1);
    assert.equal(detected[0].alert.id, 'a-new');
    assert.equal(detected[0].triggerId, 'alert:a-new:v2');

    // Fire sound & toast for the newly triggered alert
    const res = coord.handleIncomingAlert({
      triggerId: detected[0].triggerId,
      alertId: detected[0].alert.id,
      symbol: detected[0].alert.symbol,
      condition: detected[0].alert.condition,
      targetPrice: String(detected[0].alert.targetPrice),
      message: 'GBP/USD Crossing Up 1.27688',
    });
    assert.equal(res.soundPlayed, true);
    assert.deepEqual(sound.playedVolumes, [85]);
    assert.equal(toasts.length, 1);

    // Next poll or WS frame with the same deterministic triggerId must NOT replay sound
    const detectedAgain = detectNewlyTriggeredAlerts([oldTriggered, newlyTriggered], (id) =>
      coord.hasSeenTrigger(id)
    );
    assert.equal(detectedAgain.length, 0);
  });
});
