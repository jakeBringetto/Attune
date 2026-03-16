export type Signals = {
  t: number;       // time (seconds)
  dt: number;      // frame delta (seconds)
  energy: number;  // RMS amplitude (0–1)
  low: number;     // low band 20–300 Hz (0–1)
  mid: number;     // mid band 300–3k Hz (0–1)
  high: number;    // high band 3k–20k Hz (0–1)
  onset: number;   // transient strength (0–1)
  beat: boolean;   // onset peak flag
};
