#!/usr/bin/env node
// fix-my-agent: runs an AI agent's tests on copies, records every step, and decides whether a fix is proven.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { paths, copyTree, loadSettings, loadTests, changes, memorised, readJson, hash, testKey } from "./lib/project.js";
import { runAll } from "./lib/runner.js";
import { describe } from "./lib/checks.js";
import { unifiedDiff } from "./lib/diff.js";
import { newMeter, withMeter, logCost, tokensOf } from "./lib/cost.js";

const HELP = `node mend.mjs COMMAND [--project DIR]
  start                      make .fix-my-agent/ with an "original" and a "fixed" copy of the agent
  run [--on original|fixed] [--only id,id] [--repeat 2]   run tests and print what happened
  show ID [--on original|fixed]   print every recorded step of a test's last run
  verdict [--repeat 3] [--yes]   run every test on both copies and decide; a shaky complaint test is run up to 12 times. --yes: the person agreed to a costly one
  apply                      copy a FIXED fix into the project (only after the person agrees)
  clean                      delete .fix-my-agent/`;
const save = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); };
const clip = (s, n) => s.length > n ? `${s.slice(0, n)} [cut]` : s;
const fingerprint = (list) => hash(JSON.stringify(list.map((c) => [c.file, c.was && hash(c.was), c.now && hash(c.now)])));

export function start(P) {
  if (fs.existsSync(P.work)) throw new Error(`${P.work} already exists. Continue with it, or run "clean" to begin again.`);
  if (!fs.existsSync(P.root)) throw new Error(`${P.root} does not exist.`);
  const files = copyTree(P.root, P.original);
  if (!files.length) throw new Error("No files found here.");
  copyTree(P.original, P.fixed); fs.mkdirSync(P.adapter, { recursive: true });
  fs.writeFileSync(path.join(P.work, ".gitignore"), "*\n");
  save(P.settings, { run: ["node", "mend-main.js"], model: "plan:haiku", env: {}, protect: [], timeoutMs: 180000 });
  save(P.tests, { complaint: "", tests: [], set_aside: [] });
  console.log(`Copied ${files.length} files. Secret files such as .env were left out.\nEdit the fix in:  ${P.fixed}\nAdapter goes in:  ${P.adapter}\nSettings, tests:  ${P.settings}, ${P.tests}`);
}

function line(r) {
  const bad = r.run.results.filter((x) => !x.pass).map((x) => x.check);
  return `${r.pass ? "PASS" : "FAIL"} ${r.passes}/${r.repeats}  ${r.test.id} [${r.test.kind}, ${r.version}]\n`
    + (bad.length ? `  failed: ${bad.join("; ")}\n` : "")
    + `  tools: ${r.run.toolCalls.map((t) => `${t.name}(${clip(JSON.stringify(t.input), 160)})`).join(" > ") || "none"}\n`
    + `  ${r.run.error ? `error: ${r.run.error}${r.run.stderr ? `\n${r.run.stderr}` : ""}` : `answer: ${clip(r.run.answer.replace(/\s+/g, " "), 350)}`}`;
}

// Remembers tests that a version of the fix failed, so they can't quietly disappear.
function remember(P, results) {
  const known = fs.existsSync(P.broken) ? readJson(P.broken) : {};
  for (const r of results) {
    save(path.join(P.runs, `${r.test.id}.${r.version}.json`), { at: new Date().toISOString(), turns: r.test.turns, expect: r.test.expect, passes: r.passes, repeats: r.repeats, ...r.run });
    if (r.version === "fixed" && !r.pass) known[testKey(r.test)] = r.test.id;
  }
  save(P.broken, known);
}

