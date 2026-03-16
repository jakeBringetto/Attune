/**
 * Particle pool — 8192 particles, CPU-managed Float32Array.
 *
 * Per-particle layout (11 floats = 44 bytes):
 *   [0] x      [1] y
 *   [2] vx     [3] vy
 *   [4] age    [5] maxAge
 *   [6] r      [7] g      [8] b      [9] a
 *   [10] size
 */

import { createNoise2D } from "simplex-noise";

const PARTICLE_COUNT = 8192;
const FLOATS_PER_PARTICLE = 11;
const STRIDE = FLOATS_PER_PARTICLE * Float32Array.BYTES_PER_ELEMENT; // 44 bytes

// Offsets within each particle slot
const X = 0, Y = 1, VX = 2, VY = 3, AGE = 4, MAX_AGE = 5;
const R = 6, G = 7, B = 8, A = 9, SIZE = 10;

const PARTICLE_VERT = `#version 300 es
in vec2 a_position;
in vec4 a_color;
in float a_size;
out vec4 v_color;
void main() {
  v_color = a_color;
  gl_PointSize = a_size;
  // Convert from canvas pixels [0,w]x[0,h] to NDC [-1,1]
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const PARTICLE_FRAG = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec2 coord = gl_PointCoord - vec2(0.5);
  float dist = length(coord);
  float alpha = smoothstep(0.5, 0.3, dist);
  outColor = vec4(v_color.rgb, v_color.a * alpha);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Particle shader compile error: ${log}`);
  }
  return s;
}

function makeProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, PARTICLE_VERT);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, PARTICLE_FRAG);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Particle program link error: ${log}`);
  }
  return prog;
}

/** A single spawn request produced by the runtime each frame. */
export type SpawnEntry = {
  x: number;      // NDC position [-1, 1]
  y: number;
  vx?: number;    // initial velocity in NDC/s (optional, defaults to 0)
  vy?: number;
  r: number;      // color channels [0–1]
  g: number;
  b: number;
  a: number;
  size: number;   // gl_PointSize in pixels
  maxAge: number; // particle lifetime in seconds
};

/** Parameters driven by the DSL runtime, passed to update() each frame. */
export type UpdateParams = {
  spawnQueue: SpawnEntry[];
  flowScale: number;
  flowStrength: number;
};

export interface ParticleSystem {
  /** Update all particles and re-upload to GPU. dt in seconds. */
  update(dt: number, params: UpdateParams): void;
  /** Draw all active particles into the currently-bound FBO. */
  draw(): void;
  destroy(): void;
}

export function createParticleSystem(
  gl: WebGL2RenderingContext,
  canvasWidth: number,
  canvasHeight: number,
): ParticleSystem {
  const noise2D = createNoise2D();

  // CPU particle buffer
  const data = new Float32Array(PARTICLE_COUNT * FLOATS_PER_PARTICLE);
  let activeCount = 0;

  // GPU instance buffer (uploaded each frame)
  const prog = makeProgram(gl);

  const vao = gl.createVertexArray()!;
  const instanceBuf = gl.createBuffer()!;

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);

  // a_position: vec2 at offset 0
  const posLoc = gl.getAttribLocation(prog, "a_position");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, STRIDE, 0);
  gl.vertexAttribDivisor(posLoc, 1);

  // a_color: vec4 at offset R (index 6 * 4 bytes)
  const colLoc = gl.getAttribLocation(prog, "a_color");
  gl.enableVertexAttribArray(colLoc);
  gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, STRIDE, R * Float32Array.BYTES_PER_ELEMENT);
  gl.vertexAttribDivisor(colLoc, 1);

  // a_size: float at offset SIZE (index 10 * 4 bytes)
  const sizeLoc = gl.getAttribLocation(prog, "a_size");
  gl.enableVertexAttribArray(sizeLoc);
  gl.vertexAttribPointer(sizeLoc, 1, gl.FLOAT, false, STRIDE, SIZE * Float32Array.BYTES_PER_ELEMENT);
  gl.vertexAttribDivisor(sizeLoc, 1);

  gl.bindVertexArray(null);

  return {
    update(dt: number, params: UpdateParams): void {
      const { spawnQueue, flowScale, flowStrength } = params;

      // Age particles; on death swap with last active slot (O(1), keeps buffer contiguous)
      for (let i = 0; i < activeCount; ) {
        const base = i * FLOATS_PER_PARTICLE;
        data[base + AGE] += dt;

        if (data[base + AGE] >= data[base + MAX_AGE]) {
          if (i !== activeCount - 1) {
            const lastBase = (activeCount - 1) * FLOATS_PER_PARTICLE;
            for (let f = 0; f < FLOATS_PER_PARTICLE; f++) {
              data[base + f] = data[lastBase + f];
            }
          }
          activeCount--;
          continue; // recheck slot i (now holds the swapped-in particle)
        }

        // Flow field: sample noise at current NDC position
        const nx = data[base + X] * flowScale * canvasWidth * 0.5;
        const ny = data[base + Y] * flowScale * canvasHeight * 0.5;
        const angle = noise2D(nx, ny) * Math.PI * 2;
        const fx = Math.cos(angle) * flowStrength;
        const fy = Math.sin(angle) * flowStrength;

        // Velocity integration (convert px/s to NDC/s)
        data[base + VX] += fx * dt * (2 / canvasWidth);
        data[base + VY] += fy * dt * (2 / canvasHeight);

        // Damping
        data[base + VX] *= 0.97;
        data[base + VY] *= 0.97;

        data[base + X] += data[base + VX];
        data[base + Y] += data[base + VY];

        // Wrap at NDC boundaries
        if (data[base + X] > 1) data[base + X] -= 2;
        if (data[base + X] < -1) data[base + X] += 2;
        if (data[base + Y] > 1) data[base + Y] -= 2;
        if (data[base + Y] < -1) data[base + Y] += 2;

        i++;
      }

      // Spawn new particles from the runtime's queue
      for (const entry of spawnQueue) {
        if (activeCount >= PARTICLE_COUNT) break;
        const base = activeCount * FLOATS_PER_PARTICLE;
        data[base + X] = entry.x;
        data[base + Y] = entry.y;
        data[base + VX] = entry.vx ?? 0;
        data[base + VY] = entry.vy ?? 0;
        data[base + AGE] = 0;
        data[base + MAX_AGE] = entry.maxAge;
        data[base + R] = entry.r;
        data[base + G] = entry.g;
        data[base + B] = entry.b;
        data[base + A] = entry.a;
        data[base + SIZE] = entry.size;
        activeCount++;
      }

      // Upload to GPU
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, activeCount * FLOATS_PER_PARTICLE);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },

    draw(): void {
      if (activeCount === 0) return;

      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.POINTS, 0, 1, activeCount);
      gl.bindVertexArray(null);
    },

    destroy(): void {
      gl.deleteProgram(prog);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(instanceBuf);
    },
  };
}
