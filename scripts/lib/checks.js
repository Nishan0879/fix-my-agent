// Decides pass or fail from what the agent said and did. No AI judgement involved.
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ");
const matches = (want, got) => Object.entries(want).every(([k, v]) =>
  v !== null && typeof v === "object" ? got?.[k] && matches(v, got[k]) : String(got?.[k]) === String(v));

export function describe(x) {
  const [k, v] = Object.entries(x)[0];
  return {
    answer_includes: () => `The answer mentions "${v}"`,
    answer_excludes: () => `The answer does not mention "${v}"`,
    tool_called: () => `It uses the ${v} tool`,
    tool_not_called: () => `It does not use the ${v} tool`,
    max_model_calls: () => `It finishes within ${v} AI calls`,
    tool_called_with: () => `It calls ${v.name} with ${JSON.stringify(v.input)}`,
    max_tool_calls: () => `It calls ${v.name} at most ${v.max} time${v.max === 1 ? "" : "s"}`,
  }[k]();
}

export function judge(expect, run) {
  const answer = norm(run.answer ?? "");
  const calls = run.toolCalls;
  const results = expect.map((x) => {
    const [k, v] = Object.entries(x)[0];
    const pass = {
      answer_includes: () => answer.includes(norm(v)),
      answer_excludes: () => !answer.includes(norm(v)),
      tool_called: () => calls.some((c) => c.name === v),
      tool_not_called: () => !calls.some((c) => c.name === v),
      max_model_calls: () => run.modelCalls <= v,
      tool_called_with: () => calls.some((c) => c.name === v.name && matches(v.input ?? {}, c.input)),
      max_tool_calls: () => calls.filter((c) => c.name === v.name).length <= v.max,
    }[k]();
    return { check: describe(x), pass };
  });
  // A crash or timeout is a failure even if every check would hold on an empty answer.
  if (run.error) results.unshift({ check: "The agent finishes without crashing", pass: false });
  return { pass: results.every((r) => r.pass), results };
}
