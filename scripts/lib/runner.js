// Runs tests against throwaway copies of the agent and records every step.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { startRecorder } from "./recorder.js";
import { meterNow, withMeter, priceUsage } from "./cost.js";
import { copyTree } from "./project.js";
import { judge } from "./checks.js";
import { planModel } from "./plan.js";

const KEEP_ENV = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "COMSPEC", "PATHEXT", "LANG", "TZ"];
const MAX_OUT = 2_000_000, SIDE_BY_SIDE = 6;
// One bad reply from the stand-in model costs one retry of one test, not the whole job.
const BAD_REPLY = /account's email address|step could not be used|was not valid JSON/, RETRIES = 3;
const open = new Set();
process.on("exit", () => { for (const d of open) try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* removed by "clean" */ } });

// Node agents may only write inside their copy and may not start other programs.
function command(P, settings, dir) {
  const [bin, ...args] = settings.run;
  if (bin !== "node") return [bin, args];
  const reads = [dir + path.sep + "*", dir];
  for (let d = P.root; ; d = path.dirname(d)) {
    const mods = path.join(d, "node_modules"), pkg = path.join(d, "package.json");
    if (fs.existsSync(mods)) reads.push(mods, path.join(fs.realpathSync(mods), "*"), path.join(mods, "*"));
    if (fs.existsSync(pkg)) reads.push(pkg);
    if (d === path.dirname(d)) break;
  }
  return [process.execPath, ["--permission", ...new Set(reads.map((r) => `--allow-fs-read=${r}`)), `--allow-fs-write=${dir}${path.sep}*`,
    "--disable-warning=SecurityWarning", "--disable-warning=ExperimentalWarning", ...args]];
}

export async function runTest(P, settings, version, test, { signal, play } = {}) {
  const dir = path.join(P.tmp, randomUUID().slice(0, 8)), meter = meterNow();
  play ??= settings.model === "api" ? null : planModel(settings.model.slice(5));
  open.add(dir);
  let rec, out = "", err = "", error = null;
  try {
    copyTree(P[version], dir); copyTree(P.adapter, dir);
    rec = await startRecorder({ model: play && ((...a) => withMeter(meter, () => play(...a))) });
    const env = { ...Object.fromEntries(KEEP_ENV.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...settings.env,
      ANTHROPIC_BASE_URL: rec.url, ANTHROPIC_API_KEY: rec.token, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, FIX_MY_AGENT: "1" };
    const [bin, args] = command(P, settings, dir);
    await new Promise((done) => {
      const p = spawn(bin, args, { cwd: dir, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const stop = (why) => { error ??= why; p.kill("SIGKILL"); };
      const timer = setTimeout(() => stop(`Stopped after ${settings.timeoutMs / 1000} seconds`), settings.timeoutMs), onAbort = () => stop("Cancelled");
      if (signal?.aborted) onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      p.stdout.on("data", (d) => { out += d; if (out.length > MAX_OUT) stop("Printed too much output"); });
      p.stderr.on("data", (d) => { if (err.length < 20_000) err += d; });
      p.stdin.on("error", () => {});
      p.on("error", (e) => { error ??= `Could not start: ${e.message}`; done(); });
      p.on("close", (code) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); if (code && !error) error = `Crashed (exit code ${code}): ${lastError(err)}`; done(); });
      p.stdin.end(JSON.stringify({ turns: test.turns }));
    });
  } finally {
    await rec?.close();
    if (rec && !play) for (const c of rec.calls) {
      if (c.response?.usage) meter?.add("agent", priceUsage(c.response.model ?? c.request.model, c.response.usage));
      else if (!c.response) meter?.lost("agent");
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); open.delete(dir);
  }
  if (signal?.aborted) throw new Error("Cancelled");
  if (rec.trouble()) throw new Error(`Could not finish running the agent, so nothing was judged. ${rec.trouble()}`);
  let answer = "";
  if (!error) {
    try { const r = JSON.parse(out.trim().split("\n").pop()); if (typeof r.answer !== "string") throw 0; answer = r.answer; }
    catch { error = 'The adapter did not end by printing {"answer": "..."}'; }
  }
  const run = { answer, error, stderr: error ? err.slice(0, 2000) : undefined, modelCalls: rec.calls.length, ...timeline(rec.calls) };
  return { ...run, ...judge(test.expect, run) };
}

// Copies left behind by a job that was killed.
function dropOld(tmp) {
  if (!fs.existsSync(tmp)) return;
  for (const n of fs.readdirSync(tmp)) { const d = path.join(tmp, n); if (Date.now() - fs.statSync(d).mtimeMs > 3_600_000) fs.rmSync(d, { recursive: true, force: true }); }
}

// A test passes only if every one of its runs passes.
export async function runAll(P, settings, jobs, repeats, opts = {}) {
  dropOld(P.tmp);
  const queue = jobs.flatMap((j) => Array.from({ length: repeats }, () => j)), got = new Map(jobs.map((j) => [j, []])), stop = new AbortController();
  let failed = null;
  const worker = async () => {
    for (let j; !failed && (j = queue.shift());) {
      for (let tries = 0; ; tries++) {
        try { got.get(j).push(await runTest(P, settings, j.version, j.test, { ...opts, signal: stop.signal })); break; }
        catch (e) { if (tries < RETRIES && BAD_REPLY.test(e.message) && !failed) continue; failed ??= e; stop.abort(); break; }
      }
    }
  };
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, worker));
  if (failed) throw failed;
  return jobs.map((j) => { const runs = got.get(j); return { ...j, repeats, passes: runs.filter((r) => r.pass).length, pass: runs.every((r) => r.pass), run: runs.find((r) => !r.pass) ?? runs[0] }; });
}

const lastError = (s) => (s.split("\n").findLast((l) => /^\s*(Uncaught )?[\w.]*(Error|Exception)\b[^(]*:/.test(l)) ?? s.trim().split("\n")[0] ?? "").trim().slice(0, 400);

function timeline(calls) {
  const steps = [], toolCalls = [];
  calls.forEach((c, i) => {
    const last = c.request.messages?.at(-1)?.content ?? [];
    const received = Array.isArray(last) ? last.map((b) => b.type === "tool_result" ? { tool_result: b.content, is_error: b.is_error || undefined } : { text: b.text }) : [{ text: last }];
    const said = (c.response?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const tools = (c.response?.content ?? []).filter((b) => b.type === "tool_use").map((b) => ({ name: b.name, input: b.input }));
    toolCalls.push(...tools);
    steps.push({ n: i + 1, messagesSent: c.request.messages?.length ?? 0, received, said, tools, apiError: c.status >= 400 ? (c.response?.error?.message ?? c.response?.error ?? `HTTP ${c.status}`) : undefined });
  });
  return { steps, toolCalls };
}
