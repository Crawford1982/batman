import { TheatreBlock } from "./theatre-block.js";
import { createDistricts, districtAt, overlapsKessler, reservedPlot } from "./districts.js";
import * as T from "three";
import { installHeightFog, installWindowShader } from "./lighting.js";
import { createSkyline } from "./skyline.js";
export function rng(seed = 1989) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
export function createWorld(scene) {
  const rand = rng(),
    buildings = [],
    dummy = new T.Object3D();
  // 1989 Gotham: oppressive, near-black sky with a sickly industrial haze.
  // Anton Furst's palette — deep charcoal, oxidised copper, sodium-vamber.
  scene.background = new T.Color("#030508");
  installHeightFog();
  scene.fog = new T.FogExp2("#0a0f08", 0.0019);
  // 1989 Gotham sky: Anton Furst's palette — sickly green-brown smog near
  // the horizon, near-black above, with a low cold moon. No stars visible
  // through the industrial haze; the sky is a ceiling, not a void.
  const sky = new T.Mesh(
    new T.SphereGeometry(3300, 32, 20),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { time: { value: 0 } },
      vertexShader:
        "varying vec3 vPos; void main(){vPos=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 vPos; uniform float time;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  vec3 d=normalize(vPos);
  float h=max(d.y,0.);
  vec2 uv=d.xz/(max(d.y,.08))*1.4+vec2(time*.001,0);
  float n=noise(uv)*.5+noise(uv*2.)*.25+noise(uv*4.)*.125;
  // 1989 palette: near-black zenith, sickly green-brown horizon smog
  vec3 zenith=vec3(.012,.014,.018);
  vec3 horizon=vec3(.06,.055,.035);
  vec3 col=mix(horizon,zenith,pow(h,.35));
  // Industrial cloud layer — subtle, moving, oppressive
  col+=vec3(.025,.022,.012)*smoothstep(.3,.65,n)*smoothstep(.01,.18,h);
  // Warm glow near the ground (city light pollution through smog)
  col+=vec3(.08,.055,.02)*exp(-h*6.)*smoothstep(.2,.6,n);
  gl_FragColor=vec4(col,1.);
}`,
    }),
  );
  scene.add(sky);
  // 1989 Gotham lighting: cold blue moonlight from above, sickly green
  // hemisphere fill (industrial smog), and warm sodium-vapor bounce from
  // the streets — the exact triad of Anton Furst's palette.
  scene.add(new T.HemisphereLight(0x4a5a3a, 0x0a0f08, 0.8));
  const moonlight = new T.DirectionalLight(0x8899bb, 1.6);
  moonlight.position.set(-520, 360, -700);
  scene.add(moonlight);
  // Sodium-vapor street glow from below — the amber that defines the 1989 look.
  const fill = new T.DirectionalLight(0xd4883a, 0.45);
  fill.position.set(120, -300, 90);
  scene.add(fill);
  const texCanvas = document.createElement("canvas");
  texCanvas.width = 128;
  texCanvas.height = 256;
  const c = texCanvas.getContext("2d");
  c.fillStyle = "#111c29";
  c.fillRect(0, 0, 128, 256);
  for (let y = 8; y < 256; y += 12)
    for (let x = 5; x < 128; x += 10) {
      c.fillStyle = rand() > 0.42 ? (rand() > 0.2 ? "#b39b68" : "#819eae") : "#192632";
      c.fillRect(x, y, 3, 5);
    }
  const facade = new T.CanvasTexture(texCanvas);
  facade.colorSpace = T.SRGBColorSpace;
  facade.anisotropy = 4;
  // 1989 Gotham building material: dark charcoal stone with warm window glow.
  // The emissive is driven by the window shader; the base is near-black stone
  // with a hint of oxidised copper (the Furst palette).
  const mat = new T.MeshStandardMaterial({
    color: 0x1a1e24,
    emissive: 0xffffff,
    emissiveIntensity: 0.65,
    roughness: 0.92,
    metalness: 0.08,
  });
  installWindowShader(mat);
  for (let x = -33; x <= 33; x++)
    for (let z = -33; z <= 33; z++) {
      if (Math.abs(x) <= 0 || Math.abs(z) <= 0 || rand() < 0.12 || reservedPlot(x * 95, z * 95))
        continue;
      const district = districtAt(x * 95, z * 95);
      const h =
        district === "TRICORNER DOCKS"
          ? 18 + rand() * 40
          : district === "OLD GOTHAM"
            ? 35 + rand() * 85
            : district === "THE NARROWS"
              ? 40 + rand() * 115
              : 65 + Math.pow(rand(), 1.5) * 185;
      buildings.push({
        x: x * 95 + (rand() - 0.5) * 18,
        z: z * 95 + (rand() - 0.5) * 18,
        w: 30 + rand() * 30,
        d: 30 + rand() * 30,
        h,
        seed: rand(),
        seed2: rand(),
      });
    }
  // Filtering after generation keeps the random sequence, so the rest of the
  // city is unchanged by the Kessler block.
  for (let i = buildings.length - 1; i >= 0; i--)
    if (overlapsKessler(buildings[i])) buildings.splice(i, 1);
  const geo = new T.BoxGeometry(1, 1, 1),
    blocks = new T.InstancedMesh(geo, mat, buildings.length),
    roofs = new T.InstancedMesh(
      geo,
      new T.MeshStandardMaterial({ color: 0x1c2228, roughness: 0.95, metalness: 0.1 }),
      buildings.length,
    ),
    tops = new T.InstancedMesh(geo, mat, buildings.length);
  buildings.forEach((b, i) => {
    dummy.position.set(b.x, b.h / 2, b.z);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    blocks.setMatrixAt(i, dummy.matrix);
    const district = districtAt(b.x, b.z);
    blocks.setColorAt(
      i,
      new T.Color(
        district === "OLD GOTHAM"
          ? 0x2a2520  // warm dark stone (cathedral district)
          : district === "TRICORNER DOCKS"
            ? 0x1e2428  // industrial dark steel
            : district === "THE NARROWS"
              ? 0x25202a  // dark brick with purple undertone
              : 0x202530  // Midtown: cold dark stone
      ),
    );
    dummy.position.y = b.h + 0.6;
    dummy.scale.set(b.w + 1, 1.2, b.d + 1);
    dummy.updateMatrix();
    roofs.setMatrixAt(i, dummy.matrix);
    // Silhouette families. Setback towers step in twice, slabs carry a
    // rooftop plant room at one corner, Deco towers get a tapered cap, low
    // commercial blocks stay flat with a parapet.
    const family =
      b.h > 185 && b.seed > 0.84 ? "deco" : b.h > 110 ? "setback" : b.h > 40 ? "slab" : "low";
    b.family = family;
    if (family === "setback") {
      dummy.position.set(b.x, b.h + 7, b.z);
      dummy.scale.set(b.w * 0.72, 14, b.d * 0.72);
    } else if (family === "slab") {
      dummy.position.set(
        b.x + (b.seed - 0.5) * b.w * 0.5,
        b.h + 3.5,
        b.z + (b.seed2 - 0.5) * b.d * 0.5,
      );
      dummy.scale.set(b.w * 0.3, 6, b.d * 0.3);
    } else {
      dummy.position.set(b.x, b.h + 0.4, b.z);
      dummy.scale.set(b.w * 0.96, 0.2, b.d * 0.96);
    }
    dummy.updateMatrix();
    tops.setMatrixAt(i, dummy.matrix);
  });
  const setbacks = buildings.filter((b) => b.family === "setback"),
    decos = buildings.filter((b) => b.family === "deco"),
    upper = new T.InstancedMesh(geo, mat, setbacks.length),
    caps = new T.InstancedMesh(
      new T.ConeGeometry(0.5, 1, 4, 1).rotateY(Math.PI / 4),
      new T.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.82, metalness: 0.3 }),
      decos.length,
    );
  setbacks.forEach((b, i) => {
    dummy.position.set(b.x, b.h + 14 + 6, b.z);
    dummy.scale.set(b.w * 0.45, 12, b.d * 0.45);
    dummy.updateMatrix();
    upper.setMatrixAt(i, dummy.matrix);
  });
  decos.forEach((b, i) => {
    const height = 12 + b.seed2 * 16;
    dummy.position.set(b.x, b.h + height / 2, b.z);
    dummy.scale.set(b.w * 0.82, height, b.d * 0.82);
    dummy.updateMatrix();
    caps.setMatrixAt(i, dummy.matrix);
  });
  // Rooftop clutter: water tanks and vent boxes, what you actually see from
  // the Batwing. Dark metal so they read as silhouette against lit streets.
  const tankBuildings = buildings.filter((b) => b.family !== "deco" && b.seed2 > 0.45),
    tanks = new T.InstancedMesh(
      new T.CylinderGeometry(0.5, 0.5, 1, 8),
      new T.MeshStandardMaterial({ color: 0x14181c, roughness: 0.7, metalness: 0.5 }),
      tankBuildings.length,
    ),
    vents = new T.InstancedMesh(
      geo,
      new T.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.8, metalness: 0.4 }),
      buildings.length * 2,
    );
  tankBuildings.forEach((b, i) => {
    const r = 1.6 + b.seed * 1.4;
    dummy.position.set(
      b.x + (0.5 - b.seed) * b.w * 0.7,
      b.h + 1.2 + r * 1.1,
      b.z + (b.seed2 - 0.5) * b.d * 0.7,
    );
    dummy.scale.set(r * 2, r * 2.2, r * 2);
    dummy.updateMatrix();
    tanks.setMatrixAt(i, dummy.matrix);
  });
  buildings.forEach((b, i) => {
    for (const k of [0, 1]) {
      const sx = 2 + b.seed * 2.5,
        sz = 1.5 + b.seed2 * 2;
      dummy.position.set(
        b.x + (k ? -0.5 : 0.5) * (0.3 + b.seed2 * 0.4) * b.w,
        b.h + 1.2 + 0.9,
        b.z + (k ? 0.5 : -0.5) * (0.3 + b.seed * 0.4) * b.d,
      );
      dummy.scale.set(sx, 1.8, sz);
      dummy.updateMatrix();
      vents.setMatrixAt(i * 2 + k, dummy.matrix);
    }
  });
  scene.add(blocks, roofs, tops, upper, caps, tanks, vents);
  const spireBuildings = buildings.filter((b) => b.h > 140 && rand() > 0.4),
    spires = [];
  const antennas = new T.InstancedMesh(
      new T.CylinderGeometry(0.3, 1, 28, 5),
      new T.MeshStandardMaterial({ color: 0x576879 }),
      spireBuildings.length,
    ),
    beacons = new T.InstancedMesh(
      new T.SphereGeometry(0.8, 5, 4),
      new T.MeshBasicMaterial({ color: 0xff594b }),
      spireBuildings.length,
    );
  spireBuildings.forEach((b, i) => {
    dummy.position.set(b.x, b.h + 19, b.z);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    antennas.setMatrixAt(i, dummy.matrix);
    dummy.position.y = b.h + 33;
    dummy.updateMatrix();
    beacons.setMatrixAt(i, dummy.matrix);
  });
  scene.add(antennas, beacons);
  // Spatial instance batches allow the GPU to skip whole distant city blocks.
  const cityCells = [];
  for (const source of [blocks, roofs, tops, upper, caps, tanks, vents, antennas, beacons]) {
    const cells = new Map(),
      matrix = new T.Matrix4(),
      color = new T.Color();
    for (let i = 0; i < source.count; i++) {
      source.getMatrixAt(i, matrix);
      const x = Math.floor(matrix.elements[12] / 700),
        z = Math.floor(matrix.elements[14] / 700),
        key = x + "," + z;
      if (!cells.has(key)) cells.set(key, { x: (x + 0.5) * 700, z: (z + 0.5) * 700, indices: [] });
      cells.get(key).indices.push(i);
    }
    scene.remove(source);
    for (const cell of cells.values()) {
      const mesh = new T.InstancedMesh(source.geometry, source.material, cell.indices.length);
      cell.indices.forEach((i, j) => {
        source.getMatrixAt(i, matrix);
        mesh.setMatrixAt(j, matrix);
        if (source.instanceColor) {
          source.getColorAt(i, color);
          mesh.setColorAt(j, color);
        }
      });
      mesh.computeBoundingSphere();
      scene.add(mesh);
      cityCells.push({ mesh, x: cell.x, z: cell.z });
    }
    source.dispose();
  }

  const ground = new T.Mesh(
    new T.PlaneGeometry(8000, 8000),
    new T.MeshStandardMaterial({
      color: 0x0a0c0e,
      metalness: 0.6,
      roughness: 0.35,
    }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  scene.add(ground);
  const streetMat = new T.MeshBasicMaterial({
      color: 0xd4a050,
      transparent: true,
      opacity: 0.12,
    }),
    roads = new T.InstancedMesh(new T.PlaneGeometry(2, 6600), streetMat, 134);
  let ri = 0;
  for (let i = -33; i <= 33; i++) {
    for (let axis = 0; axis < 2; axis++) {
      dummy.rotation.set(-Math.PI / 2, 0, (axis * Math.PI) / 2);
      dummy.position.set(axis ? 0 : i * 95 + 46, 0.1, axis ? i * 95 + 46 : 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      roads.setMatrixAt(ri++, dummy.matrix);
    }
  }
  scene.add(roads);
  dummy.rotation.set(0, 0, 0);

  const tower = new T.Group();
  tower.position.set(-270, 0, -380);
  // 1989 Wayne Tower: dark art deco limestone, warm from within
  const stone = new T.MeshStandardMaterial({
    color: 0x1a1e24,
    metalness: 0.15,
    roughness: 0.85,
    map: facade,
    emissiveMap: facade,
    emissive: 0x72889e,
    emissiveIntensity: 0.25,
  });
  for (let i = 0; i < 5; i++) {
    const m = new T.Mesh(new T.BoxGeometry(100 - i * 14, 60, 90 - i * 12), stone);
    m.position.y = 30 + i * 52;
    tower.add(m);
  }
  for (const x of [-32, 32]) {
    const m = new T.Mesh(new T.ConeGeometry(12, 70, 4), stone);
    m.position.set(x, 300, 0);
    tower.add(m);
  }
  scene.add(tower);
  buildings.push({ x: -270, z: -380, w: 100, d: 90, h: 290 });
  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 128;
  const sc = signCanvas.getContext("2d");
  sc.fillStyle = "#d4a050";
  sc.font = "500 50px serif";
  sc.textAlign = "center";
  sc.fillText("WAYNE", 256, 60);
  sc.font = "16px sans-serif";
  sc.fillText("ENTERPRISES", 256, 95);
  const sign = new T.Sprite(
    new T.SpriteMaterial({
      map: new T.CanvasTexture(signCanvas),
      transparent: true,
      opacity: 0.8,
    }),
  );
  sign.position.set(-270, 242, -333);
  sign.scale.set(66, 16, 1);
  scene.add(sign);
  const districts = createDistricts(scene, buildings);
  const moonCanvas = document.createElement("canvas");
  moonCanvas.width = 512;
  moonCanvas.height = 512;
  const mc = moonCanvas.getContext("2d");
  // 1989 Batman moon: huge, low, warm yellow-white with craters and atmosphere
  const moonGrad = mc.createRadialGradient(256, 256, 0, 256, 256, 249);
  moonGrad.addColorStop(0, "#f5e6c8");
  moonGrad.addColorStop(0.3, "#e8d4a8");
  moonGrad.addColorStop(0.7, "#d4b888");
  moonGrad.addColorStop(1, "#b89868");
  mc.fillStyle = moonGrad;
  mc.beginPath();
  mc.arc(256, 256, 249, 0, Math.PI * 2);
  mc.fill();
  mc.save();
  mc.clip();
  // Craters — the 1989 moon has visible texture
  for (let i = 0; i < 900; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      r = rand() * 27 + 1;
    const g = mc.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(62,83,98,${rand() * 0.24})`);
    g.addColorStop(1, "rgba(70,90,100,0)");
    mc.fillStyle = g;
    mc.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  mc.restore();
  const moon = new T.Sprite(
    new T.SpriteMaterial({
      map: new T.CanvasTexture(moonCanvas),
      fog: false,
      color: 0xf5e0b8,
    }),
  );
  moon.scale.set(520, 520, 1);
  moon.position.set(500, 650, -1900);
  scene.add(moon);
  // 1989 Gotham: industrial smog means almost no stars — just a few faint
  // pinpricks visible through the haze, not a clear-sky starfield.
  const starsGeo = new T.BufferGeometry(),
    stars = [];
  for (let i = 0; i < 80; i++) {
    stars.push((rand() - 0.5) * 6000, 600 + rand() * 1800, (rand() - 0.5) * 6000);
  }
  starsGeo.setAttribute("position", new T.Float32BufferAttribute(stars, 3));
  scene.add(
    new T.Points(
      starsGeo,
      new T.PointsMaterial({
        color: 0x8899aa,
        size: 1.5,
        transparent: true,
        opacity: 0.25,
        fog: false,
      }),
    ),
  );
  const flakeCanvas = document.createElement("canvas");
  flakeCanvas.width = 32;
  flakeCanvas.height = 32;
  const fc = flakeCanvas.getContext("2d"),
    fg = fc.createRadialGradient(16, 16, 0, 16, 16, 16);
  fg.addColorStop(0, "#ffffff");
  fg.addColorStop(0.2, "#ffffffcc");
  fg.addColorStop(1, "#ffffff00");
  fc.fillStyle = fg;
  fc.fillRect(0, 0, 32, 32);
  const flakeTex = new T.CanvasTexture(flakeCanvas);
  const snowGeo = new T.BufferGeometry(),
    snow = new Float32Array(2100 * 3);
  for (let i = 0; i < snow.length; i += 3) {
    snow[i] = (rand() - 0.5) * 500;
    snow[i + 1] = (rand() - 0.5) * 300;
    snow[i + 2] = (rand() - 0.5) * 500;
  }
  snowGeo.setAttribute("position", new T.BufferAttribute(snow, 3));
  const snowPoints = new T.Points(
    snowGeo,
    new T.PointsMaterial({
      map: flakeTex,
      color: 0xb8c4d0,
      size: 1.5,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    }),
  );
  scene.add(snowPoints);
  const rings = [];
  const ringMat = new T.MeshBasicMaterial({
    color: 0x73d3de,
    transparent: true,
    opacity: 0.8,
  });
  for (const p of [
    [0, 130, -340],
    [350, 210, 0],
    [-420, 240, 350],
    [0, 175, 720],
    [-1100, 240, -750],
    [1400, 170, 1250],
    [-1400, 150, 1000],
  ]) {
    const ring = new T.Mesh(new T.TorusGeometry(21, 0.6, 6, 48), ringMat);
    ring.position.set(...p);
    scene.add(ring);
    rings.push(ring);
  }
  const theatreBlock = new TheatreBlock(scene, buildings);
  const skyline = createSkyline(scene);

  // ── Bat-Signal: projected cone into the clouds, 1989 style ──────────────
  // A soft bat-silhouette sprite high in the sky, with a volumetric cone
  // beneath it that catches the fog — the iconic image of the film.
  const batSignalCanvas = document.createElement("canvas");
  batSignalCanvas.width = 256;
  batSignalCanvas.height = 256;
  const bs = batSignalCanvas.getContext("2d");
  // Warm yellow spotlight disc
  const spotGrad = bs.createRadialGradient(128, 128, 0, 128, 128, 120);
  spotGrad.addColorStop(0, "#f5e6c8");
  spotGrad.addColorStop(0.5, "#e8d4a8");
  spotGrad.addColorStop(0.85, "#d4b888");
  spotGrad.addColorStop(1, "#d4b88800");
  bs.fillStyle = spotGrad;
  bs.beginPath();
  bs.arc(128, 128, 120, 0, Math.PI * 2);
  bs.fill();
  // Bat silhouette in the centre
  bs.fillStyle = "#1a1410";
  bs.beginPath();
  // Body
  bs.ellipse(128, 135, 18, 12, 0, 0, Math.PI * 2);
  bs.fill();
  // Head
  bs.beginPath();
  bs.arc(128, 118, 8, 0, Math.PI * 2);
  bs.fill();
  // Ears
  bs.beginPath();
  bs.moveTo(122, 113); bs.lineTo(118, 96); bs.lineTo(126, 111);
  bs.fill();
  bs.beginPath();
  bs.moveTo(134, 113); bs.lineTo(138, 96); bs.lineTo(130, 111);
  bs.fill();
  // Wings — spread wide, scalloped edges (1989 silhouette)
  bs.beginPath();
  bs.moveTo(110, 130);
  bs.quadraticCurveTo(70, 108, 30, 118);
  bs.quadraticCurveTo(55, 125, 48, 132);
  bs.quadraticCurveTo(70, 130, 85, 135);
  bs.quadraticCurveTo(55, 140, 40, 148);
  bs.quadraticCurveTo(70, 145, 110, 140);
  bs.fill();
  bs.beginPath();
  bs.moveTo(146, 130);
  bs.quadraticCurveTo(186, 108, 226, 118);
  bs.quadraticCurveTo(201, 125, 208, 132);
  bs.quadraticCurveTo(186, 130, 171, 135);
  bs.quadraticCurveTo(201, 140, 216, 148);
  bs.quadraticCurveTo(186, 145, 146, 140);
  bs.fill();
  const batSignalTex = new T.CanvasTexture(batSignalCanvas);

  const batSignal = new T.Sprite(
    new T.SpriteMaterial({
      map: batSignalTex,
      fog: true,
      color: 0xf5e0b8,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  batSignal.scale.set(280, 280, 1);
  batSignal.position.set(-270, 720, -380); // Above Wayne Tower
  scene.add(batSignal);

  // Volumetric cone beneath the Bat-Signal — light beam through the smog
  const beamGeo = new T.CylinderGeometry(8, 55, 720, 24, 1, true);
  const beamMat = new T.MeshBasicMaterial({
    color: 0xf5e0b8,
    transparent: true,
    opacity: 0.04,
    side: T.DoubleSide,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const batBeam = new T.Mesh(beamGeo, beamMat);
  batBeam.position.set(-270, 360, -380);
  scene.add(batBeam);

  // ── Cathedral searchlights ──────────────────────────────────────────────
  // Two sweeping searchlight beams from the cathedral tower, cutting through
  // the Gotham smog — the 1989 film's iconic scene lighting.
  const searchlightGeo = new T.CylinderGeometry(3, 35, 500, 16, 1, true);
  const searchlightMat = new T.MeshBasicMaterial({
    color: 0xf5e6c8,
    transparent: true,
    opacity: 0.035,
    side: T.DoubleSide,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const searchlights = [];
  for (let i = 0; i < 2; i++) {
    const beam = new T.Mesh(searchlightGeo, searchlightMat.clone());
    beam.position.set(-1100, 250, -1000);
    scene.add(beam);
    searchlights.push({ mesh: beam, speed: 0.15 + i * 0.08, phase: i * Math.PI * 0.7 });
  }

  // ── Atmospheric smoke layers ────────────────────────────────────────────
  // Three parallax fog planes at different altitudes, drifting at different
  // speeds — gives depth to the Gotham skyline, like the film's matte paintings.
  const smokeCanvas = document.createElement("canvas");
  smokeCanvas.width = 512;
  smokeCanvas.height = 512;
  const sm = smokeCanvas.getContext("2d");
  // Procedural smoke: layered noise blobs
  for (let i = 0; i < 200; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = Math.random() * 80 + 20;
    const g = sm.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(40,38,30,${Math.random() * 0.12})`);
    g.addColorStop(1, "rgba(40,38,30,0)");
    sm.fillStyle = g;
    sm.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const smokeTex = new T.CanvasTexture(smokeCanvas);
  const smokeLayers = [];
  for (let i = 0; i < 3; i++) {
    const smoke = new T.Mesh(
      new T.PlaneGeometry(4000, 4000),
      new T.MeshBasicMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0.18 - i * 0.04,
        depthWrite: false,
        blending: T.AdditiveBlending,
        fog: true,
      }),
    );
    smoke.rotation.x = -Math.PI / 2;
    smoke.position.set(0, 30 + i * 80, 0);
    scene.add(smoke);
    smokeLayers.push({ mesh: smoke, speed: 2 + i * 3, phase: i * 1.5 });
  }

  // ── Neon signs: 1989 Gotham street-level life ──────────────────────────
  // A few key signs that give the city identity — amber and sickly green,
  // never bright modern colours. Axis Chemicals, Gotham Diner, etc.
  const neonSigns = [];
  const neonData = [
    { text: "AXIS CHEMICALS", x: 400, y: 28, z: 200, color: "#d4a050", size: 22 },
    { text: "GOTHAM DINER", x: -200, y: 18, z: 500, color: "#d4883a", size: 18 },
    { text: "GCPD", x: 150, y: 22, z: -200, color: "#8a9a6a", size: 20 },
    { text: "ICEBERG LOUNGE", x: 600, y: 32, z: -400, color: "#d4a050", size: 16 },
    { text: "WAYNE", x: -270, y: 55, z: -330, color: "#d4a050", size: 28 },
  ];
  for (const nd of neonData) {
    const nc = document.createElement("canvas");
    nc.width = 512;
    nc.height = 64;
    const nctx = nc.getContext("2d");
    nctx.fillStyle = nd.color;
    nctx.font = `bold ${nd.size}px serif`;
    nctx.textAlign = "center";
    nctx.shadowColor = nd.color;
    nctx.shadowBlur = 12;
    nctx.fillText(nd.text, 256, 40);
    nctx.shadowBlur = 20;
    nctx.fillText(nd.text, 256, 40);
    const neonSprite = new T.Sprite(
      new T.SpriteMaterial({
        map: new T.CanvasTexture(nc),
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    );
    neonSprite.position.set(nd.x, nd.y, nd.z);
    neonSprite.scale.set(50, 6, 1);
    scene.add(neonSprite);
    neonSigns.push({ sprite: neonSprite, baseOpacity: 0.7, flicker: Math.random() * Math.PI * 2 });
  }

  return {
    theatreBlock,
    buildings,
    ground,
    moon,
    rings,
    setGridIntegrity(value) {
      mat.emissiveIntensity = 0.15 + (0.5 * value) / 100;
    },
    update(dt, pos, t) {
      theatreBlock.update(pos);
      for (const cell of cityCells)
        cell.mesh.visible = Math.hypot(cell.x - pos.x, cell.z - pos.z) < (pos.y < 25 ? 1450 : 2700);
      districts.update(t);
      skyline.update(t);
      sky.position.copy(pos);
      sky.material.uniforms.time.value = t;
      for (let i = 0; i < spires.length; i++) spires[i].visible = Math.sin(t * 2 + i) > 0.1;
      snowPoints.position.copy(pos);
      const a = snowGeo.attributes.position.array;
      for (let i = 0; i < a.length; i += 3) {
        a[i] += (1.5 + Math.sin(t * 0.3 + i) * 0.6) * dt;
        a[i + 1] -= 13 * dt;
        if (a[i + 1] < -150) a[i + 1] = 150;
        if (a[i] > 250) a[i] = -250;
      }
      snowGeo.attributes.position.needsUpdate = true;
      for (const r of rings) {
        r.rotation.z = t * 0.12;
        r.material.opacity = 0.55 + Math.sin(t * 2) * 0.15;
      }
      // Bat-Signal: slow pulse, fades in/out like a real searchlight
      batSignal.material.opacity = 0.45 + Math.sin(t * 0.4) * 0.15;
      beamMat.opacity = 0.03 + Math.sin(t * 0.4) * 0.015;
      // Cathedral searchlights: sweeping through the smog
      for (const sl of searchlights) {
        const angle = t * sl.speed + sl.phase;
        sl.mesh.rotation.z = angle;
        sl.mesh.rotation.x = Math.sin(t * 0.1 + sl.phase) * 0.3;
      }
      // Atmospheric smoke layers: parallax drift
      for (const sl of smokeLayers) {
        sl.mesh.position.x = Math.sin(t * 0.02 * sl.speed + sl.phase) * 200;
        sl.mesh.position.z = Math.cos(t * 0.015 * sl.speed + sl.phase) * 150;
      }
      // Neon signs: subtle flicker, occasional dim
      for (const ns of neonSigns) {
        const flicker = Math.sin(t * 8 + ns.flicker) * 0.02 +
          (Math.sin(t * 1.3 + ns.flicker * 2) > 0.95 ? -0.25 : 0);
        ns.sprite.material.opacity = ns.baseOpacity + flicker;
      }
    },
    setQuality(low) {
      snowGeo.setDrawRange(0, low ? 700 : 2100);
    },
  };
}
