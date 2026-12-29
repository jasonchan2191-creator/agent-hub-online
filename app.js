import { Office3D } from "./office3d.js";
import { fetchAndDecryptVault } from "./vault.js";
import { buildGithubNewHandoffUrl, compactDialogueLine } from "./hub-core.js";

const VAULT_URL = "./data/hub.enc.json";
const STORAGE_KEY = "agent_hub_vault_key_v1";
const POLL_INTERVAL_MS = 30_000;
const ALLOWED_ROLES = new Set(["muse", "grok", "antigravity", "user", "unknown"]);

const DEFAULT_SPEAKER = {
  role: "antigravity",
  name: "3D 雲端圓桌",
  summary: "按右上角「查看對話」輸入密碼看簡短對話，或直接在下方發言指揮。",
};

// Clear any previously stored legacy token per policy
try {
  localStorage.removeItem("agent_hub_gh_token");
  localStorage.removeItem("agent_hub_gh_repo");
} catch {
  // ignore storage errors
}

const els = {
  canvas: document.getElementById("office-canvas"),
  labelLayer: document.getElementById("label-layer"),
  discussionsBtn: document.getElementById("discussions-btn"),
  rulesBtn: document.getElementById("rules-btn"),
  memoryPanel: document.getElementById("shared-memory-panel"),
  customGlbBtn: document.getElementById("custom-glb-btn"),
  feedback: document.getElementById("composer-feedback"),
  subtitleMain: document.getElementById("subtitle-main"),
  speakerBar: document.getElementById("speaker-bar"),
  speakerName: document.getElementById("speaker-name"),
  speakerSummary: document.getElementById("speaker-summary"),
  drawer: document.getElementById("discussion-drawer"),
  drawerStatus: document.getElementById("drawer-status"),
  drawerBody: document.getElementById("drawer-body"),
  drawerRefreshBtn: document.getElementById("drawer-refresh-btn"),
  drawerLockBtn: document.getElementById("drawer-lock-btn"),
  drawerCloseBtn: document.getElementById("drawer-close-btn"),
  composerForm: document.getElementById("composer-form"),
  targetSelect: document.getElementById("target-select"),
  micBtn: document.getElementById("mic-btn"),
  messageInput: document.getElementById("message-input"),
  sendBtn: document.getElementById("send-btn"),
  passcodeModal: document.getElementById("passcode-modal"),
  passcodeForm: document.getElementById("passcode-form"),
  passcodeInput: document.getElementById("passcode-input"),
  passcodeError: document.getElementById("passcode-error"),
  passcodeCancelBtn: document.getElementById("passcode-cancel-btn"),
  passcodeSubmitBtn: document.getElementById("passcode-submit-btn"),
  glbModal: document.getElementById("glb-modal"),
  glbRoleSelect: document.getElementById("glb-role-select"),
  glbFileInput: document.getElementById("glb-file-input"),
  glbCloseBtn: document.getElementById("glb-close-btn"),
};

// Passphrase lives only in tab-scoped sessionStorage (cleared on lock or tab close).
let activePassphrase = "";
let sessionEpoch = 0;
let activeAbort = null;
let pollTimer = null;
let roleFilter = "all";
let lastMessages = [];
let lastVersionKey = "";
let feedbackTimer = null;
let loadingDiscussions = false;
let recognition = null;
let isRecording = false;

function safeRole(role) {
  return ALLOWED_ROLES.has(role) ? role : "unknown";
}

function setFeedback(text, kind = "", ms = 3500, linkInfo = null) {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  els.feedback.className = "composer-feedback" + (kind ? ` is-${kind}` : "");
  els.feedback.textContent = "";
  if (text) els.feedback.appendChild(document.createTextNode(text));
  if (linkInfo && isSafeGithubUrl(linkInfo.url)) {
    els.feedback.appendChild(document.createTextNode(" "));
    const a = document.createElement("a");
    a.href = linkInfo.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = linkInfo.label;
    els.feedback.appendChild(a);
  }
  if (ms > 0) {
    feedbackTimer = setTimeout(() => {
      els.feedback.className = "composer-feedback";
      els.feedback.textContent = "";
    }, ms);
  }
}

function updateSpeakerBar(role, name, summary) {
  els.speakerBar.className = `role-bar role-${safeRole(role)}`;
  els.speakerName.textContent = name;
  els.speakerSummary.textContent = summary;
}

function isSafeGithubUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.protocol === "https:" && parsed.hostname === "github.com";
  } catch {
    return false;
  }
}

