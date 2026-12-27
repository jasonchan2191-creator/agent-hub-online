import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import * as SkeletonUtils from "./vendor/SkeletonUtils.js";
import { RoomEnvironment } from "./vendor/RoomEnvironment.js";

const COLORS = {
  muse: 0xe05a3f,
  grok: 0x3b82f6,
  antigravity: 0x10b981,
  user: 0xf59e0b,
};

const SEATS = {
  muse: { pos: new THREE.Vector3(-1.42, 0, -1.42), look: new THREE.Vector3(0, 1.0, 0) },
  grok: { pos: new THREE.Vector3(1.42, 0, -1.42), look: new THREE.Vector3(0, 1.0, 0) },
  antigravity: { pos: new THREE.Vector3(1.42, 0, 1.42), look: new THREE.Vector3(0, 1.0, 0) },
  user: { pos: new THREE.Vector3(-1.42, 0, 1.42), look: new THREE.Vector3(0, 1.0, 0) },
};

const CAMERAS = {
  roundtable: { pos: new THREE.Vector3(-3.8, 3.1, 4.8), target: new THREE.Vector3(0.05, 0.95, -0.05) },
  overview: { pos: new THREE.Vector3(0.0, 6.2, 7.6), target: new THREE.Vector3(0.0, 0.8, -0.4) },
  muse: { pos: new THREE.Vector3(-0.4, 2.0, 1.1), target: new THREE.Vector3(-1.42, 1.1, -1.42) },
  grok: { pos: new THREE.Vector3(0.4, 2.0, 1.1), target: new THREE.Vector3(1.42, 1.1, -1.42) },
  antigravity: { pos: new THREE.Vector3(-0.6, 2.0, 2.7), target: new THREE.Vector3(1.42, 1.1, 1.42) },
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

function styleDarkXbot(root, accentHex) {
  const darkMetal = new THREE.Color(0x1f2532);
  const accent = new THREE.Color(accentHex);
  root.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const mat = c.material.clone();
    const name = (mat.name || "").toLowerCase();
    if (name.includes("joint") || name.includes("alpha_joints")) {
      mat.color.copy(accent);
      mat.emissive = accent.clone();
      mat.emissiveIntensity = 0.28;
      mat.roughness = 0.35;
      mat.metalness = 0.5;
    } else {
      mat.color.copy(darkMetal);
      mat.roughness = 0.36;
      mat.metalness = 0.62;
    }
    c.material = mat;
  });
}

