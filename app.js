import { Office3D } from "./office3d.js";

// Clear any previously stored token from earlier version per policy
try {
  localStorage.removeItem("agent_hub_gh_token");
  localStorage.removeItem("agent_hub_gh_repo");
} catch {
  // ignore storage errors
}

const els = {
  canvas: document.getElementById("office-canvas"),
  labelLayer: document.getElementById("label-layer"),
  customGlbBtn: document.getElementById("custom-glb-btn"),
  feedback: document.getElementById("composer-feedback"),
  glbModal: document.getElementById("glb-modal"),
  glbRoleSelect: document.getElementById("glb-role-select"),
  glbFileInput: document.getElementById("glb-file-input"),
  glbCloseBtn: document.getElementById("glb-close-btn"),
};

let feedbackTimer = null;
function setFeedback(text, kind = "", ms = 3500) {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  els.feedback.className = "composer-feedback" + (kind ? ` is-${kind}` : "");
  els.feedback.textContent = text;
  if (ms > 0) {
    feedbackTimer = setTimeout(() => {
      els.feedback.className = "composer-feedback";
      els.feedback.textContent = "";
    }, ms);
  }
}

const office3d = new Office3D(els.canvas, els.labelLayer, {
  onSelectRole: (role) => {
    office3d.setCamera(role === "user" ? "roundtable" : role);
    office3d.setActiveSpeaker(role, "目前檢視");
  },
});

document.querySelectorAll("[data-cam]").forEach((btn) => {
  btn.addEventListener("click", () => {
    office3d.setCamera(btn.dataset.cam);
    document.querySelectorAll("[data-cam]").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
  });
});

els.customGlbBtn.addEventListener("click", () => els.glbModal.classList.remove("is-hidden"));
els.glbCloseBtn.addEventListener("click", () => els.glbModal.classList.add("is-hidden"));
els.glbFileInput.addEventListener("change", async () => {
  const file = els.glbFileInput.files?.[0];
  if (!file) return;
  const role = els.glbRoleSelect.value;
  const url = URL.createObjectURL(file);
  try {
    await office3d.loadCustomGlbFromUrl(role, url);
    setFeedback(`已套用 ${file.name} 至 ${role} 角色。`, "ok");
    els.glbModal.classList.add("is-hidden");
  } catch (err) {
    setFeedback(`載入 3D 模型失敗：${err.message}`, "error", 5000);
  } finally {
    els.glbFileInput.value = "";
  }
});
