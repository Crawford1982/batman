import { chapterCard, clearPresentation, showResults } from "./presentation.js";
import { updateEnemy } from "./enemy-ai.js";
import { GroundLevel } from "./ground-level.js";
import { CaveLevel } from "./cave-level.js";
import { RooftopLevel } from "./rooftop-level.js";
import { ChapterHandover } from "./handover.js";
import { PlayerFeedback } from "./feedback.js";
import { modelProgress } from "./loading-progress.js";
import "./feedback.css";
import { Minimap } from "./minimap.js";
import "./minimap.css";
import { Mission, BRIEFING, FLIGHT_DURATION, FINAL_DEFENCE } from "./mission.js";
import { districtAt } from "./districts.js";
import "./mission.css";
import { createEnemy, createBomber } from "./enemy.js";
import * as T from "three";
import { createModelLoader } from "./model-loader.js";
import batwingUrl from "./models/batwing.glb?url";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Flight, clamp, insideBuilding, segmentDistance } from "./flight.js";
import { createWorld } from "./world.js";
import { AudioSystem, clockState } from "./audio.js";
import { frameStep, FpsSampler, nextPixelRatio, detectHardware } from "./frame-clock.js";
import { createGradePass } from "./lighting.js";
import "./style.css";
const $ = (id) => document.getElementById(id);
// A brief wide, high, banked pull-in before the tight chase cam takes over on
// launch; seconds, a fixed offset blended toward the normal chase camOffset.
const LAUNCH_REVEAL = 2.6;
const launchOffset = new T.Vector3(-58, 62, 165);
const launchEye = new T.Vector3();
const params = new URLSearchParams(location.search);
const testMode = params.has("test");
let renderer;
let initializationFailed = false;
try {
  renderer = new T.WebGLRenderer({
    canvas: $("game"),
    antialias: true,
    powerPreference: "high-performance",
  });
} catch (e) {
  initializationFailed = true;
  $("start").disabled = true;
  $("start").textContent = "WebGL NOT AVAILABLE";
  $("loading").hidden = false;
  $("loading").innerHTML =
    'WebGL could not start. <a href="./about.html" style="color: #e4c17e;">Learn about system requirements</a> · <a href="./trailer/" style="color: #e4c17e;">Watch trailer</a>';
  $("error").hidden = false;
  $("error").innerHTML =
    'WebGL initialization failed. Enable hardware acceleration in your browser settings, then <button onclick="location.reload()" style="display: inline; padding: 8px 16px; margin: 0 8px; font-size: 11px;">RETRY</button>';
  throw e;
}
renderer.info.autoReset = false;
// Mobile browsers drop the WebGL context under memory pressure. Pausing and
// waiting for the restore beats a silent black canvas.
let contextLost = false;
$("game").addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  contextLost = true;
  if (["play", "drive", "roof"].includes(mode)) pause();
  $("error").hidden = false;
  $("error").textContent =
    "Graphics paused. The browser reset WebGL; the game will resume when it is restored.";
});
$("game").addEventListener("webglcontextrestored", () => {
  contextLost = false;
  $("error").hidden = true;
  composer.setSize(innerWidth, innerHeight);
});
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 7000),
  world = createWorld(scene),
  flight = new Flight(),
  audio = new AudioSystem();
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);
const bloom = new UnrealBloomPass(new T.Vector2(innerWidth, innerHeight), 0.4, 0.55, 0.75);
composer.addPass(bloom);
const grade = createGradePass();
composer.addPass(grade);
composer.addPass(new OutputPass());
const mission = new Mission(scene);
let briefingTime = 0,
  briefingChapter = -1;
const player = new T.Group();
scene.add(player);
const modelPivot = new T.Group();
player.add(modelPivot);
const playerLight = new T.PointLight(0xa8caff, 26, 35, 1);
playerLight.position.set(0, 7, 5);
player.add(playerLight);
let ready = false,
  mode = "menu",
  elapsed = 0,
  score = 0,
  kills = 0,
  lastShot = 0,
  missileCooldown = 0,
  spawnTimer = 0,
  t = 0,
  last = performance.now(),
  noticeTimer = 0,
  target = null,
  hitUntil = 0,
  fps = 60,
  launchTime = LAUNCH_REVEAL,
  low = matchMedia("(pointer:coarse)").matches || detectHardware().lite,
  gamepadPause = false,
  // Damage feedback: screen flash and camera shake when hit
  damageFlash = 0,
  shakeIntensity = 0,
  shakeDecay = 4;
const keys = {},
  mouse = { x: 0, y: 0, active: false, fire: false },
  touch = { x: 0, y: 0, fire: false, boost: false, up: false, down: false },
  enemies = [],
  shots = [];
let aircraft = null,
  removedNodes = [];
