import { describe, it, expect } from 'vitest';
import { parse } from './parser';
import { compile } from './compiler';
import { evalOp, evalOps } from './evaluator';
import type { EvalContext } from './evaluator';
import type { Style } from './types';

// ─── Fixture ─────────────────────────────────────────────────────────────────

const SUMI_FLOW = `
style "sumi_flow" {
  palette {
    ink:   #1a0a00
    mist:  rgba(200, 200, 220, 0.3)
    burst: #ff6040
  }

  knobs {
    density:    0.65 in [0, 1]
    turbulence: 0.35 in [0, 1]
  }

  layer ink: normal {
    fade 0.07
    flow perlin scale=0.003 strength=0.2+low
    emit ring r=0.33 rate=20+180*density
    stroke width=lerp(0.4, 3.0, low) color=palette.ink
  }

  on beat {
    splat size=30+120*mid color=palette.burst
  }
}
`;

const mockSignals = (): EvalContext['signals'] => ({
  t: 1.0,
  dt: 0.016,
  energy: 0.5,
  low: 0.4,
  mid: 0.6,
  high: 0.2,
  onset: 0.3,
  beat: false,
});

// ─── Parser tests ─────────────────────────────────────────────────────────────

describe('parser', () => {
  let style: Style;

  it('parses sumi_flow without throwing', () => {
    expect(() => { style = parse(SUMI_FLOW); }).not.toThrow();
  });

  it('parses style name', () => {
    style = parse(SUMI_FLOW);
    expect(style.name).toBe('sumi_flow');
  });

  it('parses palette — #hex colors to float tuples', () => {
    style = parse(SUMI_FLOW);
    // #1a0a00 → r=0x1a/255, g=0x0a/255, b=0/255, a=1
    expect(style.palette.ink[0]).toBeCloseTo(0x1a / 255);
    expect(style.palette.ink[1]).toBeCloseTo(0x0a / 255);
    expect(style.palette.ink[2]).toBeCloseTo(0);
    expect(style.palette.ink[3]).toBe(1);
  });

  it('parses palette — rgba() with float alpha', () => {
    style = parse(SUMI_FLOW);
    // rgba(200, 200, 220, 0.3) → [200/255, 200/255, 220/255, 0.3]
    expect(style.palette.mist[0]).toBeCloseTo(200 / 255);
    expect(style.palette.mist[3]).toBeCloseTo(0.3);
  });

  it('parses knobs with defaults and ranges', () => {
    style = parse(SUMI_FLOW);
    expect(style.knobs.density).toEqual({ default: 0.65, min: 0, max: 1 });
    expect(style.knobs.turbulence).toEqual({ default: 0.35, min: 0, max: 1 });
  });

  it('parses one layer named ink with blend mode normal', () => {
    style = parse(SUMI_FLOW);
    expect(style.layers).toHaveLength(1);
    expect(style.layers[0].name).toBe('ink');
    expect(style.layers[0].blend).toBe('normal');
  });

  it('parses 4 ops in the ink layer', () => {
    style = parse(SUMI_FLOW);
    const ops = style.layers[0].ops;
    expect(ops).toHaveLength(4);
    expect(ops[0].kind).toBe('fade');
    expect(ops[1].kind).toBe('flow_perlin');
    expect(ops[2].kind).toBe('emit_ring');
    expect(ops[3].kind).toBe('stroke');
  });

  it('parses on beat event with one splat op', () => {
    style = parse(SUMI_FLOW);
    expect(style.events).toHaveLength(1);
    expect(style.events[0].condition).toEqual({ kind: 'beat' });
    expect(style.events[0].ops[0].kind).toBe('splat');
  });

  it('parses threshold event condition', () => {
    const src = `
      style "t" {
        on low > 0.8 { fade 0.1 }
      }
    `;
    const s = parse(src);
    expect(s.events[0].condition).toEqual({ kind: 'threshold', variable: 'low', op: '>', value: 0.8 });
  });

  it('parses cooldown on event', () => {
    const src = `
      style "t" {
        on energy > 0.6 cooldown 0.4 { fade 0.1 }
      }
    `;
    const s = parse(src);
    expect(s.events[0].cooldown).toBeCloseTo(0.4);
  });

  it('parses short #rgb hex', () => {
    const src = `style "t" { palette { c: #f80 } }`;
    const s = parse(src);
    expect(s.palette.c[0]).toBeCloseTo(0xff / 255);
    expect(s.palette.c[1]).toBeCloseTo(0x88 / 255);
    expect(s.palette.c[2]).toBeCloseTo(0);
  });

  it('parses parenthesised expressions', () => {
    const src = `style "t" { layer l: normal { fade (0.5+0.1)*2 } }`;
    const s = parse(src);
    const ctx: EvalContext = { signals: mockSignals(), knobs: {}, palette: {} };
    const op = evalOp(s.layers[0].ops[0], ctx);
    expect(op.kind === 'fade' && op.alpha).toBeCloseTo(1.2);
  });
});

