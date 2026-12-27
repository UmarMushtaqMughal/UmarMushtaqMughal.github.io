import {
  DepthTexture,
  Euler,
  Group,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  Mesh,
  OrthographicCamera,
  Quaternion,
  Vector3,
  WebGLRenderTarget,
} from 'three';
import { clamp, DEG, hop, ramp } from '../../lib/math.js';
import { bustGeometry } from './model.js';
import {
  clothMaterial,
  eyeMaterial,
  hairMaterial,
  lensMaterial,
  metalMaterial,
  poseUniforms,
  shadowCasterMaterial,
  skinMaterial,
  studioUniforms,
} from './shading.js';
import { beardStrands, hairStrands, strandMaterial } from './strands.js';

/** Objects on this layer are only seen by the lamp that draws the shadow map. */
const CASTERS = 1;
const LAMP = { half: 4.4, distance: 9, far: 18, centre: new Vector3(0, 3.6, 0) };
const FORWARD = new Vector3(0, 0, 1);

let shared;
/** The geometry is unpacked once, however many times the bust appears in the film. */
export function bustModel(assets) {
  shared ??= bustGeometry(assets.bust);
  return shared;
}

/**
 * A head and shoulders portrait in full 3D. It stands on y = 0, looks along +z and is 6.7 units tall.
 *
 * shadows   size of the shadow map in pixels, 0 for none
 * strands   number of single hairs on the head and in the beard
 */
export class Bust {
  constructor(assets, { shadows = 0, strands = [0, 0], dissolve = -1 } = {}) {
    const model = bustModel(assets);
    this.model = model;
    this.studio = studioUniforms();
    this.pose = poseUniforms(dissolve);
    this.uniforms = {
      ...this.studio,
      ...this.pose,
      uMap: { value: assets.bustMap },
      uRelief: { value: assets.bustRelief },
      uCentre: { value: model.scalp.centre },
      uPixel: { value: 0.001 },
    };
    this.group = new Group();
    this.skull = new Group();
    this.skull.matrixAutoUpdate = false;
    this.group.add(this.skull);

    const options = { shadows: shadows > 0 };
    this.add(this.group, model.skin, skinMaterial(this.uniforms, options), { SKIN: 1 });
    this.add(this.group, model.front, clothMaterial(this.uniforms, options), { WORN: 1 });
    this.add(this.group, model.back, clothMaterial(this.uniforms, options), { WORN: 1 });
    const eyes = eyeMaterial(this.uniforms, options);
    this.eyes = model.file.eyes.map(({ centre, radius, gaze }) => {
      const eye = new Mesh(model.eye, eyes);
      eye.position.fromArray(centre);
      eye.scale.setScalar(radius * 0.985);
      eye.userData.rest = new Vector3(...gaze);
      this.skull.add(eye);
      return eye;
    });
    this.add(this.skull, model.hair, hairMaterial(this.uniforms, options), {}).renderOrder = 1;
    // The wire is too thin to leave more than a flicker in a soft shadow, so it casts none.
    this.skull.add(new Mesh(model.frame, metalMaterial(this.uniforms, options)));
    const [onHead, inBeard] = strands;
    if (onHead + inBeard > 0) {
      const material = strandMaterial(this.uniforms, options);
      [onHead && hairStrands(model.scalp, onHead), inBeard && beardStrands(model.skin, inBeard)].filter(Boolean).forEach((geometry) => {
        const mesh = new Mesh(geometry, material);
        mesh.renderOrder = 2;
        this.skull.add(mesh);
      });
    }
    const lenses = new Mesh(model.lenses, lensMaterial(this.uniforms));
    lenses.renderOrder = 3;
    this.skull.add(lenses);
    this.group.traverse((object) => {
      object.frustumCulled = false;
    });

    if (shadows > 0) this.addLamp(shadows);
    this.turn = new Euler(0, 0, 0, 'YXZ');
    this.setPose({});
  }

