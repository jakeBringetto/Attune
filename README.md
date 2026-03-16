# Attune

Attune is an audio-reactive visual engine. Author particle-based visuals in a small declarative Domain-Specific Language (DSL) that reacts to live audio in real time.

This project was inspired by [manim](https://github.com/3b1b/manim), with is the library created by Grant Sanderson, to make the math visualizations for the popular Youtube channel 3Blue1Brown.  

I, too, was fascinated by code-generated visualizations, and also had an interest in building a lightweight interpreted DSL with a read-eval-print loop. As I couldn't really think of anything useful to vizualize, I thought, what about music? I known there's a ton of existing prior art that uses much more complex signal processing and far more enticing physics, but alas...

Why "Attune"? 
That is left as an exercise for the reader of Martin Heidegger’s _Being and Time_.

---

## How it works

Audio is captured from a microphone via the browser's Web Audio API. An `AnalyserNode` runs the FFT and hands off to a TypeScript DSP processor that emits live signal values each frame. The frontend reads those signals and evaluates `.attune` style files each frame — the DSL expressions reference `low`, `mid`, `high`, `energy`, `onset`, and `beat` directly.

```
Microphone / external audio device
  ↓
Web Audio API  (getUserMedia → AudioContext → AnalyserNode)
  ↓
DspProcessor  (bands, RMS, EMA smoothing, onset, beat)
  ↓  Signals  (inline in the rAF loop, no IPC)
Attune runtime  (parse → compile → evaluate per frame)
WebGL 2.0 renderer  (instanced particles, FBO fade pass)
React UI  (style selector, knob sliders, FPS counter)
```

Tauri provides the native macOS window. The Rust backend is a thin host only — all audio and rendering logic runs in TypeScript.

---

## The DSL

Styles are plain `.attune` files in `src/styles/`. Each file defines one visual style. The grammar is declarative and expression-based.

### Full example

```attune
palette {
  ink:   #1a0a00
  mist:  rgba(200, 200, 220, 0.3)
  burst: #ff6040
}

knobs {
  density:    0.65  in [0, 1]
  turbulence: 0.35  in [0, 1]
}

layer ink: normal {
  fade 0.07
  flow perlin scale=0.003 strength=0.2+low
  emit ring r=0.33 rate=20+180*density
  stroke width=lerp(0.4, 3.0, low) color=palette.ink
}

layer mist: add {
  fade 0.04
  emit scatter rate=5+40*mid
  stroke width=1.2 color=palette.mist
}

on beat {
  splat size=30+120*mid color=palette.burst
}

on onset {
  emit ring r=0.5 rate=80*onset
}

on energy > 0.6 cooldown 0.4 {
  flash amount=0.3
}
```

### Blocks

| Block | Purpose |
|---|---|
| `palette { }` | Named color swatches. `#hex` and `rgba()` formats. Referenced as `palette.name`. |
| `knobs { }` | User-adjustable parameters with ranges.|
| `layer name: blend_mode { }` | Named compositing layer with blend mode. Layers execute in order. |
| `on beat { }` | Triggered when a beat is detected. |
| `on onset { }` | Triggered each frame when onset exceeds threshold. |
| `on signal > value cooldown N { }` | Triggered when a signal crosses a threshold, with optional cooldown in seconds. |

### Layer blend modes

`normal`, `add`, `multiply`, `screen`

### Layer operations

| Op | Arguments | Description |
|---|---|---|
| `fade` | `alpha` | Alpha-clear pass — controls trail decay rate. |
| `flow perlin` | `scale`, `strength` | Update the Perlin flow field that steers particles. |
| `emit ring` | `r`, `rate` | Spawn particles in a ring at radius `r` (fraction of canvas). |
| `emit scatter` | `rate` | Spawn particles at random positions. |
| `stroke` | `width`, `color` | Set stroke style for particle trails. |
| `splat` | `size`, `color` | Instant burst at canvas center (used in events). |
| `grain` | `amount` | Texture/grain overlay amount. |
| `flash` | `amount` | Brightness flash amount. |

### Expressions

Every argument value is an expression. Supported:

- **Literals**: `0.3`, `120`, `#ff6040`, `rgba(r, g, b, a)`
- **Audio signals**: `energy`, `low`, `mid`, `high`, `onset` — all `0`–`1`
- **Slow-EMA variants**: `low_slow`, `mid_slow`, `high_slow`, `energy_slow` — same signals with heavier smoothing
- **Continuous envelope**: `env.beat`, `env.onset`
- **Long-timescale drift**: `macro.drift`
- **Knob references**: any name defined in `knobs {}`
- **Palette references**: `palette.name`
- **Arithmetic**: `+`, `-`, `*`, `/`
- **Built-ins**: `lerp(a, b, t)`, `clamp(x, lo, hi)`, `smoothstep(lo, hi, x)`, `min(a, b)`, `max(a, b)`, `abs(x)`, `pow(a, b)`, `noise1(x)`

Expressions are pure — evaluated fresh each frame with the latest signal values.

### REPL cycle

Each frame the runtime runs a tight loop:

1. **Parse** — `.attune` text → AST (once, or on hot reload)
2. **Compile** — AST → ordered `Op[]` per layer and event (once per parse)
3. **Evaluate** — given live `Signals` + knob values, reduce all expressions to concrete numbers/colors
4. **Apply** — ops drive the particle system and renderer for this frame

Editing a `.attune` file in your editor triggers a Vite HMR event; the style re-parses and recompiles without a full page reload.

---

## Setup

### Prerequisites

- macOS
- [Rust + Cargo](https://rustup.rs)
- Node.js 18+
- A microphone or external audio device (e.g. a speaker playing music in the room)

### Install and run

```bash
npm install
npm run tauri dev
```

On first launch, macOS will prompt for microphone access. This is how Attune reads audio.

### Build for distribution

```bash
npm run tauri build
```

---

## Authoring styles

1. Create a new file in `src/styles/`, e.g. `src/styles/my_style.attune`.
2. Write your style using the DSL grammar above.
3. The app's style selector will pick it up automatically.
4. While `tauri dev` is running, saving the file hot-reloads the style instantly.

---

## Tech stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri v2 (macOS, native window host only) |
| Audio capture | Web Audio API — `getUserMedia` + `AnalyserNode` |
| DSP | TypeScript — band energy, RMS, EMA smoothing, onset, beat |
| DSL interpreter | TypeScript — hand-written recursive-descent parser |
| Renderer | WebGL 2.0 — instanced particles, FBO fade pass |
| UI | React + plain CSS |
| Dev tooling | Vite, Vitest |

---

## Future work

- **More complex visual patterns** — layered flow fields, reaction-diffusion textures, trails with velocity-based color
- **More example styles** — a wider library of `.attune` files covering different aesthetics and music genres
- **Better signal processing** — BPM estimation, spectral flux onset detection, beat phase tracking, transient/sustain separation
- **Slow-EMA and envelope signals** — fully populate `low_slow`, `env.beat`, `macro.drift`, etc. to unlock richer DSL expressions
- **More emitter types** — `line`, `point`, `burst` with configurable spread
- **Conditional expressions** — `if`/`else` in the DSL for threshold-gated behavior within a single expression

