const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export const TARGET_LABELS = {
  all: "Muse（咆哮獸）、SuperGrok、Antigravity",
  muse: "Muse（咆哮獸 `shoutmon-pet`）",
  grok: "Grok（SuperGrok project「connect AI」）",
  antigravity: "Antigravity（`jasonchan2191-creator`）",
};

export const ROLE_LABELS = {
  muse: "Muse（咆哮獸）",
  grok: "SuperGrok",
  antigravity: "Antigravity",
  user: "阿森",
  unknown: "協作紀錄",
};

const META_RE =
  /^\s*[-*]\s*(?:\*\*)?(由|俾|時間|狀態|一句摘要|背景|說明|用途|回覆對象|安全|安全檢查)(?:\*\*)?\s*[：:]\s*(.+?)\s*$/;

export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function base64ToUtf8(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function stripInlineMd(text) {
  return String(text || "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .trim();
}

export function classifySender(senderRaw, filename = "") {
  const text = String(senderRaw || "").toLowerCase();
  if (/(muse|咆哮獸|shoutmon)/.test(text)) return "muse";
  if (/(grok|the boss|supergrok)/.test(text)) return "grok";
  if (text.includes("antigravity")) return "antigravity";
  if (/(阿森|jason|用戶|user)/.test(text)) return "user";

  const fn = String(filename || "").toLowerCase();
  if (/(muse|hub-setup|division-consultation)/.test(fn)) return "muse";
  if (/(grok|session-summary)/.test(fn)) return "grok";
  if (fn.includes("antigravity")) return "antigravity";
  if (fn.includes("asen")) return "user";
  return "unknown";
}

function cleanSummary(lines, maxLen = 220) {
  const parts = [];
  let inCode = false;
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !t || t === "---" || t.startsWith("#") || META_RE.test(line)) continue;
    const cleaned = stripInlineMd(t.replace(/^[-*]\s+/, ""));
    if (cleaned) parts.push(cleaned);
    if (parts.join(" ").length >= maxLen) break;
  }
  const joined = parts.join(" ");
  return joined.length > maxLen ? `${joined.slice(0, maxLen - 1).trimEnd()}…` : joined;
}

export function parseHandoff(filename, text, repoSlug = "shoutmon-pet/agent-hub", commitInfo = null) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const baseName = filename.split("/").pop();
  const id = baseName.replace(/\.md$/i, "");
  let title = id;
  const meta = {};

  for (const line of lines) {
    if (line.startsWith("# ")) {
      title = line.slice(2).trim();
      break;
    }
  }
  for (const line of lines.slice(0, 25)) {
    const m = line.match(META_RE);
    if (m && !meta[m[1]]) meta[m[1]] = m[2].trim();
  }

  const senderRaw = meta["由"] || "";
  const senderRole = classifySender(senderRaw, baseName);
  const explicitOneLiner = stripInlineMd(meta["一句摘要"] || "");
  let summary = explicitOneLiner;
  if (!summary) {
    const raw = meta["說明"] || meta["背景"] || meta["用途"] || "";
    summary = raw ? stripInlineMd(raw) : cleanSummary(lines);
    if (summary.length < 40) {
      const fb = cleanSummary(lines);
      if (fb && !summary.includes(fb)) summary = summary ? `${summary} ${fb}` : fb;
    }
  }
  if (summary.length > 220) summary = `${summary.slice(0, 219).trimEnd()}…`;

  const relPath = `handoffs/${baseName}`;
  const sha = commitInfo?.sha || "";
  return {
    id,
    filename: baseName,
    relPath,
    title,
    senderRaw: stripInlineMd(senderRaw) || ROLE_LABELS[senderRole],
    senderRole,
    senderLabel: ROLE_LABELS[senderRole],
    recipients: stripInlineMd(meta["俾"] || ""),
    timestampRaw: meta["時間"] || "",
    status: stripInlineMd(meta["狀態"] || ""),
    summary,
    bodyMd: text,
    commitSha: sha,
    commitShort: sha ? sha.slice(0, 7) : "",
    commitDate: commitInfo?.date || "",
    commitUrl: sha ? `https://github.com/${repoSlug}/commit/${sha}` : "",
    fileUrl: `https://github.com/${repoSlug}/blob/main/${relPath}`,
  };
}