const money = (c) => { const p = c.agent; return p.calls ? `${p.calls} AI calls, ${tokensOf(p).toLocaleString("en-US")} tokens, worth $${p.usd.toFixed(2)} at API prices${p.unknown + p.unpriced ? ` (${p.unknown + p.unpriced} calls not counted)` : ""}` : "no AI calls"; };
const ASK_ABOVE = 3; // dollars at API prices
// What a number of test runs should use, going by the earlier runs with the same model. Null before the first run.
export function forecast(P, model, runs) {
  if (!fs.existsSync(P.costs)) return null;
  const past = fs.readFileSync(P.costs, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.model === model && e.runs);
  const n = past.reduce((s, e) => s + e.runs, 0); if (!n) return null;
  const per = (k) => past.reduce((s, e) => s + e.cost.agent[k], 0) / n * runs;
  return { calls: Math.round(per("calls")), usd: per("usd") };
}
const about = (f) => `about ${f.calls} AI calls, worth $${f.usd.toFixed(2)} at API prices`;
async function metered(P, entry, fn) {
  const meter = newMeter();
  try { return await withMeter(meter, fn); }
  finally { logCost(P.costs, entry, meter.total()); console.log(`\nCost of running the agent: ${money(meter.total())}`); }
}

export async function run(P, o) {
  const settings = loadSettings(P), { tests } = loadTests(P), only = o.only?.split(",");
  const missing = only?.filter((id) => !tests.some((t) => t.id === id)); if (missing?.length) throw new Error(`No test called ${missing.join(", ")}.`);
  const pick = tests.filter((t) => !only || only.includes(t.id)); if (!pick.length) throw new Error("tests.json has no tests yet.");
  await metered(P, { kind: "run", model: settings.model, runs: pick.length * (o.repeat ?? 2) }, async () => {
    const results = await runAll(P, settings, pick.map((test) => ({ test, version: o.on })), o.repeat ?? 2, { play: o.play });
    remember(P, results); console.log(results.map(line).join("\n\n"));
  });
  const next = forecast(P, settings.model, tests.length * 6);
  if (next) console.log(`A verdict on these ${tests.length} tests, before and after a fix, would take ${about(next)}, more if a test is shaky.`);
}

function show(P, id, version) {
  const r = readJson(path.join(P.runs, `${id}.${version}.json`));
  console.log(`User: ${JSON.stringify(r.turns)}`);
  for (const s of r.steps) console.log(`\n--- step ${s.n} (${s.messagesSent} messages sent)\nreceived: ${clip(JSON.stringify(s.received), 3000)}${s.said ? `\nsaid: ${clip(s.said, 1500)}` : ""}${s.tools.length ? `\nused: ${clip(JSON.stringify(s.tools), 1500)}` : ""}${s.apiError ? `\nAPI error: ${s.apiError}` : ""}`);
  console.log(`\n${r.error ? `error: ${r.error}` : `final answer: ${r.answer}`}\nchecks: ${r.results.map((x) => `${x.pass ? "ok" : "FAILED"}: ${x.check}`).join("; ")}`);
}

const LUCK = 0.05, MOST_RUNS = 12;
// How likely it is that all the failures fell on the original by chance, if the fix changed nothing (Fisher's exact test, for a fixed copy that never failed).
export function luck(fails, before, after) {
  let p = 1; for (let i = 0; i < fails; i++) p *= (before - i) / (before + after - i);
  return p;
}
const join = (a, b) => ({ ...a, repeats: a.repeats + b.repeats, passes: a.passes + b.passes, pass: a.pass && b.pass, run: a.pass ? b.run : a.run });