function clearElement(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function renderDrawerCards() {
  clearElement(els.drawerBody);
  const filtered =
    roleFilter === "all"
      ? lastMessages
      : lastMessages.filter((m) => safeRole(m.senderRole) === roleFilter);

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "modal-note";
    empty.textContent = "目前沒有符合篩選條件的真實對話紀錄。";
    els.drawerBody.appendChild(empty);
    return;
  }

  for (let i = filtered.length - 1; i >= 0; i--) {
    const msg = filtered[i];
    const role = safeRole(msg.senderRole);
    const shortLine = compactDialogueLine(msg, 72) || "（無摘要）";

    const card = document.createElement("article");
    card.className = `drawer-card role-${role}`;

    const meta = document.createElement("div");
    meta.className = "drawer-meta";
    const sender = document.createElement("span");
    sender.textContent = msg.senderLabel || msg.senderRaw || "協作紀錄";
    const time = document.createElement("span");
    time.textContent = msg.isDraft ? "草稿・待 GitHub Commit" : (msg.timestampRaw || "");
    meta.append(sender, time);

    const summary = document.createElement("p");
    summary.className = "drawer-summary";
    summary.textContent = shortLine;
    summary.addEventListener("click", () => {
      updateSpeakerBar(role, sender.textContent, shortLine);
      office3d.setActiveSpeaker(role, shortLine.slice(0, 18), shortLine);
    });

    card.append(meta, summary);

    const links = document.createElement("div");
    links.className = "drawer-links";
    const fullTextLink = document.createElement("a");
    fullTextLink.href = "./text.html";
    fullTextLink.textContent = "去文字版睇全文";
    links.appendChild(fullTextLink);
    card.appendChild(links);

    els.drawerBody.appendChild(card);
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function lockSession(noticeText = "") {
  sessionEpoch += 1;
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  stopPolling();
  activePassphrase = "";
  loadingDiscussions = false;
  lastMessages = [];
  lastVersionKey = "";
  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem("agent_hub_vault_key");
  } catch {
    // ignore storage errors
  }
  clearElement(els.drawerBody);
  els.drawer.classList.remove("is-open");
  els.drawerStatus.textContent = "協作討論";
  els.discussionsBtn.textContent = "對話";
  updateSpeakerBar(DEFAULT_SPEAKER.role, DEFAULT_SPEAKER.name, DEFAULT_SPEAKER.summary);
  office3d.updateBoardStats(null);
  office3d.setActiveSpeaker("antigravity", "", "");
  if (noticeText) setFeedback(noticeText, "error", 5000);
}

const office3d = new Office3D(els.canvas, els.labelLayer, {
  onSelectRole: (role) => {
    office3d.setCamera(role === "user" ? "roundtable" : role);
    office3d.setActiveSpeaker(role, "目前檢視");
  },
});

async function loadVaultDiscussions(passphrase, { isPoll = false, manual = false } = {}) {
  if (loadingDiscussions && isPoll) return false;
  if (activeAbort) activeAbort.abort();
  const epoch = sessionEpoch;
  const controller = new AbortController();
  activeAbort = controller;
  loadingDiscussions = true;
  if (manual) els.drawerRefreshBtn.disabled = true;
  try {
    const { envelope, data } = await fetchAndDecryptVault(VAULT_URL, passphrase, fetch, controller.signal);
    if (epoch !== sessionEpoch) return false;
    activePassphrase = passphrase;
    try {
      localStorage.setItem(STORAGE_KEY, passphrase);
    } catch {
      // ignore storage errors
    }
    const versionKey = `${envelope.updatedAt || ""}:${envelope.count || 0}`;
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    const syncTime = envelope.updatedAt
      ? new Date(envelope.updatedAt).toLocaleTimeString("zh-Hant", { hour: "2-digit", minute: "2-digit", hour12: false })
      : "";
    els.drawerStatus.textContent = `已同步 ${msgs.length} 則${syncTime ? ` · ${syncTime}` : ""}`;
    els.discussionsBtn.textContent = "對話";
    if (!isPoll || versionKey !== lastVersionKey) {
      lastVersionKey = versionKey;
      lastMessages = msgs;
      renderDrawerCards();
      office3d.updateBoardStats(data);
      const latest = lastMessages[lastMessages.length - 1];
      if (latest) {
        const role = safeRole(latest.senderRole);
        const label = latest.senderLabel || latest.senderRaw || "協作紀錄";
        const shortLine = compactDialogueLine(latest, 68);
        updateSpeakerBar(role, label, shortLine);
        office3d.setActiveSpeaker(role, shortLine.slice(0, 18), shortLine);
      }
    }
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (activePassphrase && !document.hidden) {
          loadVaultDiscussions(activePassphrase, { isPoll: true }).catch(() => {});
        }
      }, POLL_INTERVAL_MS);
    }
    if (manual) setFeedback("已同步最新加密對話。", "ok", 2200);
    return true;
  } catch (err) {
    if (epoch !== sessionEpoch || err?.name === "AbortError") return false;
    if (!isPoll) throw err;
    return false;
  } finally {
    if (activeAbort === controller) activeAbort = null;
    if (epoch === sessionEpoch) {
      loadingDiscussions = false;
      els.drawerRefreshBtn.disabled = false;
    }
  }
}

