export function validateWorkerUrl(raw) {
  const cleaned = String(raw || "").trim().replace(/\/+$/, "");
  if (!cleaned) {
    throw new Error("尚未設定 Cloudflare Worker 網址。");
  }
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Cloudflare Worker 網址格式無效。");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Cloudflare Worker 網址不可包含帳密、查詢參數或錨點。");
  }
  const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("Cloudflare Worker 網址必須使用 HTTPS。");
  }
  return cleaned;
}

export async function unlockGate(workerUrl, passcode, fetchImpl = fetch) {
  const base = validateWorkerUrl(workerUrl);
  const cleaned = String(passcode || "").trim();
  if (!cleaned) throw new Error("請輸入存取密碼。");

  const res = await fetchImpl(`${base}/api/unlock`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passcode: cleaned }),
  });

  if (res.status === 429) {
    const retryAfter = Number(res.headers?.get?.("Retry-After") || "0");
    const mins = retryAfter > 0 ? Math.ceil(retryAfter / 60) : 15;
    throw new Error(`嘗試次數過多，請約 ${mins} 分鐘後再試。`);
  }
  if (res.status === 401) {
    throw new Error("密碼錯誤，請重新輸入。");
  }
  if (!res.ok) {
    throw new Error(`驗證服務暫時無法使用（HTTP ${res.status}）。`);
  }
  const data = await res.json().catch(() => ({}));
  if (!data?.token) throw new Error("驗證回應缺少 session token。");
  return { token: data.token, expiresAt: Number(data.expiresAt) || 0 };
}

export async function fetchDiscussions(workerUrl, token, fetchImpl = fetch, signal = undefined) {
  const base = validateWorkerUrl(workerUrl);
  if (!token) {
    const err = new Error("尚未解鎖討論區。");
    err.unauthorized = true;
    throw err;
  }

  const res = await fetchImpl(`${base}/api/discussions`, {
    method: "GET",
    cache: "no-store",
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    const err = new Error("登入狀態已過期，請重新輸入密碼。");
    err.unauthorized = true;
    throw err;
  }
  if (!res.ok) {
    throw new Error(`讀取討論失敗（HTTP ${res.status}）。`);
  }
  return res.json();
}