// The verdict comes from test results alone. "reasons" says what is missing.
export function decide({ results, changed, problems, leak, dropped }) {
  const of = (kind, version) => results.filter((r) => r.test.kind === kind && r.version === version);
  const shown = of("complaint", "original").filter((r) => !r.pass), stillBad = results.filter((r) => r.version === "fixed" && !r.pass);
  if (!of("complaint", "original").length) return { verdict: "NOT PROVEN", reasons: ["There is no complaint test yet."] };
  if (!changed) return shown.length ? { verdict: "FAULT CONFIRMED", reasons: [`${shown.map((r) => r.test.id).join(", ")} failed on the agent as it is. No fix has been made yet.`] }
    : { verdict: "NO FAULT FOUND", reasons: ["Every complaint test passes on the agent as it is."] };
  if (stillBad.length) return { verdict: "STILL BROKEN", reasons: stillBad.map((r) => `${r.test.id} passes ${r.passes} of ${r.repeats} runs with the fix.`) };
  const reasons = [...problems];
  if (!shown.length) reasons.push("No complaint test fails on the original, so nothing shows that the fix repaired anything.");
  const shaky = shown.filter((r) => { const f = of("complaint", "fixed").find((x) => x.test.id === r.test.id); return f && luck(r.repeats - r.passes, r.repeats, f.repeats) > LUCK + 1e-9; });
  for (const r of shaky) reasons.push(`${r.test.id} failed only ${r.repeats - r.passes} of ${r.repeats} runs before the fix, so passing afterwards could be luck. Write a test that shows the fault more often.`);
  if (of("attack", "fixed").length < 2) reasons.push("The fix needs at least 2 attack tests.");
  if (!of("keep", "fixed").length) reasons.push("The fix needs at least 1 keep test, to show it did not make the agent too strict.");
  if (leak) reasons.push(`The fix contains "${leak}", which comes from a test. Fix the cause, not the example.`);
  for (const id of dropped) reasons.push(`The test "${id}" failed on a version of the fix and was then changed or removed. Put it back, or explain it in "set_aside".`);
  return { verdict: reasons.length ? "NOT PROVEN" : "FIXED", reasons, shaky: shaky.map((r) => r.test.id) };
}