function notice(text, duration = 4) {
  audio.radioMessage(text);
  $("message").textContent = text;
  noticeTimer = duration;
  $("message").style.opacity = 1;
}
function quality() {
  const q = $("quality").value;
  const hw = detectHardware();
  low = q === "low" || (q === "auto" && (matchMedia("(pointer:coarse)").matches || hw.lite));
  renderer.setPixelRatio(low ? Math.min(devicePixelRatio, 1) : Math.min(devicePixelRatio, 1.5));
  bloom.enabled = !low;
  world.setQuality(low);
  composer.setSize(innerWidth, innerHeight);
}
$("quality").onchange = quality;
quality();
if (!initializationFailed) {
  // Mark first loading step as active
  const stepModels = $("step-models");
  if (stepModels) stepModels.classList.add("active");
  
  // Timeout to detect stuck loading
  const loadTimeout = setTimeout(() => {
    if (!ready) {
      $("start").disabled = true;
      $("start").textContent = "LOADING TIMEOUT";
      $("loading").hidden = false;
      $("loading").innerHTML =
        'Aircraft loading timed out. Check your connection. <a href="./about.html" style="color: #e4c17e;">About & controls</a> · <a href="./trailer/" style="color: #e4c17e;">Watch trailer</a>';
      $("error").hidden = false;
      $("error").innerHTML =
        'Asset loading failed or timed out. <button onclick="location.reload()" style="display: inline; padding: 8px 16px; margin: 0 8px; font-size: 11px;">RETRY</button>';
    }
  }, 15000);

  createModelLoader().load(
    batwingUrl,
    (g) => {
      clearTimeout(loadTimeout);
      aircraft = g.scene;
      const box = new T.Box3().setFromObject(aircraft),
        size = box.getSize(new T.Vector3()),
        center = box.getCenter(new T.Vector3());
      aircraft.position.sub(center);
      const scaled = new T.Group();
      scaled.add(aircraft);
      scaled.scale.setScalar(17 / size.x);
      scaled.rotation.y = Math.PI;
      modelPivot.add(scaled);
      aircraft.traverse((o) => {
        if (o.isMesh) {
          o.frustumCulled = false;
          if (o.material) {
            for (const material of Array.isArray(o.material) ? o.material : [o.material]) {
              material.envMapIntensity = 0.65;
              if (material.metalness > 0.8) material.metalness = 0.65;
              // Broaden hull highlights while keeping canopy glass glossy.
              if (material.metalness > 0.35 && !material.transparent) {
                material.roughness = Math.max(material.roughness, 0.34);
                material.onBeforeCompile = (shader) => {
                  shader.fragmentShader = shader.fragmentShader.replace(
                    "#include <roughnessmap_fragment>",
                    "#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.34);",
                  );
                };
              }
            }
          }
        }
      });
      // Mark models step as done
      const stepModels = $("step-models");
      if (stepModels) { stepModels.classList.remove("active"); stepModels.classList.add("done"); }
      const stepCity = $("step-city");
      if (stepCity) stepCity.classList.add("active");
      ready = true;
      $("start").disabled = false;
      $("start").textContent = "BEGIN OPERATION  →";
      $("loading").hidden = true;
    },
    (event) => {
      const status = $("loading-status");
      if (status) status.textContent = modelProgress(event.loaded, event.total);
      const bar = $("loading-bar");
      if (bar && event.total) bar.style.width = Math.round((event.loaded / event.total) * 100) + "%";
    },
    (e) => {
      clearTimeout(loadTimeout);
      $("start").disabled = true;
      $("start").textContent = "ASSET LOAD FAILED";
      $("loading").hidden = false;
      $("loading").innerHTML =
        'Aircraft model failed to load. <a href="./about.html" style="color: #e4c17e;">About the game</a> · <a href="./trailer/" style="color: #e4c17e;">Watch trailer instead</a>';
      $("error").hidden = false;
      $("error").innerHTML =
        `Asset load error: ${e.message}. Check your connection. <button onclick="location.reload()" style="display: inline; padding: 8px 16px; margin: 0 8px; font-size: 11px;">RETRY</button>`;
    },
  );
}
const flameMat = new T.MeshBasicMaterial({
  color: 0x84cdff,
  transparent: true,
  opacity: 0.8,
  depthWrite: false,
});
const flame = new T.Mesh(new T.ConeGeometry(0.55, 4, 12), flameMat);
flame.rotation.x = Math.PI / 2;
flame.position.set(0, -0.15, 6);
player.add(flame);
// Second exhaust flame for the 1989 Batwing's twin turbine look
const flame2Mat = new T.MeshBasicMaterial({
  color: 0xff8844,
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
});
const flame2 = new T.Mesh(new T.ConeGeometry(0.35, 2.5, 8), flame2Mat);
flame2.rotation.x = Math.PI / 2;
flame2.position.set(0, -0.1, 5.5);
player.add(flame2);

// Pooled particle system: a single Points object with a ring buffer,
// replacing the per-explosion Mesh+Material allocation that caused
// GC spikes and 30× draw calls per burst.
const MAX_PARTICLES = 600;
const particlePositions = new Float32Array(MAX_PARTICLES * 3);
const particleSizes = new Float32Array(MAX_PARTICLES);
const particleOpacities = new Float32Array(MAX_PARTICLES);
const particleColors = new Float32Array(MAX_PARTICLES * 3);
const particlePool = []; // { x, y, z, vx, vy, vz, life, maxLife, r, g, b, size }
let particleWriteIdx = 0;

const particleCanvas = document.createElement("canvas");
particleCanvas.width = 32;
particleCanvas.height = 32;
const pc = particleCanvas.getContext("2d");
const pg = pc.createRadialGradient(16, 16, 0, 16, 16, 16);
pg.addColorStop(0, "#ffffff");
pg.addColorStop(0.4, "#ffffffcc");
pg.addColorStop(1, "#ffffff00");
pc.fillStyle = pg;
pc.fillRect(0, 0, 32, 32);
const particleTex = new T.CanvasTexture(particleCanvas);

const particleGeo = new T.BufferGeometry();
particleGeo.setAttribute("position", new T.BufferAttribute(particlePositions, 3));
particleGeo.setAttribute("size", new T.BufferAttribute(particleSizes, 1));
particleGeo.setAttribute("opacity", new T.BufferAttribute(particleOpacities, 1));
particleGeo.setAttribute("color", new T.BufferAttribute(particleColors, 3));

const particleShaderMat = new T.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: { tex: { value: particleTex } },
  vertexShader: `
    attribute float size;
    attribute float opacity;
    attribute vec3 color;
    varying float vOpacity;
    varying vec3 vColor;
    void main() {
      vOpacity = opacity;
      vColor = color;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size * (200.0 / -mv.z);
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform sampler2D tex;
    varying float vOpacity;
    varying vec3 vColor;
    void main() {
      vec4 t = texture2D(tex, gl_PointCoord);
      gl_FragColor = vec4(vColor, t.a * vOpacity);
    }
  `,
});

const particlePoints = new T.Points(particleGeo, particleShaderMat);
particlePoints.frustumCulled = false;
scene.add(particlePoints);

// Shockwave rings: expanding torus effect on each explosion
const MAX_SHOCKWAVES = 8;
const shockwaves = [];
const shockwaveGeo = new T.RingGeometry(0.5, 1.2, 32);
const shockwaveMat = new T.MeshBasicMaterial({
  color: 0xffcc66,
  transparent: true,
  opacity: 0,
  side: T.DoubleSide,
  depthWrite: false,
  blending: T.AdditiveBlending,
});
for (let i = 0; i < MAX_SHOCKWAVES; i++) {
  const ring = new T.Mesh(shockwaveGeo, shockwaveMat.clone());
  ring.visible = false;
  scene.add(ring);
  shockwaves.push({ mesh: ring, life: 0, maxLife: 0.6 });
}

function spawnShockwave(pos) {
  // Find an inactive shockwave
  const sw = shockwaves.find((s) => s.life <= 0);
  if (!sw) return;
  sw.mesh.position.copy(pos);
  sw.mesh.scale.set(0.5, 0.5, 0.5);
  sw.mesh.material.opacity = 0.5;
  sw.mesh.visible = true;
  sw.life = 0.6;
  sw.maxLife = 0.6;
}

function spawnParticle(x, y, z, vx, vy, vz, life, r, g, b, size) {
  if (particlePool.length >= MAX_PARTICLES) {
    // Recycle oldest
    particlePool.shift();
  }
  particlePool.push({ x, y, z, vx, vy, vz, life, maxLife: life, r, g, b, size });
}

