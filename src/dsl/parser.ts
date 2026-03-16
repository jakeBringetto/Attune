import type {
  Style, Palette, KnobDef, Knobs, Layer, BlendMode,
  EventBlock, EventCondition, Op, Expr,
  NumberLit, VarRef, MemberExpr, BinOp, UnaryOp, CallExpr,
  Color,
} from './types';

// ─── Tokenizer ────────────────────────────────────────────────────────────────

type TokenType =
  | 'STRING' | 'NUMBER' | 'IDENT' | 'HEX'
  | 'LPAREN' | 'RPAREN' | 'LBRACE' | 'RBRACE' | 'LBRACKET' | 'RBRACKET'
  | 'COLON' | 'EQUALS' | 'PLUS' | 'MINUS' | 'STAR' | 'SLASH'
  | 'DOT' | 'COMMA' | 'GT'
  | 'EOF';

type Token = { type: TokenType; value: string; line: number };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;

  while (i < src.length) {
    // skip whitespace
    if (/[ \t\r]/.test(src[i])) { i++; continue; }
    if (src[i] === '\n') { line++; i++; continue; }

    // line comments
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }

    // hex color #rgb or #rrggbb (must come before IDENT check)
    if (src[i] === '#') {
      let j = i + 1;
      while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j++;
      tokens.push({ type: 'HEX', value: src.slice(i, j), line });
      i = j;
      continue;
    }

    // string literal
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j++;
      tokens.push({ type: 'STRING', value: src.slice(i + 1, j), line });
      i = j + 1;
      continue;
    }

    // number
    if (/[0-9]/.test(src[i]) || (src[i] === '.' && /[0-9]/.test(src[i + 1]))) {
      let j = i;
      while (j < src.length && /[0-9]/.test(src[j])) j++;
      if (j < src.length && src[j] === '.' && /[0-9]/.test(src[j + 1])) {
        j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      tokens.push({ type: 'NUMBER', value: src.slice(i, j), line });
      i = j;
      continue;
    }

    // identifier or keyword
    if (/[a-zA-Z_]/.test(src[i])) {
      let j = i;
      while (j < src.length && /[a-zA-Z0-9_]/.test(src[j])) j++;
      tokens.push({ type: 'IDENT', value: src.slice(i, j), line });
      i = j;
      continue;
    }

    const singleChars: Record<string, TokenType> = {
      '(': 'LPAREN', ')': 'RPAREN',
      '{': 'LBRACE', '}': 'RBRACE',
      '[': 'LBRACKET', ']': 'RBRACKET',
      ':': 'COLON', '=': 'EQUALS',
      '+': 'PLUS', '-': 'MINUS',
      '*': 'STAR', '/': 'SLASH',
      '.': 'DOT', ',': 'COMMA',
      '>': 'GT',
    };
    if (src[i] in singleChars) {
      tokens.push({ type: singleChars[src[i]], value: src[i], line });
      i++;
      continue;
    }

    throw new Error(`Unexpected character '${src[i]}' at line ${line}`);
  }

  tokens.push({ type: 'EOF', value: '', line });
  return tokens;
}

// ─── Parser ───────────────────────────────────────────────────────────────────

