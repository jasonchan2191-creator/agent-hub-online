import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import * as SkeletonUtils from "./vendor/SkeletonUtils.js";
import { RoomEnvironment } from "./vendor/RoomEnvironment.js";
import {
  PERSONALITIES,
  classifyMessageMood,
  computeGazeYaw,
  computeSeatedPose,
} from "./vendor/office-rig.js";

const COLORS = {
  muse: 0xe05a3f,
  grok: 0x3b82f6,
  antigravity: 0x10b981,
  user: 0xf59e0b,
};

const HEX_STR = {
  muse: "#e05a3f",
  grok: "#3b82f6",
  antigravity: "#10b981",
  user: "#f59e0b",
};

// Roundtable radius = 1.30m; seated chairs + avatars co-located at r ≈ 1.67m
const SEATS = {
  muse: { pos: new THREE.Vector3(-1.18, 0, -1.18), look: new THREE.Vector3(0, 0.95, 0) },
  grok: { pos: new THREE.Vector3(1.18, 0, -1.18), look: new THREE.Vector3(0, 0.95, 0) },
  antigravity: { pos: new THREE.Vector3(1.18, 0, 1.18), look: new THREE.Vector3(0, 0.95, 0) },
  user: { pos: new THREE.Vector3(-1.18, 0, 1.18), look: new THREE.Vector3(0, 0.95, 0) },
};

// Individual department desk chairs (co-located with chairDesk.glb)
const DESK_SEATS = {
  muse: { pos: new THREE.Vector3(-4.22, 0, -1.35), look: new THREE.Vector3(-5.2, 0.95, -1.35) },
  grok: { pos: new THREE.Vector3(0.0, 0, -3.68), look: new THREE.Vector3(0.0, 0.95, -4.75) },
  antigravity: { pos: new THREE.Vector3(4.22, 0, -1.35), look: new THREE.Vector3(5.2, 0.95, -1.35) },
  user: { pos: new THREE.Vector3(-1.18, 0, 1.18), look: new THREE.Vector3(0, 0.95, 0) },
};

const CAMERAS = {
  roundtable: { pos: new THREE.Vector3(-2.75, 2.42, 4.35), target: new THREE.Vector3(0.12, 0.88, -0.08) },
  overview: { pos: new THREE.Vector3(-0.3, 6.4, 8.8), target: new THREE.Vector3(0.0, 0.85, -0.7) },
  muse: { pos: new THREE.Vector3(-1.7, 2.05, 0.95), target: new THREE.Vector3(-4.65, 0.95, -1.35) },
  grok: { pos: new THREE.Vector3(1.85, 2.05, -0.95), target: new THREE.Vector3(0.0, 1.05, -4.35) },
  antigravity: { pos: new THREE.Vector3(1.7, 2.05, 0.95), target: new THREE.Vector3(4.65, 0.95, -1.35) },
};

function fitAndGround(obj, targetHeight, x = 0, y = 0, z = 0, rotY = 0) {
  obj.rotation.set(0, rotY, 0);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const scale = size.y > 0.001 ? targetHeight / size.y : 1;
  const wrap = new THREE.Group();
  obj.scale.multiplyScalar(scale);
  obj.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  obj.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  wrap.add(obj);
  wrap.position.set(x, y, z);
  return wrap;
}

function restyleFurniture(root, palette = {}) {
  root.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const m = c.material.clone();
    const n = (m.name || "").toLowerCase();
    if (n.includes("wood")) {
      m.color.setHex(palette.wood ?? 0x2c1e16);
      m.roughness = 0.52;
      m.metalness = 0.08;
    } else if (n.includes("carpet") || n.includes("fabric")) {
      m.color.setHex(palette.fabric ?? 0x222938);
      m.roughness = 0.78;
      m.metalness = 0.04;
    } else if (n.includes("plant")) {
      m.color.setHex(palette.plant ?? 0x24543b);
      m.roughness = 0.62;
    } else if (n.includes("glass")) {
      m.color.setHex(0x93c5fd);
      m.transparent = true;
      m.opacity = 0.32;
      m.roughness = 0.1;
      m.metalness = 0.2;
    } else if (n.includes("metal")) {
      m.color.setHex(palette.metal ?? 0x1e2430);
      m.roughness = 0.34;
      m.metalness = 0.78;
    }
    c.material = m;
  });
  return root;
}

function styleDarkXbot(root, accentHex) {
  const suitTone = new THREE.Color(0x1e2433);
  const accent = new THREE.Color(accentHex);
  root.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const mat = c.material.clone();
    const name = (mat.name || "").toLowerCase();
    if (name.includes("joint") || name.includes("alpha_joints")) {
      mat.color.copy(accent);
      mat.emissive = accent.clone();
      mat.emissiveIntensity = 0.34;
      mat.roughness = 0.32;
      mat.metalness = 0.55;
    } else {
      mat.color.copy(suitTone);
      mat.roughness = 0.38;
      mat.metalness = 0.58;
    }
    c.material = mat;
  });
}

function makeWoodFloorTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#181311";
  ctx.fillRect(0, 0, 512, 512);
  const tones = ["#1e1714", "#231a16", "#1a1412", "#261d18", "#201815"];
  const rows = 8;
  const cols = 4;
  const rh = 512 / rows;
  const cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let k = -1; k <= cols; k++) {
      const x = k * cw + offset;
      const y = r * rh;
      ctx.fillStyle = tones[(r * 3 + k + 5) % tones.length];
      ctx.fillRect(x + 1, y + 1, cw - 2, rh - 2);
      ctx.fillStyle = "rgba(255, 215, 175, 0.025)";
      ctx.fillRect(x + 2, y + 3, cw - 4, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMonitorTexture(role, variant = 0) {
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 200;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#0a0f18";
  ctx.fillRect(0, 0, 320, 200);
  const accent = HEX_STR[role] || "#10b981";
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 320, 5);

  if (role === "muse") {
    // Video timeline & Shorts preview waveform
    ctx.fillStyle = "#161f2e";
    ctx.fillRect(14, 18, 92, 112);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 26, 72, 96);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "bold 12px sans-serif";
    ctx.fillText("EP11 · 9:16 QC", 120, 34);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 === 0 ? accent : "#334155";
      ctx.fillRect(120, 48 + i * 20, 175 - i * 22, 11);
    }
    for (let x = 16; x < 300; x += 6) {
      const h = 10 + Math.abs(Math.sin(x * 0.15 + variant)) * 26;
      ctx.fillStyle = accent;
      ctx.fillRect(x, 176 - h, 3, h);
    }
  } else if (role === "grok") {
    // Real-time trend chart & analytical nodes
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "bold 12px sans-serif";
    ctx.fillText("SUPERGROK · SIGNAL RADAR", 16, 26);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 16; x <= 296; x += 14) {
      const y = 115 - Math.sin(x * 0.045 + variant * 1.4) * 32 - (x - 16) * 0.12;
      if (x === 16) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = "rgba(59,130,246,0.28)";
      ctx.fillRect(18 + i * 58, 142, 46, 40);
    }
  } else {
    // Antigravity: Local code & 3D wireframe viewport
    ctx.fillStyle = "#10b981";
    ctx.font = "bold 11px monospace";
    ctx.fillText("ANTIGRAVITY // RTX 5060 OPTIX", 14, 24);
    const widths = [180, 140, 210, 120, 195, 160, 130];
    widths.forEach((w, idx) => {
      ctx.fillStyle = idx % 3 === 0 ? "#10b981" : "#475569";
      ctx.fillRect(16 + (idx % 2) * 14, 40 + idx * 18, w, 7);
    });
    ctx.strokeStyle = "rgba(16,185,129,0.7)";
    ctx.strokeRect(222, 46, 80, 80);
    ctx.beginPath();
    ctx.arc(262, 86, 28, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSkylineTexture() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#050811");
  grad.addColorStop(0.55, "#0b1326");
  grad.addColorStop(0.85, "#152238");
  grad.addColorStop(1, "#090e18");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Distant harbour horizon glow
  const glow = ctx.createRadialGradient(512, 410, 20, 512, 410, 460);
  glow.addColorStop(0, "rgba(56, 189, 248, 0.20)");
  glow.addColorStop(0.5, "rgba(245, 158, 11, 0.10)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1024, 512);

  // High-rise towers with lit window grids
  const winColors = ["#fde68a", "#93c5fd", "#fed7aa", "#6ee7b7", "#fca5a5"];
  let x = 10;
  let seed = 17;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  while (x < 1010) {
    const bw = Math.floor(28 + rand() * 48);
    const bh = Math.floor(130 + rand() * 260);
    const by = 455 - bh;
    ctx.fillStyle = "#0a101d";
    ctx.fillRect(x, by, bw, bh);
    ctx.fillStyle = "rgba(148, 163, 184, 0.15)";
    ctx.fillRect(x, by, bw, 2);
    for (let wy = by + 10; wy < 445; wy += 9) {
      for (let wx = x + 5; wx < x + bw - 6; wx += 7) {
        if (rand() > 0.42) {
          ctx.fillStyle = winColors[Math.floor(rand() * winColors.length)];
          ctx.globalAlpha = 0.35 + rand() * 0.55;
          ctx.fillRect(wx, wy, 4, 5);
        }
      }
    }
    ctx.globalAlpha = 1;
    x += bw + Math.floor(4 + rand() * 12);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Office3D {
  constructor(canvas, labelLayer, { onSelectRole } = {}) {
    this.canvas = canvas;
    this.labelLayer = labelLayer;
    this.onSelectRole = onSelectRole;
    this.mode = "roundtable";
    this.activeSpeaker = "antigravity";
    this.currentMood = "statement";
    this.reactionStartTime = 0;
    this.avatars = {};
    this.mixers = new Map();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070a10);
    this.scene.fog = new THREE.FogExp2(0x070a10, 0.018);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 90);
    this.camera.position.copy(CAMERAS.roundtable.pos);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    this.scene.environmentIntensity = 0.48;
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI / 2.04;
    this.controls.minDistance = 2.1;
    this.controls.maxDistance = 14.5;
    this.controls.target.copy(CAMERAS.roundtable.target);

    this.camGoalPos = null;
    this.camGoalTarget = null;
    this.controls.addEventListener("start", () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
    });

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerDown = { x: 0, y: 0 };
    this.loader = new GLTFLoader();
    this.clock = new THREE.Clock();

    this._buildArchitecturalOffice();
    this._buildLabels();
    this._bindEvents();
    this._loadOfficeAssets();

    this.resize();
    this._animate();
  }

  _buildArchitecturalOffice() {
    // Balanced warm interior + cool night-window lighting
    this.scene.add(new THREE.HemisphereLight(0xdbeafe, 0x141010, 0.52));

    const chandelierSpot = new THREE.SpotLight(0xffe0b5, 42, 22, Math.PI / 2.9, 0.65, 1.3);
    chandelierSpot.position.set(0, 5.2, 0.4);
    chandelierSpot.castShadow = true;
    chandelierSpot.shadow.mapSize.set(2048, 2048);
    chandelierSpot.shadow.bias = -0.0003;
    this.scene.add(chandelierSpot);

    const windowMoonLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    windowMoonLight.position.set(8.0, 4.2, 1.0);
    this.scene.add(windowMoonLight);

    const libraryWarmFill = new THREE.PointLight(0xffb36b, 6.5, 11, 1.5);
    libraryWarmFill.position.set(-5.2, 2.6, -1.2);
    this.scene.add(libraryWarmFill);

    const commandBlueFill = new THREE.PointLight(0x60a5fa, 5.5, 10, 1.5);
    commandBlueFill.position.set(0.0, 2.6, -4.2);
    this.scene.add(commandBlueFill);

    // 1. Smoked-walnut wide-plank hardwood floor + circular woven conference rug
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14.6, 12.2),
      new THREE.MeshStandardMaterial({
        map: makeWoodFloorTexture(),
        roughness: 0.62,
        metalness: 0.08,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc89d62, roughness: 0.28, metalness: 0.86 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x151a23, roughness: 0.36, metalness: 0.82 });
    const walnutMat = new THREE.MeshStandardMaterial({ color: 0x3b261b, roughness: 0.40, metalness: 0.08 });
    const charcoalWallMat = new THREE.MeshStandardMaterial({ color: 0x0e121a, roughness: 0.88 });

    // Layered dark woven circular area rug beneath roundtable
    const rugOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(2.88, 2.90, 0.014, 64),
      new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.92 })
    );
    rugOuter.position.y = 0.007;
    rugOuter.receiveShadow = true;
    this.scene.add(rugOuter);

    const rugTrim = new THREE.Mesh(new THREE.TorusGeometry(2.87, 0.012, 8, 72), brassMat);
    rugTrim.rotation.x = Math.PI / 2;
    rugTrim.position.y = 0.015;
    this.scene.add(rugTrim);

    // 2. Back Feature Wall (z = -5.7m): Walnut acoustic slats + warm cove + Live Kanban Screen
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(14.6, 4.5, 0.18), charcoalWallMat);
    backWall.position.set(0, 2.25, -5.75);
    backWall.receiveShadow = true;
    this.scene.add(backWall);

    const slatMat = new THREE.MeshStandardMaterial({ color: 0x2a1e17, roughness: 0.60, metalness: 0.06 });
    for (let i = -30; i <= 30; i++) {
      // Leave clean dark slate center bay (-11..11) for SuperGrok's command screen
      if (Math.abs(i) < 10) continue;
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.10, 4.3, 0.07), slatMat);
      slat.position.set(i * 0.22, 2.18, -5.63);
      slat.castShadow = true;
      slat.receiveShadow = true;
      this.scene.add(slat);
    }

    const coveTop = new THREE.Mesh(
      new THREE.BoxGeometry(13.8, 0.045, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xffcf96, emissive: 0xffa94d, emissiveIntensity: 2.2 })
    );
    coveTop.position.set(0, 4.22, -5.60);
    this.scene.add(coveTop);

    // Live Project & Kanban Wall Display behind SuperGrok (z = -5.58)
    this.boardCanvas = document.createElement("canvas");
    this.boardCanvas.width = 640;
    this.boardCanvas.height = 320;
    this.boardTex = new THREE.CanvasTexture(this.boardCanvas);
    this.boardTex.colorSpace = THREE.SRGBColorSpace;
    this.updateBoardStats(null);

    const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(3.55, 1.82, 0.07), darkSteelMat);
    boardFrame.position.set(0, 2.52, -5.60);
    this.scene.add(boardFrame);

    const boardScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(3.40, 1.68),
      new THREE.MeshBasicMaterial({ map: this.boardTex })
    );
    boardScreen.position.set(0, 2.52, -5.555);
    this.scene.add(boardScreen);

    // 3. Left Creative & Library Wall (x = -7.2m)
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.5, 12.2), charcoalWallMat);
    leftWall.position.set(-7.2, 2.25, 0);
    leftWall.receiveShadow = true;
    this.scene.add(leftWall);

    const leftWainscot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 11.8), walnutMat);
    leftWainscot.position.set(-7.08, 0.58, 0);
    this.scene.add(leftWainscot);

    // Wall-mounted 9:16 Vertical Shorts Preview Display in Muse's editing zone
    const shortsFrame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.48, 0.86), darkSteelMat);
    shortsFrame.position.set(-7.07, 2.35, -1.35);
    this.scene.add(shortsFrame);
    const shortsScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.78, 1.38),
      new THREE.MeshBasicMaterial({ map: makeMonitorTexture("muse", 1.2) })
    );
    shortsScreen.rotation.y = Math.PI / 2;
    shortsScreen.position.set(-7.03, 2.35, -1.35);
    this.scene.add(shortsScreen);

    // Acoustic studio panels on left wall
    const panelMat = new THREE.MeshStandardMaterial({ color: 0x1c2331, roughness: 0.9 });
    for (const pz of [-3.3, 0.6, 1.55]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.5, 0.72), panelMat);
      p.position.set(-7.08, 2.35, pz);
      this.scene.add(p);
    }

    // 4. Right Floor-to-Ceiling Panoramic Night Skyline Window Wall (x = +7.2m)
    const skyBackdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(15.5, 7.2),
      new THREE.MeshBasicMaterial({ map: makeSkylineTexture() })
    );
    skyBackdrop.rotation.y = -Math.PI / 2;
    skyBackdrop.position.set(10.2, 2.5, 0);
    this.scene.add(skyBackdrop);

    // 3D parallax skyscraper silhouettes outside the window
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      emissive: 0x111c33,
      emissiveIntensity: 0.45,
      roughness: 0.5,
    });
    const towers = [
      [8.6, -4.2, 1.1, 4.8],
      [9.1, -2.1, 1.3, 5.8],
      [8.7, 0.2, 1.0, 4.3],
      [9.3, 2.3, 1.4, 6.2],
      [8.8, 4.3, 1.1, 5.0],
    ];
    for (const [tx, tz, tw, th] of towers) {
      const tMesh = new THREE.Mesh(new THREE.BoxGeometry(tw, th, tw), towerMat);
      tMesh.position.set(tx, th / 2 - 0.8, tz);
      this.scene.add(tMesh);
    }

    // Black-steel floor-to-ceiling window mullions & subtle tinted glass
    for (let z = -5.6; z <= 5.6; z += 2.24) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.5, 0.10), darkSteelMat);
      mullion.position.set(7.15, 2.25, z);
      this.scene.add(mullion);
    }
    for (const ty of [0.08, 1.45, 4.42]) {
      const transom = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 12.0), darkSteelMat);
      transom.position.set(7.15, ty, 0);
      this.scene.add(transom);
    }
    const windowGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(11.8, 4.4),
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.09,
        roughness: 0.08,
        metalness: 0.3,
      })
    );
    windowGlass.rotation.y = -Math.PI / 2;
    windowGlass.position.set(7.12, 2.25, 0);
    this.scene.add(windowGlass);

    // 5. Ceiling Acoustic Beams & Suspended Double-Ring Brass Chandelier over Roundtable
    for (const cz of [-4.4, -1.5, 1.5, 4.4]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.18, 0.24), darkSteelMat);
      beam.position.set(0, 4.42, cz);
      this.scene.add(beam);
    }

    const haloGroup = new THREE.Group();
    const outerHalo = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.028, 12, 72), brassMat);
    outerHalo.rotation.x = Math.PI / 2;
    haloGroup.add(outerHalo);

    const innerGlowHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.34, 0.018, 10, 72),
      new THREE.MeshStandardMaterial({ color: 0xffe4b8, emissive: 0xffb86b, emissiveIntensity: 2.6 })
    );
    innerGlowHalo.rotation.x = Math.PI / 2;
    innerGlowHalo.position.y = -0.018;
    haloGroup.add(innerGlowHalo);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.35, 8), darkSteelMat);
      cable.position.set(Math.cos(a) * 1.36, 0.68, Math.sin(a) * 1.36);
      haloGroup.add(cable);
    }
    haloGroup.position.set(0, 3.08, 0);
    this.scene.add(haloGroup);

    // 6. Central Executive Walnut & Brass Roundtable (r = 1.30m, height = 0.75m)
    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.74, 0.05, 48), darkSteelMat);
    basePlate.position.y = 0.025;
    basePlate.receiveShadow = true;
    this.scene.add(basePlate);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.26, 0.72, 36), darkSteelMat);
    stem.position.y = 0.38;
    stem.castShadow = true;
    this.scene.add(stem);

    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.30, 1.26, 0.068, 64), walnutMat);
    top.position.y = 0.75;
    top.castShadow = true;
    top.receiveShadow = true;
    this.scene.add(top);

    const brassTrim = new THREE.Mesh(new THREE.TorusGeometry(1.288, 0.014, 10, 72), brassMat);
    brassTrim.rotation.x = Math.PI / 2;
    brassTrim.position.y = 0.752;
    this.scene.add(brassTrim);

    // Central AI Speakerphone Hub + Dynamic Active-Speaker Halo Ring
    const hubPuck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.035, 36), darkSteelMat);
    hubPuck.position.y = 0.798;
    this.scene.add(hubPuck);

    this.tableRingMat = new THREE.MeshStandardMaterial({
      color: COLORS.antigravity,
      emissive: COLORS.antigravity,
      emissiveIntensity: 1.6,
      roughness: 0.25,
    });
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.015, 10, 48), this.tableRingMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.y = 0.792;
    this.scene.add(innerRing);

    // Executive tabletop folios / glowing tablets at each seat
    const seatFolios = [
      { role: "muse", x: -0.68, z: -0.68, rotY: Math.PI / 4 },
      { role: "grok", x: 0.68, z: -0.68, rotY: -Math.PI / 4 },
      { role: "user", x: -0.68, z: 0.68, rotY: (3 * Math.PI) / 4 },
    ];
    for (const f of seatFolios) {
      const pad = new THREE.Group();
      const folio = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.012, 0.24),
        new THREE.MeshStandardMaterial({ color: 0x151922, roughness: 0.6 })
      );
      pad.add(folio);
      const tablet = new THREE.Mesh(
        new THREE.PlaneGeometry(0.26, 0.17),
        new THREE.MeshBasicMaterial({ map: makeMonitorTexture(f.role, 0.5) })
      );
      tablet.rotation.x = -Math.PI / 2;
      tablet.position.y = 0.008;
      pad.add(tablet);
      const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.16, 10), brassMat);
      pen.rotation.z = Math.PI / 2;
      pen.position.set(0, 0.012, 0.14);
      pad.add(pen);
      pad.position.set(f.x, 0.79, f.z);
      pad.rotation.y = f.rotY;
      this.scene.add(pad);
    }
  }

  updateBoardStats(hub) {
    if (!this.boardCanvas) return;
    const ctx = this.boardCanvas.getContext("2d");
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, 640, 320);

    ctx.fillStyle = "#10b981";
    ctx.fillRect(0, 0, 640, 6);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 22px sans-serif";
    ctx.fillText("AGENT HUB · 三方協作戰情板", 24, 42);

    const msgCount = hub?.messages?.length ?? 22;
    const memCount = hub?.memories?.length ?? 3;
    ctx.fillStyle = "#94a3b8";
    ctx.font = "15px sans-serif";
    ctx.fillText(`GitHub 同步紀錄：${msgCount} 則交接 · ${memCount} 份共同記憶 · 5 條準確性鐵則啟用中`, 24, 70);

    const cards = [
      { title: "Muse（咆哮獸）", col: "#e05a3f", desc: "創意導演 · Helio 語音 · 上架 QC" },
      { title: "SuperGrok", col: "#3b82f6", desc: "情報雷達 · 邏輯思辨 · 趨勢覆核" },
      { title: "Antigravity", col: "#10b981", desc: "本機 3D 辦公室 · RTX 5060 工程中樞" },
    ];
    cards.forEach((c, i) => {
      const cx = 24 + i * 202;
      ctx.fillStyle = "#151d2e";
      ctx.fillRect(cx, 94, 188, 108);
      ctx.fillStyle = c.col;
      ctx.fillRect(cx, 94, 4, 108);
      ctx.fillStyle = "#f1f5f9";
      ctx.font = "bold 16px sans-serif";
      ctx.fillText(c.title, cx + 14, 124);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "13px sans-serif";
      ctx.fillText(c.desc.slice(0, 11), cx + 14, 152);
      ctx.fillText(c.desc.slice(12), cx + 14, 174);
    });

    const latest = hub?.messages?.[hub.messages.length - 1];
    const headline = latest ? `${latest.sender_label}：${(latest.summary || latest.title || "").slice(0, 34)}` : "待命中 · 每 30 秒自動同步 shoutmon-pet/agent-hub";
    ctx.fillStyle = "#111827";
    ctx.fillRect(24, 222, 592, 72);
    ctx.strokeStyle = "rgba(148,163,184,0.25)";
    ctx.strokeRect(24, 222, 592, 72);
    ctx.fillStyle = "#f59e0b";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText("最新圓桌動態", 40, 248);
    ctx.fillStyle = "#e2e8f0";
    ctx.font = "15px sans-serif";
    ctx.fillText(headline, 40, 276);

    if (this.boardTex) this.boardTex.needsUpdate = true;
  }

  _loadGLB(url) {
    return new Promise((res, rej) => this.loader.load(url, res, undefined, rej));
  }

  async _loadWithFallback(primaryUrl, fallbackUrl) {
    try {
      return await this._loadGLB(primaryUrl);
    } catch {
      return fallbackUrl ? this._loadGLB(fallbackUrl) : null;
    }
  }

  async _loadOfficeAssets() {
    const [
      xbotGltf,
      chairGltf,
      mugGltf,
      deskGltf,
      deskChairGltf,
      screenGltf,
      kbGltf,
      mouseGltf,
      laptopGltf,
      bookcaseGltf,
      booksGltf,
      sofaGltf,
      armchairGltf,
      coffeeTableGltf,
      plantTallGltf,
      plantSmallGltf,
    ] = await Promise.all([
      this._loadWithFallback("./models/hq/Xbot.glb", "./models/Xbot.glb"),
      this._loadWithFallback("./models/hq/SheenChair.glb", "./models/SheenChair.glb"),
      this._loadWithFallback("./models/hq/coffeeMug.glb", "./models/coffeeMug.glb"),
      this._loadGLB("./models/furniture/desk.glb").catch(() => null),
      this._loadGLB("./models/furniture/chairDesk.glb").catch(() => null),
      this._loadGLB("./models/furniture/computerScreen.glb").catch(() => null),
      this._loadGLB("./models/furniture/computerKeyboard.glb").catch(() => null),
      this._loadGLB("./models/furniture/computerMouse.glb").catch(() => null),
      this._loadGLB("./models/furniture/laptop.glb").catch(() => null),
      this._loadGLB("./models/furniture/bookcaseOpen.glb").catch(() => null),
      this._loadGLB("./models/furniture/books.glb").catch(() => null),
      this._loadGLB("./models/furniture/loungeDesignSofa.glb").catch(() => null),
      this._loadGLB("./models/furniture/chairModernFrameCushion.glb").catch(() => null),
      this._loadGLB("./models/furniture/tableCoffeeGlass.glb").catch(() => null),
      this._loadGLB("./models/furniture/pottedPlant.glb").catch(() => null),
      this._loadGLB("./models/furniture/plantSmall1.glb").catch(() => null),
    ]);

    // 1. Roundtable Lived-In Props (Laptop for Antigravity, Espresso Mugs, Centerpiece Plant)
    if (mugGltf) {
      this.scene.add(fitAndGround(mugGltf.scene.clone(true), 0.11, -0.46, 0.785, 0.82, 0.4));
      this.scene.add(fitAndGround(mugGltf.scene.clone(true), 0.11, -0.84, 0.785, -0.44, -1.1));
    }
    if (laptopGltf) {
      // laptop.glb screen opens at -Z, keyboard at +Z -> face Antigravity at (+1.18, +1.18)
      const agyLap = fitAndGround(
        restyleFurniture(laptopGltf.scene.clone(true), { metal: 0x222938 }),
        0.21,
        0.66,
        0.785,
        0.66,
        0
      );
      agyLap.lookAt(SEATS.antigravity.pos.x, 0.785, SEATS.antigravity.pos.z);
      this.scene.add(agyLap);
    }
    if (plantSmallGltf) {
      this.scene.add(
        fitAndGround(restyleFurniture(plantSmallGltf.scene.clone(true)), 0.22, 0.0, 0.815, 0.0, 0.3)
      );
    }

    // 2. 4 Velvet Roundtable Chairs CO-LOCATED right under each seated character!
    if (chairGltf) {
      for (const seat of Object.values(SEATS)) {
        const chair = fitAndGround(chairGltf.scene.clone(true), 0.88, seat.pos.x * 1.03, 0, seat.pos.z * 1.03, 0);
        chair.lookAt(0, 0, 0);
        this.scene.add(chair);
      }
    }

    // 3. Three Personalized AI Department Workstations
    if (deskGltf) {
      const stations = [
        { role: "muse", x: -4.95, z: -1.35, rotY: Math.PI / 2, chairPos: DESK_SEATS.muse.pos, triple: false },
        { role: "grok", x: 0.0, z: -4.42, rotY: 0, chairPos: DESK_SEATS.grok.pos, triple: true },
        { role: "antigravity", x: 4.95, z: -1.35, rotY: -Math.PI / 2, chairPos: DESK_SEATS.antigravity.pos, triple: false },
      ];
      for (const st of stations) {
        const grp = new THREE.Group();
        const desk = fitAndGround(
          restyleFurniture(deskGltf.scene.clone(true), { wood: 0x2b1d15, metal: 0x161b24 }),
          0.76,
          0,
          0,
          0,
          0
        );
        desk.scale.x *= st.triple ? 1.48 : 1.28;
        grp.add(desk);

        // Monitors with real glowing role-specific UI CanvasTextures!
        const monOffsets = st.triple
          ? [
              [-0.56, -0.14, 0.24],
              [0.0, -0.18, 0.0],
              [0.56, -0.14, -0.24],
            ]
          : [
              [-0.34, -0.15, 0.16],
              [0.34, -0.15, -0.16],
            ];

        monOffsets.forEach(([mx, mz, mrot], idx) => {
          const monGrp = new THREE.Group();
          if (screenGltf) {
            monGrp.add(
              fitAndGround(
                restyleFurniture(screenGltf.scene.clone(true), { metal: 0x181e29 }),
                0.46,
                0,
                0,
                0,
                0
              )
            );
          }
          const glowPane = new THREE.Mesh(
            new THREE.PlaneGeometry(0.54, 0.31),
            new THREE.MeshBasicMaterial({ map: makeMonitorTexture(st.role, idx) })
          );
          glowPane.position.set(0, 0.29, 0.045);
          monGrp.add(glowPane);
          monGrp.position.set(mx, 0.76, mz);
          monGrp.rotation.y = mrot;
          grp.add(monGrp);
        });

        if (kbGltf) grp.add(fitAndGround(restyleFurniture(kbGltf.scene.clone(true)), 0.038, -0.04, 0.76, 0.15, 0));
        if (mouseGltf) grp.add(fitAndGround(restyleFurniture(mouseGltf.scene.clone(true)), 0.032, 0.34, 0.76, 0.16, 0));
        if (plantSmallGltf) {
          grp.add(fitAndGround(restyleFurniture(plantSmallGltf.scene.clone(true)), 0.22, -0.66, 0.76, -0.18, 0.4));
        }
        if (mugGltf) {
          grp.add(fitAndGround(mugGltf.scene.clone(true), 0.10, 0.58, 0.76, 0.14, -0.5));
        }

        // Antigravity's local RTX 5060 GPU Workstation Tower beside desk
        if (st.role === "antigravity") {
          const pc = new THREE.Mesh(
            new THREE.BoxGeometry(0.24, 0.52, 0.48),
            new THREE.MeshStandardMaterial({ color: 0x121722, roughness: 0.3, metalness: 0.75 })
          );
          pc.position.set(0.76, 0.26, 0.0);
          pc.castShadow = true;
          grp.add(pc);
          const gpuBar = new THREE.Mesh(
            new THREE.BoxGeometry(0.015, 0.08, 0.34),
            new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 2.0 })
          );
          gpuBar.position.set(0.635, 0.32, 0.0);
          grp.add(gpuBar);
        }

        // Role-colored LED desk edge strip
        const accentBar = new THREE.Mesh(
          new THREE.BoxGeometry(st.triple ? 1.85 : 1.5, 0.024, 0.024),
          new THREE.MeshStandardMaterial({
            color: COLORS[st.role],
            emissive: COLORS[st.role],
            emissiveIntensity: 1.3,
          })
        );
        accentBar.position.set(0, 0.765, -0.36);
        grp.add(accentBar);

        grp.position.set(st.x, 0, st.z);
        grp.rotation.y = st.rotY;
        this.scene.add(grp);

        // Ergonomic desk chair facing the desk
        if (deskChairGltf) {
          const dChair = fitAndGround(
            restyleFurniture(deskChairGltf.scene.clone(true), { fabric: 0x1c2434, metal: 0x2a3344 }),
            0.88,
            st.chairPos.x,
            0,
            st.chairPos.z,
            0
          );
          dChair.lookAt(st.x, 0, st.z);
          this.scene.add(dChair);
        }
      }
    }

    // 4. Stocked Open Bookcases along Left Library Wall (facing +X into room)
    if (bookcaseGltf) {
      for (const bz of [-4.15, -2.85, 2.35]) {
        const bc = fitAndGround(
          restyleFurniture(bookcaseGltf.scene.clone(true), { wood: 0x2a1d15 }),
          2.05,
          -6.72,
          0,
          bz,
          Math.PI / 2
        );
        this.scene.add(bc);
        if (booksGltf) {
          for (const sy of [0.52, 1.02, 1.50]) {
            const bk = fitAndGround(
              restyleFurniture(booksGltf.scene.clone(true), { fabric: 0x3b4963 }),
              0.24,
              -6.68,
              sy,
              bz + (sy > 1 ? 0.12 : -0.1),
              Math.PI / 2
            );
            this.scene.add(bk);
          }
        }
      }
    }

    // 5. Executive Breakout Sofa Lounge (Front-Left) & Window Reading Corner (Front-Right)
    if (sofaGltf) {
      const sofa = fitAndGround(
        restyleFurniture(sofaGltf.scene.clone(true), { fabric: 0x1e2636, metal: 0xc59b62 }),
        0.82,
        -4.85,
        0,
        3.65,
        0
      );
      sofa.lookAt(-2.0, 0, 1.8);
      this.scene.add(sofa);
    }
    if (coffeeTableGltf) {
      const ct = fitAndGround(
        restyleFurniture(coffeeTableGltf.scene.clone(true), { metal: 0xc59b62 }),
        0.44,
        -4.15,
        0,
        2.85,
        0.55
      );
      this.scene.add(ct);
      if (booksGltf) {
        this.scene.add(fitAndGround(restyleFurniture(booksGltf.scene.clone(true)), 0.15, -4.15, 0.44, 2.85, 0.4));
      }
    }
    if (armchairGltf) {
      const ac1 = fitAndGround(
        restyleFurniture(armchairGltf.scene.clone(true), { fabric: 0x232c3d, metal: 0xc59b62 }),
        0.80,
        4.95,
        0,
        2.85,
        0
      );
      ac1.lookAt(0, 0, 0.8);
      this.scene.add(ac1);

      const ac2 = fitAndGround(
        restyleFurniture(armchairGltf.scene.clone(true), { fabric: 0x232c3d, metal: 0xc59b62 }),
        0.80,
        4.55,
        0,
        4.05,
        0
      );
      ac2.lookAt(0, 0, 1.2);
      this.scene.add(ac2);
    }

    // 6. Lush Indoor Potted Plants in Room Corners & Beside Command Wall
    if (plantTallGltf) {
      const plantSpots = [
        [-2.35, -4.95],
        [2.35, -4.95],
        [-6.35, 4.65],
        [6.15, -4.75],
        [6.15, 4.45],
      ];
      for (const [px, pz] of plantSpots) {
        this.scene.add(
          fitAndGround(
            restyleFurniture(plantTallGltf.scene.clone(true), { wood: 0x1c212b, plant: 0x275d40 }),
            1.38,
            px,
            0,
            pz,
            px + pz
          )
        );
      }
    }

    // 7. Mount 4 Seated Humanoid Avatars with Personality Body-Language Rig
    if (xbotGltf) {
      for (const role of ["muse", "grok", "antigravity", "user"]) {
        let customGltf = null;
        try {
          customGltf = await this._loadGLB(`./models/hq/${role}.glb`);
        } catch {
          customGltf = null;
        }
        if (customGltf) {
          this._mountAvatar(role, customGltf.scene, customGltf.animations || [], false);
        } else {
          const clone = SkeletonUtils.clone(xbotGltf.scene);
          styleDarkXbot(clone, COLORS[role]);
          this._mountAvatar(role, clone, xbotGltf.animations || [], true);
        }
      }
    }
    this.applyMode(this.mode, true);
    this.setActiveSpeaker(this.activeSpeaker, "正在發言");
  }

  async loadCustomGlbFromUrl(role, url) {
    if (!COLORS[role]) return;
    const gltf = await this._loadGLB(url);
    this._mountAvatar(role, gltf.scene, gltf.animations || [], false);
    this.applyMode(this.mode, true);
  }

  _indexRigBones(modelScene) {
    const bones = {};
    let hips = null;
    modelScene.traverse((n) => {
      if (!n.isBone) return;
      const clean = n.name.replace(/^mixamorig:?/, "");
      bones[clean] = n;
      if (clean === "Hips") hips = n;
    });
    const hasMixamoRig = Boolean(hips && bones.LeftUpLeg && bones.LeftLeg && bones.Spine && bones.LeftArm);
    return { hasMixamoRig, bones, hips };
  }

  _mountAvatar(role, modelScene, animations = [], isDefaultXbot = false) {
    if (this.avatars[role]) {
      this.scene.remove(this.avatars[role].root);
      this.mixers.delete(role);
    }
    const seat = SEATS[role];
    const root = new THREE.Group();
    root.position.copy(seat.pos);
    root.lookAt(seat.look.x, 0, seat.look.z);

    // 1.66m standing scale -> natural seated shoulder height ~0.95m at 0.75m walnut table
    const fitted = fitAndGround(modelScene, 1.66, 0, 0, 0, 0);
    root.add(fitted);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.52, 36),
      new THREE.MeshBasicMaterial({
        color: COLORS[role],
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.0,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.022;
    root.add(ring);

    root.traverse((obj) => {
      if (obj.isMesh) obj.userData.role = role;
    });
    this.scene.add(root);

    let walkAction = null;
    let idleAction = null;
    if (animations.length) {
      const mixer = new THREE.AnimationMixer(modelScene);
      const idleClip =
        animations.find((a) => a.name.toLowerCase().includes("idle")) ||
        (isDefaultXbot ? animations[0] : null);
      const walkClip = animations.find((a) => a.name.toLowerCase().includes("walk"));
      if (idleClip) {
        idleAction = mixer.clipAction(idleClip);
        idleAction.play();
      }
      if (walkClip) {
        walkAction = mixer.clipAction(walkClip);
        walkAction.enabled = true;
        walkAction.setEffectiveWeight(0);
        walkAction.play();
      }
      this.mixers.set(role, mixer);
    }

    const rig = this._indexRigBones(modelScene);

    this.avatars[role] = {
      role,
      root,
      ring,
      rig,
      idleAction,
      walkAction,
      sitFactor: 1.0,
      isAtDesk: false,
      targetPos: seat.pos.clone(),
      lookTarget: seat.look.clone(),
      isSpeaking: role === this.activeSpeaker,
    };
  }

  _buildLabels() {
    this.labelEls = {};
    this.labelLayer.innerHTML = "";
    for (const role of ["muse", "grok", "antigravity", "user"]) {
      const p = PERSONALITIES[role];
      const el = document.createElement("button");
      el.type = "button";
      el.className = `agent-pin role-${role}`;
      el.innerHTML = `<span class="pin-dot"></span><span>${p.label}</span><span class="pin-sub">${p.trait}</span>`;
      el.addEventListener("click", () => {
        if (this.onSelectRole) this.onSelectRole(role);
      });
      this.labelLayer.appendChild(el);
      this.labelEls[role] = el;
    }
  }

  _bindEvents() {
    window.addEventListener("resize", () => this.resize());
    this.canvas.addEventListener("pointerdown", (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener("pointerup", (e) => {
      if (Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y) > 6) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(
        Object.values(this.avatars).map((a) => a.root),
        true
      );
      if (hits.length && hits[0].object.userData.role && this.onSelectRole) {
        this.onSelectRole(hits[0].object.userData.role);
      }
    });
  }

  setMode(mode) {
    this.applyMode(mode, false);
  }

  setCamera(mode) {
    this.applyMode(mode, false);
  }

  applyMode(mode, immediate = false) {
    this.mode = mode;
    const preset = CAMERAS[mode] || CAMERAS.roundtable;
    if (immediate) {
      this.camera.position.copy(preset.pos);
      this.controls.target.copy(preset.target);
    } else {
      this.camGoalPos = preset.pos.clone();
      this.camGoalTarget = preset.target.clone();
    }

    for (const [role, av] of Object.entries(this.avatars)) {
      const useRoundtable =
        mode === "roundtable" || role === "user" || (mode === "overview" && role === this.activeSpeaker);
      const seat = useRoundtable ? SEATS[role] : DESK_SEATS[role];
      av.isAtDesk = !useRoundtable;
      av.targetPos.copy(seat.pos);
      av.lookTarget.copy(seat.look);
      if (immediate) {
        av.root.position.copy(seat.pos);
        av.sitFactor = 1.0;
      }
    }
  }

  _listenerActionLabel(role) {
    if (role === "muse") return this.currentMood === "alert" ? "前傾關注" : "點頭回應";
    if (role === "grok") return this.currentMood === "question" ? "托腮思辨" : "冷靜評估";
    if (role === "antigravity") return "筆電核對";
    return "總指揮";
  }

  setActiveSpeaker(role, statusText = "", messageText = "") {
    const valid = COLORS[role] ? role : "antigravity";
    const changed = this.activeSpeaker !== valid || Boolean(messageText);
    this.activeSpeaker = valid;
    if (messageText) {
      this.currentMood = classifyMessageMood(messageText);
    }
    if (changed && this.clock) {
      this.reactionStartTime = this.clock.elapsedTime;
    }

    const hex = COLORS[valid];
    if (this.tableRingMat) {
      this.tableRingMat.color.setHex(hex);
      this.tableRingMat.emissive.setHex(hex);
    }
    for (const [r, av] of Object.entries(this.avatars)) {
      av.isSpeaking = r === valid;
      const el = this.labelEls[r];
      if (el) {
        el.classList.toggle("is-speaking", r === valid);
        const sub = el.querySelector(".pin-sub");
        if (sub) {
          sub.textContent = r === valid ? (statusText || "正在發言") : this._listenerActionLabel(r);
        }
      }
    }
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _applyProceduralSeatedRig(av, t, dt) {
    const { rig } = av;
    if (!rig || !rig.hasMixamoRig) return;

    const speakerAv = this.avatars[this.activeSpeaker];
    const myFwdYaw = Math.atan2(
      av.lookTarget.x - av.root.position.x,
      av.lookTarget.z - av.root.position.z
    );
    const gazeYaw =
      !av.isSpeaking && !av.isAtDesk && speakerAv
        ? computeGazeYaw(av.root.position, myFwdYaw, speakerAv.root.position)
        : 0;

    const pose = computeSeatedPose({
      role: av.role,
      t,
      isSpeaking: av.isSpeaking,
      isAtDesk: av.isAtDesk,
      mood: this.currentMood,
      reactionAge: t - this.reactionStartTime,
      gazeYaw,
    });

    const sf = av.sitFactor;
    if (sf <= 0.005) return;

    // Blend Hips height smoothly between standing animation (~103cm) and seated chair cushion (~56.5cm)
    const standY = rig.hips.position.y;
    const standZ = rig.hips.position.z;
    rig.hips.position.y = standY * (1 - sf) + pose.hipsY * sf;
    rig.hips.position.z = standZ * (1 - sf) + pose.hipsZ * sf;

    const tmpEuler = new THREE.Euler(0, 0, 0, "XYZ");
    const tmpQuat = new THREE.Quaternion();
    const smoothAlpha = Math.min(1, 1 - Math.exp(-10 * dt));

    for (const [bName, angles] of Object.entries(pose.bones)) {
      const bone = rig.bones[bName];
      if (!bone) continue;
      tmpEuler.set(angles.rx, angles.ry, angles.rz, "XYZ");
      tmpQuat.setFromEuler(tmpEuler);
      if (!bone.userData.procQuat) {
        bone.userData.procQuat = tmpQuat.clone();
      } else {
        bone.userData.procQuat.slerp(tmpQuat, smoothAlpha);
      }
      bone.quaternion.slerp(bone.userData.procQuat, sf);
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    for (const mixer of this.mixers.values()) {
      mixer.update(dt);
    }

    if (this.camGoalPos && this.camGoalTarget) {
      const alpha = 1 - Math.exp(-5 * dt);
      this.camera.position.lerp(this.camGoalPos, alpha);
      this.controls.target.lerp(this.camGoalTarget, alpha);
      if (this.camera.position.distanceTo(this.camGoalPos) < 0.02) {
        this.camGoalPos = null;
        this.camGoalTarget = null;
      }
    }

    // Subtle pulse on central roundtable speakerphone ring
    if (this.tableRingMat) {
      this.tableRingMat.emissiveIntensity = 1.35 + Math.sin(t * 4.2) * 0.45;
    }

    const dummy = new THREE.Object3D();
    const proj = new THREE.Vector3();
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;

    for (const [role, av] of Object.entries(this.avatars)) {
      const dist = av.root.position.distanceTo(av.targetPos);
      const isWalking = dist > 0.06;

      if (isWalking) {
        // Stand up smoothly & walk toward destination chair
        av.sitFactor = Math.max(0, av.sitFactor - dt * 5.0);
        if (av.walkAction && av.idleAction) {
          av.walkAction.setEffectiveWeight(1 - av.sitFactor);
          av.idleAction.setEffectiveWeight(av.sitFactor);
        }
        const step = Math.min(dist, dt * 2.8);
        const dir = av.targetPos.clone().sub(av.root.position).normalize();
        av.root.position.addScaledVector(dir, step);
        dummy.position.copy(av.root.position);
        dummy.lookAt(av.targetPos.x, 0, av.targetPos.z);
        av.root.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-9 * dt));
      } else {
        av.root.position.copy(av.targetPos);
        av.sitFactor = Math.min(1, av.sitFactor + dt * 4.2);
        if (av.walkAction && av.idleAction) {
          av.walkAction.setEffectiveWeight(0);
          av.idleAction.setEffectiveWeight(1);
        }
        dummy.position.copy(av.root.position);
        dummy.lookAt(av.lookTarget.x, 0, av.lookTarget.z);
        av.root.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-7 * dt));
      }

      this._applyProceduralSeatedRig(av, t, dt);

      av.ring.material.opacity = av.isSpeaking ? 0.42 + Math.sin(t * 3.4) * 0.2 : 0;

      const el = this.labelEls[role];
      if (!el) continue;
      proj.copy(av.root.position);
      // Lower floating pin cleanly to match seated head height (~1.38m) vs standing (~1.82m)
      proj.y += 1.82 * (1 - av.sitFactor) + 1.38 * av.sitFactor;
      proj.project(this.camera);
      if (proj.z > 1) {
        el.style.opacity = "0";
        el.style.pointerEvents = "none";
      } else {
        const x = (proj.x * 0.5 + 0.5) * w;
        const y = (-proj.y * 0.5 + 0.5) * h;
        el.style.opacity = "1";
        el.style.pointerEvents = "auto";
        el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
