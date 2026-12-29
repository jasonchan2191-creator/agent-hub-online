import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDivisionSnapshot,
  parseHandoff,
  sortMessagesChronologically,
} from "../../hub-core.js";
import { encryptVault, redactSecrets } from "../../vault.js";

const DEFAULT_REPO = "shoutmon-pet/agent-hub";
const MAX_HANDOFFS = 40;
const MAX_MEMORIES = 20;

const LIST_TREE_QUERY = `
query ListHubEntries($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { oid } }
    handoffs: object(expression: "HEAD:handoffs") {
      ... on Tree { entries { name } }
    }
    memory: object(expression: "HEAD:memory") {
      ... on Tree { entries { name } }
    }
    readme: object(expression: "HEAD:README.md") {
      ... on Blob { text }
    }
  }
}
`;

export function hashHeadSha(sha) {
  return crypto.createHash("sha256").update(String(sha || "")).digest("hex").slice(0, 16);
}

export async function buildEncryptedCloudEnvelope(payload, passphrase, headSha, opts = {}) {
  const envelope = await encryptVault(payload, passphrase, opts);
  return { ...envelope, headHash: hashHeadSha(headSha) };
}

async function graphQlPost(token, query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "agent-hub-online-cloud-sync",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL HTTP ${res.status}`);
  const data = await res.json();
  if (data.errors?.length) throw new Error(data.errors[0]?.message || "GitHub GraphQL error");
  return data.data?.repository;
}

async function syncOnce() {
  const token = String(process.env.HUB_READ_TOKEN || "").trim();
  const passphrase = String(process.env.VAULT_PASSPHRASE || "").trim();
  const repoSlug = String(process.env.HUB_REPO || DEFAULT_REPO).trim();
  if (!token || !passphrase) {
    console.log("SKIP: HUB_READ_TOKEN or VAULT_PASSPHRASE secret is not set yet.");
    return;
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSlug)) {
    throw new Error("Invalid HUB_REPO format");
  }

  const outPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../data/hub.enc.json"
  );
  let prevHash = "";
  if (fs.existsSync(outPath)) {
    try {
      prevHash = JSON.parse(fs.readFileSync(outPath, "utf8")).headHash || "";
    } catch {
      prevHash = "";
    }
  }

  const [owner, name] = repoSlug.split("/");
  const treeRepo = await graphQlPost(token, LIST_TREE_QUERY, { owner, name });
  if (!treeRepo) throw new Error("Repository inaccessible with HUB_READ_TOKEN");

  const branch = treeRepo.defaultBranchRef?.name || "main";
  const headSha = treeRepo.defaultBranchRef?.target?.oid || "";
  const nextHash = hashHeadSha(headSha);
  if (prevHash && prevHash === nextHash) {
    console.log(`UNCHANGED: headHash=${nextHash}, no commit needed.`);
    return;
  }

  const handoffNames = (treeRepo.handoffs?.entries || [])
    .map((e) => e?.name || "")
    .filter((n) => n.endsWith(".md"))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_HANDOFFS);

  const memoryNames = (treeRepo.memory?.entries || [])
    .map((e) => e?.name || "")
    .filter((n) => n.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_MEMORIES);

  let blobRepo = {};
  if (handoffNames.length || memoryNames.length) {
    const varDefs = ["$owner: String!", "$name: String!"];
    const fields = [];
    const variables = { owner, name };
    handoffNames.forEach((fn, i) => {
      const k = `h${i}`;
      varDefs.push(`$${k}: String!`);
      fields.push(`${k}: object(expression: $${k}) { ... on Blob { text } }`);
      variables[k] = `HEAD:handoffs/${fn}`;
    });
    memoryNames.forEach((fn, i) => {
      const k = `m${i}`;
      varDefs.push(`$${k}: String!`);
      fields.push(`${k}: object(expression: $${k}) { ... on Blob { text } }`);
      variables[k] = `HEAD:memory/${fn}`;
    });
    const blobQuery = `query FetchBlobs(${varDefs.join(", ")}) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`;
    blobRepo = (await graphQlPost(token, blobQuery, variables)) || {};
  }

  const messages = sortMessagesChronologically(
    handoffNames
      .map((fn, i) => {
        const raw = blobRepo[`h${i}`]?.text;
        if (typeof raw !== "string") return null;
        const clean = redactSecrets(raw);
        const parsed = parseHandoff(fn, clean, repoSlug, null);
        return {
          ...parsed,
          title: redactSecrets(parsed.title),
          senderRaw: redactSecrets(parsed.senderRaw),
          recipients: redactSecrets(parsed.recipients),
          status: redactSecrets(parsed.status),
          summary: redactSecrets(parsed.summary),
          bodyMd: redactSecrets(parsed.bodyMd),
          fileUrl: `https://github.com/${repoSlug}/blob/${encodeURIComponent(branch)}/handoffs/${encodeURIComponent(fn)}`,
        };
      })
      .filter(Boolean)
  );

  const memories = memoryNames
    .map((fn, i) => {
      const raw = blobRepo[`m${i}`]?.text;
      if (typeof raw !== "string") return null;
      const clean = redactSecrets(raw);
      const firstH = clean.split("\n").find((l) => l.startsWith("# "));
      return {
        id: fn.replace(/\.md$/i, ""),
        filename: fn,
        relPath: `memory/${fn}`,
        title: firstH ? redactSecrets(firstH.slice(2).trim()) : fn,
        bodyMd: clean,
        fileUrl: `https://github.com/${repoSlug}/blob/${encodeURIComponent(branch)}/memory/${encodeURIComponent(fn)}`,
      };
    })
    .filter(Boolean);

  const readme = redactSecrets(treeRepo.readme?.text || "");
  const payload = {
    repo: repoSlug,
    repoUrl: `https://github.com/${repoSlug}`,
    headHash: nextHash,
    readme,
    messages,
    memories,
    division: buildDivisionSnapshot(messages, memories),
  };

  const envelope = await buildEncryptedCloudEnvelope(payload, passphrase, headSha);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(`${outPath}.tmp`, JSON.stringify(envelope), { encoding: "utf8" });
  fs.renameSync(`${outPath}.tmp`, outPath);
  console.log(`UPDATED: msgs=${messages.length} mems=${memories.length} headHash=${nextHash}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  syncOnce().catch((err) => {
    console.error("SYNC_FAILED:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
