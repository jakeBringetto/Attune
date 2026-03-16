// ─── Colors ──────────────────────────────────────────────────────────────────

/** RGBA float tuple, each channel 0–1 */
export type Color = [number, number, number, number];

// ─── Expressions ─────────────────────────────────────────────────────────────

export type NumberLit = { kind: 'number'; value: number };

/** Simple variable: signal name (low, mid, energy…) or knob name (density…) */
export type VarRef = { kind: 'var'; name: string };

/** Member access: palette.ink, env.beat, macro.drift */
export type MemberExpr = { kind: 'member'; object: string; member: string };

export type BinOp = {
  kind: 'binop';
  op: '+' | '-' | '*' | '/';
  left: Expr;
  right: Expr;
};

export type UnaryOp = { kind: 'unary'; op: '-'; expr: Expr };

export type CallExpr = { kind: 'call'; fn: string; args: Expr[] };

export type Expr = NumberLit | VarRef | MemberExpr | BinOp | UnaryOp | CallExpr;

// ─── Palette & Knobs ─────────────────────────────────────────────────────────

export type Palette = Record<string, Color>;

export type KnobDef = { default: number; min: number; max: number };
export type Knobs = Record<string, KnobDef>;

// ─── Ops (AST — expressions not yet evaluated) ───────────────────────────────

export type FadeOp = { kind: 'fade'; alpha: Expr };
export type GrainOp = { kind: 'grain'; amount: Expr };
export type FlowPerlinOp = { kind: 'flow_perlin'; scale: Expr; strength: Expr };
export type EmitRingOp = { kind: 'emit_ring'; r: Expr; rate: Expr; cx?: Expr; cy?: Expr; spread?: Expr };
export type EmitScatterOp = { kind: 'emit_scatter'; rate: Expr };
export type StrokeOp = {
  kind: 'stroke';
  width: Expr;
  jitter?: Expr;
  alpha?: Expr;
  color?: Expr;
};
export type SplatOp = { kind: 'splat'; size: Expr; color?: Expr; cx?: Expr; cy?: Expr };
export type FlashOp = { kind: 'flash'; amount: Expr };

export type Op =
  | FadeOp
  | GrainOp
  | FlowPerlinOp
  | EmitRingOp
  | EmitScatterOp
  | StrokeOp
  | SplatOp
  | FlashOp;

// ─── Layer ───────────────────────────────────────────────────────────────────

export type BlendMode = 'normal' | 'add' | 'multiply' | 'screen';

export type Layer = { name: string; blend: BlendMode; ops: Op[] };

// ─── Events ──────────────────────────────────────────────────────────────────

export type EventCondition =
  | { kind: 'beat' }
  | { kind: 'onset' }
  | { kind: 'threshold'; variable: string; op: '>'; value: number };

export type EventBlock = {
  condition: EventCondition;
  cooldown?: number;
  ops: Op[];
};

// ─── Style (top-level AST) ───────────────────────────────────────────────────

export type Style = {
  name: string;
  palette: Palette;
  knobs: Knobs;
  layers: Layer[];
  events: EventBlock[];
};
