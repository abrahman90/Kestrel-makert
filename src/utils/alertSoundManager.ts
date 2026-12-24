/**
 * Browser-safe WebAudio alert sound engine + trigger deduplication & 1-second burst coalescing.
 *
 * - Synthesizes a clean, pleasant two-tone alert chime using WebAudio (no external audio assets).
 * - Handles browser autoplay restrictions cleanly: unlocks automatically on the first user
 *   pointer/key interaction and exposes a reactive 'locked' | 'unlocked' | 'unsupported' state
 *   so the UI can show an "Enable alert sound" action while locked.
 * - Deduplicates alerts by triggerEventId (preventing replays on WS reconnect or duplicate frames).
 * - Coalesces multiple distinct alerts arriving within 1,000ms into ONE sound chime and ONE toast.
 */

export type AudioUnlockState = 'unlocked' | 'locked' | 'unsupported';

export interface IncomingAlertNotification {
  triggerId: string;
  alertId: string;
  symbol: string;
  condition?: string;
  targetPrice?: string;
  triggeredPrice?: string;
  triggeredAt?: string;
  message: string;
}

export interface CoalescedAlertToast {
  id: string;
  title: string;
  description: string;
  variant: 'warning';
  count: number;
  symbols: string[];
}

export interface AlertSoundEngineLike {
  getState: () => AudioUnlockState;
  unlock: () => Promise<boolean>;
  playChime: (volumePercent: number) => boolean;
}

interface AudioContextLike {
  state: 'suspended' | 'running' | 'closed' | string;
  currentTime: number;
  destination: AudioNode;
  resume: () => Promise<void>;
  createOscillator: () => OscillatorNode;
  createGain: () => GainNode;
}

function resolveAudioContextCtor(): (new () => AudioContextLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export class WebAudioAlertSoundEngine implements AlertSoundEngineLike {
  private ctx: AudioContextLike | null = null;
  private state: AudioUnlockState;
  private hasEverUnlocked = false;
  private readonly listeners = new Set<(state: AudioUnlockState) => void>();
  private gestureListenersBound = false;

  constructor(private readonly createContextFn?: () => AudioContextLike | null) {
    const supported = createContextFn ? true : resolveAudioContextCtor() !== null;
    this.state = supported ? 'locked' : 'unsupported';
  }

  getState(): AudioUnlockState {
    if (this.ctx && this.ctx.state === 'running') {
      return 'unlocked';
    }
    return this.state;
  }

  subscribeState(listener: (state: AudioUnlockState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  bindFirstGestureUnlock(): () => void {
    if (typeof window === 'undefined' || this.state === 'unsupported' || this.gestureListenersBound) {
      return () => {};
    }
    this.gestureListenersBound = true;
    const onGesture = () => {
      void this.unlock().then((ok) => {
        if (ok) {
          cleanup();
        }
      });
    };
    const cleanup = () => {
      if (!this.gestureListenersBound) return;
      this.gestureListenersBound = false;
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      window.removeEventListener('touchstart', onGesture, true);
    };
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    return cleanup;
  }

  async unlock(): Promise<boolean> {
    if (this.state === 'unsupported') return false;
    try {
      const ctx = this.ensureContext();
      if (!ctx) {
        this.updateState('unsupported');
        return false;
      }
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state === 'running') {
        this.hasEverUnlocked = true;
        this.updateState('unlocked');
        return true;
      }
      this.updateState('locked');
      return false;
    } catch {
      this.updateState('locked');
      return false;
    }
  }

  playChime(volumePercent: number): boolean {
    if (this.state === 'unsupported') return false;
    const clampedVol = Math.max(0, Math.min(100, Number.isFinite(volumePercent) ? volumePercent : 70));
    if (clampedVol <= 0) return false;

    try {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      if (ctx.state !== 'running') {
        // Attempt silent resume; if previously unlocked (e.g., idle tab auto-suspended AudioContext),
        // play the chime as soon as resume resolves so no triggered alert goes silent.
        const shouldReplayAfterResume = this.hasEverUnlocked;
        void ctx.resume().then(() => {
          if (ctx.state === 'running') {
            this.hasEverUnlocked = true;
            this.updateState('unlocked');
            if (shouldReplayAfterResume) {
              this.playTwoNoteChime(ctx, clampedVol);
            }
          }
        }).catch(() => {});
        if (!shouldReplayAfterResume) {
          this.updateState('locked');
          return false;
        }
        return true;
      }

      this.hasEverUnlocked = true;
      this.updateState('unlocked');
      this.playTwoNoteChime(ctx, clampedVol);
      return true;
    } catch {
      return false;
    }
  }

  private playTwoNoteChime(ctx: AudioContextLike, clampedVol: number): void {
    const now = ctx.currentTime;
    const gainLevel = (clampedVol / 100) * 0.45;

    // Clear, unmistakable two-note rising trading chime (A5 -> E6)
    this.scheduleTone(ctx, 880, now, 0.18, gainLevel);
    this.scheduleTone(ctx, 1318.5, now + 0.14, 0.32, gainLevel * 0.95);
  }

  private scheduleTone(
    ctx: AudioContextLike,
    freqHz: number,
    startSec: number,
    durationSec: number,
    peakGain: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, startSec);

    gain.gain.setValueAtTime(0.0001, startSec);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), startSec + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startSec);
    osc.stop(startSec + durationSec + 0.02);
  }

  private ensureContext(): AudioContextLike | null {
    if (this.ctx) return this.ctx;
    if (this.createContextFn) {
      this.ctx = this.createContextFn();
      return this.ctx;
    }
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    this.ctx = new Ctor();
    return this.ctx;
  }

  private updateState(next: AudioUnlockState): void {
    if (this.state === next) return;
    this.state = next;
    this.listeners.forEach((cb) => {
      try {
        cb(next);
      } catch {
        // ignore listener errors
      }
    });
  }
}

