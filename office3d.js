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
  shouldHideRoomCutawayNode,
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

// Matches meeting_room_shell.glb (64b5020 + 050ce0a reference layout):
// 2.4m Dark Walnut Roundtable centered at (-1.35, 0, +0.55), r = 1.20m
const TABLE_CENTER = new THREE.Vector3(-1.35, 0, 0.55);
const CHAIR_RING_R = 1.56;

function seatAtAngle(deg) {
  const rad = (deg * Math.PI) / 180;
  return {
    pos: new THREE.Vector3(
      TABLE_CENTER.x + Math.cos(rad) * CHAIR_RING_R,
      0,
      TABLE_CENTER.z + Math.sin(rad) * CHAIR_RING_R
    ),
    look: new THREE.Vector3(TABLE_CENTER.x, 0.95, TABLE_CENTER.z),
  };
}

// 6 deep-olive-green velvet chairs evenly spaced around Table_Round;
// 4 agents sit on the 4 best-framed angles facing the reference camera.
const CHAIR_ANGLES = [22, 82, 142, 202, 262, 322];
const SEATS = {
  muse: seatAtAngle(202),         // back-left facing table & camera
  grok: seatAtAngle(262),         // back-center-left facing forward
  antigravity: seatAtAngle(322),  // back-right facing table
  user: seatAtAngle(82),          // front-center boss seat facing data wall
};

// Secondary department workstations tucked neatly away from reference sightline
const DESK_SEATS = {
  muse: { pos: new THREE.Vector3(-4.72, 0, -2.55), look: new THREE.Vector3(-5.55, 0.95, -2.55) },
  grok: { pos: new THREE.Vector3(-2.85, 0, -3.55), look: new THREE.Vector3(-2.85, 0.95, -4.65) },
  antigravity: { pos: new THREE.Vector3(4.25, 0, -2.85), look: new THREE.Vector3(5.35, 0.95, -2.85) },
  user: seatAtAngle(82),
};

const CAMERAS = {
  // Default opening view aligned directly with Asen's 050ce0a reference meeting room image!
  roundtable: { pos: new THREE.Vector3(-4.15, 2.15, 4.45), target: new THREE.Vector3(0.25, 1.02, -0.65) },
  overview: { pos: new THREE.Vector3(-5.25, 2.85, 4.65), target: new THREE.Vector3(0.35, 1.05, -0.45) },
  muse: { pos: new THREE.Vector3(-2.45, 1.95, -0.65), target: new THREE.Vector3(-4.95, 1.05, -2.55) },
  grok: { pos: new THREE.Vector3(-0.65, 2.05, -1.35), target: new THREE.Vector3(-2.85, 1.45, -4.55) },
  antigravity: { pos: new THREE.Vector3(1.85, 1.95, -0.95), target: new THREE.Vector3(4.65, 1.05, -2.85) },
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

function restyleOliveVelvetChair(root) {
  root.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const m = c.material.clone();
    const name = (m.name || "").toLowerCase();
    if (name.includes("fabric") || name.includes("sheen")) {
      m.color.setHex(0x2d3b32); // deep olive-green velvet (050ce0a)
      m.roughness = 0.80;
      m.metalness = 0.02;
    } else if (name.includes("wood")) {
      m.color.setHex(0x2b1b12);
      m.roughness = 0.45;
    } else if (name.includes("metal")) {
      m.color.setHex(0x1c2026);
      m.roughness = 0.30;
      m.metalness = 0.82;
    }
    c.material = m;
  });
  return root;
}

