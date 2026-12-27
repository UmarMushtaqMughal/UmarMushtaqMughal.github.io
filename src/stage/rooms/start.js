import { CircleGeometry, Group, Mesh, ShaderMaterial, Vector2, Vector3 } from 'three';
import { clamp, damp, DEG, easeIn, hop, lerp, ramp, random, smooth } from '../../lib/math.js';
import { Bits } from '../bust/bits.js';
import { Bust } from '../bust/bust.js';
import { DITHER } from '../paint.js';

const WAFER = { radius: 5.35, pitch: 0.96, y: 5.4, z: -2.3 };
const BUST = { y: 0.55, z: 1.1 };
/** Where the eyes are, and how far they and the head may turn, in degrees. */
const EYES = new Vector3(0, BUST.y + 4.95, BUST.z + 1.2);
const HEAD = { yaw: 26, pitch: 12 };
const GAZE = { yaw: 15, pitch: 8 };
/** How far the portrait has already crumbled at its lower edge while nothing moves. */
const REST = 0.15;
/** Seconds from the first bit to the finished portrait. */
const ARRIVAL = 2.6;

/**
 * A processed silicon wafer. The colours come from the same effect as on a real one: each block of a die
 * is a grating, and the wavelength it sends to the eye depends on the angles to the light and the viewer.
 */
