/**
 * Fade pass — two-FBO ping-pong setup.
 *
 * Each frame:
 *   1. Bind the write FBO
 *   2. Draw a full-screen quad sampling the read FBO's texture × fade_alpha
 *   3. Particles are drawn on top (into the same write FBO) by particles.ts
 *   4. Blit write FBO to canvas (caller unbinds FBO and calls blitToCanvas)
 *   5. Swap read/write
 */

const FADE_VERT = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const FADE_FRAG = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  outColor = c * u_alpha;
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Fade shader compile error: ${log}`);
  }
  return s;
}

function makeProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, FADE_VERT);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FADE_FRAG);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Fade program link error: ${log}`);
  }
  return prog;
}

function makeTexture(gl: WebGL2RenderingContext, w: number, h: number): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

function makeFbo(gl: WebGL2RenderingContext, tex: WebGLTexture): WebGLFramebuffer {
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return fbo;
}

export interface FadePass {
  /** Bind the write FBO and draw the fade quad. Call before particle draw. */
  drawFade(alpha: number): void;
  /** The currently-bound write FBO (for particle draw to render into). */
  writeFbo(): WebGLFramebuffer;
  /** Blit the write FBO to the default framebuffer (canvas). */
  blitToCanvas(): void;
  /** Swap read/write — call at end of frame. */
  swap(): void;
  destroy(): void;
}

export function createFadePass(gl: WebGL2RenderingContext, width: number, height: number): FadePass {
  const prog = makeProgram(gl);
  const uTex = gl.getUniformLocation(prog, "u_tex")!;
  const uAlpha = gl.getUniformLocation(prog, "u_alpha")!;

  // Full-screen quad: two triangles covering NDC [-1,1]
  const quadVerts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  const vao = gl.createVertexArray()!;
  const vbo = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(prog, "a_position");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Ping-pong textures + FBOs
  const texA = makeTexture(gl, width, height);
  const texB = makeTexture(gl, width, height);
  const fboA = makeFbo(gl, texA);
  const fboB = makeFbo(gl, texB);

  // readIdx=0 → read from A, write into B; readIdx=1 → read from B, write into A
  let readIdx = 0;

  function readTex() { return readIdx === 0 ? texA : texB; }
  function writeTex() { return readIdx === 0 ? texB : texA; }
  function writeFboInternal() { return readIdx === 0 ? fboB : fboA; }

  return {
    writeFbo(): WebGLFramebuffer {
      return writeFboInternal();
    },

    drawFade(alpha: number): void {
      gl.bindFramebuffer(gl.FRAMEBUFFER, writeFboInternal());
      gl.viewport(0, 0, width, height);

      // Clear to opaque black so the fade quad overwrites cleanly
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // Disable blending — the fade quad fully overwrites the write FBO
      gl.disable(gl.BLEND);

      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readTex());
      gl.uniform1i(uTex, 0);
      gl.uniform1f(uAlpha, alpha);

      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    },

    blitToCanvas(): void {
      // Draw the write FBO's texture to the canvas via a full-screen quad.
      // blitFramebuffer is avoided because WKWebView's default framebuffer is
      // multisampled, making READ↔non-multisampled blit an INVALID_OPERATION.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);

      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, writeTex());
      gl.uniform1i(uTex, 0);
      gl.uniform1f(uAlpha, 1);

      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    },

    swap(): void {
      readIdx = readIdx === 0 ? 1 : 0;
    },

    destroy(): void {
      gl.deleteProgram(prog);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(vbo);
      gl.deleteTexture(texA);
      gl.deleteTexture(texB);
      gl.deleteFramebuffer(fboA);
      gl.deleteFramebuffer(fboB);
    },
  };
}
