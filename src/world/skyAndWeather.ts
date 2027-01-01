import * as THREE from 'three';
import { WeatherType } from '../types';

/**
 * Dynamic 24-hour atmospheric sky dome, drifting volumetric-style clouds,
 * twinkling night stars, sun/moon directional lighting with texel-snapped shadows,
 * PMREM environment reflection baking, and 3D rain particle system.
 */
export class SkyAndWeather {
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMat: THREE.ShaderMaterial;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly rainPoints: THREE.Points;

  private readonly rainPositions: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envScene: THREE.Scene;
  private readonly envSkyMesh: THREE.Mesh;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private lastEnvBucket = -999;

  public readonly sunDir = new THREE.Vector3(0.7, 0.38, 0.4).normalize();
  public readonly sunColor = new THREE.Color(0xfff0d4);
  public readonly skyHorizonColor = new THREE.Color(0x9ccbf0);
  public readonly fogColor = new THREE.Color(0xd2e4f2);
  public dayFactor = 1.0;
  public isNight = false;
  public lightningFlash = 0;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    shadowMapSize: number,
    rainCount: number
  ) {
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();

    const skyUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.7, 0.35, 0.4).normalize() },
      uZenithColor: { value: new THREE.Color(0x1f6bb8) },
      uHorizonColor: { value: new THREE.Color(0xbce0f7) },
      uSunColor: { value: new THREE.Color(0xfff2cc) },
      uCloudOpacity: { value: 0.48 },
      uStarFactor: { value: 0.0 },
    };

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform float uCloudOpacity;
        uniform float uStarFactor;
        varying vec3 vDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float elev = clamp(dir.y, -0.1, 1.0);

          // Atmospheric Rayleigh-like gradient
          float hBlend = pow(1.0 - max(elev, 0.0), 2.1);
          vec3 sky = mix(uZenithColor, uHorizonColor, hBlend);

          // Sun atmospheric Mie glow + crisp disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          sky += uSunColor * pow(sunDot, 10.0) * 0.38;
          sky += uSunColor * pow(sunDot, 220.0) * 1.45;
          float sunDisc = smoothstep(0.9988, 0.9995, sunDot);
          sky += uSunColor * sunDisc * 2.2;

          // Subtle twinkling night stars
          if (uStarFactor > 0.01 && dir.y > 0.04) {
            vec2 starUv = floor(dir.xz / max(dir.y, 0.15) * 110.0);
            float s = hash(starUv);
            if (s > 0.9965) {
              float twinkle = 0.6 + 0.4 * sin(uTime * 3.0 + s * 80.0);
              sky += vec3(0.9, 0.95, 1.0) * uStarFactor * twinkle * smoothstep(0.04, 0.3, dir.y);
            }
          }

          // Drifting wispy coastal clouds
          if (dir.y > 0.02) {
            vec2 cuv = dir.xz / (dir.y + 0.18) * 1.35 + vec2(uTime * 0.012, uTime * 0.005);
            float c = fbm(cuv);
            float cloudMask = smoothstep(0.46, 0.78, c) * smoothstep(0.02, 0.20, dir.y);
            vec3 cloudCol = mix(uHorizonColor * 1.08, uSunColor * 1.12, pow(sunDot, 3.0) * 0.65);
            sky = mix(sky, cloudCol, cloudMask * uCloudOpacity);
          }

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });

    const skyGeo = new THREE.SphereGeometry(3200, 32, 20);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    scene.add(this.skyMesh);

    // Lightweight offscreen sky copy for PMREM environment map generation
    this.envScene = new THREE.Scene();
    this.envSkyMesh = new THREE.Mesh(new THREE.SphereGeometry(120, 20, 14), this.skyMat);
    this.envScene.add(this.envSkyMesh);

    // Primary Sun/Moon Directional Light with texel-snapped shadows
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.7);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    const sExtent = 95;
    this.sunLight.shadow.camera.left = -sExtent;
    this.sunLight.shadow.camera.right = sExtent;
    this.sunLight.shadow.camera.top = sExtent;
    this.sunLight.shadow.camera.bottom = -sExtent;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    scene.add(this.sunLight, this.sunLight.target);

    // Soft sky-ground bounce light
    this.hemiLight = new THREE.HemisphereLight(0x9ac8f0, 0x706a5f, 1.05);
    scene.add(this.hemiLight);

    // Subtle cool rim/fill light for glossy white LaFerrari curvature!
    this.fillLight = new THREE.DirectionalLight(0x9cc7ff, 0.55);
    this.fillLight.position.set(-80, 45, -70);
    scene.add(this.fillLight);

    // Fog matching horizon
    scene.fog = new THREE.FogExp2(0xd2e4f2, 0.00075);

    // 3D Rain streaks surrounding the camera
    const rainGeo = new THREE.BufferGeometry();
    this.rainPositions = new Float32Array(rainCount * 3);
    this.rainSpeeds = new Float32Array(rainCount);
    for (let i = 0; i < rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 90;
      this.rainPositions[i * 3 + 1] = Math.random() * 44;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 90;
      this.rainSpeeds[i] = 32 + Math.random() * 14;
    }
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: 0xd0e4ff,
      size: 0.24,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.rainPoints = new THREE.Points(rainGeo, rainMat);
    this.rainPoints.visible = false;
    scene.add(this.rainPoints);
  }

  public update(
    dt: number,
    timeSec: number,
    timeOfDay: number,
    weather: WeatherType,
    carX: number,
    carZ: number,
    scene: THREE.Scene,
    shadowsEnabled: boolean
  ): number {
    // Sun arc: 6:00 sunrise (east +X), 12:00 zenith, 18:00 sunset (west -X)
    const angle = ((timeOfDay - 6) / 24) * Math.PI * 2;
    const sunElev = Math.sin(angle);
    const sunAzX = Math.cos(angle);

    this.sunDir.set(sunAzX * 0.85, Math.max(-0.5, sunElev), 0.42).normalize();
    this.dayFactor = Math.max(0, Math.min(1, (sunElev + 0.14) / 0.55));
    const goldenFactor = Math.max(0, 1 - Math.abs(sunElev - 0.14) / 0.24) * (sunElev > -0.1 ? 1 : 0);
    this.isNight = timeOfDay < 5.7 || timeOfDay > 19.2;

    // Rich vibrant coastal Miami/GTA-VI sky palette (deep cobalt day + coral/violet/pink sunset!)
    const zenithDay = new THREE.Color(0x0f54a6);
    const zenithGolden = new THREE.Color(0x4b2f7a); // Iconic Vice City purple-violet sunset zenith!
    const zenithNight = new THREE.Color(0x050c1a);

    const horizonDay = new THREE.Color(0x9ecdf0);
    const horizonGolden = new THREE.Color(0xff6b8b); // Coral-pink-magenta sunset horizon!
    const horizonNight = new THREE.Color(0x111f38);

    const zCol = zenithNight.clone().lerp(zenithDay, this.dayFactor).lerp(zenithGolden, goldenFactor * 0.85);
    const hCol = horizonNight.clone().lerp(horizonDay, this.dayFactor).lerp(horizonGolden, goldenFactor * 0.92);
    const sCol = new THREE.Color(0xfff0cf).lerp(new THREE.Color(0xff8c52), goldenFactor * 0.92);

    let cloudOpacity = 0.38;
    let fogDensity = 0.00026;
    let sunMul = 1.18;

    if (weather === 'extrasunny') {
      zCol.lerp(new THREE.Color(0x0a64c2), 0.45);
      hCol.lerp(new THREE.Color(0xffe0a8), 0.28);
      fogDensity = 0.00018;
      cloudOpacity = 0.12;
      sunMul = 1.38;
    } else if (weather === 'haze') {
      hCol.lerp(new THREE.Color(0xf7a89a), 0.42);
      zCol.lerp(new THREE.Color(0x6b478f), 0.32);
      fogDensity = 0.00068;
      cloudOpacity = 0.56;
      sunMul = 0.92;
    } else if (weather === 'foggy') {
      zCol.lerp(new THREE.Color(0x8896a3), 0.72);
      hCol.lerp(new THREE.Color(0xbac6d0), 0.78);
      fogDensity = 0.0022;
      cloudOpacity = 0.92;
      sunMul = 0.38;
    } else if (weather === 'overcast') {
      zCol.lerp(new THREE.Color(0x5c6876), 0.7);
      hCol.lerp(new THREE.Color(0x8f9aa6), 0.68);
      fogDensity = 0.00095;
      cloudOpacity = 0.88;
      sunMul = 0.42;
    } else if (weather === 'rain') {
      zCol.lerp(new THREE.Color(0x283446), 0.82);
      hCol.lerp(new THREE.Color(0x4c5b6e), 0.78);
      fogDensity = 0.0014;
      cloudOpacity = 0.96;
      sunMul = 0.28;
    }

    // Subtle dramatic lightning flash during coastal rain storms
    if (weather === 'rain') {
      if (this.lightningFlash > 0) {
        this.lightningFlash = Math.max(0, this.lightningFlash - dt * 5.0);
      } else if (Math.random() < dt * 0.08) {
        this.lightningFlash = 1.0;
      }
    } else {
      this.lightningFlash = 0;
    }

    this.skyHorizonColor.copy(hCol);
    this.fogColor.copy(hCol);
    this.sunColor.copy(sCol);

    this.skyMat.uniforms.uTime.value = timeSec;
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uZenithColor.value.copy(zCol);
    this.skyMat.uniforms.uHorizonColor.value.copy(hCol);
    this.skyMat.uniforms.uSunColor.value.copy(sCol);
    this.skyMat.uniforms.uCloudOpacity.value = cloudOpacity;
    this.skyMat.uniforms.uStarFactor.value = Math.max(0, 1 - this.dayFactor * 2.2) * (weather === 'clear' ? 1 : 0.15);

    this.skyMesh.position.set(carX, 0, carZ);

    // Texel-snapped directional shadow camera following the player cleanly (zero shadow shimmer!)
    this.sunLight.castShadow = shadowsEnabled;
    const shadowDir = this.isNight
      ? new THREE.Vector3(-0.45, 0.72, -0.4).normalize()
      : this.sunDir;
    const snap = 2.0;
    const sx = Math.round(carX / snap) * snap;
    const sz = Math.round(carZ / snap) * snap;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.set(
      sx + shadowDir.x * 165,
      Math.max(25, shadowDir.y * 165),
      sz + shadowDir.z * 165
    );
    this.sunLight.color.copy(this.isNight ? new THREE.Color(0x7ca2df) : sCol);
    this.sunLight.intensity =
      (this.isNight ? 0.55 : (1.35 + this.dayFactor * 2.15) * sunMul) + this.lightningFlash * 3.8;

    this.hemiLight.color.copy(zCol).lerp(new THREE.Color(0xeef6ff), 0.35);
    this.hemiLight.groundColor.setHex(this.isNight ? 0x151e2e : 0x5c5848);
    this.hemiLight.intensity = this.isNight ? 0.32 : 0.62 + this.dayFactor * 0.24 + goldenFactor * 0.16;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(hCol);
      scene.fog.density = fogDensity;
    }

    // Update PMREM environment reflections when time or weather bucket shifts
    const envBucket = Math.round(timeOfDay * 2) * 10 + ['clear', 'haze', 'overcast', 'rain'].indexOf(weather);
    if (envBucket !== this.lastEnvBucket) {
      this.lastEnvBucket = envBucket;
      if (this.envTarget) this.envTarget.dispose();
      this.envTarget = this.pmremGenerator.fromScene(this.envScene, 0.03);
      scene.environment = this.envTarget.texture;
    }

    // Update 3D Rain streaks around car
    this.rainPoints.visible = weather === 'rain';
    if (weather === 'rain') {
      this.rainPoints.position.set(carX, 0, carZ);
      const posAttr = this.rainPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < this.rainSpeeds.length; i++) {
        arr[i * 3 + 1] -= this.rainSpeeds[i] * dt;
        if (arr[i * 3 + 1] < -1) {
          arr[i * 3 + 1] = 36 + Math.random() * 10;
          arr[i * 3] = (Math.random() - 0.5) * 90;
          arr[i * 3 + 2] = (Math.random() - 0.5) * 90;
        }
      }
      posAttr.needsUpdate = true;
    }

    return fogDensity;
  }

  public dispose(): void {
    this.envTarget?.dispose();
    this.pmremGenerator.dispose();
  }
}
