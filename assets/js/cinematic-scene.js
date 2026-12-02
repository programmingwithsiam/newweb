import * as THREE from 'three';

function createGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(190, 194, 204, 0.22)');
  gradient.addColorStop(0.38, 'rgba(152, 160, 176, 0.1)');
  gradient.addColorStop(1, 'rgba(100, 108, 122, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function createParticleField(isMobile) {
  const count = isMobile ? 150 : 320;
  const positions = new Float32Array(count * 3);
  const homePositions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const forces = new Float32Array(count * 3);
  const targetForces = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const twinkleSpeeds = new Float32Array(count);
  const opacities = new Float32Array(count);
  const depthFactors = new Float32Array(count);
  const nextForceChanges = new Float32Array(count);
  let seed = 1207;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let index = 0; index < count; index += 1) {
    const offset = index * 3;
    const depth = 2.5 + random() * 18;
    const spread = 0.45 + depth * 0.56;
    positions[offset] = (random() * 2 - 1) * spread;
    positions[offset + 1] = (random() * 2 - 1) * spread * 0.58;
    positions[offset + 2] = -depth;
    homePositions[offset] = positions[offset];
    homePositions[offset + 1] = positions[offset + 1];
    homePositions[offset + 2] = positions[offset + 2];
    depthFactors[index] = THREE.MathUtils.clamp(12 / depth, 0.58, 2.1);
    for (let axis = 0; axis < 3; axis += 1) {
      const axisScale = axis === 2 ? 0.28 : 1;
      velocities[offset + axis] = (random() - 0.5) * 0.012 * axisScale;
      targetForces[offset + axis] = (random() - 0.5) * 0.0044 * axisScale;
    }
    nextForceChanges[index] = 4 + random() * 13;

    const tone = 0.48 + random() * 0.35;
    colors[offset] = tone * 0.92;
    colors[offset + 1] = tone * 0.95;
    colors[offset + 2] = tone;
    sizes[index] = 0.55 + random() * 1.1;
    phases[index] = random() * Math.PI * 2;
    twinkleSpeeds[index] = 0.12 + random() * 0.36;
    opacities[index] = 0.22 + random() * 0.12;
  }

  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  positionAttribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aTwinkleSpeed', new THREE.BufferAttribute(twinkleSpeeds, 1));
  geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      attribute float aTwinkleSpeed;
      attribute float aOpacity;
      uniform float uTime;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = clamp(aSize * (18.0 / -viewPosition.z), 0.8, 2.25);
        vColor = color;
        vAlpha = aOpacity * (0.96 + 0.04 * sin(uTime * aTwinkleSpeed + aPhase));
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float distanceFromCenter = length(gl_PointCoord - vec2(0.5));
        float falloff = 1.0 - smoothstep(0.12, 0.5, distanceFromCenter);
        gl_FragColor = vec4(vColor, vAlpha * falloff);
      }
    `
  });
  const points = new THREE.Points(geometry, material);
  points.userData.motion = {
    homePositions,
    velocities,
    forces,
    targetForces,
    depthFactors,
    nextForceChanges,
    count
  };
  return points;
}

function createScene(canvas, mode) {
  const isMobile = window.matchMedia('(max-width: 760px)').matches;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'low-power',
    precision: 'lowp'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1 : mode === 'full' ? 1.35 : 1));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 70);
  camera.position.z = 10;

  scene.add(new THREE.AmbientLight(0x9ba69f, 0.34));
  const keyLight = new THREE.DirectionalLight(0xdce5df, 0.9);
  keyLight.position.set(-4, 5, 7);
  scene.add(keyLight);

  const glowTexture = createGlowTexture();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xc3c7d0,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  glow.position.set(3.1, 0.35, -8);
  glow.scale.set(9.4, 7.2, 1);
  scene.add(glow);

  const limeGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xa8d96b,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  limeGlow.position.set(isMobile ? 2.8 : 4.2, isMobile ? -2.8 : -1.1, -6.5);
  limeGlow.scale.set(5.2, 4.4, 1);
  scene.add(limeGlow);

  const particles = createParticleField(isMobile);
  scene.add(particles);

  return { renderer, scene, camera, particles, glow };
}

export function initCinematicBackground(mode = 'balanced') {
  const canvas = document.getElementById('cinematic-background');
  if (!canvas || mode === 'off') return () => {};

  let state;
  try {
    state = createScene(canvas, mode);
  } catch (error) {
    console.warn('The cinematic WebGL background could not be initialized.', error);
    canvas.hidden = true;
    return () => {};
  }

  canvas.hidden = false;
  const { renderer, scene, camera, particles, glow } = state;
  const isAnimated = mode === 'full' || mode === 'balanced';
  const interval = mode === 'balanced' ? 1000 / 24 : 1000 / 45;
  const pointer = new THREE.Vector2();
  const easedPointer = new THREE.Vector2();
  const particleMotion = particles.userData.motion;
  const startTime = performance.now();
  let scrollPosition = 0;
  let easedScroll = 0;
  let glowTargetX = 0;
  let glowTargetY = 0;
  let glowVelocityX = 0;
  let glowVelocityY = 0;
  let nextGlowDrift = 10;
  let frame = 0;
  let previousFrame = 0;
  let previousMotionTime = 0;
  let elapsedTime = 0;
  let visible = !document.hidden;
  let disposed = false;

  function scheduleFrame() {
    if (isAnimated && visible && !disposed && frame === 0) {
      frame = requestAnimationFrame(render);
    }
  }

  function render(now = 0) {
    frame = 0;
    if (disposed || !visible) return;
    if (isAnimated) {
      if (now - previousFrame < interval) {
        scheduleFrame();
        return;
      }
      const delta = Math.min((now - previousMotionTime) * 0.001, 0.05);
      previousFrame = now;
      previousMotionTime = now;
      elapsedTime += delta;
      const time = (now - startTime) * 0.001;
      particles.material.uniforms.uTime.value = time;
      const smoothing = 1 - Math.exp(-delta / (mode === 'full' ? 0.85 : 1.5));
      easedPointer.lerp(pointer, smoothing);
      easedScroll += (scrollPosition - easedScroll) * smoothing;
      const cameraDepth = Math.min(easedScroll / 2600, 1) * 0.12;
      camera.position.x = easedPointer.x * (mode === 'full' ? 0.16 : 0.045) + Math.sin(elapsedTime * 0.1) * 0.025;
      camera.position.y = -easedPointer.y * (mode === 'full' ? 0.11 : 0.035) + Math.sin(elapsedTime * 0.13) * 0.018;
      camera.position.z = 10 + cameraDepth;
      camera.lookAt(0, 0, 0);

      const {
        homePositions,
        velocities,
        forces,
        targetForces,
        depthFactors,
        nextForceChanges,
        count
      } = particleMotion;
      const positions = particles.geometry.attributes.position.array;
      const forceBlend = 1 - Math.exp(-delta * 0.22);
      const damping = Math.exp(-delta * 0.18);
      const spring = 0.035;
      for (let index = 0; index < count; index += 1) {
        const offset = index * 3;
        if (elapsedTime >= nextForceChanges[index]) {
          for (let axis = 0; axis < 3; axis += 1) {
            const axisScale = axis === 2 ? 0.28 : 1;
            targetForces[offset + axis] = (Math.random() - 0.5) * 0.0044 * axisScale;
          }
          nextForceChanges[index] = elapsedTime + 7 + Math.random() * 13;
        }

        const depthFactor = depthFactors[index];
        for (let axis = 0; axis < 3; axis += 1) {
          const positionIndex = offset + axis;
          const displacement = positions[positionIndex] - homePositions[positionIndex];
          forces[positionIndex] += (targetForces[positionIndex] - forces[positionIndex]) * forceBlend;
          velocities[positionIndex] += (forces[positionIndex] - displacement * spring) * delta;
          velocities[positionIndex] *= damping;
          positions[positionIndex] += velocities[positionIndex] * delta * depthFactor;
        }
      }
      particles.geometry.attributes.position.needsUpdate = true;

      if (elapsedTime >= nextGlowDrift) {
        glowTargetX = (Math.random() - 0.5) * 0.4;
        glowTargetY = (Math.random() - 0.5) * 0.28;
        nextGlowDrift = elapsedTime + 16 + Math.random() * 18;
      }
      glowVelocityX += (glowTargetX - (glow.position.x - 3.1)) * delta * 0.05;
      glowVelocityY += (glowTargetY - (glow.position.y - 0.35)) * delta * 0.05;
      const glowDamping = Math.exp(-delta * 0.22);
      glowVelocityX *= glowDamping;
      glowVelocityY *= glowDamping;
      glow.position.x += glowVelocityX * delta;
      glow.position.y += glowVelocityY * delta;
    }
    renderer.render(scene, camera);
    scheduleFrame();
  }

  function resize() {
    if (disposed) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (!isAnimated) renderer.render(scene, camera);
  }

  function onPointerMove(event) {
    if (!event.isPrimary) return;
    pointer.set(
      (event.clientX / window.innerWidth - 0.5) * 2,
      (event.clientY / window.innerHeight - 0.5) * 2
    );
  }

  function onScroll() {
    scrollPosition = window.scrollY || 0;
  }

  function onVisibilityChange() {
    visible = !document.hidden;
    if (!visible) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else if (isAnimated) {
      previousFrame = 0;
      previousMotionTime = 0;
      scheduleFrame();
    } else {
      renderer.render(scene, camera);
    }
  }

  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && !document.hidden;
    if (!visible) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    else if (isAnimated) {
      previousFrame = 0;
      previousMotionTime = 0;
      scheduleFrame();
    }
  });
  visibilityObserver.observe(canvas);
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (isAnimated) scheduleFrame();
  else renderer.render(scene, camera);

  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    visibilityObserver.disconnect();
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('scroll', onScroll);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    scene.traverse((object) => {
      object.geometry?.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        if (!material) return;
        Object.values(material).forEach((value) => {
          if (value?.isTexture) value.dispose();
        });
        material.dispose();
      });
    });
    renderer.dispose();
    canvas.hidden = true;
  };
}