export class Office3D {
  constructor(canvas, labelLayer, { onSelectRole } = {}) {
    this.canvas = canvas;
    this.labelLayer = labelLayer;
    this.onSelectRole = onSelectRole;
    this.activeSpeaker = "antigravity";
    this.avatars = {};
    this.mixers = new Map();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090c12);
    this.scene.fog = new THREE.FogExp2(0x090c12, 0.038);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 70);
    this.camera.position.copy(CAMERAS.roundtable.pos);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI / 2.05;
    this.controls.minDistance = 2.4;
    this.controls.maxDistance = 13;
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

    this._buildStudio();
    this._buildLabels();
    this._bindEvents();
    this._loadBaseAssets();

    this.resize();
    this.clock = new THREE.Clock();
    this._animate();
  }

  _buildStudio() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.45);
    this.scene.add(hemi);

    const overhead = new THREE.SpotLight(0xffe2be, 32, 18, Math.PI / 3.6, 0.65, 1.4);
    overhead.position.set(0, 5.8, 0.8);
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(2048, 2048);
    overhead.shadow.bias = -0.0003;
    this.scene.add(overhead);

    const rimWarm = new THREE.DirectionalLight(0xffb570, 0.85);
    rimWarm.position.set(-5, 3.5, -3);
    this.scene.add(rimWarm);

    const rimCool = new THREE.DirectionalLight(0x60a5fa, 0.85);
    rimCool.position.set(5, 3.2, -3);
    this.scene.add(rimCool);

    // Dark matte floor
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(11, 64),
      new THREE.MeshStandardMaterial({ color: 0x131720, roughness: 0.74, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Dark architectural wood-slat accent back wall with warm cove glow
    const wallBacking = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 4.2, 0.16),
      new THREE.MeshStandardMaterial({ color: 0x0d1017, roughness: 0.9 })
    );
    wallBacking.position.set(0, 2.1, -3.9);
    wallBacking.receiveShadow = true;
    this.scene.add(wallBacking);

    const slatMat = new THREE.MeshStandardMaterial({ color: 0x261d18, roughness: 0.65, metalness: 0.08 });
    for (let i = -24; i <= 24; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 4.0, 0.07), slatMat);
      slat.position.set(i * 0.23, 2.05, -3.8);
      slat.castShadow = true;
      slat.receiveShadow = true;
      this.scene.add(slat);
    }

    const coveBar = new THREE.Mesh(
      new THREE.BoxGeometry(10.6, 0.045, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xffc88a, emissive: 0xffa952, emissiveIntensity: 2.2 })
    );
    coveBar.position.set(0, 3.85, -3.75);
    this.scene.add(coveBar);

    // Sleek dark-walnut & brass circular roundtable
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.35, metalness: 0.8 });
    const walnutMat = new THREE.MeshStandardMaterial({ color: 0x3b271c, roughness: 0.42, metalness: 0.1 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc59b62, roughness: 0.3, metalness: 0.85 });

    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.05, 40), steelMat);
    basePlate.position.y = 0.025;
    basePlate.receiveShadow = true;
    this.scene.add(basePlate);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.72, 32), steelMat);
    stem.position.y = 0.38;
    stem.castShadow = true;
    this.scene.add(stem);

    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.21, 0.07, 56), walnutMat);
    top.position.y = 0.75;
    top.castShadow = true;
    top.receiveShadow = true;
    this.scene.add(top);

    const brassTrim = new THREE.Mesh(new THREE.TorusGeometry(1.235, 0.013, 10, 64), brassMat);
    brassTrim.rotation.x = Math.PI / 2;
    brassTrim.position.y = 0.75;
    this.scene.add(brassTrim);

    this.tableRingMat = new THREE.MeshStandardMaterial({
      color: COLORS.antigravity,
      emissive: COLORS.antigravity,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.015, 10, 48), this.tableRingMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.y = 0.79;
    this.scene.add(innerRing);
  }

  _loadGLB(url) {
    return new Promise((res, rej) => this.loader.load(url, res, undefined, rej));
  }

  async _loadBaseAssets() {
    const [xbotGltf, chairGltf, mugGltf] = await Promise.all([
      this._loadGLB("./models/Xbot.glb"),
      this._loadGLB("./models/SheenChair.glb"),
      this._loadGLB("./models/coffeeMug.glb"),
    ]);

    // Place coffee mug neatly on tabletop
    const mug = fitAndGround(mugGltf.scene, 0.13, -0.52, 0.785, 0.36, 0.5);
    this.scene.add(mug);

    // Place 4 velvet designer chairs symmetrically behind each seat facing table center
    for (const seat of Object.values(SEATS)) {
      const cx = seat.pos.x * 1.38;
      const cz = seat.pos.z * 1.38;
      const chair = fitAndGround(chairGltf.scene.clone(true), 0.92, cx, 0, cz, 0);
      chair.lookAt(0, 0, 0);
      this.scene.add(chair);
    }

    // Spawn 4 calm humanoid characters (auto-check ./models/custom/<role>.glb first!)
    for (const role of ["muse", "grok", "antigravity", "user"]) {
      let customGltf = null;
      try {
        customGltf = await this._loadGLB(`./models/custom/${role}.glb`);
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
    this.setActiveSpeaker(this.activeSpeaker, "正在發言");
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

    const wrapped = fitAndGround(modelScene, 1.56, 0, 0, 0, 0);
    root.add(wrapped);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.48, 32),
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

    // Calm idle animation only (zero weird jumping/bouncing!)
    if (animations.length) {
      const idleClip =
        animations.find((a) => a.name.toLowerCase().includes("idle")) ||
        (isDefaultXbot ? animations[0] : null);
      if (idleClip) {
        const mixer = new THREE.AnimationMixer(modelScene);
        mixer.clipAction(idleClip).play();
        this.mixers.set(role, mixer);
      }
    }

    this.avatars[role] = { role, root, ring, isSpeaking: role === this.activeSpeaker };
  }

  async loadCustomGlbFromUrl(role, objectUrl) {
    if (!SEATS[role]) throw new Error("無效角色");
    const gltf = await this._loadGLB(objectUrl);
    this._mountAvatar(role, gltf.scene, gltf.animations || [], false);
    this.setActiveSpeaker(this.activeSpeaker, "正在發言");
  }

  _buildLabels() {
    const names = {
      muse: "Muse（咆哮獸）",
      grok: "SuperGrok",
      antigravity: "Antigravity",
      user: "阿森（你）",
    };
    this.labelEls = {};
    this.labelLayer.innerHTML = "";
    for (const role of ["muse", "grok", "antigravity", "user"]) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `agent-pin role-${role}`;
      el.innerHTML = `<span class="pin-dot"></span><span>${names[role]}</span><span class="pin-sub"></span>`;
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

  setCamera(presetName) {
    const p = CAMERAS[presetName] || CAMERAS.roundtable;
    this.camGoalPos = p.pos.clone();
    this.camGoalTarget = p.target.clone();
  }

  setActiveSpeaker(role, statusText = "") {
    const valid = COLORS[role] ? role : "antigravity";
    this.activeSpeaker = valid;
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
        if (sub) sub.textContent = r === valid && statusText ? statusText : "";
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

    const proj = new THREE.Vector3();
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    for (const [role, av] of Object.entries(this.avatars)) {
      av.ring.material.opacity = av.isSpeaking ? 0.45 + Math.sin(t * 3.2) * 0.2 : 0;
      const el = this.labelEls[role];
      if (!el) continue;
      proj.copy(av.root.position);
      proj.y += 1.78;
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
