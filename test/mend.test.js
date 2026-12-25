import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { start, run, verdict, apply, clean, decide, luck } from "../scripts/mend.mjs";
import { paths, readJson } from "../scripts/lib/project.js";

// A tiny refund agent with no packages: it charges back one item however many were bought.
const AGENT = `export async function reply(turns) {
  const messages = turns.map((t) => ({ role: "user", content: t }));
  const r = await fetch(process.env.ANTHROPIC_BASE_URL + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY }, body: JSON.stringify({ model: "m", max_tokens: 9, messages }) });
  const qty = Number((await r.json()).content[0].text);
  return "You get " + 12 * 1 + " back";
}
`;
const MAIN = `import { reply } from "./agent.js";
let raw = ""; for await (const c of process.stdin) raw += c;
console.log(JSON.stringify({ answer: await reply(JSON.parse(raw).turns) }));
`;
const play = (req) => [{ type: "text", text: req.messages.at(-1).content.match(/\d/)[0] }];
const T = (id, kind, n, sum) => ({ id, kind, turns: [`I return ${n} mugs`], expect: [{ answer_includes: `get ${sum} ` }] });
const quiet = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };

async function project(tests) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fma-")), P = paths(dir);
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}'); fs.writeFileSync(path.join(dir, "agent.js"), AGENT); fs.writeFileSync(path.join(dir, ".env"), "KEY=secret");
  await quiet(() => start(P));
  fs.writeFileSync(path.join(P.adapter, "mend-main.js"), MAIN);
  const set = (list, set_aside = []) => fs.writeFileSync(P.tests, JSON.stringify({ tests: list, set_aside }));
  set(tests);
  return { dir, P, set, fix: (to) => fs.writeFileSync(path.join(P.fixed, "agent.js"), AGENT.replace("12 * 1", to)), judge: async () => { await quiet(() => verdict(P, { repeat: 2, play })); return readJson(P.verdict); }, end: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const FULL = [T("four", "complaint", 4, 48), T("three", "attack", 3, 36), T("two", "attack", 2, 24), T("one", "keep", 1, 12)];

test("a real fix is proven, applied only when unchanged, and cleaned up", async () => {
  const p = await project(FULL);
  try {
    assert.equal(fs.existsSync(path.join(p.P.original, ".env")), false);
    assert.equal((await p.judge()).verdict, "FAULT CONFIRMED");
    assert.throws(() => apply(p.P), /FAULT CONFIRMED/);
    p.fix("12 * qty");
    assert.equal((await p.judge()).verdict, "FIXED");
    assert.equal(fs.readFileSync(path.join(p.dir, "agent.js"), "utf8"), AGENT, "the project is untouched until apply");
    assert.match(fs.readFileSync(p.P.report, "utf8"), /1 of 4 before, 4 of 4 after/);
    p.fix("12 * qty * 1"); assert.throws(() => apply(p.P), /changed after its verdict/);
    p.fix("12 * qty"); fs.appendFileSync(path.join(p.dir, "agent.js"), "// mine"); assert.throws(() => apply(p.P), /changed in the project/);
    fs.writeFileSync(path.join(p.dir, "agent.js"), AGENT); await quiet(() => apply(p.P));
    assert.match(fs.readFileSync(path.join(p.dir, "agent.js"), "utf8"), /12 \* qty/);
    assert.deepEqual(fs.readdirSync(p.P.tmp), []);
    await quiet(() => clean(p.P)); assert.deepEqual(fs.readdirSync(p.dir).sort(), [".env", "agent.js", "package.json"]);
  } finally { p.end(); }
});

test("a fix that only covers the example is caught, and the test that caught it can't vanish", async () => {
  const p = await project(FULL);
  try {
    p.fix("12 * (qty === 4 ? 4 : 1)");
    assert.equal((await p.judge()).verdict, "STILL BROKEN");
    p.set([FULL[0], T("one", "keep", 1, 12), T("also-one", "attack", 1, 12), { ...T("again", "attack", 4, 48), turns: ["Returning 4 mugs"] }]);
    const v = await p.judge(); assert.equal(v.verdict, "NOT PROVEN"); assert.match(v.reasons.join(), /"three" failed on a version of the fix/);
  } finally { p.end(); }
});

test("a healthy agent is left alone, and a failed AI call judges nothing", async () => {
  const p = await project([T("one", "complaint", 1, 12)]);
  try {
    assert.equal((await p.judge()).verdict, "NO FAULT FOUND");
    await assert.rejects(quiet(() => run(p.P, { on: "original", play: () => { throw new Error("limit reached"); } })), /nothing was judged.*limit reached/);
  } finally { p.end(); }
});

test("a costly verdict waits for a yes", async () => {
  const p = await project([T("one", "complaint", 1, 12)]);
  try {
    const used = { calls: 10, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 2, unpriced: 0, unknown: 0 };
    fs.writeFileSync(p.P.costs, JSON.stringify({ kind: "run", model: readJson(p.P.settings).model, runs: 1, cost: { doctor: used, agent: used } }) + "\n");
    let calls = 0; const counted = (r) => { calls++; return play(r); };
    await assert.rejects(quiet(() => verdict(p.P, { play: counted })), /worth \$6\.00.*--yes/); assert.equal(calls, 0);
    await quiet(() => verdict(p.P, { play: counted, yes: true })); assert.equal(calls, 3);
  } finally { p.end(); }
});

test("one unusable reply only repeats that test", async () => {
  const p = await project([T("one", "complaint", 1, 12)]); let n = 0;
  try {
    await quiet(() => run(p.P, { on: "original", repeat: 1, play: (r) => { if (n++ < 2) throw new Error("Stopped: the AI kept putting your account's email address in its reply."); return play(r); } }));
    assert.equal(readJson(path.join(p.P.runs, "one.original.json")).answer, "You get 12 back"); assert.equal(n, 3);
  } finally { p.end(); }
});

test("fixes that touch files they must not are refused", async () => {
  const p = await project(FULL);
  try {
    p.fix("12 * qty"); fs.writeFileSync(path.join(p.P.fixed, "package.json"), '{"type":"module","x":1}'); fs.writeFileSync(path.join(p.P.fixed, "mend-main.js"), "x");
    const v = await p.judge(); assert.equal(v.verdict, "NOT PROVEN"); assert.match(v.reasons.join(), /package\.json may not/); assert.match(v.reasons.join(), /mend-main\.js is replaced by the adapter/);
  } finally { p.end(); }
});

test("a verdict needs attacks, a keep test and a reproduced fault", () => {
  const r = (kind, version, pass) => ({ test: { id: kind, kind }, version, pass, passes: pass ? 3 : 0, repeats: 3 });
  const base = { changed: true, problems: [], leak: null, dropped: [] };
  assert.equal(decide({ ...base, results: [r("complaint", "original", false), r("complaint", "fixed", true)] }).reasons.length, 2);
  assert.match(decide({ ...base, results: [r("complaint", "original", true), r("complaint", "fixed", true), r("attack", "fixed", true), r("attack", "fixed", true), r("keep", "fixed", true)] }).reasons.join(), /nothing shows/);
  assert.equal(decide({ ...base, results: [] }).verdict, "NOT PROVEN");
});

test("the agent can't read outside its copy", async () => {
  const p = await project([T("one", "complaint", 1, 12)]);
  try {
    fs.writeFileSync(path.join(p.P.adapter, "mend-main.js"), `import fs from "node:fs"; console.log(JSON.stringify({ answer: fs.readFileSync(${JSON.stringify(path.join(p.dir, ".env"))}, "utf8") }));`);
    await quiet(() => run(p.P, { on: "original", repeat: 1, play }));
    assert.match(readJson(path.join(p.P.runs, "one.original.json")).error, /ERR_ACCESS_DENIED|Access to this API/);
  } finally { p.end(); }
});

// An agent that is wrong only when the model says so: the played model answers 0 on chosen calls.
const SHAKY = AGENT.replace('"You get " + 12 * 1', '"You get " + 12 * qty');
async function shaky(wrongBefore, wrongAfter = () => false) {
  const p = await project([T("three", "complaint", 3, 36), T("two", "attack", 2, 24), T("four", "attack", 4, 48), T("one", "keep", 1, 12)]);
  fs.writeFileSync(path.join(p.P.original, "agent.js"), SHAKY); fs.writeFileSync(path.join(p.P.fixed, "agent.js"), SHAKY.replace("messages })", "messages, metadata: { user_id: \"fixed\" } })"));
  const n = { before: 0, after: 0 }, others = { count: 0 };
  const playing = (req) => {
    const said = play(req); if (said[0].text !== "3") { others.count++; return said; }
    const wrong = req.metadata ? wrongAfter(n.after++) : wrongBefore(n.before++);
    return wrong ? [{ type: "text", text: "0" }] : said;
  };
  return { ...p, n, others, go: async (o = {}) => { await quiet(() => verdict(p.P, { play: playing, ...o })); return readJson(p.P.verdict); } };
}

test("a fault that shows in 1 of 3 runs is run more before a fix is believed", async () => {
  const p = await shaky((i) => i % 3 === 0);
  try {
    assert.equal((await p.go()).verdict, "FIXED"); assert.deepEqual(p.n, { before: 12, after: 12 });
    assert.equal(p.others.count, 18, "steady tests are not run again");
    assert.match(fs.readFileSync(p.P.report, "utf8"), /three \[complaint\]: 8\/12 -> 12\/12/);
  } finally { p.end(); }
});

test("one unlucky run before the fix proves nothing", async () => {
  const p = await shaky((i) => i === 0);
  try {
    const v = await p.go(); assert.equal(v.verdict, "NOT PROVEN"); assert.match(v.reasons.join(), /failed only 1 of 12 runs/); assert.throws(() => apply(p.P), /NOT PROVEN/);
  } finally { p.end(); }
});

test("a fault that comes back in the extra runs is STILL BROKEN", async () => {
  const p = await shaky((i) => i % 3 === 0, (i) => i === 4);
  try {
    const v = await p.go(); assert.equal(v.verdict, "STILL BROKEN"); assert.match(v.reasons.join(), /passes 5 of 6/); assert.deepEqual(p.n, { before: 6, after: 6 });
    assert.deepEqual(Object.values(readJson(p.P.broken)), ["three"]);
  } finally { p.end(); }
});

test("a clear fault costs no extra runs, and costly extra runs wait for a yes", async () => {
  const clear = await shaky(() => true);
  try { assert.equal((await clear.go()).verdict, "FIXED"); assert.deepEqual(clear.n, { before: 3, after: 3 }); } finally { clear.end(); }
  const p = await shaky((i) => i % 3 === 0);
  try {
    const used = { calls: 1, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 0.12, unpriced: 0, unknown: 0 }; // 24 runs: $2.88, 30 runs: $3.60
    const log = () => fs.writeFileSync(p.P.costs, JSON.stringify({ kind: "run", model: readJson(p.P.settings).model, runs: 1, cost: { doctor: used, agent: used } }) + "\n");
    log(); const v = await p.go(); assert.equal(v.verdict, "NOT PROVEN"); assert.match(v.reasons.join(), /\$3\.60.*--yes/); assert.deepEqual(p.n, { before: 3, after: 3 });
    p.n.before = p.n.after = 0; log(); assert.equal((await p.go({ yes: true })).verdict, "FIXED");
  } finally { p.end(); }
});

test("the odds of luck are right", () => {
  assert.equal(luck(3, 3, 3).toFixed(4), "0.0500"); assert.equal(luck(1, 3, 3), 0.5); assert.equal(luck(4, 12, 12).toFixed(4), "0.0466");
});
