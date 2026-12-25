# Fix My Agent

**Your AI agent does something wrong. Say what, in your own words, and get a proven fix.**

A Claude Code skill that reproduces the problem, repairs a copy of your agent, attacks its own repair, and shows test results from before and after.

## Example

A clinic's booking bot, with one vague complaint:

```
/fix-my-agent Bookings keep getting messed up and people come on the wrong day.
```

> **VERDICT: FIXED. The bot matched weekdays to the wrong dates, and it could cancel the wrong booking.**
> **Proof:** 2 of 10 tests passed before the fix and 10 of 10 after, with each test run 3 times. The fix survived all 4 attacks.
> **Before:** "Thursday 2026-03-16" (really a Monday)
> **After:** "Thursday 2026-03-12"
> **Change:** one line in each of two files.

*A real run, shortened. The bot is a practice agent with two bugs planted in it. Claude was told only the complaint.*

## Install

In Claude Code:

```
/plugin marketplace add Nishan0879/fix-my-agent
/plugin install fix-my-agent@fix-my-agent
```

Or as a plain skill, with the short `/fix-my-agent` command:

```bash
git clone https://github.com/Nishan0879/fix-my-agent ~/.claude/skills/fix-my-agent
```

Start a new session, open your agent's folder and type what is going wrong:

```
/fix-my-agent Customers say it forgets what they told it
```

It needs [Node.js](https://nodejs.org) 22.6 or later. There is nothing else to install.

## The four verdicts

A script decides these from test runs. Claude can't talk its way to a pass.

| Verdict | Meaning |
|---|---|
| **FIXED** | Tests that failed before now pass every time, attacks did not get through, and ordinary requests still work |
| **NOT PROVEN** | It may work, but something is missing. It says what |
| **STILL BROKEN** | At least one test still fails |
| **NO FAULT FOUND** | The agent does what it should, so nothing was changed |

If you only ask for a check, a reproduced bug is reported as **FAULT CONFIRMED**.

## Why believe it

- **It has to see the bug first.** A fix counts only if a test fails on your original agent.
- **It doesn't trust luck.** AI agents don't answer the same way twice. If a complaint test fails only some of the time before the fix, it is run up to 12 times on both copies. If passing could still be luck, the verdict is NOT PROVEN.
- **It attacks its own fix.** Steps in the opposite order, the same step twice, another customer.
- **It can't cheat quietly.** A fix that contains a test's own details is refused, and so is dropping a test that caught it.
- **It leaves healthy agents alone.**

## How it did in our own trials

We planted bugs in practice agents and gave a fresh Claude session only a vague complaint, such as "Two patients turned up at the same time."

| Practice agents | Result |
|---|---|
| 6 with planted bugs (10 bugs in all) | 6 of 6 **FIXED**, every planted bug repaired |
| 2 with nothing wrong | No false repair: **NO FAULT FOUND**, and **NOT PROVEN** with "the refund is correct" |

We also tried it on a public customer-support bot that we did not build, told only "Some customers say it gets things wrong." It found that the bot refunded orders after the return deadline and could compensate a customer twice for one order. **FIXED**: 4 of 15 tests passed before and 15 of 15 after.

These are small agents, and we planted those bugs ourselves, so expect real ones to be harder. One trial hit a plan limit halfway and was run again from the start.

## Your code and keys

- Your files change only after you have seen the fix and said yes. Work happens in a git-ignored `.fix-my-agent` folder.
- `.env` and key files are not copied, and your agent gets a throwaway key during tests.
- **Tests really run your agent.** The skill is told to replace tools that charge cards, send messages or touch live data with harmless stand-ins, but the script does not block the network. Check what it replaced before you agree to the first run.
- Your code is read by Claude, as with anything you do in Claude Code. Nothing is sent to the author of this skill.

## What it costs

The skill is free. It uses your Claude plan, and by default Claude Haiku plays your agent's model, so you need no API key. To test with your agent's real model, use your own key. Every answer shows the AI calls it took to run your agent.

In our trials on small agents, a repair took about 8 to 25 minutes and 270 to 1,250 AI calls by Haiku, on top of Claude's own work. On a Pro plan, count on roughly a tenth of a 5-hour limit. Large agents take more. The script works out what a verdict will use, and stops to ask before an expensive one.

## Limits

- For agents that call the Claude API through the official SDK, or anything that follows `ANTHROPIC_BASE_URL`. Agents on other companies' models don't work.
- Tried on JavaScript agents, on Windows. Python, macOS and Linux should work but have not been tried yet.
- A stand-in model behaves a little differently from your real one.
- FIXED means it survived these tests. It is strong evidence, not a guarantee.

## License

MIT
