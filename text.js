import { fetchAndDecryptVault } from "./vault.js";
import { buildGithubNewHandoffUrl } from "./hub-core.js";

const VAULT_URL = "./data/hub.enc.json";
const STORAGE_KEY = "agent_hub_vault_key_v1";
const POLL_INTERVAL_MS = 30_000;

const state = {
  passphrase: "",
  sessionEpoch: 0,
  activeAbort: null,
  pollTimer: null,
  lastVersionKey: "",
  hub: null,
  roleFilter: "all",
  searchQuery: "",
  expanded: new Set(),
  isLoading: false,
};

const els = {
  syncStatus: document.getElementById("sync-status"),
  refreshBtn: document.getElementById("refresh-btn"),
  lockBtn: document.getElementById("lock-btn"),
  searchInput: document.getElementById("search-input"),
  msgCount: document.getElementById("msg-count"),
  chatFeed: document.getElementById("chat-feed"),
  feedback: document.getElementById("composer-feedback"),
  composerForm: document.getElementById("composer-form"),
  targetSelect: document.getElementById("target-select"),
  micBtn: document.getElementById("mic-btn"),
  messageInput: document.getElementById("message-input"),
  sendBtn: document.getElementById("send-btn"),
  divisionList: document.getElementById("division-list"),
  memoryCount: document.getElementById("memory-count"),
  memoryList: document.getElementById("memory-list"),
  readmeBody: document.getElementById("readme-body"),
  passcodeModal: document.getElementById("passcode-modal"),
  passcodeForm: document.getElementById("passcode-form"),
  passcodeInput: document.getElementById("passcode-input"),
  passcodeError: document.getElementById("passcode-error"),
  passcodeCancelBtn: document.getElementById("passcode-cancel-btn"),
  passcodeSubmitBtn: document.getElementById("passcode-submit-btn"),
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearElement(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function safeGithubUrl(raw) {
  try {
    const parsed = new URL(String(raw || ""));
    return parsed.protocol === "https:" && parsed.hostname === "github.com" ? parsed.href : null;
  } catch {
    return null;
  }
}

function makeExternalLink(label, url, { githubOnly = false } = {}) {
  const safe = githubOnly ? safeGithubUrl(url) : (() => {
    try {
      const parsed = new URL(String(url || ""));
      return parsed.protocol === "https:" ? parsed.href : null;
    } catch {
      return null;
    }
  })();
  if (!safe) return document.createTextNode(String(label || ""));
  const a = document.createElement("a");
  a.href = safe;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = String(label || safe);
  return a;
}

// Pure DOM Markdown renderer (zero unsafe HTML string injection).
function appendInline(parent, text) {
  const tokenRe = /`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|\*\*([^*]+)\*\*|(https:\/\/[^\s<)）】，。、；：！？]+)/g;
  const src = String(text || "");
  let last = 0;
  let match;
  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > last) {
      parent.appendChild(document.createTextNode(src.slice(last, match.index)));
    }
    if (match[1] !== undefined) {
      parent.appendChild(el("code", "", match[1]));
    } else if (match[2] !== undefined && match[3] !== undefined) {
      parent.appendChild(makeExternalLink(match[2], match[3]));
    } else if (match[4] !== undefined) {
      parent.appendChild(el("strong", "", match[4]));
    } else if (match[5] !== undefined) {
      const cleaned = match[5].replace(/[.,;!?'"`]+$/, "");
      const tail = match[5].slice(cleaned.length);
      parent.appendChild(makeExternalLink(cleaned, cleaned));
      if (tail) parent.appendChild(document.createTextNode(tail));
    }
    last = tokenRe.lastIndex;
  }
  if (last < src.length) {
    parent.appendChild(document.createTextNode(src.slice(last)));
  }
}