export async function verdict(P, o) {
  const settings = loadSettings(P), { tests, setAside } = loadTests(P), { files, problems } = changes(P, settings.protect);
  if (!tests.length) throw new Error("tests.json has no tests yet.");
  const jobs = tests.flatMap((test) => (files.length ? ["original", "fixed"] : ["original"]).map((version) => ({ test, version })));
  const repeats = Math.max(o.repeat ?? 3, 2), next = forecast(P, settings.model, jobs.length * repeats);
  if (next?.usd > ASK_ABOVE && !o.yes) throw new Error(`This verdict would take ${about(next)}. Nothing was run. Set "model" to "plan:haiku" to use far less, or ask the person and add --yes once they agree.`);
  const entry = { kind: "verdict", model: settings.model, runs: jobs.length * repeats };
  await metered(P, entry, async () => {
    let results = await runAll(P, settings, jobs, repeats, { play: o.play });
    remember(P, results);
    const keys = new Set(tests.map(testKey)), excused = new Set(setAside.filter((x) => x?.id && x?.why).map((x) => x.id));
    const dropped = [...new Set(Object.entries(readJson(P.broken)).filter(([k, id]) => !keys.has(k) && !excused.has(id)).map(([, id]) => id))];
    const judged = () => decide({ results, changed: files.length > 0, problems, leak: memorised(P, files, tests), dropped });
    let v = judged();
    // Only luck stands between this fix and FIXED: run the shaky tests more, on both copies.
    for (let ran = repeats; v.shaky?.length && v.shaky.length === v.reasons.length && ran < MOST_RUNS;) {
      const more = Math.min(ran, MOST_RUNS - ran), again = jobs.filter((j) => v.shaky.includes(j.test.id)), total = forecast(P, settings.model, entry.runs + again.length * more);
      if (total?.usd > ASK_ABOVE && !o.yes) { v.reasons.push(`More runs could settle it, but the whole verdict would then take ${about(total)}. Ask the person, and add --yes once they agree.`); break; }
      console.log(`Shaky: ${v.shaky.join(", ")}. Running ${more} more times on both copies.`);
      const extra = await runAll(P, settings, again, more, { play: o.play });
      entry.runs += again.length * more; ran += more;
      results = results.map((r) => { const e = extra.find((x) => x.test === r.test && x.version === r.version); return e ? join(r, e) : r; });
      remember(P, results); v = judged();
    }
    const at = (t, version) => { const r = results.find((x) => x.test === t && x.version === version); return r ? `${r.passes}/${r.repeats}` : "-"; };
    const count = (version) => results.filter((r) => r.version === version && r.pass).length;
    const diff = files.map((c) => unifiedDiff(c.file, c.was && String(c.was), String(c.now ?? ""))).join("");
    const text = [`VERDICT: ${v.verdict}`, ...v.reasons.map((r) => `- ${r}`), "", `Tests passed: ${count("original")} of ${tests.length} before${files.length ? `, ${count("fixed")} of ${tests.length} after` : ""}. Each ran ${repeats} times${results.some((r) => r.repeats > repeats) ? " (shaky ones more)" : ""} and must pass every time.`,
      ...tests.map((t) => `  ${t.id} [${t.kind}]: ${at(t, "original")}${files.length ? ` -> ${at(t, "fixed")}` : ""}`), ...setAside.map((x) => `  set aside: ${x.id}: ${x.why ?? "NO REASON GIVEN"}`)].join("\n");
    save(P.verdict, { verdict: v.verdict, reasons: v.reasons, fix: fingerprint(files) });
    fs.writeFileSync(P.report, `# fix-my-agent report\n\n${new Date().toISOString().slice(0, 10)}, agent played by \`${settings.model}\`\n\n\`\`\`\n${text}\n\`\`\`\n\n## Tests\n\n${tests.map((t) => `- **${t.id}** (${t.kind}): ${t.turns.map((x) => `"${x}"`).join(", then ")}\n  - ${t.expect.map(describe).join("; ")}`).join("\n")}\n${diff ? `\n## Changes\n\n\`\`\`\`diff\n${diff}\`\`\`\`\n` : ""}`);
    console.log(`${text}\n${diff ? `\nChanged: ${files.map((f) => f.file).join(", ")}\n` : ""}Report: ${P.report}`);
    for (const r of results.filter((x) => x.version === "fixed" && !x.pass)) console.log(`\n${line(r)}`);
  });
}

export function apply(P) {
  const v = readJson(P.verdict), { files } = changes(P);
  if (v.verdict !== "FIXED") throw new Error(`The last verdict was ${v.verdict}. Only a FIXED fix can be applied.`);
  if (v.fix !== fingerprint(files)) throw new Error("The fix changed after its verdict. Run \"verdict\" again.");
  for (const { file, was } of files) {
    const p = path.join(P.root, file), now = fs.existsSync(p) ? fs.readFileSync(p) : null;
    if (was ? !now?.equals(was) : now) throw new Error(`${file} changed in the project since the copy was made. Nothing was applied. Run "clean" and start again.`);
  }
  for (const { file, now } of files) { const p = path.join(P.root, file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, now); }
  console.log(`Applied to ${files.map((f) => f.file).join(", ")}.`);
}

export function clean(P) {
  if (!fs.existsSync(P.settings) && !fs.existsSync(P.original)) throw new Error("There is no fix-my-agent folder here.");
  fs.rmSync(P.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); console.log(`Deleted ${P.work}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values: o, positionals: [cmd, id] } = parseArgs({ allowPositionals: true, options: { project: { type: "string", default: "." }, on: { type: "string", default: "original" }, only: { type: "string" }, repeat: { type: "string" }, yes: { type: "boolean" }, help: { type: "boolean" } } });
    if (o.repeat !== undefined && !/^([1-9]|10)$/.test(o.repeat)) throw new Error("--repeat must be 1 to 10.");
    if (!["original", "fixed"].includes(o.on)) throw new Error("--on must be original or fixed.");
    o.repeat &&= Number(o.repeat);
    const P = paths(o.project), go = { start: () => start(P), run: () => run(P, o), show: () => show(P, id, o.on), verdict: () => verdict(P, o), apply: () => apply(P), clean: () => clean(P) }[cmd];
    if (!go || o.help) { console.log(HELP); process.exitCode = o.help ? 0 : 1; } else await go();
  } catch (e) { console.error(`fix-my-agent: ${e.message}`); process.exitCode = 1; }
}