export interface AlertCoordinatorOptions {
  soundEngine: AlertSoundEngineLike;
  coalesceWindowMs?: number;
  nowMs?: () => number;
  isDocumentHidden?: () => boolean;
  getPreferences: () => {
    notifyInApp: boolean;
    notifySound: boolean;
    notifySoundVolume: number;
  };
  onToast: (toast: CoalescedAlertToast) => void;
  onDesktopNotification: (payload: {
    title: string;
    body: string;
    symbol: string;
    tag: string;
  }) => void;
}

const MAX_SEEN_TRIGGERS = 500;

/**
 * Coordinates alert trigger notifications across sound, in-app toast, and hidden-tab
 * desktop notifications:
 * 1. Deduplicates strictly by triggerId (never replays on WS reconnect or duplicate frame).
 * 2. Coalesces multiple alerts arriving within 1,000ms into ONE sound chime and ONE toast.
 */
export class AlertNotificationCoordinator {
  private readonly seenTriggerIds = new Set<string>();
  private readonly coalesceWindowMs: number;
  private readonly nowMs: () => number;
  private readonly isDocumentHidden: () => boolean;

  private activeBurstStartedAtMs = 0;
  private activeBurstId = '';
  private activeBurstItems: IncomingAlertNotification[] = [];
  private soundPlayedInBurst = false;
  private burstSeq = 0;

  constructor(private readonly opts: AlertCoordinatorOptions) {
    this.coalesceWindowMs = Math.max(100, opts.coalesceWindowMs ?? 1000);
    this.nowMs = opts.nowMs ?? (() => Date.now());
    this.isDocumentHidden =
      opts.isDocumentHidden ?? (() => typeof document !== 'undefined' && Boolean(document.hidden));
  }

