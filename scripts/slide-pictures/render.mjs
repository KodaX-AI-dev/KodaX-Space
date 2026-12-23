// Draws a fragment shader to a picture, adding up many passes for soft light. See README.md.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
const [file, out, W, H, N = '1', ...defs] = process.argv.slice(2);
const b = await chromium.launch({
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const p = await b.newPage({ viewport: { width: 400, height: 300 } });
p.on('console', (m) => console.log(m.text()));
p.on('pageerror', (e) => console.log(e.message));
const scene = file.includes(':') ? file.split(':') : [file];
const src = readFileSync(scene[0], 'utf8')
  .replace(/^SCENE$/m, () => readFileSync(scene[1] ?? scene[0], 'utf8'))
  .replace('//DEFS', defs.map((d) => `#define ${d.replace('=', ' ')}`).join('\n'));
const t0 = Date.now();
const url = await p.evaluate(
  async ({ src, tone, W, H, N, T }) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('webgl2', { preserveDrawingBuffer: true });
    const dbg = g.getExtension('WEBGL_debug_renderer_info');
    console.log(dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?');
    g.getExtension('EXT_color_buffer_float');
    g.getExtension('EXT_float_blend');
    const sh = (t, s) => {
      const x = g.createShader(t);
      g.shaderSource(x, s);
      g.compileShader(x);
      if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x));
      return x;
    };
    const prog = (f) => {
      const q = g.createProgram();
      g.attachShader(
        q,
        sh(g.VERTEX_SHADER, '#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0,1);}'),
      );
      g.attachShader(q, sh(g.FRAGMENT_SHADER, f));
      g.linkProgram(q);
      if (!g.getProgramParameter(q, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(q));
      return q;
    };
    const vb = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, vb);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    const tex = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, tex);
    g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA32F, W, H);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    const fb = g.createFramebuffer();
    g.bindFramebuffer(g.FRAMEBUFFER, fb);
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
    const A = prog(src);
    const uR = g.getUniformLocation(A, 'R'),
      uF = g.getUniformLocation(A, 'F');
    g.viewport(0, 0, W, H);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.useProgram(A);
    g.uniform2f(uR, W, H);
    g.enable(g.BLEND);
    g.blendFunc(g.ONE, g.ONE);
    g.enable(g.SCISSOR_TEST);
    const rows = Math.round(Math.sqrt(T));
    for (let i = 0; i < N; i++) {
      g.uniform1f(uF, i);
      for (let r = 0; r < rows * rows; r++) {
        g.scissor(
          Math.floor((W * (r % rows)) / rows),
          Math.floor((H * Math.floor(r / rows)) / rows),
          Math.ceil(W / rows),
          Math.ceil(H / rows),
        );
        g.drawArrays(g.TRIANGLES, 0, 3);
        if (T > 40) g.finish();
        else g.flush();
      }
      if (i % 8 === 7) {
        g.finish();
        const px = new Float32Array(4);
        g.readPixels(0, 0, 1, 1, g.RGBA, g.FLOAT, px);
        await new Promise((r) => setTimeout(r));
      }
    }
    g.disable(g.SCISSOR_TEST);
    g.disable(g.BLEND);
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    const S = prog(
      `#version 300 es\nprecision highp float;uniform sampler2D t;out vec4 o;float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}void main(){vec4 c=texelFetch(t,ivec2(gl_FragCoord.xy),0);vec3 x=c.rgb/c.a;${tone}x+=(h(gl_FragCoord.xy)-.5)/255.;o=vec4(x,1);}`,
    );
    g.useProgram(S);
    g.drawArrays(g.TRIANGLES, 0, 3);
    return c.toDataURL('image/png');
  },
  {
    src,
    tone: file.includes(':')
      ? 'x*=EXPO;x=clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);x=pow(x,vec3(1./2.2));'.replace(
          'EXPO',
          (defs.find((d) => d.startsWith('EXPO=')) ?? 'EXPO=1.').slice(5),
        )
      : '',
    W: +W,
    H: +H,
    N: +N,
    T: +(process.env.TILES ?? 36),
  },
);
writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
console.log(out, `${Date.now() - t0}ms`);
await b.close();