function burst(pos, color = 0xffac58) {
  audio.explosion();
  spawnShockwave(pos);
  const count = low ? 14 : 30;
  const cr = ((color >> 16) & 0xff) / 255;
  const cg = ((color >> 8) & 0xff) / 255;
  const cb = (color & 0xff) / 255;
  for (let i = 0; i < count; i++) {
    spawnParticle(
      pos.x, pos.y, pos.z,
      (Math.random() - 0.5) * 65,
      (Math.random() - 0.5) * 65,
      (Math.random() - 0.5) * 65,
      0.6 + Math.random() * 0.7,
      cr, cg, cb,
      1 + Math.random() * 2,
    );
  }
}
function spawn() {
  const e = createEnemy();
  const dir = flight.forward.clone();
  const right = new T.Vector3(1, 0, 0).applyQuaternion(flight.quaternion);
  e.position
    .copy(flight.position)
    .addScaledVector(dir, 260 + Math.random() * 240)
    .addScaledVector(right, (Math.random() - 0.5) * 260);
  e.position.y = clamp(flight.position.y + (Math.random() - 0.5) * 90, 90, 380);
  scene.add(e);
  enemies.push({
    mesh: e,
    hp: 2,
    kind: "interceptor",
    age: 0,
    fire: 6 + Math.random() * 6,
    phase: Math.random() * 6,
  });
}
const shotGeo = new T.SphereGeometry(0.4, 6, 4),
  shotMat = new T.MeshBasicMaterial({ color: 0xf4cc79 }),
  hostileMat = new T.MeshBasicMaterial({ color: 0xff624b }),
  missileMat = new T.MeshBasicMaterial({ color: 0x91e6ff });
function shoot(missile = false) {
  if (mode !== "play" || (missile ? missileCooldown > 0 : t - lastShot < 0.12)) return;
  if (missile) {
    missileCooldown = 3;
    audio.shot(true);
  } else {
    lastShot = t;
    audio.shot();
  }
  const aimed = target;
  for (const side of missile ? [0] : [-1, 1]) {
    const m = new T.Mesh(shotGeo, missile ? missileMat : shotMat);
    m.scale.set(missile ? 1.5 : 0.65, missile ? 1.5 : 0.65, missile ? 5 : 9);
    m.quaternion.copy(flight.quaternion);
    const offset = new T.Vector3(side * 3.2, 0, -7).applyQuaternion(flight.quaternion);
    m.position.copy(flight.position).add(offset);
    const dir = flight.forward.clone();
    if (aimed) dir.subVectors(aimed.mesh.position, m.position).normalize();
    scene.add(m);
    shots.push({
      mesh: m,
      velocity: dir.multiplyScalar(missile ? 220 : 520),
      life: 3,
      enemy: false,
      missile,
      target: aimed,
    });
    // Muzzle flash: bright particles at the cannon/missile mount
    const flashPos = flight.position.clone().add(offset);
    if (missile) {
      // Missile launch: white smoke puff
      for (let i = 0; i < 8; i++) {
        spawnParticle(
          flashPos.x, flashPos.y, flashPos.z,
          (Math.random() - 0.5) * 20,
          (Math.random() - 0.5) * 20,
          (Math.random() - 0.5) * 20,
          0.3 + Math.random() * 0.3,
          0.7, 0.75, 0.8,
          1.5 + Math.random(),
        );
      }
    } else {
      // Cannon muzzle flash: bright orange-yellow burst
      for (let i = 0; i < 4; i++) {
        spawnParticle(
          flashPos.x, flashPos.y, flashPos.z,
          (Math.random() - 0.5) * 15,
          (Math.random() - 0.5) * 15,
          (Math.random() - 0.5) * 15,
          0.08 + Math.random() * 0.06,
          1, 0.85, 0.4,
          2 + Math.random() * 2,
        );
      }
    }
  }
}
function remove(arr, i) {
  scene.remove(arr[i].mesh);
  arr.splice(i, 1);
}
function damage(n) {
  if (flight.damage(n)) {
    feedback.hit(n, "batwing");
    // Screen flash and camera shake on damage
    damageFlash = 0.4;
    shakeIntensity = n * 0.8;
    if (flight.health <= 0) finish(false);
  }
}
function start() {
  feedback.reset();
  audio.radioTimes = {};
  clearPresentation();
  window.gothamAnalytics?.event("level_start", { level_name: "batwing" });
  audio.stopVoice();
  hitUntil = 0;
  ground.hide();
  cave.hide();
  roof.hide();
  $("next-level").hidden = true;
  if (!ready) return;
  for (const arr of [enemies, shots]) while (arr.length) remove(arr, 0);
  flight.reset();
  mission.reset();
  for (const r of world.rings) r.visible = true;
  player.visible = true;
  $("briefing").hidden = true;
  elapsed = 0;
  score = 0;
  kills = 0;
  missileCooldown = 0;
  spawnTimer = 25;
  mouse.x = mouse.y = 0;
  mouse.active = false;
  mode = "play";
  $("menu").hidden = true;
  $("pause-menu").hidden = true;
  $("hud").hidden = false;
  modelPivot.rotation.set(0, 0, 0);
  player.position.copy(flight.position);
  player.quaternion.copy(flight.quaternion);
  // A brief wide, high, banked pull-in before the tight chase cam takes over;
  // skipped instantly for reduced motion, and by the player touching any control.
  const reducedLaunch = matchMedia("(prefers-reduced-motion: reduce)").matches;
  launchTime = reducedLaunch ? LAUNCH_REVEAL : 0;
  launchEye
    .copy(reducedLaunch ? new T.Vector3(0, 9, 29) : launchOffset)
    .applyQuaternion(flight.quaternion)
    .add(flight.position);
  camBase.copy(launchEye);
  camera.position.copy(camBase);
  audio.start();
  chapterCard("CHAPTER I / OPERATION SILENT BELL", "A guardian above Gotham");
  notice("ALFRED / The city is quiet. Get your bearings. Follow the gold heading marker.", 7);
}
function pause() {
  if (mode.startsWith("roof")) {
    roof.pause();
    return;
  }
  if (mode.startsWith("cave")) {
    cave.pause();
    return;
  }
  if (mode.startsWith("drive")) {
    ground.pause();
    return;
  }
  if (mode === "play") {
    audio.stopVoice();
    clearPresentation();
    mode = "paused";
    $("pause-title").textContent = "Patrol paused.";
    $("pause-copy").textContent = "Gotham can wait a moment.";
    $("resume").hidden = false;
    $("pause-menu").hidden = false;
  } else if (mode === "paused") {
    mode = "play";
    $("pause-menu").hidden = true;
    audio.start();
  }
}
function finish(win, reason = "") {
  audio.stopVoice();
  $("hud").hidden = true;
  showResults(
    "batwing",
    win,
    elapsed,
    score,
    flight.health,
    `${kills} targets / ${mission.disabled} relays`,
  );
  window.gothamAnalytics?.event("level_end", {
    level_name: "batwing",
    success: win,
    elapsed_seconds: elapsed,
    score,
  });
  $("next-level").textContent = "CONTINUE / THE FINAL MILE →";
  $("next-level").hidden = !win;
  mode = "ended";
  $("pause-title").textContent = win ? "The night is yours." : "Signal lost.";
  $("pause-copy").textContent =
    reason ||
    (win
      ? "The skies are clear. Take the encrypted override to Gordon at the cathedral."
      : "The Batwing is down. Gotham needs its guardian.");
  $("resume").hidden = true;
  $("pause-menu").hidden = false;
  if (win) {
    $("pause-menu").hidden = true;
    mode = "handover";
    handover.start();
  }
}
$("start").onclick = beginBriefing;
$("skip-briefing").onclick = start;
$("pause").onclick = pause;
$("resume").onclick = pause;
$("restart").onclick = () =>
  mode.startsWith("drive")
    ? ground.start()
    : mode.startsWith("cave")
      ? cave.start()
      : mode.startsWith("roof")
        ? roof.start()
        : start();
