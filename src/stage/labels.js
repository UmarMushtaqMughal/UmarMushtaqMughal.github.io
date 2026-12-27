import {
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { commit, putTurned } from './kit.js';

const CELL = { width: 192, height: 96 };

function paintWords(words, columns, rows) {
  const canvas = document.createElement('canvas');
  canvas.width = columns * CELL.width;
  canvas.height = rows * CELL.height;
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#fff';
  pen.font = '880 72px Anybody';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  words.forEach((word, i) => {
    const x = (i % columns) + 0.5;
    const y = Math.floor(i / columns) + 0.54;
    pen.fillText(word, x * CELL.width, y * CELL.height, CELL.width - 12);
  });
  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

/** Flat words printed on things. They share one small canvas, so any number of labels is a single draw call. */
export class Labels {
  constructor(kit, words, count, { color = kit.colors.ink, parent = kit.group } = {}) {
    const columns = Math.min(words.length, 4);
    const rows = Math.ceil(words.length / columns);
    const geometry = new PlaneGeometry(2, 1);
    this.words = new InstancedBufferAttribute(new Float32Array(count), 1);
    this.words.setUsage(DynamicDrawUsage);
    geometry.setAttribute('word', this.words);
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: paintWords(words, columns, rows) },
        uGrid: { value: [columns, rows] },
        uColor: { value: new Color(color) },
      },
      vertexShader: /* glsl */ `
        attribute float word;
        varying vec2 vUv;
        varying vec3 vInk;
        uniform vec2 uGrid;
        uniform vec3 uColor;
        void main() {
          vInk = uColor;
          #ifdef USE_INSTANCING_COLOR
            vInk = instanceColor.rgb;
          #endif
          vec2 cell = vec2(mod(word, uGrid.x), floor(word / uGrid.x + 0.001));
          vUv = vec2((cell.x + uv.x) / uGrid.x, 1.0 - (cell.y + 1.0 - uv.y) / uGrid.y);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vInk;
        uniform sampler2D uMap;
        void main() {
          float ink = texture2D(uMap, vUv).r;
          if (ink < 0.02) discard;
          gl_FragColor = vec4(vInk, ink);
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new InstancedMesh(geometry, material, count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    parent.add(this.mesh);
  }

  /** `size` is the height of the label's cell; capital letters fill a little over half of it. */
  set(index, word, x, y, z, size, turnX = 0, turnY = 0, turnZ = 0) {
    this.words.array[index] = word;
    putTurned(this.mesh, index, x, y, z, turnX, turnY, turnZ, Math.max(size, 1e-4));
  }

  commit() {
    this.words.needsUpdate = true;
    commit(this.mesh);
  }
}
