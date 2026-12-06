import {
  Box3,
  BufferAttribute,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  GLSL3,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Camera,
  type WebGLRenderer,
} from "three";
import type { ParsedSplatCloud } from "./types";

const TEX_WIDTH = 2048;
const SORT_BUCKETS = 65536;

const SPLAT_VERTEX_SHADER = /* glsl */ `
precision highp float;
precision highp int;

in float aSplatIndex;

uniform sampler2D uTexCenterCov0;
uniform sampler2D uTexCov1234;
uniform sampler2D uTexCov5;
uniform sampler2D uTexColor;
uniform vec2 uViewport;
uniform vec2 uFocal;
uniform float uIsOrtho;

out vec4 vColor;
out vec2 vOffset;

ivec2 splatCoord(int idx) {
  return ivec2(idx & 2047, idx >> 11);
}

void main() {
  int idx = int(aSplatIndex + 0.5);
  ivec2 uv = splatCoord(idx);

  vec4 centerCov0 = texelFetch(uTexCenterCov0, uv, 0);
  vec4 cov1234 = texelFetch(uTexCov1234, uv, 0);
  vec4 cov5 = texelFetch(uTexCov5, uv, 0);
  vec4 color = texelFetch(uTexColor, uv, 0);

  vec3 center = centerCov0.xyz;
  vec4 camPos = modelViewMatrix * vec4(center, 1.0);
  if (uIsOrtho < 0.5 && camPos.z >= -0.0001) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec4 clipPos = projectionMatrix * camPos;
  if (abs(clipPos.w) < 1e-6) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  // Reconstruct symmetric 3D covariance matrix Σ
  mat3 Vrk = mat3(
    centerCov0.w, cov1234.x, cov1234.y,
    cov1234.x,    cov1234.z, cov1234.w,
    cov1234.y,    cov1234.w, cov5.x
  );

  // Jacobian of projection (perspective or orthographic)
  mat3 J;
  if (uIsOrtho > 0.5) {
    J = mat3(
      uFocal.x, 0.0, 0.0,
      0.0, uFocal.y, 0.0,
      0.0, 0.0, 0.0
    );
  } else {
    float invZ = 1.0 / camPos.z;
    float invZ2 = invZ * invZ;
    float limX = 1.3 * (uViewport.x * 0.5) / max(uFocal.x, 1.0);
    float limY = 1.3 * (uViewport.y * 0.5) / max(uFocal.y, 1.0);
    float tx = clamp(camPos.x * invZ, -limX, limX) * camPos.z;
    float ty = clamp(camPos.y * invZ, -limY, limY) * camPos.z;
    J = mat3(
      uFocal.x * invZ, 0.0, -(uFocal.x * tx) * invZ2,
      0.0, uFocal.y * invZ, -(uFocal.y * ty) * invZ2,
      0.0, 0.0, 0.0
    );
  }

  mat3 W = transpose(mat3(modelViewMatrix));
  mat3 T = W * J;
  mat3 cov2d = transpose(T) * Vrk * T;

  // Low-pass filter (0.3 px^2) for anti-aliasing
  float a = cov2d[0][0] + 0.3;
  float b = cov2d[0][1];
  float d = cov2d[1][1] + 0.3;

  float mid = 0.5 * (a + d);
  float disc = sqrt(max(0.0, mid * mid - (a * d - b * b)));
  float lambda1 = max(0.1, mid + disc);
  float lambda2 = max(0.1, mid - disc);

  vec2 eigVec1 = normalize(vec2(b, lambda1 - a + 1e-6));
  vec2 eigVec2 = vec2(-eigVec1.y, eigVec1.x);

  float maxRadius = max(uViewport.x, uViewport.y);
  vec2 axis1 = min(sqrt(2.0 * lambda1), maxRadius) * eigVec1;
  vec2 axis2 = min(sqrt(2.0 * lambda2), maxRadius) * eigVec2;

  vec2 quadPos = position.xy; // in [-2, 2]
  vec2 ndcOffset = (quadPos.x * axis1 + quadPos.y * axis2) / (uViewport * 0.5);

  vColor = color;
  vOffset = quadPos;
  gl_Position = vec4(clipPos.xy / clipPos.w + ndcOffset, clipPos.z / clipPos.w, 1.0);
}
`;