$("exit").onclick = () => {
  handover.cancel();
  clearPresentation();
  audio.stopVoice();
  ground.hide();
  cave.hide();
  roof.hide();
  $("next-level").hidden = true;
  mode = "menu";
  player.visible = true;
  $("briefing").hidden = true;
  $("pause-menu").hidden = true;
  $("hud").hidden = true;
  $("menu").hidden = false;
};
$("controls").onclick = () => {
  $("manual").hidden = false;
};
$("close-manual").onclick = () => {
  $("manual").hidden = true;
};
$("sound").onchange = () => audio.mute(!$("sound").checked);
addEventListener("keydown", (e) => {
  if (mode === "handover") {
    if (["Escape", "Space", "Enter"].includes(e.code)) {
      e.preventDefault();
      handover.skip();
    }
    return;
  }
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code))
    e.preventDefault();
  keys[e.code] = true;
  if (!e.repeat) {
    if (e.code === "Escape" || e.code === "KeyP") {
      if (mode === "briefing") start();
      else pause();
    }
    if (e.code === "KeyF") {
      if (mode === "drive") ground.emp();
      else shoot(true);
    }
    if (e.code === "KeyR" && mode === "drive") ground.resetRoad();
  }
});
addEventListener("keyup", (e) => (keys[e.code] = false));
addEventListener("blur", () => {
  for (const k in keys) keys[k] = false;
  mouse.fire = false;
  mouse.steering = false;
  for (const k in touch) touch[k] = typeof touch[k] === "boolean" ? false : 0;
  if (mode === "play" || mode === "drive" || mode === "cave" || mode === "roof") pause();
});
document.addEventListener("visibilitychange", () => {
  if (audio.ctx) (document.hidden ? audio.ctx.suspend() : audio.ctx.resume()).catch(() => {});
  if (document.hidden && ["play", "drive", "cave", "roof"].includes(mode)) pause();
});
$("game").addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse" && (mode === "play" || mode === "drive")) {
    if (mode === "drive" && !mouse.steering) return;
    if (mode === "drive") {
      mouse.x = clamp((e.clientX - mouse.steerOrigin) / Math.min(innerWidth * 0.22, 240), -1, 1);
      return;
    }
    mouse.x = clamp((e.clientX / innerWidth - 0.5) * 2, -1, 1);
    mouse.y = clamp((0.5 - e.clientY / innerHeight) * 2, -1, 1);
    mouse.active = true;
  }
});
$("game").addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse") return;
  if (e.button === 0) {
    mouse.fire = true;
    if (mode === "drive") ground.emp();
  }
  if (e.button === 2) {
    if (mode === "drive") {
      mouse.steering = true;
      mouse.steerOrigin = e.clientX;
      mouse.x = 0;
    } else shoot(true);
  }
});
addEventListener("pointerup", (e) => {
  if (e.button === 0) mouse.fire = false;
  if (e.button === 2) {
    mouse.steering = false;
    mouse.x = 0;
  }
});
addEventListener("pointercancel", () => {
  mouse.fire = false;
  mouse.steering = false;
  mouse.x = 0;
});
addEventListener("contextmenu", (e) => e.preventDefault());
let stickId = null;
const stick = $("stick"),
  knob = stick.firstElementChild;
function stickMove(e) {
  const b = stick.getBoundingClientRect(),
    r = b.width * 0.38;
  touch.x = clamp((e.clientX - b.left - b.width / 2) / r, -1, 1);
  touch.y = clamp((b.top + b.height / 2 - e.clientY) / r, -1, 1);
  knob.style.transform = `translate(${touch.x * r}px,${-touch.y * r}px)`;
}
stick.onpointerdown = (e) => {
  stickId = e.pointerId;
  stick.setPointerCapture(e.pointerId);
  stickMove(e);
};
stick.onpointermove = (e) => {
  if (e.pointerId === stickId) stickMove(e);
};
stick.onpointerup =
  stick.onpointercancel =
  stick.onlostpointercapture =
    () => {
      stickId = null;
      touch.x = touch.y = 0;
      knob.style.transform = "";
    };
document.querySelectorAll("[data-hold]").forEach((b) => {
  const k = b.dataset.hold;
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId);
    touch[k] = true;
  };
  b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => (touch[k] = false);
});
$("touch-missile").onpointerdown = () => shoot(true);
function input() {
  const pad = Array.from(navigator.getGamepads?.() || []).find(Boolean),
    dead = (v) => (Math.abs(v || 0) < 0.13 ? 0 : v);
  let x = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0),
    y = (keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0);
  if (!x && !y && mouse.active) {
    x = mouse.x;
    y = mouse.y;
  }
  if (stickId !== null) {
    x = touch.x;
    y = touch.y;
  }
  let yaw = 0,
    roll = (keys.KeyQ ? 1 : 0) - (keys.KeyE ? 1 : 0),
    throttle = (keys.KeyW || touch.up ? 1 : 0) - (keys.KeyS || touch.down ? 1 : 0),
    boost = keys.ShiftLeft || touch.boost,
    fire = keys.Space || mouse.fire || touch.fire;
  if (pad) {
    const px = dead(pad.axes[0]),
      py = -dead(pad.axes[1]);
    if (px || py) {
      x = px;
      y = py;
      mouse.active = false;
    }
    yaw = dead(pad.axes[2]);
    roll += (pad.buttons[4]?.pressed ? 1 : 0) - (pad.buttons[5]?.pressed ? 1 : 0);
    throttle += (pad.buttons[12]?.pressed ? 1 : 0) - (pad.buttons[13]?.pressed ? 1 : 0);
    boost ||= pad.buttons[6]?.pressed;
    fire ||= pad.buttons[7]?.pressed;
    if (pad.buttons[0]?.pressed) shoot(true);
    const p = pad.buttons[9]?.pressed;
    if (p && !gamepadPause) {
      if (mode === "menu") beginBriefing();
      else if (mode === "briefing") start();
      else pause();
    }
    gamepadPause = p;
  }
  return { x, y, yaw, roll, throttle, boost, fire };
}
const feedback = new PlayerFeedback(audio);
const ground = new GroundLevel({
  feedback,
  scene,
  camera,
  world,
  audio,
  keys,
  mouse,
  onMode: (value) => (mode = value),
  onExit: () => $("exit").click(),
});
function beginGround() {
  cave.hide();
  roof.hide();
  player.visible = false;
  for (const a of [enemies, shots]) while (a.length) remove(a, 0);
  for (const r of mission.relays) r.mesh.visible = false;
  for (const r of world.rings) r.visible = false;
  $("menu").hidden = true;
  $("hud").hidden = true;
  $("briefing").hidden = true;
  $("next-level").hidden = true;
  ground.begin();
}
$("start-ground").onclick = beginGround;
const cave = new CaveLevel({ camera, audio, keys, onMode: (value) => (mode = value) });
function beginCave() {
  handover.cancel();
  ground.hide();
  roof.hide();
  player.visible = false;
  for (const a of [enemies, shots]) while (a.length) remove(a, 0);
  $("menu").hidden = true;
  $("hud").hidden = true;
  $("briefing").hidden = true;
  $("next-level").hidden = true;
  cave.begin();
}
$("start-cave").onclick = beginCave;
const roof = new RooftopLevel({
  camera,
  audio,
  keys,
  scene,
  world,
  renderer,
  onMode: (value) => (mode = value),
});
function beginRoof() {
  handover.cancel();
  ground.hide();
  cave.hide();
  player.visible = false;
  for (const a of [enemies, shots]) while (a.length) remove(a, 0);
  for (const r of mission.relays) r.mesh.visible = false;
  for (const r of world.rings) r.visible = false;
  $("menu").hidden = true;
  $("hud").hidden = true;
  $("briefing").hidden = true;
  $("next-level").hidden = true;
  roof.begin();
}
$("start-roof").onclick = beginRoof;
// After the Batcave trace the same button continues to the Kessler rooftops.
$("next-level").onclick = () =>
  mode.startsWith("drive") ? beginCave() : mode.startsWith("cave") ? beginRoof() : beginGround();
