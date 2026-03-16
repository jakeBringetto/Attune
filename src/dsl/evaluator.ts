import type { Signals } from '../audio/signals';
import type { Expr, Op, Palette, Color } from './types';

// ─── Evaluation context ───────────────────────────────────────────────────────

export type KnobValues = Record<string, number>;

/**
 * Extended signals type: includes the base Signals plus optional derived fields
 * populated by the audio pipeline (M2). Missing fields default to 0.
 */
export type FullSignals = Signals & {
  low_slow?: number;
  mid_slow?: number;
  high_slow?: number;
  energy_slow?: number;
  env?: { beat?: number; onset?: number };
  macro?: { drift?: number };
};

export type EvalContext = {
  signals: FullSignals;
  knobs: KnobValues;
  palette: Palette;
};

// ─── Evaluated op types (concrete values) ────────────────────────────────────

export type EvalFadeOp         = { kind: 'fade';         alpha: number };
export type EvalGrainOp        = { kind: 'grain';        amount: number };
export type EvalFlowPerlinOp   = { kind: 'flow_perlin';  scale: number; strength: number };
export type EvalEmitRingOp     = { kind: 'emit_ring';    r: number; rate: number; cx?: number; cy?: number; spread?: number };
export type EvalEmitScatterOp  = { kind: 'emit_scatter'; rate: number };
export type EvalStrokeOp       = { kind: 'stroke';       width: number; jitter?: number; alpha?: number; color?: Color };
export type EvalSplatOp        = { kind: 'splat';        size: number; color?: Color; cx?: number; cy?: number };
export type EvalFlashOp        = { kind: 'flash';        amount: number };

export type EvaluatedOp =
  | EvalFadeOp | EvalGrainOp | EvalFlowPerlinOp | EvalEmitRingOp
  | EvalEmitScatterOp | EvalStrokeOp | EvalSplatOp | EvalFlashOp;

// ─── Expression evaluator ────────────────────────────────────────────────────

type ExprValue = number | Color;

function evalExpr(expr: Expr, ctx: EvalContext): ExprValue {
  switch (expr.kind) {
    case 'number':
      return expr.value;

    case 'var': {
      const { name } = expr;
      const s = ctx.signals;
      // built-in signal names
      switch (name) {
        case 't':      return s.t;
        case 'dt':     return s.dt;
        case 'energy': return s.energy;
        case 'low':    return s.low;
        case 'mid':    return s.mid;
        case 'high':   return s.high;
        case 'onset':  return s.onset;
        case 'beat':   return s.beat ? 1 : 0;
        // derived slow signals
        case 'low_slow':    return s.low_slow    ?? 0;
        case 'mid_slow':    return s.mid_slow    ?? 0;
        case 'high_slow':   return s.high_slow   ?? 0;
        case 'energy_slow': return s.energy_slow ?? 0;
      }
      // knob lookup
      if (name in ctx.knobs) return ctx.knobs[name];
      throw new Error(`Unknown variable '${name}'`);
    }

    case 'member': {
      const { object, member } = expr;
      if (object === 'palette') {
        const color = ctx.palette[member];
        if (!color) throw new Error(`Unknown palette color '${member}'`);
        return color;
      }
      if (object === 'env') {
        const s = ctx.signals;
        if (member === 'beat')  return s.env?.beat  ?? 0;
        if (member === 'onset') return s.env?.onset ?? 0;
        throw new Error(`Unknown env member '${member}'`);
      }
      if (object === 'macro') {
        if (member === 'drift') return ctx.signals.macro?.drift ?? 0;
        throw new Error(`Unknown macro member '${member}'`);
      }
      throw new Error(`Unknown member access '${object}.${member}'`);
    }

    case 'binop': {
      const l = evalExpr(expr.left,  ctx) as number;
      const r = evalExpr(expr.right, ctx) as number;
      switch (expr.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r !== 0 ? l / r : 0;
      }
    }

    case 'unary':
      return -(evalExpr(expr.expr, ctx) as number);

    case 'call': {
      const args = expr.args.map(a => evalExpr(a, ctx) as number);
      switch (expr.fn) {
        case 'lerp':        return lerp(args[0], args[1], args[2]);
        case 'clamp':       return clamp(args[0], args[1], args[2]);
        case 'smoothstep':  return smoothstep(args[0], args[1], args[2]);
        case 'min':         return Math.min(args[0], args[1]);
        case 'max':         return Math.max(args[0], args[1]);
        case 'abs':         return Math.abs(args[0]);
        case 'pow':         return Math.pow(args[0], args[1]);
        case 'noise1':      return noise1(args[0]);
        // rgba() used directly in expressions
        case 'rgba': {
          const [r, g, b, a] = args;
          return [r / 255, g / 255, b / 255, a] as Color;
        }
        default:
          throw new Error(`Unknown built-in function '${expr.fn}'`);
      }
    }
  }
}

