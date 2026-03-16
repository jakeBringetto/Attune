/**
 * DSL runtime — evaluates CompiledStyle ops each frame and produces:
 *   - fadeAlpha   for the fade pass
 *   - flowParams  for the particle flow field
 *   - spawnQueue  of SpawnEntry objects for particles.update()
 *
 * Owns stroke state (color, width, alpha) and per-event cooldown tracking.
 * Knob values are supplied externally; M7 will add live UI sliders.
 */

import { evalOps } from '../../dsl/evaluator';
import type { EvalContext, FullSignals, KnobValues } from '../../dsl/evaluator';
import type { CompiledStyle } from '../../dsl/compiler';
import type { Color } from '../../dsl/types';
import type { SpawnEntry } from './particles';

export type FlowParams = { scale: number; strength: number };

export interface Runtime {
  update(signals: FullSignals, knobs: KnobValues, dt: number): void;
  getFadeAlpha(): number;
  getFlowParams(): FlowParams;
  getSpawnQueue(): SpawnEntry[];
}

export function createRuntime(
  style: CompiledStyle,
  canvasWidth: number,
  canvasHeight: number,
): Runtime {
  // Per-event last-fired time in seconds (matches signals.t)
  const eventLastFired: number[] = style.events.map(() => -Infinity);

  // Per-op emit accumulators keyed by "layerIdx-opIdx" for fractional spawning
  const emitAccumulators = new Map<string, number>();

  // Renderer state updated by layer ops each frame
  let fadeAlpha = 0.88;
  let flowParams: FlowParams = { scale: 0.004, strength: 1.2 };

  // Stroke state persists between frames; updated by stroke op
  let strokeColor: Color = [0.5, 0.5, 0.5, 0.85];
  let strokeWidth = 3.0;
  let strokeAlpha = 0.85;

  // Spawn queue for the current frame; populated by update(), read by loop.ts
  let spawnQueue: SpawnEntry[] = [];

  function spawnSplat(color: Color, size: number, cx = 0, cy = 0): void {
    const count = Math.min(50, Math.max(1, Math.round(size / 5)));
    const speed = 0.004 + (size / 200) * 0.012;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const mag = speed * (0.4 + Math.random() * 0.6);
      spawnQueue.push({
        x: cx + (Math.random() - 0.5) * 0.05,
        y: cy + (Math.random() - 0.5) * 0.05,
        vx: Math.cos(angle) * mag,
        vy: Math.sin(angle) * mag,
        r: color[0], g: color[1], b: color[2], a: color[3],
        size,
        maxAge: 0.8 + Math.random() * 1.2,
      });
    }
  }

  function spawnEmit(x: number, y: number): void {
    spawnQueue.push({
      x, y,
      r: strokeColor[0], g: strokeColor[1], b: strokeColor[2], a: strokeAlpha,
      size: Math.max(1, strokeWidth) + Math.random() * 2,
      maxAge: 2.0 + Math.random() * 3.0,
    });
  }

  return {
    update(signals: FullSignals, knobs: KnobValues, dt: number): void {
      spawnQueue = [];
      const ctx: EvalContext = { signals, knobs, palette: style.palette };

      // ── Process layers ──────────────────────────────────────────────────────
      for (let li = 0; li < style.layers.length; li++) {
        const ops = evalOps(style.layers[li].ops, ctx);

        for (let oi = 0; oi < ops.length; oi++) {
          const op = ops[oi];

          if (op.kind === 'fade') {
            fadeAlpha = op.alpha;
          } else if (op.kind === 'flow_perlin') {
            flowParams = { scale: op.scale, strength: op.strength };
          } else if (op.kind === 'stroke') {
            strokeWidth = op.width;
            if (op.color !== undefined) strokeColor = op.color;
            if (op.alpha !== undefined) strokeAlpha = op.alpha;
          } else if (op.kind === 'emit_ring') {
            const key = `${li}-${oi}`;
            const acc = (emitAccumulators.get(key) ?? 0) + op.rate * dt;
            const toSpawn = Math.floor(acc);
            emitAccumulators.set(key, acc - toSpawn);
            const minDim = Math.min(canvasWidth, canvasHeight);
            const rx = op.r * 2 * minDim / canvasWidth;
            const ry = op.r * 2 * minDim / canvasHeight;
            const cx = op.cx ?? 0;
            const cy = op.cy ?? 0;
            const spread = op.spread ?? 0;
            for (let i = 0; i < toSpawn; i++) {
              const angle = Math.random() * Math.PI * 2;
              const rf = 1 + (Math.random() * 2 - 1) * spread;
              spawnEmit(cx + Math.cos(angle) * rx * rf, cy + Math.sin(angle) * ry * rf);
            }
          } else if (op.kind === 'emit_scatter') {
            const key = `${li}-${oi}`;
            const acc = (emitAccumulators.get(key) ?? 0) + op.rate * dt;
            const toSpawn = Math.floor(acc);
            emitAccumulators.set(key, acc - toSpawn);
            for (let i = 0; i < toSpawn; i++) {
              spawnEmit(Math.random() * 2 - 1, Math.random() * 2 - 1);
            }
          } else if (op.kind === 'splat') {
            spawnSplat(op.color ?? strokeColor, op.size, op.cx, op.cy);
          }
          // grain, flash: not implemented in M5 renderer — silently skip
        }
      }

      // ── Process events ──────────────────────────────────────────────────────
      for (let ei = 0; ei < style.events.length; ei++) {
        const event = style.events[ei];
        const cond = event.condition;

        let triggered = false;
        if (cond.kind === 'beat') {
          triggered = signals.beat;
        } else if (cond.kind === 'onset') {
          triggered = signals.onset > 0.5;
        } else if (cond.kind === 'threshold') {
          triggered = lookupSignal(signals, cond.variable) > cond.value;
        }

        const cooldown = event.cooldown ?? 0;
        if (triggered && (signals.t - eventLastFired[ei]) >= cooldown) {
          eventLastFired[ei] = signals.t;
          const eventOps = evalOps(event.ops, ctx);

          for (const op of eventOps) {
            if (op.kind === 'splat') {
              spawnSplat(op.color ?? strokeColor, op.size, op.cx, op.cy);
            } else if (op.kind === 'stroke') {
              strokeWidth = op.width;
              if (op.color !== undefined) strokeColor = op.color;
              if (op.alpha !== undefined) strokeAlpha = op.alpha;
            }
            // emit/fade/flow in events deferred to M6; grain/flash not implemented
          }
        }
      }
    },

    getFadeAlpha(): number { return fadeAlpha; },
    getFlowParams(): FlowParams { return flowParams; },
    getSpawnQueue(): SpawnEntry[] { return spawnQueue; },
  };
}

function lookupSignal(signals: FullSignals, variable: string): number {
  switch (variable) {
    case 'energy':      return signals.energy;
    case 'low':         return signals.low;
    case 'mid':         return signals.mid;
    case 'high':        return signals.high;
    case 'onset':       return signals.onset;
    case 'beat':        return signals.beat ? 1 : 0;
    case 'low_slow':    return signals.low_slow    ?? 0;
    case 'mid_slow':    return signals.mid_slow    ?? 0;
    case 'high_slow':   return signals.high_slow   ?? 0;
    case 'energy_slow': return signals.energy_slow ?? 0;
    default:            return 0;
  }
}
