// Adds up the tokens and cost of every AI call made while a job runs.
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

// US dollars per million tokens: input, 5-minute cache write, 1-hour cache write, cache read, output.
// From https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-24.
export const PRICES_FROM = "2026-12-24";
const PRICES = {
  "claude-fable-5-2": [8, 10, 16, 0.2, 40], "claude-mythos-5-2": [8, 10, 16, 0.2, 40],
  "claude-fable-5-1": [10, 12.5, 20, 0.25, 50], "claude-mythos-5-1": [10, 12.5, 20, 0.25, 50],
  "claude-fable-5": [10, 12.5, 20, 1, 50], "claude-mythos-5": [10, 12.5, 20, 1, 50],
  "claude-opus-5-6": [4, 5, 8, 0.2, 20], "claude-opus-5-5": [4, 5, 8, 0.2, 20],
  "claude-opus-5": [5, 6.25, 10, 0.5, 25], "claude-opus-4-8": [5, 6.25, 10, 0.5, 25], "claude-opus-4-7": [5, 6.25, 10, 0.5, 25],
  "claude-opus-4-6": [5, 6.25, 10, 0.5, 25], "claude-opus-4-5": [5, 6.25, 10, 0.5, 25],
  "claude-sonnet-5-6": [2, 2.5, 4, 0.1, 10], "claude-sonnet-5-5": [2, 2.5, 4, 0.1, 10], "claude-sonnet-5": [2, 2.5, 4, 0.2, 10],
  "claude-sonnet-4-6": [3, 3.75, 6, 0.3, 15],
  "claude-haiku-5-5": [0.1, 0.125, 0.2, 0.01, 0.5], "claude-haiku-4-5": [1, 1.25, 2, 0.1, 5],
};
const HAIKU_LONG = [0.5, 0.625, 1, 0.05, 2.5], WEB_SEARCH = 0.01;

// Turns the "usage" part of a Claude API reply into tokens and dollars. usd is null when the model's price is unknown.
export function priceUsage(model, usage) {
  const sum = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 0 };
  // One request can be billed in parts, each on its own model (a refusal that another model picked up).
  for (const u of usage.iterations?.length ? usage.iterations : [usage]) {
    const id = String(u.model ?? model).replace(/-\d{8}$/, "");
    const input = u.input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, output = u.output_tokens ?? 0;
    const hour = Math.min(write, u.cache_creation?.ephemeral_1h_input_tokens ?? 0);
    sum.input += input; sum.cacheWrite += write; sum.cacheRead += read; sum.output += output;
    const p = id === "claude-haiku-5-5" && input + write + read > 100_000 ? HAIKU_LONG : Object.hasOwn(PRICES, id) ? PRICES[id] : null;
    if (!p) { sum.usd = null; continue; }
    const extra = (usage.speed === "fast" ? 2 : 1) * (usage.inference_geo === "us" ? 1.1 : 1);
    if (sum.usd !== null) sum.usd += (input * p[0] + (write - hour) * p[1] + hour * p[2] + read * p[3] + output * p[4]) * extra / 1e6;
  }
  if (sum.usd !== null) sum.usd += (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH;
  return sum;
}

const empty = () => ({ calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 0, unpriced: 0, unknown: 0 });
// "doctor" is fix-my-agent's own thinking. "agent" is the AI the tested agent uses while its tests run.
export function newMeter() {
  const parts = { doctor: empty(), agent: empty() };
  return {
    add(who, c) { const p = parts[who]; p.calls++; for (const k of ["input", "cacheWrite", "cacheRead", "output"]) p[k] += c[k]; if (c.usd === null) p.unpriced++; else p.usd += c.usd; },
    // A call that was stopped or lost before it reported its usage. It may still have been billed.
    lost(who) { parts[who].unknown++; },
    total: () => structuredClone(parts),
  };
}

const current = new AsyncLocalStorage();
export const withMeter = (meter, fn) => current.run(meter, fn);
export const meterNow = () => current.getStore();

export const tokensOf = (p) => p.input + p.cacheWrite + p.cacheRead + p.output;
export function logCost(file, entry, cost) {
  if (!cost.doctor.calls && !cost.agent.calls && !cost.doctor.unknown && !cost.agent.unknown) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry, cost }) + "\n");
}