const SPLAT_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

in vec4 vColor;
in vec2 vOffset;

out vec4 fragColor;

void main() {
  float r2 = dot(vOffset, vOffset);
  if (r2 > 4.0) discard;
  float alpha = vColor.a * exp(-0.5 * r2);
  if (alpha < 1.0 / 255.0) discard;
  fragColor = vec4(vColor.rgb * alpha, alpha);
}
`;

function createDataTex(
  data: Float32Array | Uint8Array,
  height: number,
  type: typeof FloatType | typeof UnsignedByteType,
): DataTexture {
  const tex = new DataTexture(data, TEX_WIDTH, height, RGBAFormat, type);
  tex.minFilter = NearestFilter;
  tex.magFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface SplatRenderObject {
  group: Group;
  disposeTextures: () => void;
}

/**
 * Builds a Three.js Group containing an instanced WebGL2 Gaussian Splatting Mesh
 * with real-time O(N) 16-bit counting depth sorting inside `onBeforeRender`.
 */
export function createSplatRenderObject(cloud: ParsedSplatCloud): SplatRenderObject {
  const count = cloud.count;
  const height = Math.max(1, Math.ceil(count / TEX_WIDTH));
  const texelCount = TEX_WIDTH * height;

  const centerCov0 = new Float32Array(texelCount * 4);
  const cov1234 = new Float32Array(texelCount * 4);
  const cov5 = new Float32Array(texelCount * 4);
  const colorBytes = new Uint8Array(texelCount * 4);

  for (let i = 0; i < count; i += 1) {
    const p3 = i * 3;
    const c4 = i * 4;
    centerCov0[c4] = cloud.positions[p3];
    centerCov0[c4 + 1] = cloud.positions[p3 + 1];
    centerCov0[c4 + 2] = cloud.positions[p3 + 2];
    centerCov0[c4 + 3] = cloud.covA[p3]; // xx

    cov1234[c4] = cloud.covA[p3 + 1]; // xy
    cov1234[c4 + 1] = cloud.covA[p3 + 2]; // xz
    cov1234[c4 + 2] = cloud.covB[p3]; // yy
    cov1234[c4 + 3] = cloud.covB[p3 + 1]; // yz

    cov5[c4] = cloud.covB[p3 + 2]; // zz

    colorBytes[c4] = Math.round(cloud.colors[c4] * 255);
    colorBytes[c4 + 1] = Math.round(cloud.colors[c4 + 1] * 255);
    colorBytes[c4 + 2] = Math.round(cloud.colors[c4 + 2] * 255);
    colorBytes[c4 + 3] = Math.round(cloud.colors[c4 + 3] * 255);
  }

  const texCenterCov0 = createDataTex(centerCov0, height, FloatType);
  const texCov1234 = createDataTex(cov1234, height, FloatType);
  const texCov5 = createDataTex(cov5, height, FloatType);
  const texColor = createDataTex(colorBytes, height, UnsignedByteType);

  const geometry = new InstancedBufferGeometry();
  const quadPositions = new Float32Array([
    -2, -2, 0,
    2, -2, 0,
    2, 2, 0,
    -2, 2, 0,
  ]);
  geometry.setAttribute("position", new BufferAttribute(quadPositions, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  const sortedIndices = new Float32Array(count);
  for (let i = 0; i < count; i += 1) sortedIndices[i] = i;
  const indexAttr = new InstancedBufferAttribute(sortedIndices, 1);
  geometry.setAttribute("aSplatIndex", indexAttr);
  geometry.instanceCount = count;

  // Provide accurate bounding box so rendering-3d fits camera to the full splat cloud.
  const minVec = new Vector3(...cloud.boundsMin);
  const maxVec = new Vector3(...cloud.boundsMax);
  if (minVec.distanceToSquared(maxVec) < 1e-8) {
    minVec.addScalar(-0.5);
    maxVec.addScalar(0.5);
  }
  geometry.boundingBox = new Box3(minVec, maxVec);
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere());

  const viewportSize = new Vector2(1, 1);
  const focal = new Vector2(500, 500);
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: SPLAT_VERTEX_SHADER,
    fragmentShader: SPLAT_FRAGMENT_SHADER,
    uniforms: {
      uTexCenterCov0: { value: texCenterCov0 },
      uTexCov1234: { value: texCov1234 },
      uTexCov5: { value: texCov5 },
      uTexColor: { value: texColor },
      uViewport: { value: viewportSize },
      uFocal: { value: focal },
      uIsOrtho: { value: 0 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: DoubleSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = "Gaussian Splats";
  mesh.frustumCulled = false;

  // Reusable buffers for O(N) 16-bit counting sort back-to-front.
  const depths = new Float32Array(count);
  const buckets = new Uint16Array(count);
  const counts = new Uint32Array(SORT_BUCKETS);
  let lastDirX = NaN;
  let lastDirY = NaN;
  let lastDirZ = NaN;

  mesh.onBeforeRender = (renderer: WebGLRenderer, _scene, camera: Camera) => {
    renderer.getDrawingBufferSize(viewportSize);
    const width = Math.max(1, viewportSize.x);
    const heightPx = Math.max(1, viewportSize.y);
    viewportSize.set(width, heightPx);

    const p = camera.projectionMatrix.elements;
    const isOrtho = (camera as Camera & { isOrthographicCamera?: boolean }).isOrthographicCamera ? 1 : 0;
    material.uniforms.uIsOrtho.value = isOrtho;
    focal.set(Math.abs(p[0]) * width * 0.5, Math.abs(p[5]) * heightPx * 0.5);

    // Row 2 of modelViewMatrix gives camera-space Z = m20*x + m21*y + m22*z + m23.
    // Farthest points have the smallest (most negative) Z, so sort ascending by Z.
    const mv = mesh.modelViewMatrix.elements;
    const dx = mv[2];
    const dy = mv[6];
    const dz = mv[10];
    const invLen = 1 / Math.max(1e-8, Math.hypot(dx, dy, dz));
    const ndx = dx * invLen;
    const ndy = dy * invLen;
    const ndz = dz * invLen;

    if (
      Number.isFinite(lastDirX) &&
      ndx * lastDirX + ndy * lastDirY + ndz * lastDirZ > 0.999
    ) {
      return;
    }
    lastDirX = ndx;
    lastDirY = ndy;
    lastDirZ = ndz;

    let minZ = Infinity;
    let maxZ = -Infinity;
    const pos = cloud.positions;
    for (let i = 0; i < count; i += 1) {
      const z = dx * pos[i * 3] + dy * pos[i * 3 + 1] + dz * pos[i * 3 + 2];
      depths[i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const range = maxZ - minZ;
    if (!(range > 1e-8)) return;

    counts.fill(0);
    const invRange = (SORT_BUCKETS - 1) / range;
    for (let i = 0; i < count; i += 1) {
      const b = Math.min(SORT_BUCKETS - 1, Math.max(0, ((depths[i] - minZ) * invRange) | 0));
      buckets[i] = b;
      counts[b] += 1;
    }

    let running = 0;
    for (let b = 0; b < SORT_BUCKETS; b += 1) {
      const c = counts[b];
      counts[b] = running;
      running += c;
    }

    for (let i = 0; i < count; i += 1) {
      const dst = counts[buckets[i]]++;
      sortedIndices[dst] = i;
    }
    indexAttr.needsUpdate = true;
  };

  const group = new Group();
  group.name = "Gaussian Splat Scene";
  group.userData.origin = cloud.origin;
  group.add(mesh);

  return {
    group,
    disposeTextures: () => {
      texCenterCov0.dispose();
      texCov1234.dispose();
      texCov5.dispose();
      texColor.dispose();
    },
  };
}