function renderSafeMarkdown(md) {
  const container = el("div", "md-content");
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  let activeList = null;
  let inCode = false;
  let codeLines = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      activeList = null;
      if (inCode) {
        const pre = document.createElement("pre");
        pre.appendChild(el("code", "", codeLines.join("\n")));
        container.appendChild(pre);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!trimmed || trimmed === "---") {
      activeList = null;
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      activeList = null;
      const h = document.createElement("h3");
      appendInline(h, hMatch[2]);
      container.appendChild(h);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (!activeList || activeList.tagName !== "UL") {
        activeList = document.createElement("ul");
        container.appendChild(activeList);
      }
      const li = document.createElement("li");
      appendInline(li, ulMatch[1]);
      activeList.appendChild(li);
      continue;
    }
    const olMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (olMatch) {
      const startNum = Number(olMatch[1]);
      if (!activeList || activeList.tagName !== "OL") {
        activeList = document.createElement("ol");
        if (startNum > 1) activeList.start = startNum;
        container.appendChild(activeList);
      }
      const li = document.createElement("li");
      appendInline(li, olMatch[2]);
      activeList.appendChild(li);
      continue;
    }
    activeList = null;
    const p = document.createElement("p");
    appendInline(p, trimmed);
    container.appendChild(p);
  }
  if (inCode && codeLines.length) {
    const pre = document.createElement("pre");
    pre.appendChild(el("code", "", codeLines.join("\n")));
    container.appendChild(pre);
  }
  return container;
}

function speakCantonese(text, role) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "zh-HK";
  const voices = window.speechSynthesis.getVoices();
  const hkVoice =
    voices.find((v) => /zh[-_]HK/i.test(v.lang)) ||
    voices.find((v) => /yue|cantonese/i.test(v.name));
  if (hkVoice) utter.voice = hkVoice;
  const tuning = {
    muse: { pitch: 1.12, rate: 1.05 },
    grok: { pitch: 0.94, rate: 1.04 },
    antigravity: { pitch: 1.0, rate: 1.03 },
    user: { pitch: 0.98, rate: 1.0 },
  };
  const cfg = tuning[role] || { pitch: 1.0, rate: 1.02 };
  utter.pitch = cfg.pitch;
  utter.rate = cfg.rate;
  window.speechSynthesis.speak(utter);
}

function formatTime(msg) {
  if (msg?.timestampRaw) return msg.timestampRaw;
  if (msg?.commitDate) {
    const dt = new Date(msg.commitDate);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleString("zh-Hant", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    }
  }
  return msg?.filename || "";
}

function renderLockedState() {
  clearElement(els.chatFeed);
  const card = el("div", "unlock-card");
  card.appendChild(el("h2", "", "輸入密碼查看真實對話紀錄"));
  const p = el("p", "", "所有對話均自私有 repo shoutmon-pet/agent-hub 同步並以 AES-256-GCM + PBKDF2 加密儲存，公開網頁不含任何明文內容或捏造對話。");
  const btn = el("button", "primary-btn", "輸入密碼解鎖");
  btn.type = "button";
  btn.addEventListener("click", () => openPasscodeModal());
  card.append(p, btn);
  els.chatFeed.appendChild(card);
  clearElement(els.divisionList);
  clearElement(els.memoryList);
  clearElement(els.readmeBody);
  els.memoryCount.textContent = "0";
  els.msgCount.textContent = "0 則";
}

