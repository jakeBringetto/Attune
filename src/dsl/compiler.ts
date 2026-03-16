import type { Style, Palette, Knobs, BlendMode, Op, EventBlock } from './types';

// ─── Compiled output ─────────────────────────────────────────────────────────

export type CompiledLayer = {
  blend: BlendMode;
  ops: Op[];
};

export type CompiledStyle = {
  name: string;
  palette: Palette;
  knobs: Knobs;
  /** Layers indexed by name, in declaration order */
  layers: { name: string; blend: BlendMode; ops: Op[] }[];
  /** Event blocks in declaration order */
  events: EventBlock[];
};

// ─── Compiler ────────────────────────────────────────────────────────────────

export function compile(style: Style): CompiledStyle {
  return {
    name: style.name,
    palette: style.palette,
    knobs: style.knobs,
    layers: style.layers.map(({ name, blend, ops }) => ({ name, blend, ops })),
    events: style.events,
  };
}