// ─── Compiler tests ───────────────────────────────────────────────────────────

describe('compiler', () => {
  it('compiles to expected shape', () => {
    const style = parse(SUMI_FLOW);
    const compiled = compile(style);
    expect(compiled.name).toBe('sumi_flow');
    expect(compiled.layers[0].name).toBe('ink');
    expect(compiled.layers[0].ops).toHaveLength(4);
    expect(compiled.events).toHaveLength(1);
  });
});

// ─── Evaluator tests ──────────────────────────────────────────────────────────

describe('evaluator', () => {
  const style = parse(SUMI_FLOW);
  const knobs = { density: 0.65, turbulence: 0.35 };

  const ctx = (): EvalContext => ({
    signals: mockSignals(),
    knobs,
    palette: style.palette,
  });

  it('evaluates fade op to concrete alpha', () => {
    const [fade] = evalOps(style.layers[0].ops.slice(0, 1), ctx());
    expect(fade.kind).toBe('fade');
    if (fade.kind === 'fade') expect(fade.alpha).toBeCloseTo(0.07);
  });

  it('evaluates flow_perlin with arithmetic expression', () => {
    // strength = 0.2 + low (low=0.4) → 0.6
    const [, flow] = evalOps(style.layers[0].ops.slice(0, 2), ctx());
    expect(flow.kind).toBe('flow_perlin');
    if (flow.kind === 'flow_perlin') {
      expect(flow.scale).toBeCloseTo(0.003);
      expect(flow.strength).toBeCloseTo(0.6);
    }
  });

  it('evaluates emit_ring with knob reference', () => {
    // rate = 20 + 180 * density (density=0.65) → 20 + 117 = 137
    const [, , emit] = evalOps(style.layers[0].ops.slice(0, 3), ctx());
    expect(emit.kind).toBe('emit_ring');
    if (emit.kind === 'emit_ring') {
      expect(emit.r).toBeCloseTo(0.33);
      expect(emit.rate).toBeCloseTo(137);
    }
  });

  it('evaluates stroke with lerp and palette color', () => {
    // width = lerp(0.4, 3.0, 0.4) = 0.4 + (3.0 - 0.4) * 0.4 = 0.4 + 1.04 = 1.44
    const [stroke] = evalOps([style.layers[0].ops[3]], ctx());
    expect(stroke.kind).toBe('stroke');
    if (stroke.kind === 'stroke') {
      expect(stroke.width).toBeCloseTo(1.44);
      expect(stroke.color).toBeDefined();
      expect(stroke.color![0]).toBeCloseTo(0x1a / 255); // palette.ink
    }
  });

  it('evaluates splat with palette.burst color', () => {
    // size = 30 + 120 * mid (mid=0.6) → 30 + 72 = 102
    const [splat] = evalOps(style.events[0].ops, ctx());
    expect(splat.kind).toBe('splat');
    if (splat.kind === 'splat') {
      expect(splat.size).toBeCloseTo(102);
      // palette.burst = #ff6040 → [1, 0.376..., 0.251..., 1]
      expect(splat.color![0]).toBeCloseTo(1);
      expect(splat.color![1]).toBeCloseTo(0x60 / 255);
    }
  });

  it('coerces beat boolean to number', () => {
    const src = `style "t" { layer l: normal { fade beat } }`;
    const s = parse(src);
    const c: EvalContext = { signals: { ...mockSignals(), beat: true }, knobs: {}, palette: {} };
    const [op] = evalOps(s.layers[0].ops, c);
    if (op.kind === 'fade') expect(op.alpha).toBe(1);
  });

  it('evaluates env.beat member expression', () => {
    const src = `style "t" { layer l: normal { fade env.beat } }`;
    const s = parse(src);
    const c: EvalContext = {
      signals: { ...mockSignals(), env: { beat: 0.75 } },
      knobs: {},
      palette: {},
    };
    const [op] = evalOps(s.layers[0].ops, c);
    if (op.kind === 'fade') expect(op.alpha).toBeCloseTo(0.75);
  });

  it('evaluates built-ins: clamp, abs, pow', () => {
    const src = `style "t" { layer l: normal {
      fade clamp(2.0, 0.0, 1.0)
      grain amount=abs(-0.5)
      flash amount=pow(2.0, 3.0)
    }}`;
    const s = parse(src);
    const c: EvalContext = { signals: mockSignals(), knobs: {}, palette: {} };
    const [fade, grain, flash] = evalOps(s.layers[0].ops, c);
    if (fade.kind  === 'fade')  expect(fade.alpha).toBeCloseTo(1.0);
    if (grain.kind === 'grain') expect(grain.amount).toBeCloseTo(0.5);
    if (flash.kind === 'flash') expect(flash.amount).toBeCloseTo(8.0);
  });
});