function waferMaterial(bust, uniforms, lightRoom) {
  return new ShaderMaterial({
    uniforms: {
      uKey: bust.uniforms.uKey,
      uKeyColor: bust.uniforms.uKeyColor,
      uShadow: bust.uniforms.uShadow,
      uShadowMatrix: bust.uniforms.uShadowMatrix,
      uLight: uniforms.uLight,
      uDeep: uniforms.uDeep,
      uRadius: { value: WAFER.radius },
      uPitch: { value: WAFER.pitch },
      uOpen: { value: 0 },
      uTurn: { value: new Vector2(1, 0) },
      uEdge: { value: lightRoom },
    },
    vertexShader: /* glsl */ `
      varying vec2 vDisc;
      varying vec3 vWorld;
      void main() {
        vDisc = position.xy;
        vec4 p = modelMatrix * vec4(position, 1.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vDisc;
      varying vec3 vWorld;
      uniform highp sampler2DShadow uShadow;
      uniform mat4 uShadowMatrix;
      uniform vec3 uKey;
      uniform vec3 uKeyColor;
      uniform vec3 uLight;
      uniform vec3 uDeep;
      uniform vec3 uEdge;
      uniform vec2 uTurn;
      uniform float uRadius;
      uniform float uPitch;
      uniform float uOpen;
      ${DITHER}

      vec3 bump(vec3 x, vec3 offset) { return clamp(1.0 - x * x - offset, 0.0, 1.0); }

      // Visible spectrum from a wavelength in nanometres (fit by Alan Zucconi).
      vec3 spectrum(float wavelength) {
        float x = clamp((wavelength - 400.0) / 300.0, 0.0, 1.0);
        vec3 a = bump(vec3(3.54585104, 2.93225262, 2.41593945) * (x - vec3(0.69549072, 0.49228336, 0.2769988)),
                      vec3(0.02312639, 0.15225084, 0.52607955));
        vec3 b = bump(vec3(3.9030714, 3.21182957, 3.96587128) * (x - vec3(0.11748627, 0.86755042, 0.6607786)),
                      vec3(0.8489713, 0.88445281, 0.73949448));
        return a + b;
      }

      vec3 grating(float path) {
        vec3 color = vec3(0.0);
        for (float order = 1.0; order < 4.0; order += 1.0) color += spectrum(path / order) / (0.6 + 0.4 * order);
        return color;
      }

      float line(float distance, float width) {
        float soft = fwidth(distance);
        return 1.0 - smoothstep(width, width + soft * 1.5, abs(distance));
      }

      void main() {
        vec2 grid = vDisc / uPitch + 0.5;
        vec2 id = floor(grid);
        vec2 q = fract(grid);
        float ring = max(abs(id.x), abs(id.y));
        bool whole = length((abs(id) + 0.5) * uPitch) < uRadius * 0.975;

        // The die in the middle opens first, then the rings around it.
        float shrink = clamp(uOpen - ring, 0.0, 1.0);
        if (whole && shrink > 0.0 && max(abs(q.x - 0.5), abs(q.y - 0.5)) > 0.5 * (1.0 - shrink)) discard;

        // One floorplan, repeated on every die: two cores, cache arrays, accelerator, crypto, pads.
        float pitch = 1520.0;
        float shine = 0.35;
        float ink = 0.0;
        if (whole) {
          vec2 p = (q - 0.07) / 0.86;
          vec2 edge = min(p, 1.0 - p);
          if (min(edge.x, edge.y) < 0.0) {
            shine = 0.12;
          } else {
            shine = 1.0;
            if (p.y > 0.6) {
              pitch *= p.x < 0.5 ? 1.0 : 1.08;
              ink = max(line(p.x - 0.5, 0.012), line(p.y - 0.6, 0.012));
              vec2 unit = fract(vec2(p.x * 2.0, (p.y - 0.6) / 0.4));
              ink = max(ink, 0.6 * max(line(unit.x - 0.62, 0.012), line(unit.y - 0.45, 0.02) * step(unit.x, 0.62)));
            } else if (p.y > 0.32) {
              float column = floor(p.x * 6.0);
              pitch *= 0.84 + 0.03 * mod(column, 2.0);
              ink = max(line(fract(p.x * 6.0) - 0.5, 0.0), line(p.y - 0.32, 0.012));
              ink = max(ink, 0.7 * line(fract(p.x * 6.0 + 0.5) - 0.5, 0.03));
            } else if (p.x < 0.44) {
              pitch *= 1.24;
              vec2 cell = fract(vec2(p.x / 0.44, p.y / 0.32) * 4.0);
              ink = max(line(p.x - 0.44, 0.012), 0.55 * line(cell.y - 0.5, 0.05));
            } else {
              pitch *= p.x < 0.76 ? 0.94 : 1.42;
              ink = line(p.x - 0.76, 0.012);
              shine = p.x < 0.76 ? 1.0 : 0.7;
            }
            float border = 1.0 - smoothstep(0.012, 0.03, min(edge.x, edge.y));
            ink = max(ink, border * 0.8);
          }
        }

        vec3 view = normalize(cameraPosition - vWorld);
        // A lamp of its own, on the side of the key light, close enough for the colours to run across the disc.
        vec3 lamp = normalize(vec3(uKey.x * 15.0, 11.0, 13.0) - vWorld);
        vec3 half2 = view + lamp;
        vec3 along = vec3(uTurn.x, uTurn.y, 0.0);
        vec3 across = vec3(-uTurn.y, uTurn.x, 0.0);
        vec3 rainbow = grating(abs(dot(half2, along)) * pitch * 1.35) + grating(abs(dot(half2, across)) * pitch);

        float facing = clamp(view.z, 0.0, 1.0);
        vec3 silicon = mix(vec3(0.045, 0.05, 0.068), uDeep * 0.5, 0.35 + 0.4 * pow(1.0 - facing, 2.0));
        vec3 color = silicon + rainbow * rainbow * shine * 0.21 + rainbow * shine * 0.1;
        color = mix(color, silicon * 1.6 + 0.02, ink * 0.75);
        color += uLight * 0.1 * smoothstep(0.0, 1.0, vDisc.y / uRadius * 0.5 + 0.5);

        // Bright bevel around the rim.
        float rim = uRadius - length(vDisc);
        color = mix(color, vec3(0.55, 0.62, 0.62), (1.0 - smoothstep(0.03, 0.06, rim)));

        // Lit from the side of the key light, with the soft shadow of the portrait on it.
        vec3 p = (uShadowMatrix * vec4(vWorld, 1.0)).xyz;
        float shade = 0.0;
        if (min(p.x, p.y) > 0.04 && max(p.x, p.y) < 0.96 && p.z < 1.0) {
          float angle = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec2 a = vec2(cos(angle), sin(angle)) * 0.038;
          vec2 b = vec2(a.y, -a.x) * 0.55;
          float z = p.z - 0.004;
          shade = 1.0 - 0.25 * (textureLod(uShadow, vec3(p.xy + a, z), 0.0) + textureLod(uShadow, vec3(p.xy - a, z), 0.0)
                              + textureLod(uShadow, vec3(p.xy + b, z), 0.0) + textureLod(uShadow, vec3(p.xy - b, z), 0.0));
        }
        vec2 upright = vec2(vDisc.x * uTurn.x - vDisc.y * uTurn.y, vDisc.x * uTurn.y + vDisc.y * uTurn.x) / uRadius;
        float side = 0.5 + 0.5 * dot(upright, normalize(uKey.xy));
        float power = clamp(max(max(uKeyColor.r, uKeyColor.g), uKeyColor.b) * 0.55, 0.0, 1.2);
        color *= (0.22 + 0.62 * side * side) * mix(0.25, 1.0, power) * (1.0 - 0.72 * shade);

        // The next room lights up the edges of the dies that are opening.
        color = mix(color, uEdge, smoothstep(0.0, 0.25, shrink) * 0.55);

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = dither(gl_FragColor.rgb);
      }
    `,
  });
}