function renderFeed(scrollToBottom = false) {
  if (!state.hub) {
    renderLockedState();
    return;
  }
  const all = Array.isArray(state.hub.messages) ? state.hub.messages : [];
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = all.filter((m) => {
    if (state.roleFilter !== "all" && m.senderRole !== state.roleFilter) return false;
    if (!q) return true;
    const hay = `${m.title || ""} ${m.summary || ""} ${m.senderLabel || ""} ${m.filename || ""} ${m.bodyMd || ""}`.toLowerCase();
    return hay.includes(q);
  });

  els.msgCount.textContent = `${filtered.length}/${all.length} 則`;
  clearElement(els.chatFeed);

  if (!filtered.length) {
    els.chatFeed.appendChild(
      el("p", "empty-state", all.length ? "找不到符合篩選條件的交接訊息。" : "目前尚無交接紀錄。")
    );
    return;
  }

  for (const msg of filtered) {
    const role = ["muse", "grok", "antigravity", "user"].includes(msg.senderRole)
      ? msg.senderRole
      : "unknown";
    const isOpen = state.expanded.has(msg.id);

    const card = el("article", `msg-card role-${role}`);
    const head = el("div", "msg-head");
    head.append(
      el("span", "msg-sender", msg.senderLabel || msg.senderRaw || "協作紀錄"),
      el("span", "msg-time", formatTime(msg))
    );

    const title = el("h2", "msg-title", msg.title || msg.filename || "無標題");
    const summary = el("p", "msg-summary", msg.summary || "（無摘要）");

    const actions = el("div", "msg-actions");
    const btnGroup = el("div", "msg-btn-group");

    const expandBtn = el("button", "ghost-btn", isOpen ? "收合全文" : "展開全文");
    expandBtn.type = "button";
    expandBtn.addEventListener("click", () => {
      if (state.expanded.has(msg.id)) state.expanded.delete(msg.id);
      else state.expanded.add(msg.id);
      renderFeed(false);
    });

    const speakBtn = el("button", "ghost-btn", "廣東話朗讀");
    speakBtn.type = "button";
    speakBtn.addEventListener("click", () => {
      speakCantonese(`${msg.senderLabel || ""}：${msg.title || ""}。${msg.summary || ""}`, role);
    });

    btnGroup.append(expandBtn, speakBtn);
    const links = el("div", "msg-links");
    if (msg.fileUrl) links.appendChild(makeExternalLink("GitHub 原文", msg.fileUrl, { githubOnly: true }));
    actions.append(btnGroup, links);

    card.append(head, title, summary, actions);
    if (isOpen && msg.bodyMd) {
      card.appendChild(renderSafeMarkdown(msg.bodyMd));
    }
    els.chatFeed.appendChild(card);
  }

  if (scrollToBottom) {
    els.chatFeed.scrollTop = els.chatFeed.scrollHeight;
  }
}

function renderSidebar() {
  clearElement(els.divisionList);
  const division = state.hub?.division || {};
  for (const role of ["muse", "grok", "antigravity"]) {
    const info = division[role];
    if (!info) continue;
    const item = el("div", `division-item role-${role}`);
    const head = el("div", "division-head");
    head.append(el("strong", "", info.name || role), el("span", "division-status", info.status || ""));
    item.append(
      head,
      el("p", "division-desc", info.focus || ""),
      el("p", "division-meta", `紀錄 ${info.messageCount ?? 0} 則 · 最新 ${info.latestActivity || "尚無"}`)
    );
    els.divisionList.appendChild(item);
  }

  const memories = Array.isArray(state.hub?.memories) ? state.hub.memories : [];
  els.memoryCount.textContent = String(memories.length);
  clearElement(els.memoryList);
  for (const mem of memories) {
    const item = el("div", "reference-item");
    item.appendChild(el("h3", "", mem.title || mem.filename || "記憶"));
    item.appendChild(renderSafeMarkdown(mem.bodyMd || ""));
    els.memoryList.appendChild(item);
  }

  clearElement(els.readmeBody);
  if (state.hub?.readme) {
    els.readmeBody.appendChild(renderSafeMarkdown(state.hub.readme));
  }
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function lockVault() {
  state.sessionEpoch += 1;
  if (state.activeAbort) {
    state.activeAbort.abort();
    state.activeAbort = null;
  }
  stopPolling();
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore speech cancel errors
  }
  state.isLoading = false;
  state.passphrase = "";
  state.hub = null;
  state.lastVersionKey = "";
  state.expanded.clear();
  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem("agent_hub_vault_key");
  } catch {
    // ignore storage errors
  }
  els.syncStatus.textContent = "已鎖定";
  els.refreshBtn.disabled = true;
  els.lockBtn.textContent = "解鎖";
  renderLockedState();
}

function openPasscodeModal(errText = "") {
  els.passcodeError.textContent = errText;
  els.passcodeInput.value = "";
  els.passcodeModal.classList.remove("is-hidden");
  els.passcodeInput.focus();
}

function closePasscodeModal() {
  els.passcodeModal.classList.add("is-hidden");
  els.passcodeInput.value = "";
  els.passcodeError.textContent = "";
}

