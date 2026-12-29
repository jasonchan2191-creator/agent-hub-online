/**
 * Pure, dependency-free Seated Rig & Personality Body-Language Engine for Xbot.glb.
 * All bone Euler angles ('XYZ' order) are verified against Xbot.glb's identity bind pose:
 *   +X = Character Left, +Y = Up, +Z = Forward.
 */

export const PERSONALITIES = {
  muse: {
    label: "Muse（咆哮獸）",
    trait: "熱情導演",
    baseLean: 0.11,
    kneeSpread: 0.08,
    tempo: 1.48,
    phase: 0.0,
    gestureStyle: "conductor",
  },
  grok: {
    label: "SuperGrok",
    trait: "冷靜思辨",
    baseLean: -0.075,
    kneeSpread: 0.17,
    tempo: 0.92,
    phase: 1.7,
    gestureStyle: "analyst",
  },
  antigravity: {
    label: "Antigravity",
    trait: "沉穩實作",
    baseLean: 0.065,
    kneeSpread: 0.10,
    tempo: 1.12,
    phase: 3.1,
    gestureStyle: "architect",
  },
  user: {
    label: "阿森（你）",
    trait: "總指揮",
    baseLean: -0.04,
    kneeSpread: 0.15,
    tempo: 0.95,
    phase: 4.5,
    gestureStyle: "director",
  },
};

export function classifyMessageMood(text) {
  const s = String(text || "");
  if (!s.trim()) return "statement";
  if (/[?？]|點解|可唔可以|為什麼|點樣|如何|係咪|是否|\b(why|how)\b/i.test(s)) {
    return "question";
  }
  if (/紅線|風險|錯誤|失敗|死線|緊急|警告|注意|問題|blocked|chase|error|warning/i.test(s)) {
    return "alert";
  }
  if (/完成|成功|通過|上線|搞掂|就緒|驗證完畢|\b(ok|done|verified|passed)\b/i.test(s)) {
    return "celebrate";
  }
  if (/決定|交俾你|立即|請你|規則|總之|必須|拍板/i.test(s)) {
    return "directive";
  }
  return "statement";
}

export function computeGazeYaw(myPos, myForwardYaw, targetPos) {
  if (!myPos || !targetPos) return 0;
  const dx = targetPos.x - myPos.x;
  const dz = targetPos.z - myPos.z;
  if (dx * dx + dz * dz < 0.01) return 0;
  const targetYaw = Math.atan2(dx, dz);
  let diff = targetYaw - myForwardYaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return Math.max(-1.05, Math.min(1.05, diff));
}