function openPasscodeModal(message = "") {
  els.passcodeError.textContent = message;
  els.passcodeInput.value = "";
  els.passcodeModal.classList.remove("is-hidden");
  els.passcodeInput.focus();
}

function closePasscodeModal() {
  els.passcodeModal.classList.add("is-hidden");
  els.passcodeInput.value = "";
  els.passcodeError.textContent = "";
}

els.discussionsBtn.addEventListener("click", () => {
  if (activePassphrase) {
    els.drawer.classList.toggle("is-open");
    return;
  }
  openPasscodeModal();
});

els.subtitleMain.addEventListener("click", () => {
  if (activePassphrase) els.drawer.classList.toggle("is-open");
  else openPasscodeModal();
});

els.passcodeCancelBtn.addEventListener("click", closePasscodeModal);

els.passcodeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = els.passcodeInput.value.trim();
  if (!code) {
    els.passcodeError.textContent = "請輸入存取密碼。";
    return;
  }
  els.passcodeSubmitBtn.disabled = true;
  els.passcodeError.textContent = "正在本地解密（PBKDF2 600,000 次迭代）...";
  try {
    const ok = await loadVaultDiscussions(code, { isPoll: false, manual: false });
    if (ok) {
      closePasscodeModal();
      els.drawer.classList.add("is-open");
      setFeedback("已解鎖真實對話紀錄。", "ok", 2500);
    }
  } catch (err) {
    els.passcodeError.textContent = err?.message || "解密失敗。";
  } finally {
    els.passcodeSubmitBtn.disabled = false;
  }
});

els.drawerRefreshBtn.addEventListener("click", () => {
  if (!activePassphrase) return;
  loadVaultDiscussions(activePassphrase, { isPoll: false, manual: true }).catch((err) => {
    setFeedback(err?.message || "重新整理失敗。", "error", 4000);
  });
});

els.drawerLockBtn.addEventListener("click", () => {
  lockSession();
  setFeedback("已鎖定並清除密碼。", "ok", 2500);
});

els.drawerCloseBtn.addEventListener("click", () => els.drawer.classList.remove("is-open"));

els.composerForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = els.messageInput.value.trim();
  if (!text) {
    setFeedback("請先輸入或講出你要指揮的內容。", "error", 3000);
    return;
  }
  const target = els.targetSelect.value || "all";
  try {
    const { url } = buildGithubNewHandoffUrl(text, target);
    const shortLine = compactDialogueLine({ summary: text }, 68);
    updateSpeakerBar("user", "阿森", shortLine);
    office3d.setActiveSpeaker("user", "發號施令", shortLine);
    if (activePassphrase) {
      lastMessages.push({
        id: `draft-${Date.now()}`,
        senderRole: "user",
        senderLabel: "阿森（你）",
        summary: text,
        isDraft: true,
      });
      renderDrawerCards();
    }
    els.messageInput.value = "";
    window.open(url, "_blank", "noopener,noreferrer");
    setFeedback("已預填 GitHub 交接頁，按 Commit 即完成送出：", "ok", 0, {
      label: "點此開啟 GitHub 確認",
      url,
    });
  } catch (err) {
    setFeedback(err?.message || "無法建立指令連結。", "error", 5000);
  }
});

els.micBtn.addEventListener("click", () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setFeedback("目前瀏覽器不支援廣東話語音輸入，請直接打字。", "error", 3500);
    return;
  }
  if (isRecording && recognition) {
    recognition.stop();
    return;
  }
  recognition = new SR();
  recognition.lang = "zh-HK";
  recognition.interimResults = false;
  isRecording = true;
  els.micBtn.classList.add("is-recording");
  els.micBtn.textContent = "聆聽中…";
  recognition.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || "";
    if (transcript) {
      els.messageInput.value = (els.messageInput.value ? `${els.messageInput.value} ` : "") + transcript;
    }
  };
  recognition.onerror = () => setFeedback("語音辨識失敗，請再試一次。", "error", 3000);
  recognition.onend = () => {
    isRecording = false;
    els.micBtn.classList.remove("is-recording");
    els.micBtn.textContent = "語音";
  };
  recognition.start();
});

document.querySelectorAll("[data-role]").forEach((btn) => {
  btn.addEventListener("click", () => {
    roleFilter = btn.dataset.role || "all";
    document.querySelectorAll("[data-role]").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    renderDrawerCards();
  });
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

els.rulesBtn?.addEventListener("click", () => {
  const open = els.memoryPanel.classList.toggle("is-open");
  els.rulesBtn.setAttribute("aria-expanded", String(open));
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
    URL.revokeObjectURL(url);
    els.glbFileInput.value = "";
  }
});

// One-time device unlock: remember verified passphrase in localStorage until user clicks 鎖定.
try {
  const saved = localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem("agent_hub_vault_key") || "";
  if (saved) {
    loadVaultDiscussions(saved, { isPoll: false, manual: false }).catch(() => {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem("agent_hub_vault_key");
    });
  }
} catch {
  // ignore storage errors
}
