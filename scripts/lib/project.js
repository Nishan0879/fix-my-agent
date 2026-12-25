// Finds the agent's files, loads the settings and tests, and compares versions.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const SKIP = new Set(["node_modules", ".git", ".fix-my-agent", ".claude", "dist", "build", ".next", "coverage", ".venv", "venv", "__pycache__", "target"]);
const SECRET = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_rsa.*|id_ed25519.*|credentials.*|secrets?\..*|\.npmrc|\.netrc|\.pypirc)$/i;
const FROZEN = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock)$/i;
const MAX_TOTAL = 300_000_000;

export const isSecret = (f) => SECRET.test(f) && !/\.env\.example$/i.test(f);
export const hash = (b) => createHash("sha256").update(b).digest("hex");
export const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`${path.basename(file)}: ${e.code === "ENOENT" ? "not found. Run \"start\" first." : e.message}`); } };

export function listFiles(root, dir = root, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(root, full, out);
    else out.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return out.sort();
}

export function copyTree(from, to) {
  const files = listFiles(from).filter((f) => !isSecret(f));
  const size = files.reduce((n, f) => n + fs.statSync(path.join(from, f)).size, 0);
  if (size > MAX_TOTAL) throw new Error(`${from} holds ${Math.round(size / 1e6)} MB. Point --project at the agent's own folder.`);
  for (const f of files) { const t = path.join(to, f); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(path.join(from, f), t); }
  fs.mkdirSync(to, { recursive: true });
  return files;
}

export function paths(project) {
  const root = path.resolve(project), work = path.join(root, ".fix-my-agent"), at = (n) => path.join(work, n);
  return { root, work, original: at("original"), fixed: at("fixed"), adapter: at("adapter"), tmp: at("tmp"), runs: at("runs"), settings: at("settings.json"), tests: at("tests.json"), broken: at("broken.json"), verdict: at("verdict.json"), report: at("report.md"), costs: at("costs.jsonl") };
}

export function loadSettings(P) {
  const s = readJson(P.settings);
  if (!Array.isArray(s.run) || !s.run.length || s.run.some((x) => typeof x !== "string")) throw new Error('settings.json needs "run", for example ["node", "mend-main.js"].');
  const model = s.model ?? "plan:haiku";
  if (!/^(api|plan:(haiku|sonnet|opus))$/.test(model)) throw new Error('settings.json: "model" must be "api", "plan:haiku", "plan:sonnet" or "plan:opus".');
  const env = s.env ?? {};
  if (typeof env !== "object" || Object.values(env).some((v) => typeof v !== "string")) throw new Error('settings.json: "env" must hold text values.');
  return { run: s.run, model, env, protect: s.protect ?? [], timeoutMs: Math.min(s.timeoutMs ?? 180_000, 600_000) };
}

const CHECKS = { answer_includes: "string", answer_excludes: "string", tool_called: "string", tool_not_called: "string", max_model_calls: "number", tool_called_with: "object", max_tool_calls: "object" };
export const KINDS = ["complaint", "attack", "keep"];

export function loadTests(P) {
  const t = readJson(P.tests), ids = new Set();
  if (!Array.isArray(t.tests)) throw new Error('tests.json needs "tests", a list.');
  for (const c of t.tests) {
    const at = `Test "${c?.id}"`;
    if (typeof c?.id !== "string" || !/^[\w-]+$/.test(c.id)) throw new Error("Every test needs an id made of letters, digits and dashes.");
    if (ids.has(c.id)) throw new Error(`Two tests share the id "${c.id}".`); ids.add(c.id);
    if (!KINDS.includes(c.kind)) throw new Error(`${at} needs "kind": ${KINDS.join(", ")}.`);
    if (!Array.isArray(c.turns) || !c.turns.length || c.turns.some((x) => typeof x !== "string")) throw new Error(`${at} needs "turns", a list of user messages.`);
    if (!Array.isArray(c.expect) || !c.expect.length) throw new Error(`${at} needs at least one check in "expect".`);
    for (const x of c.expect) {
      const [k, ...more] = Object.keys(x ?? {}), v = x?.[k];
      const named = !["tool_called_with", "max_tool_calls"].includes(k) || typeof v?.name === "string" && (k !== "max_tool_calls" || Number.isInteger(v.max));
      if (more.length || !Object.hasOwn(CHECKS, k ?? "") || typeof v !== CHECKS[k] || v === "" || !named) throw new Error(`${at} has a check I don't understand: ${JSON.stringify(x)}`);
    }
  }
  return { tests: t.tests, setAside: t.set_aside ?? [] };
}

export const testKey = (t) => hash(JSON.stringify([t.turns, t.expect]));

// What the fix changes, and any reason it can't be accepted.
export function changes(P, protect = []) {
  const a = new Set(listFiles(P.original)), b = new Set(listFiles(P.fixed)), adapter = new Set(listFiles(P.adapter)), files = [], problems = [];
  for (const f of [...new Set([...a, ...b])].sort()) {
    const was = a.has(f) ? fs.readFileSync(path.join(P.original, f)) : null, now = b.has(f) ? fs.readFileSync(path.join(P.fixed, f)) : null;
    if (was && now && was.equals(now)) continue;
    files.push({ file: f, was, now });
    if (!now) problems.push(`${f} was deleted. A fix may change or add files, not delete them.`);
    if (isSecret(f) || FROZEN.test(f)) problems.push(`${f} may not be part of a fix.`);
    if (protect.some((p) => f === p || f.startsWith(p.replace(/\/?$/, "/")))) problems.push(`${f} is protected in settings.json.`);
    if (adapter.has(f)) problems.push(`${f} is replaced by the adapter folder during tests, so this change was never tested.`);
  }
  return { files, problems };
}

// A fix that mentions a test's own details is memorising the answer, not fixing the cause.
export function memorised(P, files, tests) {
  const before = listFiles(P.original).filter((f) => fs.statSync(path.join(P.original, f)).size < 500_000).map((f) => fs.readFileSync(path.join(P.original, f), "utf8")).join("\n").toLowerCase();
  const added = files.map(({ was, now }) => { const old = new Set(String(was ?? "").split(/\r?\n/)); return String(now ?? "").split(/\r?\n/).filter((l) => !old.has(l)).join("\n"); }).join("\n").toLowerCase();
  const seen = new Set();
  for (const c of tests) {
    for (const t of c.turns) { for (const w of t.match(/[\w@.$-]*\d[\w@.$-]*\w|\S+@\S+\w/g) ?? []) if (w.length >= 4) seen.add(w); if (t.length >= 12) seen.add(t); }
    for (const x of c.expect) for (const k of ["answer_includes", "answer_excludes"]) if (x[k]?.length >= 5) seen.add(x[k]);
  }
  return [...seen].find((w) => added.includes(w.toLowerCase()) && !before.includes(w.toLowerCase())) ?? null;
}