/** Horizontal and vertical angle from the eyes to a point, in degrees. */
function towards(point, out) {
  const x = point.x - EYES.x;
  const y = point.y - EYES.y;
  const z = Math.max(0.6, point.z - EYES.z + 1.2);
  out[0] = Math.atan2(x, z) / DEG;
  out[1] = Math.atan2(y, Math.hypot(x, z)) / DEG;
  return out;
}

export const start = {
  id: 'start',
  exit: 'forward',
  size: { half: 15, height: 12.5, back: 3.5 },
  pool: [-6.5, 5.6, -3.5, 6.4],
  sun: 0.4,
  lead: 0,
  beat: 1.5,
  tail: 1.15,
  opening: { half: 2.12, before: [0.98, 0.86] },

  camera(cue, shot, view) {
    const hero = {
      focus: [0, view.mode === 'tall' ? 4.75 : 4.35, BUST.z],
      size: view.mode === 'tall' ? [6.7, 6.5] : [8.6, 8.3],
      frame: cue.frame(0),
    };
    return [
      shot(cue.start, { ...hero, yaw: -23, pitch: 1 }),
      shot(cue.out(0), { ...hero, yaw: 21, pitch: 4 }),
      shot(cue.out(0.6), { focus: [0, WAFER.y, WAFER.z], distance: 8.6 }),
      shot(cue.out(1), { focus: [0, WAFER.y, -10], distance: 6.2 }),
    ];
  },

  build(kit) {
    const small = kit.view.mode !== 'wide';
    const bust = new Bust(kit.assets, {
      shadows: small ? 768 : 1024,
      strands: small ? [2600, 1900] : [4600, 3600],
      dissolve: 1.3,
    });
    bust.group.position.set(0, BUST.y, BUST.z);
    const bits = new Bits(bust, { rest: REST, target: new Vector3(0, WAFER.y - BUST.y, WAFER.z - BUST.z - 1) });
    bust.group.add(bits.mesh);

    const disc = new Mesh(new CircleGeometry(WAFER.radius, 128), waferMaterial(bust, kit.uniforms, kit.assets.palette[1].light));
    const wafer = new Group();
    wafer.position.set(0, WAFER.y, WAFER.z);
    // Painted after the portrait, so nothing is worked out for the part he covers.
    disc.renderOrder = 1;
    wafer.add(disc);
    kit.group.add(wafer, bust.group);

    const { studio } = bust;
    studio.uSpot.value.set(0, BUST.y + 4.7, BUST.z + 0.6, 1.9);
    const next = random(12);
    const orbit = new Vector3(3, 3, 0);
    const viewer = [0, 0];
    const bitWay = [0, 0];
    const head = { yaw: 0, pitch: 0 };
    const gaze = [0, 0];
    let assembled = 1.3;
    let entrance = 0;
    let blinkAt = 3.4;
    let crumbled = 1.3;

    /** The key light travels in an arc from right to left, over his head: light from straight ahead would flatten the face. */
    const aim = (around, strength) => {
      const high = (27 + 36 * Math.max(0, 1 - (around / 50) ** 2)) * DEG;
      studio.uKey.value.set(Math.sin(around * DEG) * Math.cos(high), Math.sin(high), Math.cos(around * DEG) * Math.cos(high));
      studio.uKeyColor.value.setRGB(2.15, 1.76, 1.46).multiplyScalar(strength);
      const behind = (around + (around > 10 ? 205 : 155)) * DEG;
      studio.uRim.value.set(Math.sin(behind) * 0.92, 0.34, Math.cos(behind) * 0.92).normalize();
    };
    studio.uRimColor.value.setRGB(0.17, 0.4, 0.42);
    studio.uSky.value.setRGB(0.036, 0.052, 0.057);
    studio.uGround.value.setRGB(0.024, 0.021, 0.02);

    return {
      update({ tail, clock, dt, pointer, through, camera, pixel }) {
        // On arrival the portrait builds itself out of bits; scrolling takes it apart again.
        entrance = Math.min(1, entrance + dt / ARRIVAL);
        assembled = 1.3 + (REST - 1.3) * smooth(0, 0.66, entrance);
        const leaving = REST + (1.55 - REST) * easeIn(ramp(0, 0.62, tail), 1.25);
        crumbled = Math.max(assembled, leaving);
        bust.pose.uDissolve.value = crumbled;
        bust.uniforms.uPixel.value = pixel;
        bits.update(clock);
        bust.group.visible = crumbled < 1.54;

        // The light comes on from behind, swings round, and keeps travelling as the page scrolls.
        const on = smooth(0.1, 1, entrance);
        aim(lerp(150, 56, on) - 92 * smooth(0.12, 1, through) + Math.sin(clock * 0.23) * 4, 0.25 + 0.75 * on);

        // He follows the red bit while it passes in front of him, and otherwise looks at the visitor.
        towards(camera.position, viewer);
        towards(orbit, bitWay);
        const follow = 0.85 * smooth(2.2, 3.4, orbit.z) * (1 - ramp(0, 0.2, tail));
        const yaw = lerp(viewer[0] + pointer.x * 15, bitWay[0], follow);
        const pitch = lerp(viewer[1] - pointer.y * 11, bitWay[1] * 0.7, follow);
        head.yaw = damp(head.yaw, clamp(yaw * 0.62, -HEAD.yaw, HEAD.yaw), 2.4, dt);
        head.pitch = damp(head.pitch, clamp(pitch * 0.5, -HEAD.pitch, HEAD.pitch), 2.4, dt);
        gaze[0] = damp(gaze[0], clamp(yaw - head.yaw, -GAZE.yaw, GAZE.yaw), 11, dt);
        gaze[1] = damp(gaze[1], clamp(pitch - head.pitch, -GAZE.pitch, GAZE.pitch), 11, dt);

        // Blinks come every few seconds, now and then twice in a row. Before he crumbles he closes his eyes.
        const due = clock > blinkAt + 0.2 || blinkAt > clock + 7;
        if (due) blinkAt = clock + (next() < 0.18 ? 0.12 : 2.4 + next() * 3.6);
        const blink = Math.max(hop(ramp(blinkAt, blinkAt + 0.2, clock)) ** 0.8, smooth(0.01, 0.09, tail));
        bust.setPose({
          yaw: head.yaw,
          pitch: head.pitch,
          roll: -head.yaw * 0.09 + Math.sin(clock * 0.37) * 0.7,
          gaze,
          blink: 0.07 + 0.93 * blink,
          breath: 0.5 + 0.5 * Math.sin(clock * 1.25),
        });
        bust.group.rotation.y = damp(bust.group.rotation.y, (head.yaw * 0.22 + Math.sin(clock * 0.31) * 1.2) * DEG, 2, dt);

        const settle = 1 - smooth(0, 0.3, tail);
        const turn = (-0.24 + through * 0.3 + Math.sin(clock * 0.16) * 0.05 - (1 - smooth(0, 1, entrance)) * 1.6) * settle;
        disc.rotation.z = turn;
        disc.material.uniforms.uTurn.value.set(Math.cos(turn), Math.sin(turn));
        disc.material.uniforms.uOpen.value = 3.2 * ramp(0.2, 0.78, tail);
      },

      /** The shadows are drawn from the lamp's point of view, before the picture itself. */
      prepare(renderer) {
        if (crumbled < 1.5) bust.drawShadow(renderer);
      },

      /** Circles the portrait, passing between it and the wafer, and throws its red light on everything it passes. */
      bit({ clock, tail }, { position, turn }) {
        const angle = clock * 0.62 + tail * 4;
        const inwards = 1 - smooth(0, 0.7, tail) * 0.75;
        orbit.set(
          Math.sin(angle) * 3.9 * inwards,
          3.6 + Math.sin(angle * 2) * 0.35 + tail * 1.6,
          BUST.z + 0.35 + Math.cos(angle) * 2.85 * inwards - 2.2 * smooth(0.2, 0.8, tail),
        );
        position.copy(orbit);
        turn.set(clock * 0.7, clock * 0.9, 0);
        studio.uBitAt.value.copy(orbit).add(kit.group.position);
        studio.uBitColor.value.setRGB(2.6, 0.09, 0.13).multiplyScalar(smooth(0.2, 0.9, entrance));
      },
    };
  },
};