  handleIncomingAlert(alert: IncomingAlertNotification): {
    deduped: boolean;
    soundPlayed: boolean;
    toastEmitted: boolean;
    desktopNotified: boolean;
    coalescedCount: number;
  } {
    const key = alert.triggerId.trim();
    if (key && this.seenTriggerIds.has(key)) {
      return {
        deduped: true,
        soundPlayed: false,
        toastEmitted: false,
        desktopNotified: false,
        coalescedCount: 0,
      };
    }

    if (key) {
      if (this.seenTriggerIds.size >= MAX_SEEN_TRIGGERS) {
        const oldest = this.seenTriggerIds.values().next().value;
        if (oldest !== undefined) this.seenTriggerIds.delete(oldest);
      }
      this.seenTriggerIds.add(key);
    }

    const now = this.nowMs();
    const withinBurst =
      this.activeBurstItems.length > 0 && now - this.activeBurstStartedAtMs < this.coalesceWindowMs;

    if (!withinBurst) {
      this.burstSeq += 1;
      this.activeBurstStartedAtMs = now;
      this.activeBurstId = `alert-burst-${this.burstSeq}`;
      this.activeBurstItems = [alert];
      this.soundPlayedInBurst = false;
    } else {
      this.activeBurstItems.push(alert);
    }

    const prefs = this.opts.getPreferences();
    let soundPlayed = false;
    if (prefs.notifySound && !this.soundPlayedInBurst) {
      soundPlayed = this.opts.soundEngine.playChime(prefs.notifySoundVolume);
      if (soundPlayed) {
        this.soundPlayedInBurst = true;
      }
    }

    const count = this.activeBurstItems.length;
    const uniqueSymbols = Array.from(new Set(this.activeBurstItems.map((i) => i.symbol).filter(Boolean)));
    const first = this.activeBurstItems[0];

    let toastEmitted = false;
    if (prefs.notifyInApp) {
      const title =
        count === 1
          ? `Alert Triggered: ${first.symbol || 'Market'}`
          : `${count} Price Alerts Triggered`;
      const description =
        count === 1
          ? first.message || `${first.condition ?? 'Price condition'} ${first.triggeredPrice ?? ''}`.trim()
          : `${uniqueSymbols.slice(0, 4).join(', ')}${uniqueSymbols.length > 4 ? ` +${uniqueSymbols.length - 4} more` : ''}`;

      this.opts.onToast({
        id: this.activeBurstId,
        title,
        description,
        variant: 'warning',
        count,
        symbols: uniqueSymbols,
      });
      toastEmitted = true;
    }

    let desktopNotified = false;
    if (this.isDocumentHidden()) {
      const desktopTitle =
        count === 1
          ? `Kestrel Alert: ${alert.symbol}`
          : `Kestrel: ${count} Alerts Triggered`;
      const desktopBody =
        count === 1
          ? [alert.condition, alert.triggeredPrice ? `@ ${alert.triggeredPrice}` : null]
              .filter(Boolean)
              .join(' ') || alert.message
          : uniqueSymbols.join(', ');
      this.opts.onDesktopNotification({
        title: desktopTitle,
        body: desktopBody,
        symbol: alert.symbol,
        tag: this.activeBurstId,
      });
      desktopNotified = true;
    }

    return {
      deduped: false,
      soundPlayed,
      toastEmitted,
      desktopNotified,
      coalescedCount: count,
    };
  }

  hasSeenTrigger(triggerId: string): boolean {
    return this.seenTriggerIds.has(triggerId);
  }

  /**
   * Marks an already-triggered alert as seen (e.g. during initial page bootstrap)
   * so historical triggered alerts never replay chimes on page reload.
   */
  seedSeenTrigger(triggerId: string): void {
    const key = triggerId.trim();
    if (!key) return;
    if (this.seenTriggerIds.size >= MAX_SEEN_TRIGGERS) {
      const oldest = this.seenTriggerIds.values().next().value;
      if (oldest !== undefined) this.seenTriggerIds.delete(oldest);
    }
    this.seenTriggerIds.add(key);
  }

  reset(): void {
    this.seenTriggerIds.clear();
    this.activeBurstItems = [];
    this.activeBurstStartedAtMs = 0;
    this.soundPlayedInBurst = false;
  }
}

export interface TriggeredAlertCandidate {
  id: string;
  symbol: string;
  condition: string;
  targetPrice: number;
  status: string;
  triggeredAt?: string;
  version?: number;
}

/**
 * Deterministic trigger ID shared between WebSocket events (`alert:<id>:v<version>`)
 * and REST alert polling so a triggered alert plays sound exactly once across both transports.
 */
export function buildAlertTriggerId(alert: Pick<TriggeredAlertCandidate, 'id' | 'version' | 'triggeredAt'>): string {
  if (typeof alert.version === 'number' && Number.isFinite(alert.version) && alert.version > 0) {
    return `alert:${alert.id}:v${alert.version}`;
  }
  return `alert:${alert.id}:${alert.triggeredAt || 'triggered'}`;
}

/**
 * Extracts newly Triggered alerts from a REST poll that have not yet been observed by the coordinator.
 */
export function detectNewlyTriggeredAlerts<T extends TriggeredAlertCandidate>(
  alerts: T[],
  hasSeen: (triggerId: string) => boolean
): Array<{ alert: T; triggerId: string }> {
  const newlyTriggered: Array<{ alert: T; triggerId: string }> = [];
  for (const alert of alerts) {
    if (alert.status !== 'Triggered') continue;
    const triggerId = buildAlertTriggerId(alert);
    if (!hasSeen(triggerId)) {
      newlyTriggered.push({ alert, triggerId });
    }
  }
  return newlyTriggered;
}

export const alertSoundEngine = new WebAudioAlertSoundEngine();
