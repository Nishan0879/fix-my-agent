# Connecting an agent

Each test starts the agent as a new program in a throwaway copy, sends it a chat, and records every call it makes to the Claude API.

## The adapter

A small file in `.fix-my-agent/adapter/`. It reads `{"turns": ["...", "..."]}` from standard input, sends the messages one by one in the same chat, and prints `{"answer": "..."}` with the last reply as its final line. Everything in the adapter folder is placed over the copy, so paths are as if it sat in the project root.

```js
// .fix-my-agent/adapter/mend-main.js
import { createAgent } from "./src/agent.js";
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const agent = createAgent();
let answer = "";
for (const turn of JSON.parse(raw).turns) answer = await agent.send(turn);
console.log(JSON.stringify({ answer }));
```

```python
# .fix-my-agent/adapter/mend_main.py
import json, sys
from my_agent import Agent
agent, answer = Agent(), ""
for turn in json.load(sys.stdin)["turns"]:
    answer = agent.send(turn)
print(json.dumps({"answer": answer}))
```

- Call the agent the way its real entry point does: same history handling, same session, same instructions. A shortcut here can hide the very bug you are after.
- If the agent only exists inside a web server, start the server in the adapter on a free port and send requests to it, or import its handler.
- If the project uses CommonJS, write the adapter with `require`, or name it `.mjs`.

## Stand-ins for risky tools

Put a file with the same path in the adapter folder and it replaces the original during tests. Keep the same exports and the same shape of result, and let it remember what it did (a payment stand-in must know that an order was already refunded), or tests about repeated actions mean nothing. Tell the user what you replaced.

If the fault is inside a file you had to replace, move the outside call into a smaller file and replace only that one: changes to a replaced file are not tested, and the script refuses them.

## settings.json

| Field | Meaning |
|---|---|
| `run` | The command, for example `["node", "mend-main.js"]`. For Python, give the full path of the project's own interpreter, such as `.venv/bin/python` |
| `model` | `plan:haiku`, `plan:sonnet` or `plan:opus`: Claude Code plays the agent's model on the user's plan. Use `plan:haiku`, even if the agent uses a bigger model: the others can use 50 times as much of the plan, so they need the user's yes first. `api`: the real Claude API, with `ANTHROPIC_API_KEY` from the environment. Closest to real life, and it costs money |
| `env` | Harmless settings the agent needs to start, such as `{"SHOP_NAME": "Test"}`. Never put a real key here. Use a made-up value |
| `protect` | Files or folders that a fix may not touch |
| `timeoutMs` | Longest time for one test run |

The agent's Claude client must follow `ANTHROPIC_BASE_URL` and `ANTHROPIC_API_KEY`. The official SDKs do. If the code sets its own address or key, override that in the adapter.

## When it does not start

- `ERR_ACCESS_DENIED`: Node agents may only read their copy and `node_modules`, only write in their copy, and may not start other programs. Use a stand-in for the part that needs more.
- `Cannot find package`: install the project's packages first (ask the user).
- `Claude Code was not found`: set `MEND_CLAUDE_PATH` to the full path of the `claude` program.
- Agents that use another company's models are not supported. Say so plainly.
- Python and other languages run without the file limits above, so be stricter about stand-ins.
