import { Office3D } from "./office3d.js";
import { publishUserHandoff, smartSyncHub } from "./hub-core.js";

const STORAGE_TOKEN = "agent_hub_gh_token";
const STORAGE_REPO = "agent_hub_gh_repo";

const state = {
  repoSlug: localStorage.getItem(STORAGE_REPO) || "shoutmon-pet/agent-hub",
  token: localStorage.getItem(STORAGE_TOKEN) || "",
  cache: {},
  hub: null,
  currentIndex: 0,
  roleFilter: "all",
  drawerTab: "timeline",
  drawerOpen: false,
  expanded: new Set(),
  replaying: false,
  countdown: 30,
  autoSync: true,
  isSyncing: false,
};

const els = {
  canvas: document.getElementById("office-canvas"),
  labelLayer: document.getElementById("label-layer"),
  autosyncCheckbox: document.getElementById("autosync-checkbox"),
  syncStatus: document.getElementById("sync-status"),
  syncBtn: document.getElementById("sync-btn"),
  customGlbBtn: document.getElementById("custom-glb-btn"),
  authBtn: document.getElementById("auth-btn"),
  drawerToggleBtn: document.getElementById("drawer-toggle-btn"),
  drawer: document.getElementById("detail-drawer"),
  drawerCloseBtn: document.getElementById("drawer-close-btn"),
  drawerFilterBar: document.getElementById("drawer-filter-bar"),
  drawerBody: document.getElementById("drawer-body"),
  speakerBar: document.getElementById("speaker-bar"),
  speakerName: document.getElementById("speaker-name"),
  speakerSummary: document.getElementById("speaker-summary"),
  stepCounter: document.getElementById("step-counter"),
  prevBtn: document.getElementById("prev-btn"),
  nextBtn: document.getElementById("next-btn"),
  replayBtn: document.getElementById("replay-btn"),
  openDetailBtn: document.getElementById("open-detail-btn"),
  composerOpenBtn: document.getElementById("composer-open-btn"),
  composerCloseBtn: document.getElementById("composer-close-btn"),
  composerForm: document.getElementById("composer-form"),
  targetSelect: document.getElementById("target-select"),
  micBtn: document.getElementById("mic-btn"),
  messageInput: document.getElementById("message-input"),
  sendBtn: document.getElementById("send-btn"),
  feedback: document.getElementById("composer-feedback"),
  authModal: document.getElementById("auth-modal"),
  authForm: document.getElementById("auth-form"),
  repoInput: document.getElementById("repo-input"),
  tokenInput: document.getElementById("token-input"),
  authError: document.getElementById("auth-error"),
  authLogoutBtn: document.getElementById("auth-logout-btn"),
  authPreviewBtn: document.getElementById("auth-preview-btn"),
  authSaveBtn: document.getElementById("auth-save-btn"),
  glbModal: document.getElementById("glb-modal"),
  glbRoleSelect: document.getElementById("glb-role-select"),
  glbFileInput: document.getElementById("glb-file-input"),
  glbCloseBtn: document.getElementById("glb-close-btn"),
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(raw) {
  const codeTokens = [];
  const withPlaceholders = String(raw || "").replace(/`([^`]+)`/g, (_, inner) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(inner)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  let out = escapeHtml(withPlaceholders);
  out = out.replace(
    /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(
    /(^|[\s(（])(https:\/\/[^\s<)）】，。、；：！？]+)/g,
    '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>'
  );
  return out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || "");
}

function renderMarkdown(md) {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let inList = null;
  let inCode = false;
  let codeBuf = [];
  const closeList = () => {
    if (inList) {
      html.push(inList === "ol" ? "</ol>" : "</ul>");
      inList = null;
    }
  };
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      closeList();
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed === "---") {
      closeList();
      continue;
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      closeList();
      html.push(`<h${Math.min(h[1].length, 3)}>${renderInline(h[2])}</h${Math.min(h[1].length, 3)}>`);
      continue;
    }
    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      if (inList !== "ul") {
        closeList();
        html.push("<ul>");
        inList = "ul";
      }
      html.push(`<li>${renderInline(ul[1])}</li>`);
      continue;
    }
    const ol = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (ol) {
      const start = Number(ol[1]);
      if (inList !== "ol") {
        closeList();
        html.push(start > 1 ? `<ol start="${start}">` : "<ol>");
        inList = "ol";
      }
      html.push(`<li>${renderInline(ol[2])}</li>`);
      continue;
    }
    closeList();
    html.push(`<p>${renderInline(trimmed)}</p>`);
  }
  if (inCode) html.push(`<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`);
  closeList();
  return `<div class="md-content">${html.join("")}</div>`;
}

let feedbackTimer = null;
function setFeedback(html, kind = "", autoClearMs = 0) {
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  els.feedback.className = "composer-feedback" + (kind ? ` is-${kind}` : "");
  els.feedback.innerHTML = html;
  if (autoClearMs > 0) {
    feedbackTimer = setTimeout(() => {
      els.feedback.className = "composer-feedback";
      els.feedback.innerHTML = "";
    }, autoClearMs);
  }
}

const office3d = new Office3D(els.canvas, els.labelLayer, {
  onSelectRole: (role) => {
    state.roleFilter = role;
    state.drawerTab = "timeline";
    setDrawerOpen(true);
    syncFilterButtons();
    syncTabButtons();
    renderDrawer();
  },
});

function setDrawerOpen(open) {
  state.drawerOpen = Boolean(open);
  els.drawer.classList.toggle("is-open", state.drawerOpen);
  els.drawer.setAttribute("aria-hidden", String(!state.drawerOpen));
}

function setComposerOpen(open) {
  els.composerForm.classList.toggle("is-hidden", !open);
  if (open) els.messageInput.focus();
}

function syncFilterButtons() {
  document.querySelectorAll("[data-role]").forEach((b) => {
    const active = b.dataset.role === state.roleFilter;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });
}

function syncTabButtons() {
  document.querySelectorAll("[data-tab]").forEach((b) => {
    const active = b.dataset.tab === state.drawerTab;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });
  els.drawerFilterBar.style.display = state.drawerTab === "timeline" ? "" : "none";
}

function formatTime(msg) {
  if (msg.timestampRaw) return msg.timestampRaw.replace(/（[^）]*UTC[^）]*）/g, "").trim();
  if (msg.commitDate) {
    const dt = new Date(msg.commitDate);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleString("zh-Hant", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    }
  }
  return msg.filename;
}

function renderSpeaker() {
  const msgs = state.hub?.messages || [];
  if (!msgs.length) {
    els.speakerName.textContent = state.token ? "尚無紀錄" : "3D 預覽模式";
    els.speakerSummary.textContent = state.token
      ? "按右邊「發言」發起第一則圓桌對話"
      : "點右上「連線設定」輸入 GitHub Token 即可直連 shoutmon-pet/agent-hub";
    els.stepCounter.textContent = "0/0";
    els.prevBtn.disabled = true;
    els.nextBtn.disabled = true;
    return;
  }
  state.currentIndex = Math.max(0, Math.min(state.currentIndex, msgs.length - 1));
  const msg = msgs[state.currentIndex];
  const role = msg.senderRole || "unknown";
  els.speakerBar.className = `role-bar role-${role}`;
  els.speakerName.textContent = msg.senderLabel;
  els.speakerSummary.textContent = `${msg.summary || msg.title}（${formatTime(msg)}）`;
  els.stepCounter.textContent = `${state.currentIndex + 1}/${msgs.length}`;
  els.prevBtn.disabled = state.currentIndex <= 0;
  els.nextBtn.disabled = state.currentIndex >= msgs.length - 1;
  office3d.setActiveSpeaker(role, "正在發言");
}

function renderDrawer() {
  if (!state.hub) {
    els.drawerBody.innerHTML = '<p class="drawer-summary">尚未連線至私密交接簿，請先點右上「連線設定」輸入 Token。</p>';
    return;
  }
  if (state.drawerTab === "timeline") {
    const all = state.hub.messages || [];
    const filtered = state.roleFilter === "all" ? all : all.filter((m) => m.senderRole === state.roleFilter);
    els.drawerBody.innerHTML = filtered.length
      ? [...filtered]
          .reverse()
          .map((m) => {
            const open = state.expanded.has(m.id);
            return `
              <article class="drawer-card role-${escapeHtml(m.senderRole)}">
                <div class="drawer-meta">
                  <strong>${escapeHtml(m.senderLabel)}</strong>
                  <span>${escapeHtml(formatTime(m))}</span>
                </div>
                <h3>${escapeHtml(m.title)}</h3>
                <p class="drawer-summary">${escapeHtml(m.summary)}</p>
                <div class="drawer-links">
                  <button type="button" class="ghost-btn" data-toggle-id="${escapeHtml(m.id)}">${open ? "收合全文" : "展開全文"}</button>
                  <div>
                    ${m.commitUrl ? `<a href="${escapeHtml(m.commitUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.commitShort)}</a> · ` : ""}
                    <a href="${escapeHtml(m.fileUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.filename)}</a>
                  </div>
                </div>
                ${open ? renderMarkdown(m.bodyMd) : ""}
              </article>
            `;
          })
          .join("")
      : '<p class="drawer-summary">目前沒有符合篩選的交接紀錄。</p>';
    return;
  }
  if (state.drawerTab === "division") {
    const div = state.hub.division || {};
    els.drawerBody.innerHTML = ["muse", "grok", "antigravity"]
      .map((k) => {
        const d = div[k];
        if (!d) return "";
        return `
          <article class="drawer-card role-${k}">
            <div class="drawer-meta"><strong>${escapeHtml(d.name)}</strong><span>${escapeHtml(d.status)}</span></div>
            <p class="drawer-summary" style="margin-top:8px;">${escapeHtml(d.focus)}</p>
            <div class="drawer-meta"><span>${escapeHtml(d.account)}</span><span>交接 ${d.messageCount} 則</span></div>
          </article>
        `;
      })
      .join("");
    return;
  }
  if (state.drawerTab === "memory") {
    els.drawerBody.innerHTML = (state.hub.memories || [])
      .map((m) => `<article class="drawer-card"><h3>${escapeHtml(m.title)}</h3>${renderMarkdown(m.bodyMd)}</article>`)
      .join("") || '<p class="drawer-summary">尚無共用決策。</p>';
    return;
  }
  els.drawerBody.innerHTML = `<article class="drawer-card"><h3>交接規則</h3>${renderMarkdown(state.hub.readme || "尚無 README")}</article>`;
}

async function doSync(smart = false) {
  if (!state.token || state.isSyncing) return;
  state.isSyncing = true;
  els.syncBtn.disabled = true;
  if (!smart) els.syncBtn.textContent = "同步中...";
  try {
    const res = await smartSyncHub({
      repoSlug: state.repoSlug,
      token: state.token,
      cache: state.cache,
      smart,
    });
    const prevCount = state.hub?.messages?.length || 0;
    state.cache = res.cache;
    state.hub = res.hub;
    const newCount = state.hub.messages.length;
    if (res.changed && (prevCount === 0 || newCount > prevCount)) {
      state.currentIndex = Math.max(0, newCount - 1);
    }
    renderSpeaker();
    renderDrawer();
    if (res.changed || !smart) {
      setFeedback(`已直連 GitHub 同步（${newCount} 則紀錄）。`, "ok", 3500);
    }
  } catch (err) {
    if (!smart) setFeedback(`同步失敗：${escapeHtml(err.message)}`, "error", 6000);
  } finally {
    state.isSyncing = false;
    els.syncBtn.disabled = false;
    els.syncBtn.textContent = "同步";
    state.countdown = 30;
  }
}

function openAuthModal() {
  els.repoInput.value = state.repoSlug;
  els.tokenInput.value = state.token;
  els.authError.textContent = "";
  els.authModal.classList.remove("is-hidden");
}

els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const repo = els.repoInput.value.trim();
  const token = els.tokenInput.value.trim();
  if (!repo || !token) {
    els.authError.textContent = "請填寫目標 Repo 與 GitHub Token。";
    return;
  }
  els.authSaveBtn.disabled = true;
  els.authError.textContent = "驗證連線中...";
  try {
    const res = await smartSyncHub({ repoSlug: repo, token, cache: {}, smart: false });
    state.repoSlug = repo;
    state.token = token;
    state.cache = res.cache;
    state.hub = res.hub;
    state.currentIndex = Math.max(0, res.hub.messages.length - 1);
    localStorage.setItem(STORAGE_REPO, repo);
    localStorage.setItem(STORAGE_TOKEN, token);
    els.authModal.classList.add("is-hidden");
    renderSpeaker();
    renderDrawer();
    setFeedback(`已連線 ${escapeHtml(repo)}（${res.hub.messages.length} 則紀錄）。`, "ok", 4000);
  } catch (err) {
    els.authError.textContent = `連線失敗：${err.message}`;
  } finally {
    els.authSaveBtn.disabled = false;
  }
});

els.authPreviewBtn.addEventListener("click", () => {
  els.authModal.classList.add("is-hidden");
});

els.authLogoutBtn.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_TOKEN);
  state.token = "";
  state.hub = null;
  state.cache = {};
  els.tokenInput.value = "";
  els.authModal.classList.add("is-hidden");
  renderSpeaker();
  renderDrawer();
  setFeedback("已清除本機瀏覽器的 Token。", "ok", 3000);
});

els.authBtn.addEventListener("click", openAuthModal);
els.syncBtn.addEventListener("click", () => (state.token ? doSync(false) : openAuthModal()));
els.autosyncCheckbox.addEventListener("change", () => {
  state.autoSync = els.autosyncCheckbox.checked;
  els.syncStatus.textContent = state.autoSync ? `${state.countdown}s 同步` : "已暫停";
});

// Custom GLB preview loader
els.customGlbBtn.addEventListener("click", () => els.glbModal.classList.remove("is-hidden"));
els.glbCloseBtn.addEventListener("click", () => els.glbModal.classList.add("is-hidden"));
els.glbFileInput.addEventListener("change", async () => {
  const file = els.glbFileInput.files?.[0];
  if (!file) return;
  const role = els.glbRoleSelect.value;
  const url = URL.createObjectURL(file);
  try {
    await office3d.loadCustomGlbFromUrl(role, url);
    setFeedback(`已將 ${escapeHtml(file.name)} 套用到 ${escapeHtml(role)} 角色！`, "ok", 4000);
    els.glbModal.classList.add("is-hidden");
  } catch (err) {
    setFeedback(`載入 3D 模型失敗：${escapeHtml(err.message)}`, "error", 5000);
  } finally {
    els.glbFileInput.value = "";
  }
});

// Composer & voice
els.composerOpenBtn.addEventListener("click", () => {
  if (!state.token) {
    openAuthModal();
    return;
  }
  setComposerOpen(els.composerForm.classList.contains("is-hidden"));
});
els.composerCloseBtn.addEventListener("click", () => setComposerOpen(false));

els.composerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (els.sendBtn.disabled) return;
  if (!state.token) {
    openAuthModal();
    return;
  }
  const msg = els.messageInput.value.trim();
  if (!msg) {
    setFeedback("請先輸入發言內容。", "error", 3000);
    return;
  }
  els.sendBtn.disabled = true;
  els.sendBtn.textContent = "推送中...";
  try {
    const out = await publishUserHandoff({
      repoSlug: state.repoSlug,
      token: state.token,
      message: msg,
      target: els.targetSelect.value,
    });
    els.messageInput.value = "";
    setComposerOpen(false);
    await doSync(false);
    setFeedback(
      `已推送至 ${escapeHtml(out.relPath)}（<a href="${escapeHtml(out.commitUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(out.commitSha.slice(0, 7))}</a>）。`,
      "ok",
      5000
    );
  } catch (err) {
    setFeedback(`送出失敗：${escapeHtml(err.message)}`, "error", 6000);
  } finally {
    els.sendBtn.disabled = false;
    els.sendBtn.textContent = "推送";
  }
});

