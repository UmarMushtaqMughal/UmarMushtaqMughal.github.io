import {
  CircleGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { damp, easeIn, ramp, smooth } from '../../lib/math.js';
import { DITHER } from '../paint.js';
import { CELLS, decodeRelief, PORTRAIT, portraitMaterial, portraitUniforms, reliefGeometry } from '../portrait.js';

const WAFER = { radius: 4.9, pitch: 0.86, y: 5, z: -0.9 };
const BUST = { height: 6.7, y: 0.95, z: -0.35 };
/** How far the portrait has already crumbled at its lower edge while nothing moves. */
const REST = 0.15;

/** One square per cell of the portrait: they trickle off its lower edge, then spiral into the open die. */
function createBits(relief, width, shared) {
  const cells = [];
  for (let y = 0; y < CELLS.y; y += 1) {
    for (let x = 0; x < CELLS.x; x += 1) {
      const c = Math.round(((x + 0.5) / CELLS.x) * (relief.columns - 1));
      const r = Math.round((1 - (y + 0.5) / CELLS.y) * (relief.rows - 1));
      const i = r * relief.columns + c;
      if (relief.inside(i)) cells.push(x, y, relief.heights[i] * BUST.height);
    }
  }
  const plane = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setIndex(plane.getIndex());
  geometry.setAttribute('cell', new InstancedBufferAttribute(new Float32Array(cells), 3));
  geometry.instanceCount = cells.length / 3;

  const material = new ShaderMaterial({
    side: DoubleSide,
    uniforms: {
      ...shared,
      uSize: { value: new Vector2(width, BUST.height) },
      uTarget: { value: new Vector3(0, WAFER.y - BUST.y, WAFER.z - BUST.z - 1) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 cell;
      varying vec3 vColor;
      uniform vec2 uSize;
      uniform vec3 uTarget;
      uniform float uClock;
      ${PORTRAIT}

      mat2 spin(float angle) {
        float c = cos(angle);
        float s = sin(angle);
        return mat2(c, s, -s, c);
      }

      void main() {
        vec2 uv = (cell.xy + 0.5) / uCells;
        vec4 texel = photo(uv, 3.0);
        vColor = texel.rgb;
        float chance = hash(cell.xy + 7.0);
        float moment = release(cell.xy);
        float gone = uDissolve - moment;
        vec3 home = vec3((uv.x - 0.5) * uSize.x, uv.y * uSize.y, cell.z + 0.02);

        // Resting: squares at the lower edge fall slowly, over and over.
        float idle = 1.0 - smoothstep(${REST.toFixed(3)}, ${(REST + 0.05).toFixed(3)}, uDissolve);
        float loop = fract(uClock * (0.07 + 0.06 * chance) + chance * 7.0);
        vec3 p = home;
        p.y -= loop * loop * (0.8 + 1.6 * chance) * idle;
        p.z += loop * 0.3 * idle;
        float size = mix(1.0, (1.0 - loop) * step(0.35, chance), idle);

        // Leaving: a spiral into the wafer.
        float flight = clamp((uDissolve - max(moment, ${REST.toFixed(3)})) / 0.42, 0.0, 1.0);
        float pull = pow(flight, 1.7);
        vec2 swirl = spin(pull * (2.4 + 2.0 * chance)) * (p.xy - uTarget.xy) * (1.0 - pull);
        p = vec3(uTarget.xy + swirl, mix(p.z + flight * (1.0 - flight) * (2.0 + 5.0 * chance), uTarget.z, pull));
        size *= mix(1.0, 0.4, flight) * (1.0 - step(0.999, flight));

        size *= step(0.0, gone) * step(0.5, texel.a);
        vec2 corner = spin(flight * 5.0 * (chance - 0.5)) * position.xy;
        p.xy += corner * size * uSize / uCells;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * A processed silicon wafer. The colours come from the same effect as on a real one: each block of a die
 * is a grating, and the wavelength it sends to the eye depends on the angles to the light and the viewer.
 */
function waferMaterial(shared, uniforms, lightRoom) {
  return new ShaderMaterial({
    uniforms: {
      ...shared,
      uLight: uniforms.uLight,
      uDeep: uniforms.uDeep,
      uRadius: { value: WAFER.radius },
      uPitch: { value: WAFER.pitch },
      uOpen: { value: 0 },
      uTurn: { value: new Vector2(1, 0) },
      uLamp: { value: new Vector3(-7, 13, 11) },
      uBust: { value: new Vector3(BUST.height * 1.0839, BUST.height, WAFER.y - BUST.y) },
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
      uniform sampler2D uMap;
      uniform vec3 uLight;
      uniform vec3 uDeep;
      uniform vec3 uEdge;
      uniform vec3 uLamp;
      uniform vec3 uBust;
      uniform vec2 uTurn;
      uniform float uRadius;
      uniform float uPitch;
      uniform float uOpen;
      uniform float uDissolve;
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
        for (float order = 1.0; order < 5.0; order += 1.0) color += spectrum(path / order) / (0.6 + 0.4 * order);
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
        vec3 lamp = normalize(uLamp - vWorld);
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
        color = mix(color, uLight * 0.95, (1.0 - smoothstep(0.03, 0.06, rim)));

        // Soft shadow of the portrait in front.
        vec2 bust = vec2(vDisc.x * uTurn.x - vDisc.y * uTurn.y, vDisc.x * uTurn.y + vDisc.y * uTurn.x);
        vec2 uv = vec2(bust.x - 0.45, bust.y + uBust.z + 0.55) / uBust.xy + vec2(0.5, 0.0);
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(uv.y, 1.0) * smoothstep(-0.1, 0.2, uv.y);
        float shade = textureLod(uMap, uv, 5.2).a * inside * (1.0 - smoothstep(0.2, 0.9, uDissolve));
        color *= 1.0 - 0.62 * shade;

        // The next room lights up the edges of the dies that are opening.
        color = mix(color, uEdge, smoothstep(0.0, 0.25, shrink) * 0.55);

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = dither(gl_FragColor.rgb);
      }
    `,
  });
}

export const start = {
  id: 'start',
  exit: 'forward',
  size: { half: 15, height: 12.5, back: 1.7 },
  pool: [0, 7, -1.7, 12],
  sun: 0.6,
  lead: 0,
  tail: 1.15,
  opening: { half: 2.12, before: [0.98, 0.86] },

  camera(cue, shot, view) {
    const hero = {
      focus: [0, view.mode === 'tall' ? 5.05 : 4.75, 0],
      size: view.mode === 'tall' ? [7.6, 6.9] : [9.1, 9.3],
      frame: cue.frame(0),
    };
    return [
      shot(cue.start, { ...hero, yaw: -8, pitch: 1 }),
      shot(cue.out(0), { ...hero, yaw: 7, pitch: 3 }),
      shot(cue.out(0.6), { focus: [0, WAFER.y, -1], distance: 8.5 }),
      shot(cue.out(1), { focus: [0, WAFER.y, -8], distance: 6.2 }),
    ];
  },

  build(kit) {
    const relief = decodeRelief(kit.assets.relief);
    const width = BUST.height * relief.aspect;
    const shared = portraitUniforms(kit.assets.portrait, 1.3);

    const disc = new Mesh(
      new CircleGeometry(WAFER.radius, 128),
      waferMaterial(shared, kit.uniforms, kit.assets.palette[1].light),
    );
    kit.shadow(disc, ['back', 'floor']);
    const wafer = new Group();
    wafer.position.set(0, WAFER.y, WAFER.z);
    wafer.add(disc);

    const bust = new Group();
    bust.position.set(0, BUST.y, BUST.z);
    bust.add(new Mesh(reliefGeometry(relief, BUST.height), portraitMaterial(shared, kit.uniforms)));
    bust.add(createBits(relief, width, shared));
    kit.group.add(wafer, bust);

    const orbit = new Vector3();
    let assembled = 1.3;
    let entrance = 0;

    return {
      update({ tail, clock, dt, pointer, through }) {
        // On arrival the portrait builds itself out of bits; scrolling takes it apart again.
        entrance = Math.min(1, entrance + dt / 1.5);
        assembled = 1.3 + (REST - 1.3) * smooth(0.05, 1, entrance);
        const leaving = REST + (1.55 - REST) * easeIn(ramp(0, 0.62, tail), 1.25);
        shared.uDissolve.value = Math.max(assembled, leaving);
        shared.uClock.value = clock;

        const settle = 1 - smooth(0, 0.3, tail);
        const turn = (-0.24 + through * 0.12 + Math.sin(clock * 0.16) * 0.05 - (1 - smooth(0, 1, entrance)) * 1.6) * settle;
        disc.rotation.z = turn;
        disc.material.uniforms.uTurn.value.set(Math.cos(turn), Math.sin(turn));
        disc.material.uniforms.uOpen.value = 3.2 * ramp(0.2, 0.78, tail);

        bust.rotation.y = damp(bust.rotation.y, pointer.x * 0.2 + Math.sin(clock * 0.4) * 0.035, 5, dt);
        bust.rotation.x = damp(bust.rotation.x, pointer.y * 0.08, 5, dt);
      },

      /** Circles the portrait, passing between it and the wafer. */
      bit({ clock, tail }, { position, turn }) {
        const angle = clock * 0.62 + tail * 4;
        const radius = 3.7 * (1 - smooth(0, 0.7, tail) * 0.75);
        orbit.set(Math.sin(angle) * radius, 2.6 + Math.sin(angle * 2) * 0.35 + tail * 2.4, Math.cos(angle) * 1.9 + 0.9);
        position.copy(orbit);
        turn.set(clock * 0.7, clock * 0.9, 0);
      },
    };
  },
};
