// A local stand-in for the Claude API. The agent talks to it, it records every
// step, and passes the request on. The agent never holds the real API key.
import http from "node:http";
import { randomUUID } from "node:crypto";

const UPSTREAM = "https://api.anthropic.com";
const MAX_BODY = 20_000_000;

async function readBody(req) {
  const parts = []; let n = 0;
  for await (const p of req) { n += p.length; if (n > MAX_BODY) throw new Error("request too large"); parts.push(p); }
  return Buffer.concat(parts).toString("utf8");
}

export async function startRecorder({ model, maxCalls = 40, upstream = UPSTREAM, apiKey = process.env.ANTHROPIC_API_KEY }) {
  const token = randomUUID();
  const calls = [], stop = new AbortController();
  let trouble = null, lastTrouble = null;
  const server = http.createServer(async (req, res) => {
    const fail = (code, type, message) => {
      if (res.headersSent) return res.end();
      res.writeHead(code, { "content-type": "application/json", "x-should-retry": "false" });
      res.end(JSON.stringify({ type: "error", error: { type, message } }));
    };
    try {
      const sent = req.headers["x-api-key"] ?? String(req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (sent !== token) return fail(401, "authentication_error", "unknown caller");
      const url = new URL(req.url, "http://local");
      if (req.method !== "POST" || !url.pathname.startsWith("/v1/messages")) return fail(404, "not_found_error", "only /v1/messages is supported");
      const text = await readBody(req);
      const request = JSON.parse(text);
      if (calls.length >= maxCalls) return fail(400, "invalid_request_error", `fix-my-agent stopped this run after ${maxCalls} AI calls`);
      const call = { request, response: null, status: 200 };
      calls.push(call);

      if (typeof model === "function") {
        const problem = invalidHistory(request.messages);
        if (problem) { call.status = 400; call.response = { error: problem }; return fail(400, "invalid_request_error", problem); }
        let content;
        try { content = await model(request, { signal: stop.signal }); }
        catch (e) { if (!stop.signal.aborted) trouble ??= e.message; call.status = 500; call.response = { error: e.message }; return fail(500, "api_error", e.message); }
        const message = {
          id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: request.model, content,
          stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
        call.response = message;
        if (request.stream) { res.writeHead(200, { "content-type": "text/event-stream" }); return res.end(toStream(message)); }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(message));
      }

      if (!apiKey) return fail(401, "authentication_error", "fix-my-agent has no Claude API key, so it cannot run this agent");
      const headers = { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": req.headers["anthropic-version"] ?? "2023-06-01" };
      if (req.headers["anthropic-beta"]) headers["anthropic-beta"] = req.headers["anthropic-beta"];
      const up = await fetch(upstream + url.pathname + url.search, { method: "POST", headers, body: text });
      const body = await up.text();
      call.status = up.status;
      // Bad keys, limits and outages are our problem, not a fault in the agent.
      if ([401, 403, 429].includes(up.status) || up.status >= 500) lastTrouble = `The Claude API said: ${up.status}`; else lastTrouble = null;
      call.response = request.stream && up.ok ? fromStream(body) : JSON.parse(body);
      const out = { "content-type": up.headers.get("content-type") ?? "application/json" };
      for (const h of ["retry-after", "request-id"]) if (up.headers.get(h)) out[h] = up.headers.get(h);
      res.writeHead(up.status, out);
      res.end(body);
    } catch (e) { fail(500, "api_error", e.message); }
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
  return {
    url: `http://127.0.0.1:${server.address().port}`, token, calls, trouble: () => trouble ?? lastTrouble,
    close: () => new Promise((ok) => { stop.abort(); server.close(ok); server.closeAllConnections(); }),
  };
}

// The real API rejects unanswered or orphaned tool calls, so the practice model does too.
function invalidHistory(messages) {
  if (!Array.isArray(messages) || !messages.length) return "messages: at least one message is required";
  if (messages[0].role !== "user") return "messages: first message must use the user role";
  for (let i = 0; i < messages.length; i++) {
    const blocks = Array.isArray(messages[i].content) ? messages[i].content : [];
    const uses = blocks.filter((b) => b.type === "tool_use").map((b) => b.id);
    const next = Array.isArray(messages[i + 1]?.content) ? messages[i + 1].content : [];
    const answered = new Set(next.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id));
    const missing = uses.filter((id) => !answered.has(id));
    if (missing.length) return `messages.${i}: tool_use ids were found without tool_result blocks immediately after: ${missing.join(", ")}`;
    const prev = Array.isArray(messages[i - 1]?.content) ? messages[i - 1].content : [];
    const asked = new Set(prev.filter((b) => b.type === "tool_use").map((b) => b.id));
    for (const b of blocks) if (b.type === "tool_result" && !asked.has(b.tool_use_id))
      return `messages.${i}: unexpected tool_use_id found in tool_result blocks: ${b.tool_use_id}`;
  }
  return null;
}

function toStream(m) {
  const ev = [{ type: "message_start", message: { ...m, content: [], stop_reason: null } }];
  m.content.forEach((b, index) => {
    const tool = b.type === "tool_use";
    ev.push({ type: "content_block_start", index, content_block: tool ? { ...b, input: {} } : { type: "text", text: "" } },
      { type: "content_block_delta", index, delta: tool ? { type: "input_json_delta", partial_json: JSON.stringify(b.input) } : { type: "text_delta", text: b.text } },
      { type: "content_block_stop", index });
  });
  ev.push({ type: "message_delta", delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: m.usage }, { type: "message_stop" });
  return ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

export function fromStream(sse) {
  const msg = { content: [] };
  for (const line of sse.split("\n")) {
    if (!line.startsWith("data:")) continue;
    let e; try { e = JSON.parse(line.slice(5)); } catch { continue; }
    if (e.type === "message_start") Object.assign(msg, e.message, { content: [] });
    if (e.type === "content_block_start") msg.content[e.index] = { ...e.content_block, _json: "" };
    if (e.type === "content_block_delta") {
      const b = msg.content[e.index];
      if (e.delta.type === "text_delta") b.text = (b.text ?? "") + e.delta.text;
      if (e.delta.type === "input_json_delta") b._json += e.delta.partial_json;
    }
    if (e.type === "content_block_stop") {
      const b = msg.content[e.index];
      if (b._json) { try { b.input = JSON.parse(b._json); } catch { b.input = { invalid_json: b._json }; } }
      delete b._json;
    }
    if (e.type === "message_delta") { Object.assign(msg, e.delta); msg.usage = { ...msg.usage, ...e.usage }; }
  }
  return msg;
}
