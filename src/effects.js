(() => {
  'use strict';

  const EFFECT_IDS = {
    smoke: 0,
    dust: 1,
    glitch: 2,
    lightning: 3,
    ghost: 4,
    portal: 5,
  };

  function createWebGLRenderer(canvas) {
    const gl =
      canvas.getContext('webgl2', { alpha: false, desynchronized: true }) ||
      canvas.getContext('webgl', { alpha: false });
    if (!gl) {
      throw new Error('WebGL context unavailable');
    }

    const vsSource = `
      attribute vec2 a_pos;
      attribute vec2 a_tex;
      varying vec2 v_tex;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
        v_tex = a_tex;
      }
    `;

    const fsSource = `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      uniform sampler2D u_video;
      uniform sampler2D u_bg;
      uniform sampler2D u_mask;
      uniform float u_phase;    // 0=visible, 1=exiting, 2=vanished, 3=returning
      uniform float u_progress; // 0..1
      uniform float u_time;
      uniform float u_effect;   // 0=smoke, 1=dust, 2=glitch, 3=lightning, 4=ghost, 5=portal
      uniform vec2 u_center;    // normalized body mask centroid
      uniform float u_aspect;   // frame width / height
      uniform vec3 u_smokeColor;
      varying vec2 v_tex;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.03 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      float sampleDilatedMask(vec2 uv, float radius) {
        float m = texture2D(u_mask, uv).r;
        if (radius <= 0.001) return m;
        m = max(m, texture2D(u_mask, clamp(uv + vec2(radius, 0.0), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv - vec2(radius, 0.0), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv + vec2(0.0, radius), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv - vec2(0.0, radius), 0.0, 1.0)).r);
        float d = radius * 0.707;
        m = max(m, texture2D(u_mask, clamp(uv + vec2(d, d), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv + vec2(-d, d), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv + vec2(d, -d), 0.0, 1.0)).r);
        m = max(m, texture2D(u_mask, clamp(uv + vec2(-d, -d), 0.0, 1.0)).r);
        return m;
      }

      float softMask(vec2 q, float r) {
        float m = texture2D(u_mask, clamp(q, 0.0, 1.0)).r;
        // Smooth jitter hides the rings a fixed sample pattern leaves.
        float j = noise(q * 45.0);
        r *= 0.75 + 0.5 * j;
        for (int i = 0; i < 8; i++) {
          float an = (float(i) + j) * 0.785398;
          vec2 dir = vec2(cos(an) * 0.6, sin(an));
          m += texture2D(u_mask, clamp(q + dir * r, 0.0, 1.0)).r;
          m += texture2D(u_mask, clamp(q + dir * r * 0.5, 0.0, 1.0)).r;
        }
        return m / 17.0;
      }

      // Effect 0: Smoke (Namaste). Curling wisps swell out from the body,
      // swallow it, then thin out and rise. Return plays it in reverse.
      vec3 renderSmoke(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float k = isReturning < 0.5 ? p : (1.0 - p);
        float swell = smoothstep(0.0, 0.5, k);
        float thin = smoothstep(0.45, 1.0, k);
        float amount = smoothstep(0.0, 0.28, k) * (1.0 - smoothstep(0.62, 1.0, k));

        // Curl the space the noise lives in, so it forms wisps instead of blobs.
        vec2 n = uv * vec2(5.0, 3.6) + vec2(0.0, u_time * 0.8 + k * 1.5);
        vec2 curl = vec2(fbm(n + vec2(0.0, u_time * 0.3)), fbm(n + vec2(5.2, 1.3) - u_time * 0.25)) - 0.47;
        float puff = fbm(n * 1.3 + curl * 3.2);
        float wisp = 1.0 - abs(2.0 * fbm(n * 2.1 + curl * 4.5) - 1.0);
        wisp = wisp * wisp * wisp;

        // Body shape, pushed around by the curl and drifting upward.
        vec2 q = uv + curl * (0.08 + 0.22 * swell) + vec2(0.0, 0.16 * thin);
        float cloud = smoothstep(0.0, 0.75, softMask(q, 0.05 + 0.13 * swell));

        float texture = smoothstep(0.18, 0.82, puff) * 0.95 + wisp * 0.4;
        // Holes open up as the smoke thins.
        float density = cloud * smoothstep(thin * 0.75, thin * 0.75 + 0.75, texture + 0.2 * (1.0 - thin));
        float core = cloud * smoothstep(0.22, 0.42, k) * (1.0 - smoothstep(0.48, 0.66, k));
        density = clamp((density * 1.35 + core * 0.8) * amount, 0.0, 0.97);

        vec3 light = clamp(u_smokeColor * 1.6 + 0.22, 0.0, 1.0);
        vec3 smoke = mix(u_smokeColor, light, clamp(wisp * 0.5 + (puff - 0.45), 0.0, 1.0));

        float person = 1.0 - smoothstep(0.24, 0.50, k);
        return mix(mix(bg, vid, person), smoke, density);
      }

      // Effect 1: Disintegration (Snap). The body breaks into flakes from the
      // feet upward; they drift sideways, turn to ash and fade. Return is the
      // same motion in reverse.
      float releaseAt(vec2 q) {
        return 0.03 + 0.46 * clamp(1.0 - q.y, 0.0, 1.0) + 0.16 * noise(q * 6.0);
      }

      vec2 flakeShift(float age, float speed) {
        return vec2(-speed * (0.25 * age + 0.9 * age * age),
                    0.07 * sin(age * 9.0 + speed * 5.0) * age - 0.10 * (speed - 0.9) * age);
      }

      vec3 renderDust(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float k = isReturning < 0.5 ? p : (1.0 - p);
        float body = smoothstep(0.15, 0.55, sampleDilatedMask(uv, 0.008));
        float solid = step(k, releaseAt(uv));
        vec3 scene = mix(bg, vid, mix(1.0 - smoothstep(0.0, 0.12, k), solid, body));
        vec2 grid = vec2(170.0, 96.0);
        float haze = 0.0;

        for (int layer = 0; layer < 4; layer++) {
          float fl = float(layer);
          float speed = 0.45 + 0.3 * fl;
          // Find where a flake now at this pixel started from.
          float age = 0.0;
          for (int i = 0; i < 4; i++) {
            age = max(0.0, k - releaseAt(uv - flakeShift(age, speed)));
          }
          vec2 src = uv - flakeShift(age, speed);
          vec2 baseCell = floor(src * grid);
          haze += texture2D(u_mask, clamp(src, 0.0, 1.0)).r * smoothstep(0.02, 0.12, age)
                  * (1.0 - smoothstep(0.18, 0.40, age))
                  * fbm(src * 14.0 + fl * 7.0) * step(0.0, src.x) * step(src.x, 1.0);

          for (int x = -1; x <= 1; x++) {
            for (int y = -1; y <= 1; y++) {
              vec2 cell = baseCell + vec2(float(x), float(y));
              float h = hash21(cell + fl * 31.0);
              vec2 home = (cell + vec2(h, fract(h * 7.3))) / grid;
              if (home.x < 0.0 || home.x > 1.0 || home.y < 0.0 || home.y > 1.0) continue;
              float a = k - releaseAt(home);
              if (a <= 0.0 || a >= 0.40 || texture2D(u_mask, home).r < 0.5) continue;
              vec2 jitter = vec2(fract(h * 13.1), fract(h * 29.7)) - 0.5;
              vec2 pos = home + flakeShift(a, speed) + jitter * a * 0.12;
              vec2 d = (uv - pos) * grid;
              d = vec2(d.x * 0.8 + d.y * 0.3, d.y);
              float size = (0.55 + 0.55 * h) * (1.0 - 1.4 * a);
              float alpha = (1.0 - smoothstep(size * 0.6, size, length(d)))
                            * (1.0 - smoothstep(0.22, 0.40, a));
              if (alpha <= 0.0) continue;
              vec3 ash = mix(vec3(0.16, 0.09, 0.06), vec3(0.48, 0.30, 0.18), fract(h * 3.7));
              vec3 flake = mix(texture2D(u_video, home).rgb, ash, smoothstep(0.0, 0.14, a));
              scene = mix(scene, flake, alpha);
            }
          }
        }

        float fade = 1.0 - smoothstep(0.88, 1.0, k);
        return mix(scene, vec3(0.30, 0.19, 0.13), clamp(haze * 0.55, 0.0, 0.6) * fade);
      }

      // Effect 2: Glitch teleport (Peace). Blue data bars and colour fringes,
      // the body tears into slices, turns into a column of blue energy with
      // thin rings, then fades. Block changes are slow and small to avoid
      // flashing. Return plays it in reverse.
      vec3 renderGlitch(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float k = isReturning < 0.5 ? p : (1.0 - p);
        float tick = floor(u_time * 8.0);
        float power = smoothstep(0.02, 0.25, k) * (1.0 - smoothstep(0.72, 0.98, k));
        float breakUp = smoothstep(0.32, 0.60, k);
        vec3 blue = vec3(0.08, 0.34, 1.0);
        vec3 hot = vec3(0.70, 0.90, 1.0);

        // Horizontal slices slide sideways.
        float row = floor(uv.y * 34.0);
        float rowRand = hash21(vec2(row, tick));
        float tear = (hash21(vec2(row + 7.0, tick)) - 0.5) * step(0.55, rowRand)
                     * (0.04 + 0.16 * breakUp) * power;
        vec2 tuv = vec2(uv.x - tear, uv.y);
        vec2 cl = clamp(tuv, 0.0, 1.0);

        // Red and blue fringes around the torn body.
        vec2 split = vec2(0.014 * power, 0.0);
        float mr = smoothstep(0.3, 0.7, texture2D(u_mask, clamp(cl - split, 0.0, 1.0)).r);
        float mg = smoothstep(0.3, 0.7, texture2D(u_mask, cl).r);
        float mb = smoothstep(0.3, 0.7, texture2D(u_mask, clamp(cl + split, 0.0, 1.0)).r);
        vec3 torn = vec3(texture2D(u_video, clamp(cl - split, 0.0, 1.0)).r,
                         texture2D(u_video, cl).g,
                         texture2D(u_video, clamp(cl + split, 0.0, 1.0)).b);

        // The body disappears a slice piece at a time.
        float piece = hash21(vec2(floor(tuv.x * 14.0), floor(uv.y * 48.0)));
        float keep = step(smoothstep(0.34, 0.66, k), 0.02 + 0.96 * piece) * (1.0 - step(0.66, k));
        vec3 cover = vec3(mr, mg, mb) * keep;

        // The room changes to the captured background gradually.
        vec3 room = mix(vid, bg, smoothstep(0.0, 0.10, k));
        float near = smoothstep(0.0, 0.5, softMask(uv, 0.16));
        room = mix(room, vec3(0.01, 0.03, 0.13), near * power * 0.6);
        vec3 tint = mix(torn, torn * vec3(0.55, 0.8, 1.5), power * 0.7);
        vec3 col = mix(room, tint, cover);

        float rim = clamp(softMask(uv, 0.03) * 2.0, 0.0, 1.0) * (1.0 - mg);
        col += blue * rim * power * keep;

        // Column of blue energy where the body was.
        vec2 n = uv * vec2(7.0, 4.0) + vec2(0.0, u_time * 1.2);
        float warp = fbm(n) - 0.47;
        float column = smoothstep(0.02, 0.55, softMask(uv + vec2(warp * 0.22, 0.04), 0.07));
        float smoke = column * smoothstep(0.30, 0.75, fbm(n * 1.7 + warp * 4.0))
                      * smoothstep(0.34, 0.55, k) * (1.0 - smoothstep(0.66, 0.95, k));
        col = mix(col, mix(blue, hot, clamp(warp * 2.5 + 0.2, 0.0, 1.0)), clamp(smoke * 1.4, 0.0, 0.9));

        // Data bars: long thin streaks and small blocks around the body.
        float spread = smoothstep(0.0, 0.45, softMask(vec2(uv.x + (rowRand - 0.5) * 0.3, uv.y), 0.14));
        vec2 barId = vec2(floor(uv.x * 9.0 + hash21(vec2(row, 3.0)) * 9.0), floor(uv.y * 70.0));
        float bar = step(0.86, hash21(barId + tick * 1.7)) * step(0.3, fract(uv.y * 70.0));
        vec2 blockId = floor(uv * vec2(40.0, 30.0));
        float block = step(0.93, hash21(blockId + tick * 0.9));
        float data = clamp((bar + block * 0.7) * spread * power, 0.0, 1.0);
        col = mix(col, mix(blue, hot, step(0.75, hash21(barId + 5.0))), data * 0.85);

        // Thin rings rising around the column.
        float rings = 0.0;
        for (int i = 0; i < 4; i++) {
          float fi = float(i);
          float y = fract(0.22 + fi * 0.25 - u_time * 0.12);
          vec2 d = (uv - vec2(u_center.x, y)) * vec2(u_aspect, 1.0);
          float e = length(d / vec2(0.34 + 0.05 * fi, 0.028)) - 1.0;
          rings += exp(-e * e / 0.012);
        }
        rings *= smoothstep(0.45, 0.58, k) * (1.0 - smoothstep(0.72, 0.90, k));
        col = mix(col, hot, clamp(rings, 0.0, 0.85));

        // Fine scanlines while the effect is active.
        col *= 1.0 - 0.10 * power * step(0.5, fract(uv.y * 120.0)) * near;
        return clamp(col, 0.0, 1.0);
      }

      // Effect 3: Lightning (Fist) - ONE soft flash per transition (no rapid strobing)
      vec3 renderLightning(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float rawMask = texture2D(u_mask, uv).r;
        float dilated = sampleDilatedMask(uv, 0.035);
        float bodyMask = smoothstep(0.25, 0.75, rawMask);
        float edgeGlow = clamp(dilated - bodyMask, 0.0, 1.0);

        // Single smooth Gaussian pulse (never rapid-flashing)
        float peakP = isReturning < 0.5 ? 0.35 : 0.45;
        float softFlash = exp(-pow((p - peakP) / 0.14, 2.0));

        float personAlpha = isReturning < 0.5
          ? (1.0 - smoothstep(0.25, 0.52, p))
          : smoothstep(0.40, 0.68, p);
        vec3 baseScene = mix(bg, vid, personAlpha);

        // Vertical strike column for return, body silhouette aura for exit
        float boltX = abs(uv.x - u_center.x + (fbm(vec2(uv.y * 8.0, 1.5)) - 0.5) * 0.06);
        float bolt = isReturning > 0.5
          ? exp(-boltX * 36.0) * smoothstep(0.0, 0.45, p) * (1.0 - smoothstep(0.55, 0.92, p))
          : 0.0;

        vec3 electricBlue = vec3(0.55, 0.80, 1.0);
        vec3 softWhite = vec3(0.88, 0.94, 1.0);

        // Gentle illumination capped well below harsh strobe levels
        vec3 lit = mix(baseScene, softWhite, softFlash * (0.28 + 0.32 * bodyMask));
        lit = mix(lit, electricBlue, clamp((edgeGlow * 0.9 + bolt * 0.85) * softFlash, 0.0, 0.85));
        return lit;
      }

      // Effect 4: Ghost (Wave). The body turns into a pale glowing spirit,
      // white ribbons spiral around it, then everything thins away. Steady
      // glow, no flashing. Return plays it in reverse.
      vec3 renderGhost(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float k = isReturning < 0.5 ? p : (1.0 - p);
        float t = u_time;
        float power = smoothstep(0.02, 0.28, k) * (1.0 - smoothstep(0.70, 0.98, k));
        float twist = smoothstep(0.18, 0.55, k);
        vec3 pale = vec3(0.82, 0.84, 0.92);
        vec3 white = vec3(1.0);

        float warp = fbm(uv * vec2(5.0, 3.5) + vec2(0.0, t * 0.9)) - 0.47;
        float warp2 = fbm(uv * vec2(9.0, 7.0) - vec2(t * 0.5, -t * 1.1)) - 0.47;
        vec2 wuv = uv + vec2(warp, warp2) * 0.10;
        float mask = smoothstep(0.3, 0.7, texture2D(u_mask, uv).r);
        float near = smoothstep(0.0, 0.45, softMask(wuv + vec2(0.0, 0.03), 0.13));

        // The room changes to the captured background gradually.
        vec3 col = mix(vid, bg, smoothstep(0.0, 0.10, k));
        // Darken around the spirit so white still reads in a bright room.
        col = mix(col, vec3(0.05, 0.05, 0.08), near * power * 0.55);

        // The body loses colour, brightens, then dissolves into the ribbons.
        float luma = dot(vid, vec3(0.299, 0.587, 0.114));
        vec3 spirit = mix(vec3(luma), pale, smoothstep(0.20, 0.48, k) * 0.7);
        vec3 body = mix(vid, spirit, smoothstep(0.05, 0.30, k));
        float solid = 1.0 - smoothstep(0.30, 0.60, k + warp * 0.35);
        col = mix(col, body, mask * solid);

        // Glowing outline.
        float edge = softMask(uv, 0.022);
        float rim = clamp(edge * 2.2, 0.0, 1.0) * (1.0 - smoothstep(0.55, 1.0, edge));
        float glow = rim * power * (1.0 - smoothstep(0.45, 0.68, k)) * 0.95;

        // Ribbons winding around the body.
        float ribbons = 0.0;
        for (int i = 0; i < 6; i++) {
          float fi = float(i);
          float phase = uv.y * (7.0 + fi * 1.3) + t * (2.2 + 0.25 * fi) + fi * 2.1;
          float amp = (0.07 + 0.028 * fi) * (0.5 + 0.8 * twist);
          float x = u_center.x + sin(phase) * amp + warp * 0.16 + warp2 * 0.05;
          float dx = (uv.x - x) * u_aspect;
          float w = 0.010 + 0.028 * noise(vec2(uv.y * 6.0 + fi * 9.0, t));
          float thin = exp(-dx * dx / (w * w));
          float soft = exp(-dx * dx / (w * w * 16.0));
          float breaks = smoothstep(0.32, 0.68, noise(vec2(uv.y * 5.0 - t * 1.3, fi * 4.7)));
          ribbons += (thin * 0.6 + soft * 0.3) * breaks;
        }
        float column = smoothstep(0.02, 0.4, softMask(vec2(mix(uv.x, u_center.x, 0.25) + warp * 0.2, uv.y), 0.14));
        ribbons *= column * twist * power;

        float mist = smoothstep(0.02, 0.55, softMask(wuv + vec2(warp * 0.12, 0.05), 0.09))
                     * smoothstep(0.34, 0.72, fbm(wuv * vec2(8.0, 6.0) + vec2(warp * 3.0, t * 1.4)))
                     * power;
        col = mix(col, pale, clamp(mist * (0.45 + 0.45 * twist), 0.0, 0.8));
        col = 1.0 - (1.0 - col) * (1.0 - clamp(pale * glow + white * ribbons, 0.0, 1.0));

        // A few slow drifting sparks.
        vec2 g = (uv + vec2(warp * 0.05, t * 0.07)) * vec2(60.0, 40.0);
        float h = hash21(floor(g));
        float spark = step(0.965, h) * (1.0 - smoothstep(0.08, 0.28, length(fract(g) - 0.5)));
        col = mix(col, white, spark * near * power);
        return clamp(col, 0.0, 1.0);
      }

      // Effect 5: Portal (OK sign). A blue ring of energy opens behind the body,
      // the body fades into mist, then the ring swirls shut. Steady glow, no
      // flashing. Return plays it in reverse.
      vec3 renderPortal(vec2 uv, vec3 vid, vec3 bg, float p, float isReturning) {
        float k = isReturning < 0.5 ? p : (1.0 - p);
        float open = smoothstep(0.02, 0.30, k);
        float power = smoothstep(0.02, 0.22, k) * (1.0 - smoothstep(0.68, 0.97, k));
        float t = u_time;

        vec2 center = vec2(u_center.x, clamp(u_center.y - 0.08, 0.32, 0.6));
        vec2 d = (uv - center) * vec2(u_aspect, 1.0) / (vec2(0.37, 0.45) * mix(0.35, 1.0, open));
        float r = length(d);
        float an = atan(d.y, d.x);

        // Sampling on a turning circle avoids a seam where the angle wraps.
        float turn = an + r * 2.6 - t * 2.4;
        vec2 swirl = vec2(cos(turn), sin(turn));
        float n1 = fbm(swirl * 2.2 + vec2(r * 3.0 - t * 0.7, r * 1.7));
        float n2 = fbm(swirl * 4.5 + d * 2.0 + vec2(t * 0.9, -t * 0.6));
        float thread = pow(1.0 - abs(2.0 * n2 - 1.0), 7.0);

        float off = r - 1.0 + (n1 - 0.47) * 0.45;
        float ring = exp(-off * off / 0.012);
        float halo = exp(-off * off / 0.14);
        float inside = 1.0 - smoothstep(0.75, 1.05, r);
        float arms = smoothstep(0.45, 0.75, fbm(swirl * 3.0 + vec2(r * 5.0 - t, 2.0)));

        vec3 deep = vec3(0.01, 0.03, 0.14);
        vec3 blue = vec3(0.08, 0.32, 1.0);
        vec3 hot = vec3(0.72, 0.92, 1.0);

        // Darken first so the glow still reads against a bright room.
        vec3 back = mix(bg, deep, clamp((inside * 0.9 + halo * 0.55) * power, 0.0, 1.0));
        back = mix(back, blue * 0.55, clamp(arms * inside * r * power, 0.0, 1.0));
        vec3 glow = blue * (halo * (0.35 + n1) + ring * 0.9 + thread * halo * 1.3)
                  + hot * (ring * thread * 1.6 + ring * smoothstep(0.55, 0.8, n1) * 0.7);
        back = 1.0 - (1.0 - back) * (1.0 - clamp(glow * power, 0.0, 1.0));

        float mask = smoothstep(0.3, 0.7, softMask(uv, 0.008));
        float person = 1.0 - smoothstep(0.38, 0.60, k);
        // The room around the body changes to the captured background gradually.
        vec3 scene = mix(vid, back, smoothstep(0.0, 0.10, k));
        vec3 body = mix(vid, blue, 0.45 * smoothstep(0.15, 0.45, k));
        scene = mix(mix(scene, back, mask), body, mask * person);

        // Blue rim light and rising mist that swallows the body.
        float rim = clamp(softMask(uv, 0.035) * 2.0, 0.0, 1.0) * (1.0 - mask);
        scene += blue * rim * power * person * 0.8;
        float puff = fbm(uv * vec2(7.0, 5.0) + vec2(sin(t) * 0.4, t * 0.9));
        float cover = softMask(uv + vec2(puff - 0.47, puff - 0.3) * 0.18, 0.09);
        float mist = smoothstep(0.02, 0.5, cover) * smoothstep(0.35, 0.75, puff)
                   * smoothstep(0.20, 0.45, k) * (1.0 - smoothstep(0.55, 0.90, k));
        return clamp(mix(scene, mix(blue, hot, puff * puff), clamp(mist * 1.2, 0.0, 0.85)), 0.0, 1.0);
      }

      void main() {
        vec4 col;

        if (u_phase > 1.5 && u_phase < 2.5) {
          // Vanished: strictly captured background only
          col = texture2D(u_bg, v_tex);
        } else if (u_phase < 0.5) {
          // Visible
          col = texture2D(u_video, v_tex);
        } else {
          // Exiting (1.0) or Returning (3.0)
          vec3 vid = texture2D(u_video, v_tex).rgb;
          vec3 bg = texture2D(u_bg, v_tex).rgb;
          float p = clamp(u_progress, 0.0, 1.0);
          float isReturning = step(2.5, u_phase);
          vec3 outRgb;

          if (u_effect < 0.5) {
            outRgb = renderSmoke(v_tex, vid, bg, p, isReturning);
          } else if (u_effect < 1.5) {
            outRgb = renderDust(v_tex, vid, bg, p, isReturning);
          } else if (u_effect < 2.5) {
            outRgb = renderGlitch(v_tex, vid, bg, p, isReturning);
          } else if (u_effect < 3.5) {
            outRgb = renderLightning(v_tex, vid, bg, p, isReturning);
          } else if (u_effect < 4.5) {
            outRgb = renderGhost(v_tex, vid, bg, p, isReturning);
          } else {
            outRgb = renderPortal(v_tex, vid, bg, p, isReturning);
          }

          col = vec4(outRgb, 1.0);
        }

        gl_FragColor = col;
      }
    `;

    function compileShader(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(`Shader compile failed: ${info}`);
      }
      return sh;
    }

    const vs = compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
    }

    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, 'a_pos');
    const aTex = gl.getAttribLocation(prog, 'a_tex');
    const uVideo = gl.getUniformLocation(prog, 'u_video');
    const uBg = gl.getUniformLocation(prog, 'u_bg');
    const uMask = gl.getUniformLocation(prog, 'u_mask');
    const uPhase = gl.getUniformLocation(prog, 'u_phase');
    const uProgress = gl.getUniformLocation(prog, 'u_progress');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uEffect = gl.getUniformLocation(prog, 'u_effect');
    const uCenter = gl.getUniformLocation(prog, 'u_center');
    const uAspect = gl.getUniformLocation(prog, 'u_aspect');
    const uSmokeColor = gl.getUniformLocation(prog, 'u_smokeColor');

    function createTex(unit) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 255])
      );
      return t;
    }

    const videoTex = createTex(0);
    const bgTex = createTex(1);
    const maskTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.LUMINANCE,
      1,
      1,
      0,
      gl.LUMINANCE,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0])
    );

    gl.useProgram(prog);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aTex);
    gl.vertexAttribPointer(aTex, 2, gl.FLOAT, false, 16, 8);
    gl.uniform1i(uVideo, 0);
    gl.uniform1i(uBg, 1);
    gl.uniform1i(uMask, 2);

    let maskByteBuf = null;
    let centerX = 0.5;
    let centerY = 0.5;

    return {
      uploadBackground(sourceCanvas) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, bgTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          sourceCanvas
        );
      },
      uploadMask(floatData, maskW, maskH) {
        const len = maskW * maskH;
        if (!maskByteBuf || maskByteBuf.length !== len) {
          maskByteBuf = new Uint8Array(len);
        }
        let sumX = 0;
        let sumY = 0;
        let weightSum = 0;
        for (let i = 0; i < len; i += 1) {
          const v = floatData[i];
          maskByteBuf[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
          if ((i & 7) === 0 && v > 0.4) {
            const x = i % maskW;
            const y = (i / maskW) | 0;
            sumX += x * v;
            sumY += y * v;
            weightSum += v;
          }
        }
        if (weightSum > 0.01) {
          centerX = sumX / (weightSum * maskW);
          centerY = sumY / (weightSum * maskH);
        }

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.LUMINANCE,
          maskW,
          maskH,
          0,
          gl.LUMINANCE,
          gl.UNSIGNED_BYTE,
          maskByteBuf
        );
      },
      render({
        video,
        uploadVideo,
        phaseInt,
        progress,
        timeSec,
        effectId = 0,
        smokeColorRgb = [0.078, 0.078, 0.102],
      }) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
        }
        gl.viewport(0, 0, canvas.width, canvas.height);
        if (uploadVideo) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, videoTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        }
        gl.uniform1f(uPhase, phaseInt);
        gl.uniform1f(uProgress, progress);
        gl.uniform1f(uTime, timeSec);
        gl.uniform1f(uEffect, effectId);
        gl.uniform2f(uCenter, centerX, centerY);
        gl.uniform1f(uAspect, canvas.width / canvas.height);
        gl.uniform3f(uSmokeColor, smokeColorRgb[0], smokeColorRgb[1], smokeColorRgb[2]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      destroy() {
        gl.deleteTexture(videoTex);
        gl.deleteTexture(bgTex);
        gl.deleteTexture(maskTex);
        gl.deleteBuffer(buf);
        gl.deleteProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      },
    };
  }

  const api = {
    EFFECT_IDS,
    createWebGLRenderer,
  };

  if (typeof window !== 'undefined') {
    window.FlexitEffects = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
