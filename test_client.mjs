import test from "node:test";
import assert from "node:assert/strict";
import {
  base64ToUtf8,
  buildUserHandoff,
  parseHandoff,
  sortMessagesChronologically,
  utf8ToBase64,
} from "./hub-core.js";

test("utf8/base64 round-trip preserves Cantonese and emoji characters", () => {
  const original = "# 交接：咆哮獸（Muse）× SuperGrok 🚀\n- **由**：阿森\n\n測試廣東話內容。";
  const encoded = utf8ToBase64(original);
  assert.equal(base64ToUtf8(encoded), original);
});

test("parseHandoff classifies Muse acting for Asen as muse and prefers one-line summary", () => {
  const md = [
    "# 交接：三邊分工確認",
    "- **由**：Muse（咆哮獸）代阿森",
    "- **俾**：SuperGrok、Antigravity",
    "- **時間**：2026-12-28 02:00 HKT",
    "- **一句摘要**：確認 `agent-hub` 三邊分工重點。",
    "",
    "很長的正文段落不應該蓋過一句摘要。",
  ].join("\n");
  const item = parseHandoff("2026-12-28-division.md", md, "shoutmon-pet/agent-hub");
  assert.equal(item.senderRole, "muse");
  assert.equal(item.summary, "確認 agent-hub 三邊分工重點。");
  assert.equal(item.title, "交接：三邊分工確認");
});

test("sortMessagesChronologically orders mixed HKT and UTC timestamps properly", () => {
  const oldHkt = parseHandoff("a.md", "# 舊\n- 由：Muse\n\nHi", "shoutmon-pet/agent-hub", {
    sha: "1111111",
    date: "2026-12-28T00:15:28+08:00",
  });
  const newUtc = parseHandoff("b.md", "# 新\n- 由：阿森\n\nNew", "shoutmon-pet/agent-hub", {
    sha: "2222222",
    date: "2026-12-27T18:25:00Z",
  });
  const sorted = sortMessagesChronologically([newUtc, oldHkt]);
  assert.deepEqual(
    sorted.map((m) => m.filename),
    ["a.md", "b.md"]
  );
});

test("buildUserHandoff rejects empty text and secret tokens in message or title", () => {
  assert.throws(() => buildUserHandoff("   "), /不能為空/);
  assert.throws(() => buildUserHandoff("token ghp_1234567890abcdef1234567890abcdef1234"), /安全紅線/);
  assert.throws(
    () => buildUserHandoff("normal body", "all", "ghp_1234567890abcdef1234567890abcdef1234"),
    /安全紅線/
  );
  const { relPath, content } = buildUserHandoff(
    "請兩邊確認最新進度。",
    "all",
    "Line1\nLine2",
    new Date("2026-12-27T20:05:09Z")
  );
  assert.equal(relPath, "handoffs/2026-12-28-040509-asen.md");
  assert.ok(content.startsWith("# Line1 Line2\n"));
  assert.ok(content.includes("- **由**：阿森"));
  assert.ok(content.includes("2026-12-28 04:05 HKT"));
});
