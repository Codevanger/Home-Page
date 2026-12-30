import { requiredElement as el } from '../../helpers/dom.ts';
import { PHRASE, RATE, TRACK, program } from './music.ts';

// Choose the shortest round trip to reduce bias from network queues.
export async function serverOffset() {
  let best = Infinity;
  let offset: number | undefined;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    try {
      const response = await fetch('/api/time', {
        cache: 'no-store',
        signal: AbortSignal.timeout(2200),
      });
      if (!response.ok) break;
      const { now } = await response.json();
      const elapsed = performance.now() - start;
      if (Number.isFinite(now) && elapsed < best) {
        best = elapsed;
        offset = now - start - elapsed / 2;
      }
    } catch {
      break;
    }
  }
  return offset;
}

export class Radio {
  private readonly play = el<HTMLButtonElement>('radioPlay');
  private readonly volume = el<HTMLInputElement>('radioVolume');
  private readonly status = el('radioStatus');
  private readonly meter = el<HTMLCanvasElement>('radioMeter');
  private readonly sources = new Map<number, AudioBufferSourceNode>();
  private worker?: Worker;
  private readonly pending = new Set<number>();
  private readonly bins = new Uint8Array(256);
  private context?: AudioContext;
  private gain?: GainNode;
  private analyser?: AnalyserNode;
  private offset?: number;
  private anchor?: number;
  private timer = 0;
  private frame = 0;
  private syncing = false;
  private lastSync = 0;

  init() {
    this.play.onclick = () => (this.context ? this.stop() : void this.start());
    this.volume.oninput = () => {
      if (this.gain && this.context)
        this.gain.gain.setTargetAtTime(
          this.level(),
          this.context.currentTime,
          0.025,
        );
    };
    el('radio').addEventListener('window:close', () => this.stop());
    el('radio').addEventListener('window:open', () => this.draw());
    globalThis.addEventListener('pagehide', () => this.stop());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.context) {
        void this.context.resume().catch(() => this.stop());
        void this.sync();
      }
    });
  }

  private level() {
    return (Number(this.volume.value) / 100) ** 1.5;
  }

  private async start() {
    try {
      const ctx = (this.context = new AudioContext());
      this.worker = new Worker(new URL('./synth.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = ({ data }) => this.enqueue(data.phrase, data.pcm);
      this.worker.onerror = () => {
        this.stop();
        this.status.textContent = 'Could not load the synthesizer.';
      };
      this.play.textContent = 'Ⅱ Pause';
      this.status.textContent = 'Synchronizing…';
      this.gain = ctx.createGain();
      this.gain.gain.value = this.level();
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.gain.connect(this.analyser).connect(ctx.destination);
      await ctx.resume();
      if (this.context !== ctx) return;
      await this.sync();
      if (this.context !== ctx) return;
      this.timer = setInterval(() => {
        if (performance.now() - this.lastSync > 30000) void this.sync();
        this.schedule();
      }, 1000);
      this.draw();
    } catch {
      this.stop();
      this.status.textContent = 'Audio unavailable. Press Play to retry.';
    }
  }

  private stop() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.frame);
    this.clearQueue();
    this.worker?.terminate();
    this.pending.clear();
    void this.context?.close();
    this.context = undefined;
    this.syncing = false;
    this.anchor = this.offset = undefined;
    this.play.textContent = '▶ Play';
    el('radioLive').textContent = 'PAUSED';
    this.status.textContent = 'Press Play to rejoin live.';
    this.meter
      .getContext('2d')
      ?.clearRect(0, 0, this.meter.width, this.meter.height);
  }

  private clearQueue() {
    for (const source of this.sources.values()) source.stop();
    this.sources.clear();
  }

  private async sync() {
    const ctx = this.context;
    if (!ctx || this.syncing) return;
    this.syncing = true;
    const offset = await serverOffset();
    if (this.context !== ctx) return;
    this.syncing = false;
    this.lastSync = performance.now();
    if (offset !== undefined) this.offset = offset;
    this.offset ??= Date.now() - performance.now();
    el('radioLive').textContent = offset === undefined ? 'LOCAL' : '● LIVE';
    this.status.textContent =
      offset === undefined
        ? 'Time server unavailable. Using the last clock estimate.'
        : 'Live · Synchronized to server time';
    this.schedule();
  }

  private schedule() {
    const ctx = this.context;
    if (
      !ctx ||
      !this.gain ||
      this.offset === undefined ||
      ctx.state !== 'running'
    )
      return;
    const stamp = ctx.getOutputTimestamp?.();
    const anchor =
      stamp?.performanceTime && stamp.contextTime
        ? (this.offset + stamp.performanceTime) / 1000 - stamp.contextTime
        : (this.offset + performance.now()) / 1000 -
          ctx.currentTime +
          (ctx.outputLatency || 0);
    // Unix time corresponding to AudioContext time zero, including output latency.
    if (this.anchor === undefined || Math.abs(anchor - this.anchor) > 0.08) {
      this.clearQueue();
      this.anchor = anchor;
    }
    const current = Math.floor((ctx.currentTime + this.anchor) / PHRASE);
    for (let phrase = current; phrase <= current + 2; phrase++) {
      if (this.sources.has(phrase) || this.pending.has(phrase)) continue;
      this.pending.add(phrase);
      this.worker?.postMessage(phrase);
    }
    const { position, title } = program(
      (this.offset + performance.now()) / 1000,
    );
    el('radioTrack').textContent = title;
    el('radioInfo').textContent = '96 BPM · Synth';
    const time = (seconds: number) =>
      new Date(seconds * 1000).toISOString().slice(14, 19);
    el('radioTime').textContent = time(position) + ' / ' + time(TRACK);
    el<HTMLProgressElement>('radioPosition').value = position / TRACK;
  }

  private enqueue(phrase: number, pcm: Float32Array) {
    this.pending.delete(phrase);
    const ctx = this.context;
    if (!ctx || !this.gain || this.anchor === undefined) return;
    const buffer = ctx.createBuffer(1, pcm.length, RATE);
    buffer.getChannelData(0).set(pcm);
    const start = phrase * PHRASE - this.anchor;
    const when = Math.max(ctx.currentTime + 0.035, start);
    if (when - start >= PHRASE || start - ctx.currentTime > PHRASE * 3) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain);
    src.onended = () => {
      if (this.sources.get(phrase) === src) this.sources.delete(phrase);
    };
    this.sources.set(phrase, src);
    src.start(when, when - start);
  }

  private draw() {
    cancelAnimationFrame(this.frame);
    if (!this.context || !this.analyser || el('radio').style.display === 'none')
      return;
    const g = this.meter.getContext('2d');
    if (!g) return;
    this.analyser.getByteFrequencyData(this.bins);
    g.clearRect(0, 0, 600, 128);
    for (let i = 0; i < 50; i++) {
      const height = Math.round(this.bins[Math.floor(i ** 1.32)] / 17);
      for (let j = 0; j < height; j++) {
        g.fillStyle = j > 12 ? '#ffc656' : j > 9 ? '#bbee55' : '#5eeeb2';
        g.fillRect(i * 12, 121 - j * 8, 9, 6);
      }
    }
    this.frame = requestAnimationFrame(() => this.draw());
  }
}