const handover = new ChapterHandover({
  ground,
  camera,
  player,
  flight,
  world,
  audio,
  prepare: () => {
    for (const k in keys) keys[k] = false;
    mouse.fire = false;
    mouse.steering = false;
    player.visible = false;
    for (const a of [enemies, shots]) while (a.length) remove(a, 0);
    for (const r of mission.relays) r.mesh.visible = false;
    for (const r of world.rings) r.visible = false;
    ground.car.reset();
    ground.group.visible = true;
    ground.phase = "briefing";
    ground.vehicle.position.copy(ground.car.position);
    ground.vehicle.rotation.set(0, 0, 0);
    ground.routeScenes.restorePower(0);
  },
  complete: () => ground.start({ handover: true }),
  exit: () => $("exit").click(),
});
const camOffset = new T.Vector3(),
  camBase = new T.Vector3(),
  look = new T.Vector3(),
  temp = new T.Vector3();
const minimap = new Minimap($("radar").querySelector("canvas"), world.buildings);
function update(dt, wallDt = dt) {
  if (mode === "handover") {
    const pad = Array.from(navigator.getGamepads?.() || []).find(Boolean);
    const pressed = !!pad?.buttons[9]?.pressed;
    if (pressed && !handover.padPressed) handover.skip();
    handover.padPressed = pressed;
    // A timed cinematic: run on real time so slow devices are not held in it
    // for minutes. Hidden tabs already pause it inside update().
    handover.update(Math.min(wallDt, 0.5));
    return;
  }
  if (mode.startsWith("drive")) {
    ground.update(dt, wallDt);
    return;
  }
  if (mode.startsWith("cave")) {
    cave.update(dt, wallDt);
    return;
  }
  if (mode.startsWith("roof")) {
    roof.update(dt, wallDt);
    // The rooftops are part of the city: keep its sky, snow, moon and grade alive.
    world.update(dt, camera.position, t);
    world.moon.position.copy(camera.position).add(new T.Vector3(500, 900, -2100));
    grade.uniforms.time.value = t;
    return;
  }
  const controls = input();
  if (mode === "play") {
    if (Math.hypot(flight.position.x, flight.position.z) > 3000) {
      const home = Math.atan2(flight.position.x, flight.position.z),
        delta = Math.atan2(Math.sin(home - flight.yaw), Math.cos(home - flight.yaw));
      controls.x = clamp(-delta * 2, -1, 1);
      controls.boost = false;
    }
    elapsed += wallDt;
    score += 0;
    missileCooldown = Math.max(0, missileCooldown - dt);
    flight.update(dt, controls);
    if (Math.hypot(flight.position.x, flight.position.z) > 3150) {
      notice("CITY PERIMETER · RETURNING TO GOTHAM", 2);
    }
    for (const b of world.buildings)
      if (insideBuilding(flight.position, b)) {
        damage(8);
        flight.recoverFrom(b);
        notice("PROXIMITY ALERT · AUTO RECOVERY", 2);
        break;
      }
    if (flight.position.y <= 16) {
      damage(4);
      flight.position.y = 24;
      flight.pitch = 0.2;
    }
    for (const r of world.rings)
      if (r.visible && r.position.distanceTo(flight.position) < 25) {
        flight.health = Math.min(100, flight.health + 25);
        score += 150;
        r.visible = false;
        setTimeout(() => (r.visible = true), 30000);
        notice("WAYNE RESUPPLY · ARMOR RESTORED");
      }
    player.position.copy(flight.position);
    player.quaternion.copy(flight.quaternion);
    modelPivot.rotation.set(0, 0, 0);
    flame.scale.y = (controls.boost ? 2.5 : 1) * (1 + Math.random() * 0.3);
    flame.scale.x = 1 + Math.random() * 0.15;
    flame.visible = true;
    // Twin turbine flame: orange inner core pulses with speed
    flame2.scale.y = (controls.boost ? 1.8 : 0.8) * (1 + Math.random() * 0.4);
    flame2.material.opacity = controls.boost ? 0.7 : 0.3 + flight.speed / 200;
    flame2.visible = true;
    target = null;
    let best = 0.91;
    for (const e of [...enemies, ...mission.remaining]) {
      const direction = temp.subVectors(e.mesh.position, flight.position);
      const distance = direction.length(),
        dot = direction.normalize().dot(flight.forward);
      if (dot > best && distance < 700) {
        best = dot;
        target = e;
      }
    }
    if (controls.fire) shoot();
    spawnTimer -= dt;
    if (
      mission.phase !== "patrol" &&
      mission.phase !== "defend" &&
      spawnTimer <= 0 &&
      enemies.filter((e) => e.kind !== "bomber").length < 2
    ) {
      spawn();
      spawnTimer = mission.phase === "defend" ? 12 : 18;
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.age += dt;
      if (e.kind === "bomber") {
        const to = new T.Vector3().subVectors(e.destination, e.mesh.position);
        if (to.length() < 18) {
          burst(e.destination);
          e.hp = 0;
          mission.impact();
          notice("GORDON / Shelter hit. City grid integrity falling.", 6);
          remove(enemies, i);
          continue;
        }
        e.mesh.lookAt(e.destination);
        e.mesh.position.addScaledVector(to.normalize(), dt * 12);
        continue;
      }
      const attack = updateEnemy(e, flight, dt);
      if (attack) {
        const m = new T.Mesh(shotGeo, hostileMat);
        m.position.copy(e.mesh.position);
        m.scale.setScalar(1.4);
        scene.add(m);
        shots.push({ mesh: m, velocity: attack.multiplyScalar(95), life: 5, enemy: true });
      }
      if (!e.guard && e.mesh.position.distanceTo(flight.position) > 1100) remove(enemies, i);
    }
    updateProjectiles(dt);
    if (mode !== "play") return;
    const previousPhase = mission.phase;
    const raid = mission.update(wallDt, elapsed, enemies.filter((e) => e.kind === "bomber").length);
    if (mission.phase !== previousPhase) {
      chapterCard(
        mission.phase === "defend" ? "03 / FINAL ATTACK" : "02 / INTERCEPTION",
        mission.phase === "defend" ? "Hold the evacuation corridor" : "Break the rogue network",
      );
      notice(
        mission.phase === "defend"
          ? "GORDON / Relays offline. Final evacuation underway. Stop the last three bombers."
          : "ALFRED / Attack source identified. Disable the three red command relays.",
        8,
      );
    }
    if (raid) spawnBomber(raid);
    if (mission.city <= 0) {
      finish(
        false,
        "The heating grid has collapsed. Intercept bombers before they reach the shelters.",
      );
      return;
    }
    const outcome = mission.outcome(elapsed, enemies.filter((e) => e.kind === "bomber").length);
    if (outcome) {
      finish(
        outcome === "won",
        outcome === "won"
          ? "Final attack contained. Evacuation complete. Take the override to Gordon in Chapter II."
          : "The evacuation window closed. Disable all three relays and contain the final raid before time runs out.",
      );
      return;
    }
    camOffset
      .set(0, 9, 29 + (flight.speed - 65) * 0.06)
      .applyQuaternion(
        new T.Quaternion().setFromEuler(new T.Euler(flight.pitch * 0.4, flight.yaw, 0, "YXZ")),
      )
      .add(flight.position);
    if (launchTime < LAUNCH_REVEAL) {
      launchTime += dt;
      if (Object.values(keys).some(Boolean) || mouse.active || touch.fire || touch.boost)
        launchTime = LAUNCH_REVEAL;
      const p = Math.min(1, launchTime / LAUNCH_REVEAL);
      const ease = p * p * (3 - 2 * p);
      launchEye.copy(launchOffset).applyQuaternion(flight.quaternion).add(flight.position);
      camBase.lerpVectors(launchEye, camOffset, ease);
      camera.position.copy(camBase);
    } else {
      // Smooth the rig's own position, then copy it, so the hit shake that
      // feedback.update adds afterwards never feeds back into the next lerp.
      camBase.lerp(camOffset, 1 - Math.exp(-dt * 5));
      camera.position.copy(camBase);
    }
    // Camera shake from damage — decays over time
    if (shakeIntensity > 0.01) {
      camera.position.x += (Math.random() - 0.5) * shakeIntensity;
      camera.position.y += (Math.random() - 0.5) * shakeIntensity * 0.6;
      shakeIntensity *= Math.exp(-shakeDecay * dt);
    }
    look.copy(flight.position).addScaledVector(flight.forward, 70);
    camera.up.set(-Math.sin(flight.roll * 0.12), 1, 0);
    camera.lookAt(look);
    camera.fov += (58 + (controls.boost ? 9 : 0) - camera.fov) * dt * 2;
    camera.updateProjectionMatrix();
    // Damage flash decay
    if (damageFlash > 0) {
      damageFlash = Math.max(0, damageFlash - dt * 2);
      $("hud").style.setProperty("--damage-flash", damageFlash.toFixed(2));
    }
    const left = Math.max(0, Math.ceil(FLIGHT_DURATION - elapsed));
    $("timer").textContent =
      `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
    $("hp").textContent = `${Math.round(flight.health)}%`;
    $("health").style.width = flight.health + "%";
    $("speed").textContent = Math.round(flight.speed * 2);
    $("alt").textContent = Math.round(flight.position.y);
    $("kills").textContent = String(kills).padStart(2, "0");
    $("score").textContent = String(score).padStart(6, "0") + " PTS";
    $("weapon").textContent =
      missileCooldown > 0
        ? `MISSILE REARMING · ${missileCooldown.toFixed(1)}s`
        : "CANNONS READY · MISSILES ONLINE";
    $("crosshair").classList.toggle("lock", !!target);
    const liveTarget = target && target.hp > 0;
    $("crosshair").classList.toggle("confirmed", t < hitUntil);
    $("target-label").textContent = liveTarget
      ? `${target.kind === "relay" ? "COMMAND RELAY" : target.kind === "bomber" ? "HEAVY BOMBER" : target.kind === "escort" ? "ESCORT" : "INTERCEPTOR"} · ${Math.round(target.mesh.position.distanceTo(flight.position))} M · FIRE`
      : t < hitUntil
        ? "HIT CONFIRMED"
        : "";
    $("target-armour").hidden = !liveTarget;
    if (liveTarget) {
      const percent = clamp(
        (target.hp / (target.kind === "relay" ? 12 : target.kind === "bomber" ? 9 : 2)) * 100,
        0,
        100,
      );
      $("target-armour").firstElementChild.style.width = percent + "%";
      $("target-armour").setAttribute("aria-label", `Target armour ${Math.ceil(percent)} percent`);
    }
    noticeTimer -= dt;
    if (noticeTimer <= 0) $("message").style.opacity = 0;
    $("attack-warning").hidden = !enemies.some((e) => e.ai?.phase === "warning");
    updateMissionHUD();
    minimap.update(flight, mission, enemies, world.rings, t);
  } else if (mode === "briefing") {
    updateBriefing(dt);
  } else if (mode === "menu") {
    player.position.set(0, 450, 0);
    player.rotation.set(0, 0, 0);
    modelPivot.rotation.set(0.95, 0, -0.12 + Math.sin(t * 0.2) * 0.06);
    camera.position.set(-24, 438, 48);
    camera.up.set(0, 1, 0);
    camera.lookAt(-15, 438, 0);
    world.moon.position
      .copy(camera.position)
      .add(temp.subVectors(player.position, camera.position).multiplyScalar(15));
    world.moon.scale.set(330, 330, 1);
    flame.visible = false;
  }
  if (mode !== "menu") {
    world.moon.position.copy(camera.position).add(new T.Vector3(500, 900, -2100));
    world.moon.scale.set(460, 460, 1);
  }
  if (mode === "play" || mode === "menu" || mode === "briefing") {
    world.update(dt, player.position, t);
    grade.uniforms.time.value = t;
    // Update pooled particles into the buffer attributes
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (i < particlePool.length) {
        const p = particlePool[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vx *= 0.97;
        p.vy *= 0.97;
        p.vz *= 0.97;
        const lifeRatio = Math.max(0, p.life / p.maxLife);
        particlePositions[i * 3] = p.x;
        particlePositions[i * 3 + 1] = p.y;
        particlePositions[i * 3 + 2] = p.z;
        particleSizes[i] = p.size * (1 + (1 - lifeRatio) * 0.5);
        particleOpacities[i] = lifeRatio;
        particleColors[i * 3] = p.r;
        particleColors[i * 3 + 1] = p.g;
        particleColors[i * 3 + 2] = p.b;
      } else {
        particleSizes[i] = 0;
        particleOpacities[i] = 0;
      }
    }
    // Remove dead particles from the front
    while (particlePool.length > 0 && particlePool[0].life <= 0) particlePool.shift();
    particleGeo.attributes.position.needsUpdate = true;
    particleGeo.attributes.size.needsUpdate = true;
    particleGeo.attributes.opacity.needsUpdate = true;
    particleGeo.attributes.color.needsUpdate = true;
    particleGeo.setDrawRange(0, Math.max(particlePool.length, 1));
    // Update shockwave rings
    for (const sw of shockwaves) {
      if (sw.life <= 0) {
        sw.mesh.visible = false;
        continue;
      }
      sw.life -= dt;
      const progress = 1 - sw.life / sw.maxLife;
      const scale = 0.5 + progress * 12;
      sw.mesh.scale.set(scale, scale, scale);
      sw.mesh.material.opacity = 0.5 * (1 - progress);
      // Face the camera
      sw.mesh.quaternion.copy(camera.quaternion);
    }
  }
  audio.update(flight.speed, mode === "play");
}
const sampler = new FpsSampler(2);
function frame(now) {
  requestAnimationFrame(frame);
  const { dt, wallDt, stalled } = frameStep((now - last) / 1000);
  last = now;
  t += dt;
  update(dt, wallDt);
  const remaining =
    mode === "drive"
      ? 300 - ground.car.elapsed
      : mode === "play"
        ? FLIGHT_DURATION - elapsed
        : Infinity;
  audio.missionMix({
    driving: mode === "drive",
    speed: ground.car.speed,
    boost: ground.boosting,
    danger:
      ground.pursuitState === "warning" ||
      ground.pursuitState === "attack" ||
      ground.strikeTime > 0 ||
      ground.ambushState === "active",
    remaining,
  });
  $("timer").dataset.clockState = mode === "play" ? clockState(remaining) : "normal";
  $("drive-time").dataset.clockState = mode === "drive" ? clockState(remaining) : "normal";
  document.body.classList.toggle(
    "jet-boosting",
    mode === "drive" && ground.boosting && ground.car.speed > 15,
  );
  feedback.update(camera, mode === "play" || mode === "drive");
  // A 0x0 window (minimised, mid-rotation, hidden pane) leaves the composer's
  // render targets empty; drawing into them only spams GL errors.
  if (!innerWidth || !innerHeight || document.hidden || contextLost) return;
  renderer.info.reset();
  const activeScene = mode.startsWith("cave") ? cave.scene : scene;
  renderPass.scene = activeScene;
  if (low) renderer.render(activeScene, camera);
  else composer.render();
  const sample = sampler.push(wallDt, stalled);
  if (sample === null) return;
  fps = sample;
  if ($("quality").value !== "auto" || !["play", "drive", "cave", "roof"].includes(mode)) return;
  if (low) {
    const ratio = nextPixelRatio(renderer.getPixelRatio(), fps, {
      floor: 0.6,
      ceil: Math.min(devicePixelRatio, 1),
    });
    if (ratio !== renderer.getPixelRatio()) {
      renderer.setPixelRatio(ratio);
      composer.setSize(innerWidth, innerHeight);
    }
  } else if (fps < 42) {
    low = true;
    renderer.setPixelRatio(Math.min(1, 1280 / innerWidth));
    bloom.enabled = false;
    world.setQuality(true);
    composer.setSize(innerWidth, innerHeight);
  }
  // Emergency tier: below 20 FPS, kill the grade pass and reduce particles
  if (fps < 20 && grade.uniforms.strength.value > 0) {
    grade.uniforms.strength.value = 0;
    // Reduce particle count for low-end hardware
    particleGeo.setDrawRange(0, Math.min(particlePool.length, 200));
  } else if (fps >= 35 && grade.uniforms.strength.value === 0) {
    grade.uniforms.strength.value = 1;
  }
}
addEventListener("resize", () => {
  if (!innerWidth || !innerHeight) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});
window.__batwing = {
  get ready() {
    return ready;
  },
  get state() {
    return {
      mode,
      elapsed,
      city: mission.city,
      relays: mission.disabled,
      health: flight.health,
      score,
      kills,
      enemies: enemies.length,
      shots: shots.length,
      position: flight.position.toArray(),
      fps,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      modelLoaded: !!aircraft,
      groundReady: ground.ready,
      groundPhase: ground.phase,
      groundHealth: ground.car.health,
      groundCheckpoint: ground.car.checkpoint,
      groundTime: ground.car.elapsed,
      groundPosition: ground.car.position.toArray(),
      cavePhase: cave.phase,
      caveStage: cave.stage,
      roofPhase: roof.phase,
      roofStage: roof.mission.stage,
      roofModel: roof.modelState,
      contextLost,
    };
  },
  start,
  pause,
};
if (testMode)
  Object.assign(window.__batwing, {
    step: update,
    flight,
    world,
    mission,
    shoot,
    spawn,
    spawnBomber,
    enemies,
    finish,
    beginBriefing,
    ground,
    beginGround,
    handover,
    camera,
    cave,
    beginCave,
    roof,
    beginRoof,
  });

function beginBriefing() {
  clearPresentation();
  audio.stopVoice();
  ground.hide();
  cave.hide();
  roof.hide();
  $("next-level").hidden = true;
  if (!ready) return;
  mode = "briefing";
  briefingTime = 0;
  briefingChapter = -1;
  player.visible = false;
  $("menu").hidden = true;
  $("hud").hidden = true;
  $("pause-menu").hidden = true;
  $("briefing").hidden = false;
  mission.reset();
  audio.start();
  audio.preloadVoices();
}
function updateBriefing(dt) {
  if (document.hidden) return;
  briefingTime += dt;
  const chapter = Math.min(2, Math.floor(briefingTime / 7.6));
  const shot = BRIEFING[chapter];
  if (chapter !== briefingChapter) {
    briefingChapter = chapter;
    $("brief-title").textContent = shot.title;
    $("brief-text").textContent = shot.text;
    $("brief-speaker").textContent = shot.speaker;
    audio.speak(shot.voice);
    $("brief-location").textContent = shot.location;
    document
      .querySelectorAll(".brief-chapters i")
      .forEach((el, i) => el.classList.toggle("active", i === chapter));
    const panel = document.querySelector(".cinema-copy");
    panel.style.animation = "none";
    void panel.offsetWidth;
    panel.style.animation = "";
  }
  const progress = (briefingTime % 7.6) / 7.6;
  camera.position
    .copy(shot.eye)
    .add(new T.Vector3(progress * 75, Math.sin(progress * Math.PI) * 12, -progress * 30));
  camera.up.set(0, 1, 0);
  camera.fov = 58;
  camera.updateProjectionMatrix();
  camera.lookAt(shot.target);
  player.position.copy(camera.position);
  if (briefingTime >= 22.8) start();
}
function spawnBomber(site) {
  if (enemies.filter((e) => e.kind === "bomber").length >= 3) return;
  const mesh = createBomber();
  mesh.scale.setScalar(1.35);
  const destination = new T.Vector3(site.x, site.y, site.z);
  const approach = new T.Vector3(flight.position.x - site.x, 0, flight.position.z - site.z);
  if (approach.length() < 1) approach.set(0, 0, 1);
  approach.normalize();
  mesh.position.copy(destination).addScaledVector(approach, 1050);
  mesh.position.y = Math.min(370, site.y + 60);
  scene.add(mesh);
  enemies.push({
    mesh,
    hp: 9,
    age: 0,
    kind: "bomber",
    name: site.name,
    destination,
  });
  const bomber = enemies[enemies.length - 1];
  const escort = enemies.find((e) => e.kind !== "bomber" && !e.guard);
  if (escort) {
    escort.kind = "escort";
    escort.guard = bomber;
    escort.ai = null;
    // Existing aircraft fly into formation rather than teleporting or raising the cap.
  }
  notice(
    `GORDON / Bomber inbound to ${site.name}.${escort ? " Escort detected." : ""} Intercept it.`,
    7,
  );
}
function updateProjectiles(dt) {
  for (let i = shots.length - 1; i >= 0; i--) {
    const shot = shots[i],
      prev = shot.mesh.position.clone();
    if (
      shot.missile &&
      (enemies.includes(shot.target) || mission.remaining.includes(shot.target))
    ) {
      const desired = new T.Vector3()
        .subVectors(shot.target.mesh.position, shot.mesh.position)
        .normalize()
        .multiplyScalar(260);
      shot.velocity.lerp(desired, 1 - Math.exp(-dt * 5));
      shot.mesh.quaternion.setFromUnitVectors(
        new T.Vector3(0, 0, 1),
        shot.velocity.clone().normalize(),
      );
    }
    shot.mesh.position.addScaledVector(shot.velocity, dt);
    shot.life -= dt;
    let hit = false;
    if (shot.enemy) {
      if (segmentDistance(flight.position, prev, shot.mesh.position) < 6) {
        damage(3);
        hit = true;
      }
    } else
      for (const victim of [...enemies, ...mission.remaining]) {
        const radius = victim.kind === "relay" ? 15 : victim.kind === "bomber" ? 13 : 7;
        if (segmentDistance(victim.mesh.position, prev, shot.mesh.position) < radius) {
          victim.hp -= shot.missile ? 5 : 1;
          hitUntil = t + 0.2;
          audio.hit();
          hit = true;
          if (victim.hp <= 0) {
            burst(victim.mesh.position);
            if (victim.kind === "relay") {
              victim.mesh.visible = false;
              score += 1000;
              feedback.reward("RELAY DISABLED · +1000", flight.position);
              notice(
                `ALFRED / ${victim.name} relay disabled. ${mission.disabled} of 3 offline.`,
                6,
              );
            } else {
              const bomber = victim.kind === "bomber";
              remove(enemies, enemies.indexOf(victim));
              kills++;
              score += bomber ? 750 : 250;
              feedback.reward(bomber ? "BOMBER DOWN · +750" : "DRONE DOWN · +250", flight.position);
              notice(
                bomber
                  ? "GORDON / Bomber destroyed. Shelter is safe. +750"
                  : "DRONE NEUTRALIZED / +250",
                bomber ? 5 : 1.5,
              );
            }
          }
          break;
        }
      }
    if (hit || shot.life <= 0) remove(shots, i);
  }
}
function updateMissionHUD() {
  world.setGridIntegrity(mission.city);
  const objective = mission.objective(flight.position, enemies),
    bomber = objective?.kind === "bomber";
  $("district-name").textContent = districtAt(flight.position.x, flight.position.z);
  $("mission-order").textContent =
    mission.phase === "patrol"
      ? "PATROL / GET YOUR BEARINGS"
      : bomber
        ? "INTERCEPT INBOUND BOMBER"
        : mission.disabled < 3
          ? "DISABLE COMMAND RELAYS"
          : "DEFEND THE EVACUATION";
  $("mission-detail").textContent =
    mission.phase === "patrol"
      ? "Enjoy the skyline. An incoming transmission will identify the threat."
      : bomber
        ? `${objective.name} under threat. ${Math.ceil(objective.mesh.position.distanceTo(objective.destination) / 12)}s to impact.`
        : mission.disabled < 3
          ? "Destroy the red uplinks. Cannons and homing missiles both work."
          : "Three final bombers. No reinforcements. Clear the evacuation corridor.";
  const threat = $("bomber-threat");
  $("mission-detail").hidden = !!bomber;
  $("mission-hud").classList.toggle("has-bomber", !!bomber);
  threat.hidden = !bomber;
  if (bomber) {
    const seconds = Math.max(
      0,
      Math.ceil(objective.mesh.position.distanceTo(objective.destination) / 12),
    );
    $("bomber-eta").textContent =
      `${seconds <= 25 ? "FINAL APPROACH" : "BOMBER INBOUND"} · ${seconds}s`;
    $("bomber-route").textContent = objective.name;
    $("bomber-progress").style.width = Math.max(0, Math.min(100, (seconds / 88) * 100)) + "%";
    threat.classList.toggle("critical", seconds <= 25);
  }
  $("city-value").textContent = mission.city + "%";
  $("city-bar").style.width = mission.city + "%";
  $("city-bar").style.background = mission.city < 40 ? "#ff7358" : "#ddbc7b";
  $("evac-status").textContent =
    mission.phase === "defend"
      ? `PHASE 3 / HOLD ${Math.max(0, Math.ceil(FINAL_DEFENCE - (elapsed - mission.finalStarted)))}s · RAID ${mission.finalRaids}/3`
      : `${mission.phase === "patrol" ? "01 / PATROL" : "02 / INTERCEPTION"} · RELAYS ${mission.disabled}/3`;
  $("objective-marker").hidden = !objective;
  if (objective) {
    const projected = objective.mesh.position.clone().project(camera);
    const behind =
      objective.mesh.position
        .clone()
        .sub(camera.position)
        .dot(camera.getWorldDirection(new T.Vector3())) < 0;
    let x = projected.x,
      y = projected.y;
    if (behind) {
      x = -Math.sign(x || 1) * 1.3;
      y = 0;
    }
    $("objective-marker").style.left =
      clamp((x * 0.5 + 0.5) * innerWidth, 75, innerWidth - 75) + "px";
    $("objective-marker").style.top =
      clamp((-0.5 * y + 0.5) * innerHeight, 145, innerHeight - 125) + "px";
    $("objective-name").textContent =
      (behind ? "TURN / " : "") + (bomber ? "BOMBER" : objective.name);
    $("objective-distance").textContent =
      Math.round(objective.mesh.position.distanceTo(flight.position)) + " M";
  }
}

requestAnimationFrame(frame);