class Parser {
  private tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    return idx < this.tokens.length ? this.tokens[idx] : { type: 'EOF', value: '', line: -1 };
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    this.pos++;
    return t;
  }

  private expect(type: TokenType): Token {
    const t = this.peek();
    if (t.type !== type) {
      throw new Error(`Expected ${type} but got ${t.type} ('${t.value}') at line ${t.line}`);
    }
    return this.consume();
  }

  // ── Top level ─────────────────────────────────────────────────────────────

  parseStyle(): Style {
    this.expect('IDENT'); // 'style'
    const name = this.expect('STRING').value;
    this.expect('LBRACE');

    let palette: Palette = {};
    let knobs: Knobs = {};
    const layers: Layer[] = [];
    const events: EventBlock[] = [];

    while (this.peek().type !== 'RBRACE' && this.peek().type !== 'EOF') {
      const kw = this.peek().value;
      if (kw === 'palette') { this.consume(); palette = this.parsePaletteBlock(); }
      else if (kw === 'knobs') { this.consume(); knobs = this.parseKnobsBlock(); }
      else if (kw === 'layer') { this.consume(); layers.push(this.parseLayer()); }
      else if (kw === 'on') { this.consume(); events.push(this.parseEvent()); }
      else throw new Error(`Unexpected keyword '${kw}' at line ${this.peek().line}`);
    }

    this.expect('RBRACE');
    return { name, palette, knobs, layers, events };
  }

  // ── Palette ───────────────────────────────────────────────────────────────

  private parsePaletteBlock(): Palette {
    this.expect('LBRACE');
    const palette: Palette = {};

    while (this.peek().type !== 'RBRACE' && this.peek().type !== 'EOF') {
      const name = this.expect('IDENT').value;
      this.expect('COLON');
      palette[name] = this.parseColorLiteral();
    }

    this.expect('RBRACE');
    return palette;
  }

  private parseColorLiteral(): Color {
    const t = this.peek();

    if (t.type === 'HEX') {
      this.consume();
      return parseHex(t.value);
    }

    if (t.type === 'IDENT' && t.value === 'rgba') {
      this.consume();
      this.expect('LPAREN');
      const r = parseFloat(this.expect('NUMBER').value);
      this.expect('COMMA');
      const g = parseFloat(this.expect('NUMBER').value);
      this.expect('COMMA');
      const b = parseFloat(this.expect('NUMBER').value);
      this.expect('COMMA');
      const a = parseFloat(this.expect('NUMBER').value);
      this.expect('RPAREN');
      return [r / 255, g / 255, b / 255, a];
    }

    throw new Error(`Expected color literal (#hex or rgba(...)) at line ${t.line}`);
  }

  // ── Knobs ─────────────────────────────────────────────────────────────────

  private parseKnobsBlock(): Knobs {
    this.expect('LBRACE');
    const knobs: Knobs = {};

    while (this.peek().type !== 'RBRACE' && this.peek().type !== 'EOF') {
      const name = this.expect('IDENT').value;
      this.expect('COLON');
      const def = parseFloat(this.expect('NUMBER').value);
      this.expect('IDENT'); // 'in'
      this.expect('LBRACKET');
      const min = parseFloat(this.expect('NUMBER').value);
      this.expect('COMMA');
      const max = parseFloat(this.expect('NUMBER').value);
      this.expect('RBRACKET');
      const knob: KnobDef = { default: def, min, max };
      knobs[name] = knob;
    }

    this.expect('RBRACE');
    return knobs;
  }

  // ── Layer ─────────────────────────────────────────────────────────────────

  private parseLayer(): Layer {
    const name = this.expect('IDENT').value;
    this.expect('COLON');
    const blend = this.expect('IDENT').value as BlendMode;
    this.expect('LBRACE');
    const ops = this.parseOpList();
    this.expect('RBRACE');
    return { name, blend, ops };
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private parseEvent(): EventBlock {
    const t = this.peek();
    let condition: EventCondition;
    let cooldown: number | undefined;

    if (t.value === 'beat') {
      this.consume();
      condition = { kind: 'beat' };
    } else if (t.value === 'onset') {
      this.consume();
      condition = { kind: 'onset' };
    } else if (t.type === 'IDENT') {
      // threshold: on <signal> > <number>
      const variable = this.consume().value;
      this.expect('GT');
      const value = parseFloat(this.expect('NUMBER').value);
      condition = { kind: 'threshold', variable, op: '>', value };
    } else {
      throw new Error(`Unknown event condition at line ${t.line}`);
    }

    if (this.peek().type === 'IDENT' && this.peek().value === 'cooldown') {
      this.consume();
      cooldown = parseFloat(this.expect('NUMBER').value);
    }

    this.expect('LBRACE');
    const ops = this.parseOpList();
    this.expect('RBRACE');

    return cooldown !== undefined ? { condition, cooldown, ops } : { condition, ops };
  }

  // ── Op list ───────────────────────────────────────────────────────────────

  private parseOpList(): Op[] {
    const ops: Op[] = [];
    while (this.peek().type !== 'RBRACE' && this.peek().type !== 'EOF') {
      ops.push(this.parseOp());
    }
    return ops;
  }

  private parseOp(): Op {
    const first = this.expect('IDENT').value;

    // compound op names
    if (first === 'flow' && this.peek().value === 'perlin') {
      this.consume();
      const args = this.parseKeyArgs();
      return {
        kind: 'flow_perlin',
        scale: args['scale'] ?? numLit(0.003),
        strength: args['strength'] ?? numLit(0),
      };
    }

    if (first === 'emit') {
      const variant = this.expect('IDENT').value;
      if (variant === 'ring') {
        const args = this.parseKeyArgs();
        return {
          kind: 'emit_ring',
          r: args['r'] ?? numLit(0.5),
          rate: args['rate'] ?? numLit(1),
          ...(args['cx']     && { cx:     args['cx'] }),
          ...(args['cy']     && { cy:     args['cy'] }),
          ...(args['spread'] && { spread: args['spread'] }),
        };
      }
      if (variant === 'scatter') {
        const args = this.parseKeyArgs();
        return { kind: 'emit_scatter', rate: args['rate'] ?? numLit(1) };
      }
      throw new Error(`Unknown emit variant '${variant}'`);
    }

    if (first === 'fade') {
      const alpha = this.parseExpr();
      return { kind: 'fade', alpha };
    }

    if (first === 'grain') {
      const args = this.parseKeyArgs();
      return { kind: 'grain', amount: args['amount'] ?? numLit(0) };
    }

    if (first === 'stroke') {
      const args = this.parseKeyArgs();
      return {
        kind: 'stroke',
        width: args['width'] ?? numLit(1),
        ...(args['jitter'] && { jitter: args['jitter'] }),
        ...(args['alpha'] && { alpha: args['alpha'] }),
        ...(args['color'] && { color: args['color'] }),
      };
    }

    if (first === 'splat') {
      const args = this.parseKeyArgs();
      return {
        kind: 'splat',
        size: args['size'] ?? numLit(10),
        ...(args['color'] && { color: args['color'] }),
        ...(args['cx']    && { cx:    args['cx'] }),
        ...(args['cy']    && { cy:    args['cy'] }),
      };
    }

    if (first === 'flash') {
      const args = this.parseKeyArgs();
      return { kind: 'flash', amount: args['amount'] ?? numLit(1) };
    }

    throw new Error(`Unknown op '${first}' at line ${this.peek().line}`);
  }

  /** Parse zero or more `key=expr` pairs until we hit a non-IDENT or a RBRACE */
  private parseKeyArgs(): Record<string, Expr> {
    const args: Record<string, Expr> = {};
    while (
      this.peek().type === 'IDENT' &&
      this.peek(1).type === 'EQUALS'
    ) {
      const key = this.consume().value;
      this.consume(); // consume '='
      args[key] = this.parseExpr();
    }
    return args;
  }

  // ── Expressions ──────────────────────────────────────────────────────────

  parseExpr(): Expr {
    return this.parseAddExpr();
  }

  private parseAddExpr(): Expr {
    let left = this.parseMulExpr();
    while (this.peek().type === 'PLUS' || this.peek().type === 'MINUS') {
      const op = this.consume().value as '+' | '-';
      const right = this.parseMulExpr();
      left = { kind: 'binop', op, left, right } satisfies BinOp;
    }
    return left;
  }

  private parseMulExpr(): Expr {
    let left = this.parseUnaryExpr();
    while (this.peek().type === 'STAR' || this.peek().type === 'SLASH') {
      const op = this.consume().value as '*' | '/';
      const right = this.parseUnaryExpr();
      left = { kind: 'binop', op, left, right } satisfies BinOp;
    }
    return left;
  }

  private parseUnaryExpr(): Expr {
    if (this.peek().type === 'MINUS') {
      this.consume();
      const expr = this.parsePrimary();
      return { kind: 'unary', op: '-', expr } satisfies UnaryOp;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const t = this.peek();

    // parenthesised
    if (t.type === 'LPAREN') {
      this.consume();
      const expr = this.parseExpr();
      this.expect('RPAREN');
      return expr;
    }

    // number literal
    if (t.type === 'NUMBER') {
      this.consume();
      return { kind: 'number', value: parseFloat(t.value) } satisfies NumberLit;
    }

    // identifier — could be a var, member access, or function call
    if (t.type === 'IDENT') {
      this.consume();
      const name = t.value;

      // member access: palette.ink, env.beat, macro.drift
      if (this.peek().type === 'DOT') {
        this.consume();
        const member = this.expect('IDENT').value;
        return { kind: 'member', object: name, member } satisfies MemberExpr;
      }

      // function call: lerp(a, b, x)
      if (this.peek().type === 'LPAREN') {
        this.consume();
        const args: Expr[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseExpr());
          while (this.peek().type === 'COMMA') {
            this.consume();
            args.push(this.parseExpr());
          }
        }
        this.expect('RPAREN');
        return { kind: 'call', fn: name, args } satisfies CallExpr;
      }

      // plain variable reference
      return { kind: 'var', name } satisfies VarRef;
    }

    throw new Error(`Unexpected token ${t.type} ('${t.value}') in expression at line ${t.line}`);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function numLit(value: number): NumberLit {
  return { kind: 'number', value };
}

function parseHex(hex: string): Color {
  const h = hex.slice(1); // strip #
  if (h.length === 3) {
    const r = parseInt(h[0] + h[0], 16) / 255;
    const g = parseInt(h[1] + h[1], 16) / 255;
    const b = parseInt(h[2] + h[2], 16) / 255;
    return [r, g, b, 1];
  }
  if (h.length === 6) {
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    return [r, g, b, 1];
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function parse(src: string): Style {
  const tokens = tokenize(src);
  const parser = new Parser(tokens);
  return parser.parseStyle();
}