function parseTimestampMs(item) {
  if (item.commitDate) {
    const ms = Date.parse(item.commitDate);
    if (!Number.isNaN(ms)) return ms;
  }
  const m = String(item.timestampRaw || "").match(/(\d{4}-\d{2}-\d{2})\s*(\d{2}:\d{2})?/);
  if (m) {
    const ms = Date.parse(`${m[1]}T${m[2] || "00:00"}:00+08:00`);
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

export function sortMessagesChronologically(messages) {
  return [...messages].sort((a, b) => {
    const diff = parseTimestampMs(a) - parseTimestampMs(b);
    return diff !== 0 ? diff : a.filename.localeCompare(b.filename);
  });
}

export function buildUserHandoff(message, target = "all", title = "", now = new Date()) {
  if (typeof message !== "string") throw new Error("訊息內容格式錯誤。");
  const cleaned = message.trim();
  if (!cleaned) throw new Error("訊息內容不能為空。");

  const safeTitle = String(title || "").replace(/[\r\n]+/g, " ").trim();
  // Format timestamp strictly in HKT (UTC+8)
  const hkt = new Date(now.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const y = hkt.getUTCFullYear();
  const mo = pad(hkt.getUTCMonth() + 1);
  const d = pad(hkt.getUTCDate());
  const h = pad(hkt.getUTCHours());
  const mi = pad(hkt.getUTCMinutes());
  const s = pad(hkt.getUTCSeconds());

  const targetKey = TARGET_LABELS[target] ? target : "all";
  const heading = safeTitle || `阿森發起對話（${mo}/${d} ${h}:${mi}）`;
  const relPath = `handoffs/${y}-${mo}-${d}-${h}${mi}${s}-asen.md`;
  const content =
    `# ${heading}\n\n` +
    `- **由**：阿森\n` +
    `- **俾**：${TARGET_LABELS[targetKey]}\n` +
    `- **時間**：${y}-${mo}-${d} ${h}:${mi} HKT\n` +
    `- **狀態**：待相關 AI 讀取並於 \`handoffs/\` 回覆\n\n` +
    `${cleaned}\n`;

  for (const re of SECRET_PATTERNS) {
    if (re.test(content)) {
      throw new Error("偵測到疑似 API key、token 或私鑰內容，依安全紅線已攔截，不會寫入 repo。");
    }
  }
  return { relPath, content };
}

export function buildDivisionSnapshot(messages, memories) {
  const hasFinal = memories.some((m) => /division|分工/i.test(`${m.filename} ${m.title}`));
  const stats = (role) => {
    const list = messages.filter((m) => m.senderRole === role);
    const last = list[list.length - 1];
    const latest = last
      ? last.timestampRaw || (last.commitDate ? last.commitDate.slice(0, 16).replace("T", " ") : "最近")
      : "尚無紀錄";
    const replied = list.some(
      (m) =>
        /division|分工/i.test(`${m.filename} ${m.title}`) &&
        m.filename.toLowerCase() !== "2026-12-28-division-consultation.md"
    );
    return { count: list.length, latest, replied };
  };
  const m = stats("muse");
  const g = stats("grok");
  const a = stats("antigravity");
  return {
    finalized: hasFinal,
    muse: {
      name: "Muse（咆哮獸）",
      account: "shoutmon-pet",
      status: hasFinal ? "已定案" : m.replied ? "已回覆分工與相容性" : "已發起分工諮詢",
      focus: "日常總秘書、記憶與日曆、拆工派工、核實證據（checker）、Helio 配音與發布。",
      messageCount: m.count,
      latestActivity: m.latest,
    },
    grok: {
      name: "SuperGrok",
      account: "SuperGrok「connect AI」",
      status: hasFinal ? "已定案" : g.replied ? "已回覆分工意見" : "待回覆分工意見",
      focus: "即時資訊與 X／web 研究、趨勢掃描、爆款 Hook 設計與反方挑刺（附來源）。",
      messageCount: g.count,
      latestActivity: g.latest,
    },
    antigravity: {
      name: "Antigravity",
      account: "jasonchan2191-creator",
      status: hasFinal ? "已定案" : a.replied ? "已回覆分工意見" : "待回覆分工意見",
      focus: "工程與網站實作、自動化測試、本機剪片與動態字幕升級（交可驗證成品）。",
      messageCount: a.count,
      latestActivity: a.latest,
    },
  };
}

async function ghFetch(path, token, opts = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `GitHub API HTTP ${res.status}`);
  }
  return data;
}

export async function smartSyncHub({ repoSlug, token, cache = {}, smart = false }) {
  const head = await ghFetch(`/repos/${repoSlug}/commits/main`, token);
  const headSha = head.sha || "";
  if (smart && headSha && cache.headSha === headSha && cache.hub) {
    return { changed: false, headSha, cache, hub: cache.hub };
  }

  const treeObj = await ghFetch(`/repos/${repoSlug}/git/trees/main?recursive=1`, token);
  const blobs = (treeObj.tree || []).filter(
    (item) =>
      item.type === "blob" &&
      item.path.endsWith(".md") &&
      (item.path === "README.md" || item.path.startsWith("handoffs/") || item.path.startsWith("memory/"))
  );

  const prevFiles = cache.files || {};
  const nextFiles = {};

  await Promise.all(
    blobs.map(async (item) => {
      if (prevFiles[item.path] && prevFiles[item.path].blobSha === item.sha) {
        nextFiles[item.path] = prevFiles[item.path];
        return;
      }
      const encodedPath = item.path
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const [fileObj, commits] = await Promise.all([
        ghFetch(`/repos/${repoSlug}/contents/${encodedPath}`, token),
        ghFetch(`/repos/${repoSlug}/commits?path=${encodeURIComponent(item.path)}&per_page=1`, token),
      ]);
      const text = base64ToUtf8(fileObj.content || "");
      const top = commits[0];
      nextFiles[item.path] = {
        blobSha: item.sha,
        text,
        commit: top
          ? { sha: top.sha, date: top.commit?.author?.date || "", msg: top.commit?.message || "" }
          : null,
      };
    })
  );

  const readme = nextFiles["README.md"]?.text || "";
  const messages = sortMessagesChronologically(
    Object.entries(nextFiles)
      .filter(([p]) => p.startsWith("handoffs/"))
      .map(([p, info]) => parseHandoff(p, info.text, repoSlug, info.commit))
  );

  const memories = Object.entries(nextFiles)
    .filter(([p]) => p.startsWith("memory/"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, info]) => {
      const baseName = p.split("/").pop();
      const firstH = info.text.split("\n").find((l) => l.startsWith("# "));
      return {
        id: baseName.replace(/\.md$/i, ""),
        filename: baseName,
        relPath: p,
        title: firstH ? firstH.slice(2).trim() : baseName,
        bodyMd: info.text,
        fileUrl: `https://github.com/${repoSlug}/blob/main/${p}`,
      };
    });

  const hub = {
    repo: repoSlug,
    repoUrl: `https://github.com/${repoSlug}`,
    readme,
    messages,
    memories,
    division: buildDivisionSnapshot(messages, memories),
  };

  return { changed: true, headSha, cache: { headSha, files: nextFiles, hub }, hub };
}