// Typed wrappers for clarity at call sites
function num(expr: Expr, ctx: EvalContext): number {
  const v = evalExpr(expr, ctx);
  if (typeof v !== 'number') throw new Error('Expected numeric expression');
  return v;
}

function color(expr: Expr, ctx: EvalContext): Color {
  const v = evalExpr(expr, ctx);
  if (Array.isArray(v)) return v as Color;
  throw new Error('Expected color expression');
}

// ─── Op evaluator ────────────────────────────────────────────────────────────

export function evalOp(op: Op, ctx: EvalContext): EvaluatedOp {
  switch (op.kind) {
    case 'fade':
      return { kind: 'fade', alpha: num(op.alpha, ctx) };

    case 'grain':
      return { kind: 'grain', amount: num(op.amount, ctx) };

    case 'flow_perlin':
      return { kind: 'flow_perlin', scale: num(op.scale, ctx), strength: num(op.strength, ctx) };

    case 'emit_ring': {
      const result: EvalEmitRingOp = { kind: 'emit_ring', r: num(op.r, ctx), rate: num(op.rate, ctx) };
      if (op.cx !== undefined)     result.cx     = num(op.cx, ctx);
      if (op.cy !== undefined)     result.cy     = num(op.cy, ctx);
      if (op.spread !== undefined) result.spread = num(op.spread, ctx);
      return result;
    }

    case 'emit_scatter':
      return { kind: 'emit_scatter', rate: num(op.rate, ctx) };

    case 'stroke': {
      const result: EvalStrokeOp = { kind: 'stroke', width: num(op.width, ctx) };
      if (op.jitter) result.jitter = num(op.jitter, ctx);
      if (op.alpha)  result.alpha  = num(op.alpha, ctx);
      if (op.color)  result.color  = color(op.color, ctx);
      return result;
    }

    case 'splat': {
      const result: EvalSplatOp = { kind: 'splat', size: num(op.size, ctx) };
      if (op.color)        result.color = color(op.color, ctx);
      if (op.cx !== undefined) result.cx = num(op.cx, ctx);
      if (op.cy !== undefined) result.cy = num(op.cy, ctx);
      return result;
    }

    case 'flash':
      return { kind: 'flash', amount: num(op.amount, ctx) };
  }
}

/** Evaluate all ops for a layer/event given current signals and knob values. */
export function evalOps(ops: Op[], ctx: EvalContext): EvaluatedOp[] {
  return ops.map(op => evalOp(op, ctx));
}

// ─── Built-in math helpers ───────────────────────────────────────────────────

function lerp(a: number, b: number, x: number): number {
  return a + (b - a) * x;
}

function clamp(x: number, min: number, max: number): number {
  return Math.min(Math.max(x, min), max);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Minimal value-noise for noise1 — not cryptographic, just visually useful */
function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const h0 = pseudoRandom(i);
  const h1 = pseudoRandom(i + 1);
  return lerp(h0, h1, u);
}

function pseudoRandom(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