function restyleFurniture(root, palette = {}) {
  root.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const m = c.material.clone();
    const n = (m.name || "").toLowerCase();
    if (n.includes("wood")) {
      m.color.setHex(palette.wood ?? 0x2c1e16);
      m.roughness = 0.50;
      m.metalness = 0.06;
    } else if (n.includes("carpet") || n.includes("fabric")) {
      m.color.setHex(palette.fabric ?? 0x232933);
      m.roughness = 0.80;
      m.metalness = 0.03;
    } else if (n.includes("plant")) {
      m.color.setHex(palette.plant ?? 0x26593d);
      m.roughness = 0.62;
    } else if (n.includes("metal")) {
      m.color.setHex(palette.metal ?? 0x1b212c);
      m.roughness = 0.32;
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

function makeDataPanelTexture(kind, hub) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 300;
  const ctx = c.getContext("2d");

  // Cold-blue executive command display aesthetic (050ce0a)
  const bg = ctx.createLinearGradient(0, 0, 0, 300);
  bg.addColorStop(0, "#07142b");
  bg.addColorStop(1, "#0b2247");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 300);

  ctx.strokeStyle = "rgba(96, 165, 250, 0.22)";
  ctx.lineWidth = 1;
  for (let y = 52; y < 280; y += 38) {
    ctx.beginPath();
    ctx.moveTo(24, y);
    ctx.lineTo(488, y);
    ctx.stroke();
  }

  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(0, 0, 512, 5);
  ctx.fillStyle = "#e0f2fe";
  ctx.font = "bold 20px sans-serif";

  if (kind === "line") {
    ctx.fillText("RETENTION & GROWTH · 折線圖", 24, 38);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 4;
    ctx.beginPath();
    const pts = [235, 200, 212, 165, 178, 128, 142, 92, 108, 72];
    pts.forEach((py, i) => {
      const px = 34 + i * 49;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.fillStyle = "#7dd3fc";
    pts.forEach((py, i) => {
      ctx.beginPath();
      ctx.arc(34 + i * 49, py, 5, 0, Math.PI * 2);
      ctx.fill();
    });
  } else if (kind === "bar") {
    ctx.fillText("AGENT HANDOFFS · 柱狀圖", 24, 38);
    const bars = [
      { label: "Muse", h: 170, col: "#e05a3f" },
      { label: "SuperGrok", h: 142, col: "#3b82f6" },
      { label: "Antigravity", h: 192, col: "#10b981" },
      { label: "Asen", h: 118, col: "#f59e0b" },
    ];
    bars.forEach((b, i) => {
      const bx = 56 + i * 108;
      ctx.fillStyle = b.col;
      ctx.fillRect(bx, 248 - b.h, 66, b.h);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText(b.label, bx + 4, 274);
    });
  } else if (kind === "donut") {
    ctx.fillText("DIVISION BALANCE · 圓環圖", 24, 38);
    const cx = 175;
    const cy = 174;
    const r = 78;
    const slices = [
      { frac: 0.34, col: "#3b82f6", label: "SuperGrok 研究/查核" },
      { frac: 0.33, col: "#10b981", label: "Antigravity 實作/3D" },
      { frac: 0.33, col: "#e05a3f", label: "Muse 導演/QC/語音" },
    ];
    let ang = -Math.PI / 2;
    slices.forEach((s, i) => {
      const end = ang + s.frac * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, ang, end);
      ctx.lineWidth = 26;
      ctx.strokeStyle = s.col;
      ctx.stroke();
      ang = end;
      ctx.fillStyle = s.col;
      ctx.fillRect(292, 118 + i * 44, 16, 16);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "15px sans-serif";
      ctx.fillText(s.label, 316, 132 + i * 44);
    });
    const totalMsgs = hub?.messages?.length ?? 29;
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 28px sans-serif";
    ctx.fillText(String(totalMsgs), cx - 18, cy + 10);
  } else {
    ctx.fillText("GLOBAL SYNC · 世界地圖", 24, 38);
    // Stylized glowing continent silhouettes + Hong Kong node
    ctx.fillStyle = "rgba(56, 189, 248, 0.28)";
    const blobs = [
      [115, 130, 56, 36],
      [155, 208, 30, 42],
      [258, 122, 48, 30],
      [272, 184, 38, 46],
      [352, 134, 72, 44],
      [408, 224, 34, 24],
    ];
    blobs.forEach(([x, y, rx, ry]) => {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(386, 152, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(245, 158, 11, 0.65)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(386, 152, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#e0f2fe";
    ctx.font = "14px sans-serif";
    const latest = hub?.messages?.length ? `已同步 ${hub.messages.length} 則交接` : "Hong Kong · Agent Hub Sync";
    ctx.fillText(`HK NODE · ${latest}`, 24, 276);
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
  grad.addColorStop(0, "#040710");
  grad.addColorStop(0.55, "#0a1529");
  grad.addColorStop(0.85, "#152540");
  grad.addColorStop(1, "#080d17");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  const glow = ctx.createRadialGradient(512, 410, 20, 512, 410, 480);
  glow.addColorStop(0, "rgba(56, 189, 248, 0.24)");
  glow.addColorStop(0.5, "rgba(245, 158, 11, 0.12)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1024, 512);

  const winColors = ["#fde68a", "#93c5fd", "#fed7aa", "#6ee7b7", "#fca5a5"];
  let x = 8;
  let seed = 29;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  while (x < 1012) {
    const bw = Math.floor(26 + rand() * 48);
    const bh = Math.floor(140 + rand() * 270);
    const by = 460 - bh;
    ctx.fillStyle = "#090f1b";
    ctx.fillRect(x, by, bw, bh);
    ctx.fillStyle = "rgba(148, 163, 184, 0.16)";
    ctx.fillRect(x, by, bw, 2);
    for (let wy = by + 10; wy < 450; wy += 9) {
      for (let wx = x + 5; wx < x + bw - 6; wx += 7) {
        if (rand() > 0.38) {
          ctx.fillStyle = winColors[Math.floor(rand() * winColors.length)];
          ctx.globalAlpha = 0.38 + rand() * 0.55;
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
    this.dataPanels = {};

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x06090f);
    this.scene.fog = new THREE.FogExp2(0x06090f, 0.015);

    this.camera = new THREE.PerspectiveCamera(44, 1, 0.1, 90);
    this.camera.position.copy(CAMERAS.roundtable.pos);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI / 2.04;
    this.controls.minDistance = 2.0;
    this.controls.maxDistance = 12.5;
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

    this._buildLightingAndBackdrop();
    this._buildLabels();
    this._bindEvents();
    this._loadOfficeAssets();

    this.resize();
    this._animate();
  }

  _buildLightingAndBackdrop() {
    // Low-key warm cove + cool blue screen/skyline contrast (050ce0a)
    this.scene.add(new THREE.HemisphereLight(0xdbeafe, 0x161210, 0.48));

    const tableSpot = new THREE.SpotLight(0xffdfb0, 38, 18, Math.PI / 2.8, 0.65, 1.25);
    tableSpot.position.set(TABLE_CENTER.x, 3.05, TABLE_CENTER.z + 0.15);
    tableSpot.target.position.set(TABLE_CENTER.x, 0.72, TABLE_CENTER.z);
    tableSpot.castShadow = true;
    tableSpot.shadow.mapSize.set(2048, 2048);
    tableSpot.shadow.bias = -0.0003;
    this.scene.add(tableSpot);
    this.scene.add(tableSpot.target);

    const dataBlueLight = new THREE.PointLight(0x3b82f6, 7.5, 10, 1.4);
    dataBlueLight.position.set(-2.85, 2.0, -3.5);
    this.scene.add(dataBlueLight);

    const bookcaseWarmLight = new THREE.PointLight(0xffb56b, 6.2, 8, 1.5);
    bookcaseWarmLight.position.set(0.85, 2.1, -3.7);
    this.scene.add(bookcaseWarmLight);

    const loungeWarmLight = new THREE.PointLight(0xffc990, 8.5, 9, 1.4);
    loungeWarmLight.position.set(3.2, 2.65, 0.9);
    this.scene.add(loungeWarmLight);

    const skylineCoolDir = new THREE.DirectionalLight(0x60a5fa, 0.85);
    skylineCoolDir.position.set(8.5, 3.2, 0.5);
    this.scene.add(skylineCoolDir);

    // Night skyline backdrop & 3D parallax skyscraper silhouettes outside right floor-to-ceiling windows
    const skyPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(14.5, 6.2),
      new THREE.MeshBasicMaterial({ map: makeSkylineTexture() })
    );
    skyPlane.rotation.y = -Math.PI / 2;
    skyPlane.position.set(9.4, 1.85, 0);
    this.scene.add(skyPlane);

    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x09101c,
      emissive: 0x10203a,
      emissiveIntensity: 0.48,
      roughness: 0.5,
    });
    for (const [tx, tz, tw, th] of [
      [7.7, -3.9, 1.0, 4.6],
      [8.2, -1.7, 1.2, 5.4],
      [7.8, 0.5, 0.95, 4.1],
      [8.4, 2.5, 1.3, 5.9],
      [7.9, 4.3, 1.05, 4.8],
    ]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(tw, th, tw), towerMat);
      m.position.set(tx, th / 2 - 0.8, tz);
      this.scene.add(m);
    }

    // Subtle tinted window glass pane sitting inside right mullions (x = +5.95)
    const winGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(9.8, 3.2),
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.08,
        roughness: 0.08,
        metalness: 0.25,
      })
    );
    winGlass.rotation.y = -Math.PI / 2;
    winGlass.position.set(5.96, 1.6, 0);
    this.scene.add(winGlass);

    // 2x2 Four-Screen Cold-Blue Data Wall inside Blender DataWall_Back bezel (x=-2.85, y=1.78, z=-4.76)
    const specs = [
      { key: "line", ox: -0.78, oy: 0.45 },
      { key: "bar", ox: 0.78, oy: 0.45 },
      { key: "donut", ox: -0.78, oy: -0.45 },
      { key: "map", ox: 0.78, oy: -0.45 },
    ];
    for (const sp of specs) {
      const tex = makeDataPanelTexture(sp.key, null);
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(1.50, 0.86),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      panel.position.set(-2.85 + sp.ox, 1.78 + sp.oy, -4.745);
      this.scene.add(panel);
      this.dataPanels[sp.key] = panel;
    }

    // Dynamic speaker halo ring on Table_Round center control panel
    this.tableRingMat = new THREE.MeshStandardMaterial({
      color: COLORS.antigravity,
      emissive: COLORS.antigravity,
      emissiveIntensity: 1.7,
      roughness: 0.25,
    });
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.012, 10, 48), this.tableRingMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.set(TABLE_CENTER.x, 0.758, TABLE_CENTER.z);
    this.scene.add(innerRing);
  }

  updateBoardStats(hub) {
    for (const key of ["donut", "map"]) {
      const mesh = this.dataPanels[key];
      if (!mesh) continue;
      if (mesh.material.map) mesh.material.map.dispose();
      mesh.material.map = makeDataPanelTexture(key, hub);
      mesh.material.needsUpdate = true;
    }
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
      roomGltf,
      xbotGltf,
      chairGltf,
      mugGltf,
      deskGltf,
      deskChairGltf,
      screenGltf,
      kbGltf,
      laptopGltf,
      plantTallGltf,
      plantSmallGltf,
    ] = await Promise.all([
      this._loadWithFallback("./models/hq/meeting_room_shell.glb", "./models/meeting_room_shell.glb"),
      this._loadWithFallback("./models/hq/Xbot.glb", "./models/Xbot.glb"),
      this._loadWithFallback("./models/hq/SheenChair.glb", "./models/SheenChair.glb"),
      this._loadWithFallback("./models/hq/coffeeMug.glb", "./models/coffeeMug.glb"),
      this._loadGLB("./models/furniture/desk.glb").catch(() => null),
      this._loadGLB("./models/furniture/chairDesk.glb").catch(() => null),
      this._loadGLB("./models/furniture/computerScreen.glb").catch(() => null),
      this._loadGLB("./models/furniture/computerKeyboard.glb").catch(() => null),
      this._loadGLB("./models/furniture/laptop.glb").catch(() => null),
      this._loadGLB("./models/furniture/pottedPlant.glb").catch(() => null),
      this._loadGLB("./models/furniture/plantSmall1.glb").catch(() => null),
    ]);

    // 1. Mount procedural Blender 5.3 architectural meeting room shell (no rescale — exact 1:1 meters!)
    if (roomGltf) {
      roomGltf.scene.traverse((c) => {
        if (shouldHideRoomCutawayNode(c.name)) {
          c.visible = false;
          c.castShadow = false;
          return;
        }
        if (c.isMesh) {
          c.castShadow = !c.name.includes("Floor") && !c.name.includes("Rug") && !c.name.includes("Ceiling");
          c.receiveShadow = true;
        }
      });
      this.scene.add(roomGltf.scene);
    }

    // 2. 6 Deep Olive-Green Velvet Chairs around the 2.4m Dark Walnut Roundtable (050ce0a)
    if (chairGltf) {
      for (const deg of CHAIR_ANGLES) {
        const s = seatAtAngle(deg);
        const chair = fitAndGround(
          restyleOliveVelvetChair(chairGltf.scene.clone(true)),
          0.88,
          s.pos.x,
          0,
          s.pos.z,
          0
        );
        chair.lookAt(TABLE_CENTER.x, 0, TABLE_CENTER.z);
        this.scene.add(chair);
      }
    }

    // 3. Tabletop black coffee mugs & Antigravity laptop
    if (mugGltf) {
      for (const [ox, oz] of [[-0.58, -0.32], [0.45, -0.52], [-0.25, 0.72]]) {
        const mug = fitAndGround(mugGltf.scene.clone(true), 0.105, TABLE_CENTER.x + ox, 0.752, TABLE_CENTER.z + oz, ox);
        mug.traverse((c) => {
          if (c.isMesh && c.material) {
            const m = c.material.clone();
            m.color.setHex(0x161a22);
            m.roughness = 0.25;
            c.material = m;
          }
        });
        this.scene.add(mug);
      }
    }
    if (laptopGltf) {
      const agyLap = fitAndGround(
        restyleFurniture(laptopGltf.scene.clone(true), { metal: 0x202736 }),
        0.20,
        TABLE_CENTER.x + 0.56,
        0.752,
        TABLE_CENTER.z - 0.42,
        0
      );
      agyLap.lookAt(SEATS.antigravity.pos.x, 0.752, SEATS.antigravity.pos.z);
      this.scene.add(agyLap);
    }

    // 4. Compact Secondary Agent Workstations (for individual Muse / Grok / Antigravity views)
    if (deskGltf) {
      const stations = [
        { role: "muse", x: -5.42, z: -2.55, rotY: Math.PI / 2, chairPos: DESK_SEATS.muse.pos },
        { role: "antigravity", x: 5.05, z: -2.85, rotY: -Math.PI / 2, chairPos: DESK_SEATS.antigravity.pos },
      ];
      for (const st of stations) {
        const grp = new THREE.Group();
        const desk = fitAndGround(
          restyleFurniture(deskGltf.scene.clone(true), { wood: 0x2b1b13, metal: 0x151922 }),
          0.75,
          0,
          0,
          0,
          0
        );
        desk.scale.x *= 1.15;
        grp.add(desk);
        if (screenGltf) {
          grp.add(fitAndGround(restyleFurniture(screenGltf.scene.clone(true)), 0.42, -0.26, 0.75, -0.14, 0.14));
          grp.add(fitAndGround(restyleFurniture(screenGltf.scene.clone(true)), 0.42, 0.26, 0.75, -0.14, -0.14));
        }
        if (kbGltf) grp.add(fitAndGround(restyleFurniture(kbGltf.scene.clone(true)), 0.036, 0, 0.75, 0.14, 0));
        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(1.3, 0.022, 0.022),
          new THREE.MeshStandardMaterial({ color: COLORS[st.role], emissive: COLORS[st.role], emissiveIntensity: 1.3 })
        );
        strip.position.set(0, 0.758, -0.32);
        grp.add(strip);
        grp.position.set(st.x, 0, st.z);
        grp.rotation.y = st.rotY;
        this.scene.add(grp);

        if (deskChairGltf) {
          const dc = fitAndGround(restyleFurniture(deskChairGltf.scene.clone(true)), 0.86, st.chairPos.x, 0, st.chairPos.z, 0);
          dc.lookAt(st.x, 0, st.z);
          this.scene.add(dc);
        }
      }
      // SuperGrok command chair facing the 2x2 data wall
      if (deskChairGltf) {
        const gc = fitAndGround(restyleFurniture(deskChairGltf.scene.clone(true)), 0.86, DESK_SEATS.grok.pos.x, 0, DESK_SEATS.grok.pos.z, 0);
        gc.lookAt(-2.85, 0, -4.65);
        this.scene.add(gc);
      }
    }

    // 5. Five Large Green Potted Plants (left wall, beside bookcase, window, sofa — 050ce0a)
    if (plantTallGltf) {
      for (const [px, pz, h] of [
        [-5.25, 1.85, 1.48],
        [-0.78, -4.32, 1.32],
        [2.42, -4.32, 1.45],
        [5.22, -3.55, 1.52],
        [5.18, 2.55, 1.38],
      ]) {
        this.scene.add(
          fitAndGround(
            restyleFurniture(plantTallGltf.scene.clone(true), { wood: 0x1a1f26, plant: 0x2a6644 }),
            h,
            px,
            0,
            pz,
            px + pz
          )
        );
      }
    }
    if (plantSmallGltf) {
      this.scene.add(fitAndGround(restyleFurniture(plantSmallGltf.scene.clone(true)), 0.22, -4.05, 0.61, -4.62, 0.4));
    }

    // 6. Four Seated Humanoid Avatars with Personality Body-Language Rig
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

    root.add(fitAndGround(modelScene, 1.66, 0, 0, 0, 0));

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
    ring.position.y = 0.025;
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

    this.avatars[role] = {
      role,
      root,
      ring,
      rig: this._indexRigBones(modelScene),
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