  add(parent, geometry, material, defines) {
    const mesh = new Mesh(geometry, material);
    parent.add(mesh);
    if (material.defines.SHADOWS) {
      const caster = new Mesh(geometry, shadowCasterMaterial(this.uniforms, defines));
      caster.layers.set(CASTERS);
      mesh.add(caster);
    }
    return mesh;
  }

  addLamp(size) {
    this.lamp = new OrthographicCamera(-LAMP.half, LAMP.half, LAMP.half, -LAMP.half, 0.5, LAMP.far);
    this.lamp.layers.set(CASTERS);
    const depthTexture = new DepthTexture(size, size);
    depthTexture.compareFunction = LessEqualCompare;
    depthTexture.minFilter = LinearFilter;
    depthTexture.magFilter = LinearFilter;
    this.shadowMap = new WebGLRenderTarget(size, size, { depthTexture });
    this.studio.uShadow.value = depthTexture;
  }

  /** Draws the bust as the key light sees it. Has to run before the picture itself. */
  drawShadow(renderer) {
    if (!this.lamp) return;
    const { lamp, studio } = this;
    const centre = LAMP.centre.clone().applyMatrix4(this.group.matrixWorld);
    lamp.position.copy(centre).addScaledVector(studio.uKey.value, LAMP.distance);
    lamp.lookAt(centre);
    lamp.updateMatrixWorld();
    studio.uShadowMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(lamp.projectionMatrix)
      .multiply(lamp.matrixWorldInverse);
    renderer.setRenderTarget(this.shadowMap);
    renderer.render(this.group, lamp);
    renderer.setRenderTarget(null);
  }

  /**
   * yaw, pitch, roll   turn of the head against the shoulders, in degrees
   * gaze               where the eyes look: [right, up] in degrees against the head
   * blink              0 open, 1 closed
   */
  setPose({ yaw = 0, pitch = 0, roll = 0, gaze = [0, 0], blink = 0, breath = 0 }) {
    const { joint } = this.model;
    this.turn.set(-pitch * DEG, yaw * DEG, roll * DEG);
    const head = this.pose.uHead.value;
    head
      .makeRotationFromEuler(this.turn)
      .setPosition(joint)
      .multiply(scratch.makeTranslation(-joint.x, -joint.y, -joint.z));
    this.skull.matrix.copy(head);
    // The upper lids follow the eyes when they look down.
    this.pose.uBlink.value = clamp(blink + Math.max(0, -gaze[1]) * 0.02 * (1 - blink));
    this.pose.uBreath.value = breath;
    this.eyes.forEach((eye) => {
      look.set(-gaze[1] * DEG, gaze[0] * DEG, 0);
      eye.quaternion.setFromUnitVectors(FORWARD, eye.userData.rest).premultiply(turned.setFromEuler(look));
    });
  }
}

const scratch = new Matrix4();
const look = new Euler(0, 0, 0, 'YXZ');
const turned = new Quaternion();

/** Eyelids of a small figure: rested, with a blink every few seconds. */
export const blinking = (clock) => 0.07 + 0.93 * hop(ramp(0, 0.2, clock % 3.7));

/**
 * The bust as a small figure of the given height, lit like everything else in its room.
 * For scenes that only show it from a distance.
 */
export function bustFigure(kit, height) {
  const bust = new Bust(kit.assets);
  const { studio } = bust;
  const { uLight, uWall, uDeep, uSun, uSunPower } = kit.uniforms;
  studio.uKey.value = uSun.value;
  studio.uKeyColor.value.setScalar(1.25 + uSunPower.value);
  studio.uSky.value.copy(uLight.value).multiplyScalar(0.55).addScalar(0.18);
  studio.uGround.value.copy(uWall.value).lerp(uDeep.value, 0.5).multiplyScalar(0.55);
  bust.group.scale.setScalar(height / 6.7);
  const figure = new Group();
  figure.add(bust.group);
  return { figure, bust };
}