let recognizer = null;
els.micBtn.addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    setFeedback("目前瀏覽器不支援廣東話語音輸入，請直接打字。", "error", 4000);
    return;
  }
  if (recognizer) {
    recognizer.stop();
    recognizer = null;
    els.micBtn.classList.remove("is-recording");
    els.micBtn.textContent = "廣東話語音";
    return;
  }
  recognizer = new SpeechRec();
  recognizer.lang = "zh-HK";
  recognizer.interimResults = true;
  els.micBtn.classList.add("is-recording");
  els.micBtn.textContent = "聆聽中...";
  recognizer.onresult = (e) => {
    els.messageInput.value = Array.from(e.results)
      .map((r) => r[0].transcript)
      .join("");
  };
  recognizer.onend = () => {
    recognizer = null;
    els.micBtn.classList.remove("is-recording");
    els.micBtn.textContent = "廣東話語音";
  };
  recognizer.start();
});

// Cantonese meeting replay
function stopReplay() {
  state.replaying = false;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  els.replayBtn.textContent = "廣東話重播";
}

els.replayBtn.addEventListener("click", () => {
  const msgs = state.hub?.messages || [];
  if (!msgs.length) {
    openAuthModal();
    return;
  }
  if (state.replaying) {
    stopReplay();
    return;
  }
  state.replaying = true;
  els.replayBtn.textContent = "停止";
  office3d.setCamera("roundtable");
  state.currentIndex = Math.max(0, msgs.length - 5);
  const next = () => {
    if (!state.replaying) return;
    const m = msgs[state.currentIndex];
    if (!m) return stopReplay();
    renderSpeaker();
    if (!("speechSynthesis" in window)) {
      setTimeout(() => {
        if (state.currentIndex < msgs.length - 1) {
          state.currentIndex += 1;
          next();
        } else stopReplay();
      }, 2400);
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`${m.senderLabel}：${m.summary || m.title}`);
    u.lang = "zh-HK";
    u.onend = u.onerror = () => {
      if (!state.replaying) return;
      if (state.currentIndex < msgs.length - 1) {
        state.currentIndex += 1;
        setTimeout(next, 450);
      } else stopReplay();
    };
    window.speechSynthesis.speak(u);
  };
  next();
});

