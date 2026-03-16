export type AudioHandle = {
  analyser: AnalyserNode;
  ctx: AudioContext;
};

export async function initAudio(): Promise<AudioHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();

  analyser.fftSize = 2048;
  // smoothingTimeConstant applies per-bin EMA (α ≈ 0.3) to frequency data
  analyser.smoothingTimeConstant = 0.7;

  source.connect(analyser);

  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  return { analyser, ctx };
}