export function computeSeatedPose({
  role = "antigravity",
  t = 0,
  isSpeaking = false,
  isAtDesk = false,
  mood = "statement",
  reactionAge = 99,
  gazeYaw = 0,
} = {}) {
  const p = PERSONALITIES[role] || PERSONALITIES.antigravity;
  const wt = t * p.tempo + p.phase;
  const breath = Math.sin(wt * 1.4) * 0.018;

  // Short 2.4s reaction envelope whenever a new message/speaker lands
  const reactEnv = reactionAge >= 0 && reactionAge < 2.4
    ? Math.sin((Math.min(reactionAge, 2.4) / 2.4) * Math.PI)
    : 0;

  let spineRx = p.baseLean + breath;
  let spineRy = 0;
  let spineRz = Math.sin(wt * 0.65) * 0.018;

  let headPitch = 0;
  let headYaw = 0;
  let headTilt = Math.sin(wt * 0.8) * 0.025;

  // Default seated arm posture (hands comfortably resting just above 0.75m tabletop)
  let lArm = { rx: -0.56, ry: -0.14, rz: -1.04 };
  let lFore = { rx: 0.0, ry: -1.18, rz: 0.16 };
  let lHand = { rx: 0.05, ry: 0.0, rz: 0.08 };

  let rArm = { rx: -0.56, ry: 0.14, rz: 1.04 };
  let rFore = { rx: 0.0, ry: 1.18, rz: -0.16 };
  let rHand = { rx: 0.05, ry: 0.0, rz: -0.08 };

  if (isAtDesk) {
    // Active workstation multi-monitor typing & screen scanning
    spineRx = 0.09 + breath;
    const screenScan = Math.sin(wt * 0.55) * 0.24;
    headYaw = screenScan;
    headPitch = 0.08 + Math.sin(wt * 2.2) * 0.02;
    const typeL = Math.sin(t * 9.5 + p.phase) * 0.055;
    const typeR = Math.cos(t * 10.2 + p.phase) * 0.055;
    lArm = { rx: -0.62, ry: -0.12, rz: -1.06 };
    lFore = { rx: typeL, ry: -1.28, rz: 0.18 };
    rArm = { rx: -0.62, ry: 0.12, rz: 1.06 };
    rFore = { rx: typeR, ry: 1.28, rz: -0.18 };
  } else if (isSpeaking) {
    // Expressive personality-driven speaking gestures at the roundtable
    const g1 = Math.sin(t * 3.4 * p.tempo + p.phase);
    const g2 = Math.cos(t * 2.7 * p.tempo + p.phase);
    const emph = mood === "alert" || mood === "directive" ? 1.22 : 1.0;

    // Speaker scans listeners around the table naturally
    const roomSweep = Math.sin(t * 0.85 + p.phase) * 0.26;
    spineRy = roomSweep * 0.25;
    headYaw = roomSweep * 0.75;
    headPitch = -0.04 + Math.sin(t * 3.8 * p.tempo) * 0.065 * emph;

    if (p.gestureStyle === "conductor") {
      // Muse: Passionate, energetic two-handed open showrunner gestures + expressive lean
      spineRx = 0.15 + Math.abs(g1) * 0.045;
      headTilt = g2 * 0.095;
      lArm = { rx: -0.96 - g1 * 0.22 * emph, ry: -0.28 - g2 * 0.14, rz: -0.88 + g1 * 0.09 };
      lFore = { rx: 0.10, ry: -1.04 + g2 * 0.24, rz: 0.36 + g1 * 0.16 };
      rArm = { rx: -0.98 + g2 * 0.24 * emph, ry: 0.28 + g1 * 0.14, rz: 0.88 - g2 * 0.09 };
      rFore = { rx: 0.10, ry: 1.04 - g1 * 0.24, rz: -0.36 - g2 * 0.16 };
      lHand = { rx: 0.12, ry: 0.15, rz: 0.18 * g1 };
      rHand = { rx: 0.12, ry: -0.15, rz: -0.18 * g2 };
    } else if (p.gestureStyle === "analyst") {
      // SuperGrok: Cool one-handed precision point/chop with right hand, left arm composed
      spineRx = -0.01 + Math.max(0, g1) * 0.04;
      headTilt = -0.06 + g2 * 0.05;
      lArm = { rx: -0.50, ry: -0.22, rz: -1.08 };
      lFore = { rx: 0.0, ry: -1.32, rz: 0.14 };
      rArm = { rx: -0.88 - Math.max(0, g1) * 0.24 * emph, ry: 0.16, rz: 0.94 };
      rFore = { rx: 0.08, ry: 1.12 - g1 * 0.26, rz: -0.30 + g2 * 0.12 };
      rHand = { rx: -0.10, ry: 0.0, rz: -0.22 * g1 };
    } else if (p.gestureStyle === "architect") {
      // Antigravity: Structured parallel framing gesture ("building/shaping") above laptop
      spineRx = 0.10 + Math.abs(g2) * 0.03;
      headTilt = g1 * 0.045;
      const pulse = g1 * 0.16 * emph;
      lArm = { rx: -0.78 - pulse, ry: -0.18, rz: -0.96 };
      lFore = { rx: 0.05, ry: -1.14 + g2 * 0.14, rz: 0.28 };
      rArm = { rx: -0.78 - pulse, ry: 0.18, rz: 0.96 };
      rFore = { rx: 0.05, ry: 1.14 - g2 * 0.14, rz: -0.28 };
    } else {
      // Asen (Boss): Confident forward-leaning directive sweep
      spineRx = 0.06 + Math.max(0, g1) * 0.04;
      lArm = { rx: -0.54, ry: -0.10, rz: -1.00 };
      lFore = { rx: 0.0, ry: -1.10, rz: 0.16 };
      rArm = { rx: -0.86 - g1 * 0.20, ry: 0.28 + g2 * 0.12, rz: 0.90 };
      rFore = { rx: 0.06, ry: 1.04 - g2 * 0.18, rz: -0.30 };
    }
  } else {
    // Active Listening & Personality-Specific Body Language at Roundtable!
    spineRy = gazeYaw * 0.28;
    headYaw = gazeYaw * 0.72;

    if (role === "muse") {
      // Muse: Eager forward listener; quick enthusiastic double-nods on ideas/confirmations
      const doubleNod = reactEnv * Math.sin(reactionAge * 11.0) * (mood === "alert" ? 0.07 : 0.12);
      headPitch = -0.02 + doubleNod + Math.sin(wt * 1.9) * 0.028;
      headTilt += (mood === "question" ? 0.09 : 0.04) * (0.4 + 0.6 * reactEnv);
      spineRx += (mood === "alert" || mood === "directive" ? 0.05 : 0.02) * reactEnv;
      // Hands clasped/alive on table edge with micro-fidgets
      const fidget = Math.sin(wt * 2.1) * 0.04;
      lArm = { rx: -0.64 + fidget, ry: -0.20, rz: -1.00 };
      lFore = { rx: 0.0, ry: -1.25, rz: 0.20 };
      rArm = { rx: -0.64 - fidget, ry: 0.20, rz: 1.00 };
      rFore = { rx: 0.0, ry: 1.25, rz: -0.20 };
    } else if (role === "grok") {
      // SuperGrok: Cool analytical lean-back + signature right hand near chin ("thinking" pose)
      const skepticShake = (mood === "question" || mood === "alert")
        ? reactEnv * Math.sin(reactionAge * 8.5) * 0.075
        : 0;
      const slowNod = (mood === "celebrate" || mood === "directive")
        ? reactEnv * Math.sin(reactionAge * 4.2) * 0.085
        : 0;
      headYaw += skepticShake;
      headPitch = 0.02 + slowNod;
      headTilt = -0.07 - (mood === "question" ? 0.07 * (0.5 + 0.5 * reactEnv) : 0);
      // Left forearm across torso, right elbow propped & hand at chin!
      lArm = { rx: -0.48, ry: -0.28, rz: -1.08 };
      lFore = { rx: 0.0, ry: -1.42, rz: 0.10 };
      rArm = { rx: -1.02 + Math.sin(wt * 0.9) * 0.025, ry: 0.24, rz: 1.04 };
      rFore = { rx: 0.0, ry: 1.92 + Math.sin(wt * 1.3) * 0.03, rz: -0.34 };
      rHand = { rx: 0.15, ry: -0.20, rz: -0.10 };
    } else if (role === "antigravity") {
      // Antigravity: Alternates glancing down to type notes/verify on laptop & looking up to nod
      const laptopCheckCycle = Math.max(0, Math.sin(wt * 0.42 - 0.8)); // periodic 35% laptop check
      const lookAtSpeaker = reactEnv > 0.15 ? 0 : laptopCheckCycle;
      const steadyNod = reactEnv * Math.sin(reactionAge * 6.5) * 0.095;
      headPitch = steadyNod + lookAtSpeaker * 0.22;
      headYaw *= (1 - lookAtSpeaker * 0.65);
      const keyTap = lookAtSpeaker > 0.1 ? Math.sin(t * 11.0) * 0.045 : Math.sin(wt * 1.5) * 0.012;
      lArm = { rx: -0.60, ry: -0.14, rz: -1.04 };
      lFore = { rx: keyTap, ry: -1.24, rz: 0.18 };
      rArm = { rx: -0.60, ry: 0.14, rz: 1.04 };
      rFore = { rx: -keyTap, ry: 1.24, rz: -0.18 };
    } else {
      // Asen (User / Boss): Relaxed executive posture surveying the active speaker
      const bossNod = reactEnv * Math.sin(reactionAge * 4.5) * 0.06;
      headPitch = bossNod;
      lArm = { rx: -0.46, ry: -0.06, rz: -0.96 };
      lFore = { rx: 0.0, ry: -1.02, rz: 0.12 };
      rArm = { rx: -0.46, ry: 0.06, rz: 0.96 };
      rFore = { rx: 0.0, ry: 1.02, rz: -0.12 };
    }
  }

  // Natural seated leg pose with subtle foot/knee micro-life
  const legMicro = Math.sin(wt * 0.7) * 0.015;
  const spread = p.kneeSpread;

  return {
    hipsY: 56.5,
    hipsZ: -4.2,
    bones: {
      Hips: { rx: 0.04, ry: spineRy * 0.2, rz: 0 },
      Spine: { rx: spineRx * 0.45, ry: spineRy * 0.35, rz: spineRz * 0.5 },
      Spine1: { rx: spineRx * 0.35, ry: spineRy * 0.45, rz: spineRz * 0.5 },
      Spine2: { rx: spineRx * 0.20, ry: 0, rz: 0 },
      Neck: { rx: headPitch * 0.42, ry: headYaw * 0.45, rz: headTilt * 0.4 },
      Head: { rx: headPitch * 0.58, ry: headYaw * 0.55, rz: headTilt * 0.6 },
      LeftShoulder: { rx: 0.02, ry: -0.06, rz: -0.05 },
      RightShoulder: { rx: 0.02, ry: 0.06, rz: 0.05 },
      LeftArm: lArm,
      LeftForeArm: lFore,
      LeftHand: lHand,
      RightArm: rArm,
      RightForeArm: rFore,
      RightHand: rHand,
      LeftUpLeg: { rx: -1.49 + legMicro, ry: spread, rz: 0.04 },
      LeftLeg: { rx: 1.52 - legMicro, ry: 0, rz: 0 },
      LeftFoot: { rx: -0.03, ry: 0, rz: -0.04 },
      RightUpLeg: { rx: -1.49 - legMicro, ry: -spread, rz: -0.04 },
      RightLeg: { rx: 1.52 + legMicro, ry: 0, rz: 0 },
      RightFoot: { rx: -0.03, ry: 0, rz: 0.04 },
    },
  };
}

const CUTAWAY_NODE_RE = /^(?:Ceiling_|CoveLED_|Downlight|Wall_Left$|Baseboard_Left$|Door_Left_)/;

export function shouldHideRoomCutawayNode(name) {
  return CUTAWAY_NODE_RE.test(String(name || ""));
}

export function computeResponsiveFov(aspect) {
  const a = Number(aspect) || 1;
  if (a >= 0.85) return 44;
  return Math.min(68, Math.round(44 + (0.85 - a) * 58));
}