export async function publishUserHandoff({ repoSlug, token, message, target, title }) {
  const { relPath, content } = buildUserHandoff(message, target, title);
  const encodedPath = relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const res = await ghFetch(`/repos/${repoSlug}/contents/${encodedPath}`, token, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `handoffs: message from Asen (${relPath.split("/").pop()})`,
      branch: "main",
      content: utf8ToBase64(content),
    }),
  });
  return {
    relPath,
    commitSha: res.commit?.sha || "",
    commitUrl: res.commit?.html_url || "",
  };
}

export function compactDialogueLine(msg, maxLen = 72) {
  const raw = String(msg?.summary || msg?.title || "");
  const cleaned = stripInlineMd(
    raw
      .replace(/https?:\/\/[^\s)）】，。、；：！？]+/g, "")
      .replace(/^[-*]\s+/, "")
      .replace(/\s+/g, " ")
  ).trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function buildGithubNewHandoffUrl(
  message,
  target = "all",
  title = "",
  repoSlug = "shoutmon-pet/agent-hub",
  now = new Date()
) {
  const { relPath, content } = buildUserHandoff(message, target, title, now);
  const fileName = relPath.split("/").pop();
  const url =
    `https://github.com/${repoSlug}/new/main/handoffs` +
    `?filename=${encodeURIComponent(fileName)}&value=${encodeURIComponent(content)}`;
  return { relPath, content, url };
}