// Navigation & Drawer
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

els.drawerToggleBtn.addEventListener("click", () => setDrawerOpen(!state.drawerOpen));
els.drawerCloseBtn.addEventListener("click", () => setDrawerOpen(false));
els.prevBtn.addEventListener("click", () => {
  stopReplay();
  state.currentIndex = Math.max(0, state.currentIndex - 1);
  renderSpeaker();
});
els.nextBtn.addEventListener("click", () => {
  stopReplay();
  state.currentIndex = Math.min((state.hub?.messages?.length || 1) - 1, state.currentIndex + 1);
  renderSpeaker();
});
els.openDetailBtn.addEventListener("click", () => {
  const m = state.hub?.messages?.[state.currentIndex];
  if (m) {
    state.expanded.add(m.id);
    state.roleFilter = "all";
    state.drawerTab = "timeline";
    syncFilterButtons();
    syncTabButtons();
    renderDrawer();
    setDrawerOpen(true);
  } else {
    openAuthModal();
  }
});
els.drawerBody.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-toggle-id]");
  if (!btn) return;
  const id = btn.dataset.toggleId;
  if (state.expanded.has(id)) state.expanded.delete(id);
  else state.expanded.add(id);
  renderDrawer();
});
document.querySelectorAll("[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.drawerTab = btn.dataset.tab;
    syncTabButtons();
    renderDrawer();
  });
});
document.querySelectorAll("[data-role]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.roleFilter = btn.dataset.role;
    syncFilterButtons();
    renderDrawer();
  });
});

setInterval(() => {
  if (!state.autoSync || !state.token || state.isSyncing) return;
  state.countdown -= 1;
  if (state.countdown <= 0) {
    els.syncStatus.textContent = "檢查中...";
    doSync(true);
  } else {
    els.syncStatus.textContent = `${state.countdown}s 同步`;
  }
}, 1000);

renderSpeaker();
if (state.token) {
  doSync(false);
} else {
  openAuthModal();
}
