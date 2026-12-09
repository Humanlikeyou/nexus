/* eslint-disable @typescript-eslint/no-explicit-any -- `three` ships no types here (sandLens/three-shim.d.ts) */
/**
 * Neuro redesign N6: Mindscape, the dusk lake (spec B1, MVP). One full-screen shader on a Three.js plane: sky,
 * aurora, ridges, the lake with its tide and ripples, stars and mist. Driven by `mapScene` (score → scene) through
 * `SceneSmoother`. Lazy `three`, WebGL2 gate (design1118/three/stage.ts `glOk`), at most 60 frames a second, paused
 * while the window is hidden, slower and flash-free with reduced motion, and everything disposed on unmount.
 * When it closes it keeps one last still for the session's postcard.
 */
import { useEffect, useRef, useState } from "react";
import { glOk, reducedMotion } from "../design1118/three/stage";
import { mapScene, SceneSmoother, type SceneInput, type SceneParams } from "../neuro/mindscape/scene";
import { captureCanvas, postcards } from "../neuro/mindscape/postcards";
import "./MindscapeStage.css";

const FRAME_MS = 1000 / 60;

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes; uniform float uTime, uAurora, uClarity, uWind, uLight, uSway, uSwayDepth, uTide, uDim, uRipple;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
float ridge(float x, float s, float h, float o) { float p = 1.0 - abs(sin(x * s * 1.3 + s)); return o + h * (0.45 * fbm(vec2(x * s * 2.0, s)) + 0.75 * p * p * p); }
vec3 sky(vec2 uv, float t) {
  float sway = 1.0 + uSwayDepth * 0.08 * sin(6.2831 * uSway * t);
  vec3 top = vec3(0.02, 0.07, 0.09), mid = vec3(0.05, 0.22, 0.24), low = vec3(0.28, 0.30, 0.25);
  vec3 c = mix(low, mid, smoothstep(0.42, 0.62, uv.y)); c = mix(c, top, smoothstep(0.62, 1.0, uv.y));
  // Aurora: soft curtains of fbm bands; calm makes them bloom, wind tears them.
  float a = 0.0;
  for (int k = 0; k < 3; k++) { float fk = float(k);
    float band = uv.y - (0.70 + 0.07 * fk + 0.05 * sin(uv.x * 3.0 + t * 0.05 + fk));
    float curtain = fbm(vec2(uv.x * (3.0 + fk) + t * (0.02 + 0.03 * uWind), fk * 2.0 + t * 0.01));
    float streak = 0.65 + 0.35 * noise(vec2(uv.x * 60.0 + fk * 7.0, t * 0.05));
    a += exp(-band * band * (90.0 - 40.0 * uWind)) * (0.5 + 0.8 * curtain) * streak; }
  c += vec3(0.16, 0.85, 0.62) * a * uAurora * 0.55 * sway;
  // Stars sharpen with stillness (clear air) and fade in the mist.
  vec2 g = floor(uv * vec2(uRes.x / uRes.y, 1.0) * 140.0); float s = hash(g);
  float tw = 0.6 + 0.4 * sin(t * (1.0 + s * 3.0) + s * 40.0);
  c += vec3(0.9, 0.95, 1.0) * step(0.9965, s) * smoothstep(0.55, 0.8, uv.y) * uClarity * tw * 0.8;
  // The low moon glow (warmth with the light).
  float d = distance(uv * vec2(uRes.x / uRes.y, 1.0), vec2(0.62 * uRes.x / uRes.y, 0.47));
  c += vec3(0.85, 0.62, 0.32) * exp(-d * d * 60.0) * (0.25 + 0.45 * uLight) * sway;
  return c;
}
vec3 scene(vec2 uv, float t) {
  float horizon = 0.40 + 0.006 * sin(6.2831 * uTide * t);
  vec3 c;
  if (uv.y > horizon) {
    c = sky(uv, t);
    float far = ridge(uv.x, 2.2, 0.20, horizon + 0.01), near = ridge(uv.x + 3.0, 3.6, 0.10, horizon - 0.01);
    c = mix(c, vec3(0.06, 0.15, 0.17), step(uv.y, far) * 0.85);
    c = mix(c, vec3(0.03, 0.08, 0.09), step(uv.y, near));
  } else {
    // The lake: reflect the sky, broken by wind ripples (and a clench's ring).
    float depth = (horizon - uv.y) / horizon;
    float rip = (uWind * 0.018 + 0.002) * fbm(vec2(uv.x * 18.0, uv.y * 90.0 - t * (0.6 + 2.0 * uWind)));
    float ring = uRipple * 0.012 * sin(60.0 * distance(uv, vec2(0.5, horizon * 0.6)) - t * 6.0);
    vec2 r = vec2(uv.x + rip + ring, 2.0 * horizon - uv.y + rip * 3.0);
    c = sky(clamp(r, 0.0, 1.0), t) * (0.55 - 0.25 * depth);
    float glint = smoothstep(0.75, 1.0, fbm(vec2(uv.x * 40.0, uv.y * 300.0 + t * 0.4))) * exp(-pow((uv.x - 0.62) * 4.0, 2.0));
    c += vec3(0.85, 0.65, 0.35) * glint * 0.35 * uLight * (1.0 - depth);
    c = mix(c, vec3(0.02, 0.06, 0.07), depth * 0.6);
  }
  // Mist: thick where the mind is busy, lifting as it clears; it hangs on the water first.
  float mist = (1.0 - uClarity) * (0.55 + 0.45 * fbm(vec2(uv.x * 3.0 + t * 0.03, uv.y * 6.0)));
  mist *= smoothstep(0.85, 0.30, abs(uv.y - horizon) * 2.0 + 0.3);
  c = mix(c, vec3(0.42, 0.50, 0.50), clamp(mist, 0.0, 0.85));
  c *= mix(0.55, 1.05, uLight) * (1.0 - 0.6 * uDim);
  return c;
}
void main() { gl_FragColor = vec4(pow(scene(vUv, uTime), vec3(0.95)), 1.0); }
`;

/** Is Mindscape possible here (WebGL 2)? jsdom and old WebViews say no; the Classic view stays. */
export const mindscapeAvailable = () => glOk();

export function MindscapeStage({ input, hud }: { input: SceneInput; /** A line over the scene ("aurora 78% · calm"). */ hud?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef(input);
  useEffect(() => { live.current = input; });
  const [failed, setFailed] = useState(false);
  const ok = mindscapeAvailable() && !failed;
  const [shown, setShown] = useState<SceneParams>(() => mapScene(input));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!ok || !canvas) return;
    let gone = false, cleanup = () => {};
    import("three").then((THREE: any) => {
      if (gone) return;
      // preserveDrawingBuffer keeps the last frame readable for the postcard.
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: "low-power" });
      const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const geo = new THREE.PlaneGeometry(2, 2);
      const uniforms: Record<string, { value: any }> = { uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 } };
      for (const k of ["uAurora", "uClarity", "uWind", "uLight", "uSway", "uSwayDepth", "uTide", "uDim", "uRipple"]) uniforms[k] = { value: 0 };
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, depthTest: false, depthWrite: false });
      scene.add(new THREE.Mesh(geo, mat));
      const smoother = new SceneSmoother();
      let raf = 0, last = 0, simT = 0, hudAt = 0;
      const size = () => {
        const w = canvas.clientWidth || 640, h = canvas.clientHeight || 360;
        renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1)); renderer.setSize(w, h, false);
        uniforms.uRes.value.set(w, h);
      };
      const frame = (now: number) => {
        const rm = reducedMotion();
        const p = smoother.step(mapScene({ ...live.current, reducedMotion: rm }), last ? (now - last) / 1000 : 0.016, rm);
        simT += (last ? (now - last) / 1000 : 0) * p.timeScale;
        last = now;
        uniforms.uTime.value = simT;
        uniforms.uAurora.value = p.aurora; uniforms.uClarity.value = p.clarity; uniforms.uWind.value = p.wind; uniforms.uLight.value = p.light;
        uniforms.uSway.value = p.swayHz; uniforms.uSwayDepth.value = p.swayDepth; uniforms.uTide.value = p.tideHz; uniforms.uDim.value = p.dim; uniforms.uRipple.value = p.ripple;
        renderer.render(scene, camera);
        if (now - hudAt > 500) { hudAt = now; setShown(p); }
      };
      // At most 60 frames a second, and none while the window is hidden.
      const loop = (now: number) => {
        raf = 0;
        if (gone) return;
        if (!document.hidden && now - last >= FRAME_MS - 1) frame(now);
        if (!document.hidden) raf = requestAnimationFrame(loop);
      };
      const onVis = () => { if (!document.hidden && !raf && !gone) { last = performance.now(); raf = requestAnimationFrame(loop); } };
      size(); frame(performance.now());
      raf = requestAnimationFrame(loop);
      const ro = new ResizeObserver(size); ro.observe(canvas);
      document.addEventListener("visibilitychange", onVis);
      canvas.dataset.gl = "ready";
      cleanup = () => {
        cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener("visibilitychange", onVis);
        // The last scene becomes the postcard (kept until the session is saved).
        try { renderer.render(scene, camera); postcards.keep(captureCanvas(canvas)); } catch { /* no still this time */ }
        geo.dispose(); mat.dispose(); renderer.dispose(); renderer.forceContextLoss?.();
        delete canvas.dataset.gl;
      };
    }).catch((e) => { console.warn("[mindscape] three failed; the Classic view stays", e); if (!gone) setFailed(true); });
    return () => { gone = true; cleanup(); };
  }, [ok]);

  if (!ok) return <div className="ms-stage ms-stage--off" role="status">Mindscape needs WebGL 2, which this window doesn&apos;t have. The Classic view keeps working.</div>;
  return (
    <figure className="ms-stage" aria-label="Mindscape">
      <canvas ref={canvasRef} className="ms-stage__canvas" data-testid="mindscape-canvas" role="img"
        aria-label={`Mindscape: aurora ${Math.round(shown.aurora * 100)}%, ${shown.clarity > 0.7 ? "clear air" : shown.clarity > 0.45 ? "light mist" : "fog"}, ${shown.wind > 0.5 ? "wind on the water" : "still water"}${shown.timeScale === 0 ? ", paused" : ""}`} />
      <figcaption className="ms-stage__hud"><i aria-hidden="true" />{hud ?? `aurora ${Math.round(shown.aurora * 100)}%`}{shown.timeScale === 0 ? " · paused" : ""}</figcaption>
    </figure>
  );
}