async function loadVault(passphrase, { isPoll = false, scrollToBottom = false } = {}) {
  if (state.isLoading && isPoll) return false;
  if (state.activeAbort) state.activeAbort.abort();
  const epoch = state.sessionEpoch;
  const controller = new AbortController();
  state.activeAbort = controller;
  state.isLoading = true;
  if (!isPoll) els.refreshBtn.disabled = true;
  try {
    const { envelope, data } = await fetchAndDecryptVault(VAULT_URL, passphrase, fetch, controller.signal);
    if (epoch !== state.sessionEpoch) return false;
    const versionKey = `${envelope.updatedAt || ""}:${envelope.count || 0}`;
    state.passphrase = passphrase;
    try {
      localStorage.setItem(STORAGE_KEY, passphrase);
    } catch {
      // ignore storage errors
    }
    els.lockBtn.textContent = "鎖定";
    els.refreshBtn.disabled = false;
    const syncTime = envelope.updatedAt
      ? new Date(envelope.updatedAt).toLocaleTimeString("zh-Hant", { hour: "2-digit", minute: "2-digit", hour12: false })
      : "";
    els.syncStatus.textContent = `已同步 ${data.messages?.length ?? 0} 則${syncTime ? ` · ${syncTime}` : ""}`;
    if (!isPoll || versionKey !== state.lastVersionKey) {
      state.lastVersionKey = versionKey;
      state.hub = data;
      renderFeed(scrollToBottom);
      renderSidebar();
    }
    if (!state.pollTimer) {
      state.pollTimer = setInterval(() => {
        if (state.passphrase && !document.hidden) loadVault(state.passphrase, { isPoll: true });
      }, POLL_INTERVAL_MS);
    }
    return true;
  } catch (err) {
    if (epoch !== state.sessionEpoch || err?.name === "AbortError") return false;
    if (!isPoll) throw err;
    els.syncStatus.textContent = "同步重試中";
    return false;
  } finally {
    if (state.activeAbort === controller) state.activeAbort = null;
    if (epoch === state.sessionEpoch) {
      state.isLoading = false;
      els.refreshBtn.disabled = !state.passphrase;
    }
  }
}

els.lockBtn.addEventListener("click", () => {
  if (state.passphrase) lockVault();
  else openPasscodeModal();
});

els.refreshBtn.addEventListener("click", () => {
  if (!state.passphrase) return;
  loadVault(state.passphrase, { isPoll: false, scrollToBottom: false }).catch((err) => {
    els.syncStatus.textContent = err?.message || "載入失敗";
  });
});

document.getElementById("inline-unlock-btn")?.addEventListener("click", () => openPasscodeModal());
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
    await loadVault(code, { isPoll: false, scrollToBottom: true });
    closePasscodeModal();
  } catch (err) {
    els.passcodeError.textContent = err?.message || "解密失敗，請重試。";
  } finally {
    els.passcodeSubmitBtn.disabled = false;
  }
});

document.querySelectorAll("[data-role]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.roleFilter = btn.dataset.role || "all";
    document.querySelectorAll("[data-role]").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    renderFeed(false);
  });
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  renderFeed(false);
});

let feedbackTimer = null;
function setFeedback(text, kind = "", ms = 0, linkInfo = null) {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  els.feedback.className = "composer-feedback" + (kind ? ` is-${kind}` : "");
  els.feedback.textContent = "";
  if (text) els.feedback.appendChild(document.createTextNode(text));
  if (linkInfo && linkInfo.url) {
    els.feedback.appendChild(document.createTextNode(" "));
    els.feedback.appendChild(makeExternalLink(linkInfo.label, linkInfo.url, { githubOnly: true }));
  }
  if (ms > 0) {
    feedbackTimer = setTimeout(() => {
      els.feedback.className = "composer-feedback";
      els.feedback.textContent = "";
    }, ms);
  }
}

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
    if (state.hub?.messages) {
      state.hub.messages.push({
        id: `draft-${Date.now()}`,
        senderRole: "user",
        senderLabel: "阿森（你）",
        timestampRaw: "草稿・待 GitHub Commit",
        title: "阿森發送的新指令",
        summary: text,
        bodyMd: text,
      });
      renderFeed(true);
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

let recognition = null;
let isRecording = false;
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
    els.micBtn.textContent = "廣東話語音";
  };
  recognition.start();
});

// One-time device unlock: remember verified passphrase in localStorage until user clicks 鎖定.
try {
  const saved = localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem("agent_hub_vault_key") || "";
  if (saved) {
    loadVault(saved, { isPoll: false, scrollToBottom: true }).catch(() => {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem("agent_hub_vault_key");
      renderLockedState();
    });
  }
} catch {
  // ignore storage errors
}
