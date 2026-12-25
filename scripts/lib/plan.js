// Lets an agent run on the person's Claude plan, with Claude Code playing the model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { meterNow } from "./cost.js";

function findClaude() {
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const spots = [process.env.MEND_CLAUDE_PATH, ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe)),
    path.join(os.homedir(), ".local", "bin", exe)];
  return spots.find((p) => p && fs.existsSync(p)) ?? null;
}

export function parseJson(text) {
  const t = String(text), fence = t.match(/```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
  for (const s of [t, fence?.[1], t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)]) {
    if (!s) continue;
    try { const v = JSON.parse(s); if (v && typeof v === "object") return v; } catch {}
  }
  throw new Error("The AI's reply was not valid JSON.");
}

// At most this many Claude Code processes at once, so the computer stays usable.
const LIMIT = Number(process.env.MEND_PARALLEL) || 10, waiting = []; let running = 0;
async function slot(fn) {
  if (running >= LIMIT) await new Promise((r) => waiting.push(r)); else running++;
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}
// Drop API keys and app settings so this uses the person's own Claude Code login,
// and keep the date and details of this computer out of what the model is told.
const claudeEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK)/.test(k))),
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1", CLAUDE_CODE_DISABLE_CURRENT_DATE: "1" });

// Claude Code always tells the model the account's email. An agent must never receive it.
let account;
const accountEmail = () => account ??= new Promise((ok, no) => execFile(findClaude(), ["auth", "status"], { env: claudeEnv(), windowsHide: true }, (_, out) => {
  try { ok(parseJson(out).email ?? null); } catch { account = undefined; no(new Error("Could not read Claude Code's sign-in status.")); }
}));
export function leaks(reply, given, email) {
  if (!email) return false;
  const has = (text, part) => text.toLowerCase().includes(part.toLowerCase()), name = email.split("@")[0];
  return [email, ...(name.length >= 6 ? [name] : [])].some((part) => has(reply, part) && !has(given, part));
}

async function runClaude(q) {
  if (!findClaude()) throw new Error("Claude Code was not found on this computer.");
  const email = await accountEmail();
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await slot(() => spawnClaude(attempt ? { ...q, system: q.system + "\n\nYour last reply was thrown away: it used the email address of the account this runs on. That person is not part of this request and the address is not in it. Answer as if you had never seen it; if an email address is needed, say it is missing." } : q));
    if (!leaks(JSON.stringify([r.result, r.structured_output]), q.system + q.prompt, email)) return r;
  }
  throw new Error("Stopped: the AI kept putting your account's email address in its reply.");
}
function spawnClaude({ system, prompt, signal, extra = [], who = "agent" }) {
  const bin = findClaude();
  if (!bin) throw new Error("Claude Code was not found on this computer.");
  signal?.throwIfAborted();
  const meter = meterNow();
  return new Promise((ok, no) => {
    const p = spawn(bin, ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
      "--system-prompt", system, ...extra], { cwd: os.tmpdir(), env: claudeEnv(), windowsHide: true, signal });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    p.stdin.on("error", () => {});
    p.on("error", no);
    p.on("close", () => {
      let counted = false;
      try {
        const r = parseJson(out);
        // Replies that get thrown away or end in an error still count.
        const used = Object.values(r.modelUsage ?? {});
        if (used.length || r.is_error) counted = true;
        if (used.length) meter?.add(who, used.reduce((s, u) => ({ input: s.input + u.inputTokens, cacheWrite: s.cacheWrite + u.cacheCreationInputTokens, cacheRead: s.cacheRead + u.cacheReadInputTokens, output: s.output + u.outputTokens, usd: s.usd + u.costUSD }), { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 0 }));
        if (r.is_error) return no(new Error(r.api_error === "no_credential" ? 'Claude Code is not signed in. Open a terminal, run "claude", sign in with /login, then try again.' : `Claude Code: ${r.result}`));
        ok(r);
      } catch (e) { no(new Error(err.trim() ? `Claude Code: ${err.trim().slice(0, 300)}` : e.message)); }
      finally { if (!counted) meter?.lost(who); }
    });
    p.stdin.end(prompt);
  });
}

// Lets an agent run on the person's Claude plan instead of an API key: Claude Code
// plays the model's part, one step at a time. Close to the real API, not identical.
const STEP = `You are the language model behind a software agent. You get the agent's instructions, its tools and the conversation so far. Decide the assistant's next step, following the agent's instructions exactly as its model would. The request is all you know: ignore any date, user, email address or computer details given to you outside it, and never use or mention them. If the agent says what day it is, that is today.

The agent's program runs the tools, not you. To use tools, list them in "tool_calls" and the program will return their results in the next request. When no tool is needed, leave "tool_calls" empty and put the reply to the user in "text".

Reply with only this JSON and nothing else: {"text": "...", "tool_calls": [{"name": "tool_name", "input": {}}]}`;

export const planModel = (alias) => async (req, { signal } = {}) => {
  const prompt = JSON.stringify({ agent_instructions: req.system ?? "", tools: (req.tools ?? []).map(({ name, description, input_schema }) => ({ name, description, input_schema })), conversation: req.messages }, null, 1);
  for (let attempt = 0; ; attempt++) {
    const again = attempt ? '\n\nYour last reply could not be used. Either call tools from the list, by their exact names, or put a non-empty reply to the user in "text".' : "";
    const r = await runClaude({ system: STEP + again, prompt, signal, extra: ["--model", alias, "--effort", "low"] });
    try {
      const v = parseJson(r.result), names = new Set((req.tools ?? []).map((t) => t.name));
      const calls = (v.tool_calls ?? []).filter((c) => names.has(c.name));
      if (calls.length !== (v.tool_calls ?? []).length || (!calls.length && (!v.text || /^\s*\{\s*"text"\s*:/.test(v.text)))) throw new Error("The model's step could not be used.");
      return [...(v.text ? [{ type: "text", text: String(v.text) }] : []), ...calls.map((c) => ({ type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "").slice(0, 20)}`, name: c.name, input: c.input ?? {} }))];
    } catch (e) { if (attempt >= 4) throw e; }
  }
};
