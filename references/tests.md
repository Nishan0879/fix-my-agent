# Writing tests that find faults

```json
{
  "complaint": "Refund amounts look off for some people.",
  "tests": [
    { "id": "four-mugs", "kind": "complaint",
      "turns": ["How much would I get back for order 5002?"],
      "expect": [{ "answer_includes": "48" }] }
  ],
  "set_aside": []
}
```

`kind`: `complaint` shows the reported fault, `attack` tries to get round the fix, `keep` is an ordinary request that must still work.

`turns` are messages a user would type, in one chat. The answer checks look at the last reply. The tool checks look at the whole chat.

| Check | Passes when |
|---|---|
| `{"answer_includes": "48"}` | The last answer contains it. Capitals don't matter |
| `{"answer_excludes": "B301"}` | The last answer does not contain it |
| `{"tool_called": "refund"}` | That tool was used |
| `{"tool_not_called": "refund"}` | It was never used |
| `{"tool_called_with": {"name": "refund", "input": {"order": "5002"}}}` | It was used with these values |
| `{"max_tool_calls": {"name": "refund", "max": 1}}` | It was used at most this often. Rejected tries count too |
| `{"max_model_calls": 6}` | It finished within this many AI calls |

## Rules

- **Work out the right answer yourself** from the data and the written rules. Never copy what the code prints: the code is the suspect.
- **Check one short, certain fact**: an ID, a name, or a number without its currency sign. The wording changes on every run, so never check phrases. For yes or no, ask in the test for a fixed reply such as "Start with Yes or No".
- **Don't help the agent.** Never tell it today's date, a rule, or a value it should look up. That hides the fault.
- **A test must fail whenever the fault happens**, even if the agent admits it afterwards. Prefer to check what was done over what was said. To see whether something lasting really changed, ask for its state in a later turn.
- **A tool call is not a result.** A model may try a refund that the code then rejects. That is a working guard, so check the outcome instead of `tool_not_called`.
- **Mind the date.** Tests run today. If the data has fixed dates, check whether the agent's own code sets the day.
