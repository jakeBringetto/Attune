/**
 * Creates and returns a WebGL2RenderingContext from the given canvas.
 * Throws if WebGL 2.0 is unavailable (e.g. unsupported environment).
 */
export function createWebGL2Context(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext("webgl2");
  if (!gl) {
    throw new Error(
      "WebGL 2.0 is not available in this environment. " +
      "WKWebView on macOS should support WebGL 2.0 — check Safari/WebKit version."
    );
  }
  return gl;
}
