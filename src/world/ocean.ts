import * as THREE from 'three';

/**
 * Endless custom GLSL coastal ocean surrounding the entire 2.3 × 3.0 km island
 * PLUS filling the inland desert salt lake at y = -0.35 m cleanly!
 */
export class CoastalOcean {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;

  constructor() {
    const geom = new THREE.PlaneGeometry(6800, 6800, 128, 128);
    geom.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.7, 0.45, 0.3).normalize() },
        uSunColor: { value: new THREE.Color(0xfff0cc) },
        uDeepColor: { value: new THREE.Color(0x0a3c63) },
        uShallowColor: { value: new THREE.Color(0x1f9cb5) },
        uSkyColor: { value: new THREE.Color(0x98ccf0) },
        uFogColor: { value: new THREE.Color(0xd2ecfc) },
        uFogDensity: { value: 0.00038 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vWaveH;

        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w1 = sin(wp.x * 0.032 + uTime * 0.85) * cos(wp.z * 0.028 + uTime * 0.65) * 0.25;
          float w2 = sin((wp.x * 0.075 - wp.z * 0.055) + uTime * 1.35) * 0.12;
          wp.y += w1 + w2;
          vWaveH = w1 + w2;
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec3 vWorldPos;
        varying float vWaveH;

        void main() {
          vec2 p = vWorldPos.xz;
          float nx = cos(p.x * 0.16 + uTime * 1.2) * 0.075 + cos((p.x + p.y) * 0.28 - uTime * 1.6) * 0.045;
          float nz = sin(p.y * 0.18 + uTime * 1.05) * 0.075 + sin((p.y - p.x) * 0.30 + uTime * 1.45) * 0.045;
          vec3 N = normalize(vec3(nx, 1.0, nz));
          vec3 V = normalize(cameraPosition - vWorldPos);

          float distCenter = length(p * vec2(1.0, 0.78));
          float shallowMask = 1.0 - smoothstep(680.0, 1180.0, distCenter);
          vec3 waterBase = mix(uDeepColor, uShallowColor, shallowMask * 0.72);

          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 color = mix(waterBase, uSkyColor * 0.96, clamp(fresnel * 0.8 + 0.08, 0.0, 0.85));

          vec3 H = normalize(uSunDir + V);
          float spec = pow(max(dot(N, H), 0.0), 140.0);
          float specWide = pow(max(dot(N, H), 0.0), 20.0) * 0.15;
          color += uSunColor * (spec * 1.6 + specWide);
          color += vec3(0.08, 0.14, 0.16) * max(vWaveH, 0.0);

          float camDist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
          color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(color, 0.95);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geom, this.material);
    this.mesh.position.y = -0.35;
  }

  public update(
    timeSec: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    dayFactor: number
  ): void {
    this.material.uniforms.uTime.value = timeSec;
    this.material.uniforms.uSunDir.value.copy(sunDir).normalize();
    this.material.uniforms.uSunColor.value.copy(sunColor);
    this.material.uniforms.uSkyColor.value.copy(skyColor);
    this.material.uniforms.uFogColor.value.copy(fogColor);
    this.material.uniforms.uFogDensity.value = fogDensity * 0.55;

    this.material.uniforms.uDeepColor.value.setRGB(
      0.015 + dayFactor * 0.028,
      0.065 + dayFactor * 0.17,
      0.13 + dayFactor * 0.25
    );
    this.material.uniforms.uShallowColor.value.setRGB(
      0.03 + dayFactor * 0.09,
      0.15 + dayFactor * 0.45,
      0.22 + dayFactor * 0.48
    );
  }
}
