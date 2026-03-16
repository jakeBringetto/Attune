/**
 * rAF loop owner for the particle renderer.
 *
 * Each frame:
 *   1. Process audio  — DspProcessor produces Signals from AnalyserNode
 *   2. Runtime update — DSL evaluator produces fade alpha, flow params, spawn queue
 *   3. Fade pass      — drawFade into write FBO
 *   4. Particle update — CPU update + GPU upload
 *   5. Particle draw   — instanced draw into write FBO
 *   6. Blit write FBO to canvas
 *   7. Swap ping-pong
 */

import { createWebGL2Context } from "./context";
import { createFadePass } from "./fade";
import { createParticleSystem } from "./particles";
import { createRuntime } from "./runtime";
import { parse } from "../../dsl/parser";
import { compile } from "../../dsl/compiler";
import { DspProcessor } from "../../audio/dsp";
import type { AudioHandle } from "../../audio/capture";

const FPS_WINDOW = 60;

export interface LoopHandle {
  stop(): void;
}

/**
 * Start the render loop.
 *
 * @param canvas      The canvas element to render into.
 * @param audioHandle Mic analyser from initAudio() — must be called after user gesture.
 * @param styleText   Raw source of a .attune style file.
 * @param onFps       Called each frame with the rolling 60-frame average FPS.
 */
export function startLoop(
  canvas: HTMLCanvasElement,
  audioHandle: AudioHandle,
  styleText: string,
  onFps: (fps: number) => void,
): LoopHandle {
  const gl = createWebGL2Context(canvas);

  const w = canvas.width;
  const h = canvas.height;

  gl.viewport(0, 0, w, h);

  // Parse and compile the style; extract knob defaults for this session
  const compiledStyle = compile(parse(styleText));
  const knobDefaults: Record<string, number> = {};
  for (const [name, def] of Object.entries(compiledStyle.knobs)) {
    knobDefaults[name] = def.default;
  }

  const fade = createFadePass(gl, w, h);
  const particles = createParticleSystem(gl, w, h);
  const runtime = createRuntime(compiledStyle, w, h);
  const dsp = new DspProcessor();

  // FPS tracking
  const deltaSamples: number[] = [];
  let lastTime = performance.now();
  let rafId: number;

  function frame(): void {
    const now = performance.now();
    const dt = (now - lastTime) / 1000; // seconds
    lastTime = now;

    // Rolling FPS average
    deltaSamples.push(dt);
    if (deltaSamples.length > FPS_WINDOW) deltaSamples.shift();
    const avgDt = deltaSamples.reduce((a, b) => a + b, 0) / deltaSamples.length;
    onFps(Math.round(1 / avgDt));

    // 1. Audio → Signals
    const signals = dsp.process(audioHandle.analyser, now, dt);
    if (signals.beat) console.log(`[beat] t=${signals.t.toFixed(2)} onset=${signals.onset.toFixed(3)} energy=${signals.energy.toFixed(3)}`);

    // 2. Runtime: evaluate DSL ops, build spawn queue
    runtime.update(signals, knobDefaults, dt);

    const flowParams = runtime.getFlowParams();

    // 3. Fade pass — bind write FBO and draw fade quad
    fade.drawFade(runtime.getFadeAlpha());

    // 4 + 5. Update particles CPU-side and draw into the write FBO
    particles.update(dt, {
      spawnQueue: runtime.getSpawnQueue(),
      flowScale: flowParams.scale,
      flowStrength: flowParams.strength,
    });
    particles.draw();

    // 6. Blit write FBO → canvas
    fade.blitToCanvas();

    // 7. Swap ping-pong buffers
    fade.swap();

    rafId = requestAnimationFrame(frame);
  }

  rafId = requestAnimationFrame(frame);

  return {
    stop(): void {
      cancelAnimationFrame(rafId);
      fade.destroy();
      particles.destroy();
    },
  };
}
