import type { Signals } from './signals';

const EMA_ALPHA = 0.3;
const ONSET_THRESHOLD = 0.02;
const BEAT_COOLDOWN_MS = 300;

type BinIndices = {
  lowStart: number;
  lowEnd: number;
  midStart: number;
  midEnd: number;
  highStart: number;
  highEnd: number;
};

export class DspProcessor {
  private freqBuf: Float32Array<ArrayBuffer> | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private bins: BinIndices | null = null;

  private emaEnergy = 0;
  private emaLow = 0;
  private emaMid = 0;
  private emaHigh = 0;
  private prevEmaEnergy = 0;
  private lastBeatMs = 0;

  process(analyser: AnalyserNode, nowMs: number, dt: number): Signals {
    const { fftSize, frequencyBinCount } = analyser;

    if (!this.freqBuf) {
      this.freqBuf = new Float32Array(frequencyBinCount);
      this.timeBuf = new Float32Array(fftSize);
      this.bins = this.computeBins(analyser);
    }

    analyser.getFloatFrequencyData(this.freqBuf);
    analyser.getFloatTimeDomainData(this.timeBuf!);

    const { lowStart, lowEnd, midStart, midEnd, highStart, highEnd } = this.bins!;

    // Map dB [-100, 0] → [0, 1] linearly, average bins per band
    const bandAvg = (start: number, end: number): number => {
      let sum = 0;
      for (let i = start; i <= end; i++) {
        sum += Math.max(0, (this.freqBuf![i] + 100) / 100);
      }
      return sum / (end - start + 1);
    };

    const rawLow = bandAvg(lowStart, lowEnd);
    const rawMid = bandAvg(midStart, midEnd);
    const rawHigh = bandAvg(highStart, highEnd);

    // RMS from time-domain samples (independent of smoothingTimeConstant)
    let sumSq = 0;
    for (let i = 0; i < this.timeBuf!.length; i++) sumSq += this.timeBuf![i] ** 2;
    const rawEnergy = Math.sqrt(sumSq / this.timeBuf!.length);

    // EMA smoothing
    this.emaLow   = EMA_ALPHA * rawLow   + (1 - EMA_ALPHA) * this.emaLow;
    this.emaMid   = EMA_ALPHA * rawMid   + (1 - EMA_ALPHA) * this.emaMid;
    this.emaHigh  = EMA_ALPHA * rawHigh  + (1 - EMA_ALPHA) * this.emaHigh;
    this.prevEmaEnergy = this.emaEnergy;
    this.emaEnergy = EMA_ALPHA * rawEnergy + (1 - EMA_ALPHA) * this.emaEnergy;

    // Onset: positive energy derivative, scaled to 0–1
    // Scale factors are starting points — tune based on mic sensitivity
    const onset = Math.min(1, Math.max(0, (this.emaEnergy - this.prevEmaEnergy) * 30));

    // Beat: onset above threshold with cooldown
    const beat = onset > ONSET_THRESHOLD && (nowMs - this.lastBeatMs) > BEAT_COOLDOWN_MS;
    if (beat) this.lastBeatMs = nowMs;

    return {
      t: nowMs / 1000,
      dt,
      energy: Math.min(1, this.emaEnergy * 8), // scale up mic RMS to 0–1 range
      low: this.emaLow,
      mid: this.emaMid,
      high: this.emaHigh,
      onset,
      beat,
    };
  }

  private computeBins(analyser: AnalyserNode): BinIndices {
    const binHz = analyser.context.sampleRate / analyser.fftSize;
    const bin = (hz: number) => Math.round(hz / binHz);
    const clamp = (i: number) => Math.min(i, analyser.frequencyBinCount - 1);

    return {
      lowStart:  Math.max(1, bin(20)),
      lowEnd:    clamp(bin(300)),
      midStart:  clamp(bin(300) + 1),
      midEnd:    clamp(bin(3000)),
      highStart: clamp(bin(3000) + 1),
      highEnd:   clamp(bin(20000)),
    };
  }
}
