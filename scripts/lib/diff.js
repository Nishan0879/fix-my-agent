// A small unified diff, so patches work with "git apply".
export function unifiedDiff(file, a, b) {
  if (a === b) return "";
  // Each line keeps its newline, so a missing final newline is a real difference.
  const lines = (s) => s?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const A = lines(a), B = lines(b);
  const n = A.length, m = B.length;
  let s = 0; while (s < n && s < m && A[s] === B[s]) s++;
  let e = 0; while (e < n - s && e < m - s && A[n - 1 - e] === B[m - 1 - e]) e++;
  const x = A.slice(s, n - e), y = B.slice(s, m - e), ops = [];
  if (x.length * y.length > 4_000_000) { x.forEach((l) => ops.push(["-", l])); y.forEach((l) => ops.push(["+", l])); }
  else {
    const L = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { ops.push([" ", x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || L[i + 1][j] >= L[i][j + 1])) ops.push(["-", x[i++]]);
      else ops.push(["+", y[j++]]);
    }
  }
  const all = [...A.slice(0, s).map((l) => [" ", l]), ...ops, ...A.slice(n - e, n).map((l) => [" ", l])];
  const keep = new Set();
  all.forEach(([t], i) => { if (t !== " ") for (let k = i - 3; k <= i + 3; k++) if (k >= 0 && k < all.length) keep.add(k); });
  let out = a === null ? `--- /dev/null\n+++ b/${file}\n` : `--- a/${file}\n+++ b/${file}\n`;
  let la = 1, lb = 1, i = 0;
  while (i < all.length) {
    if (!keep.has(i)) { la++; lb++; i++; continue; }
    const sa = la, sb = lb; let ca = 0, cb = 0, body = "";
    while (i < all.length && keep.has(i)) {
      const [t, l] = all[i];
      body += t + (l.endsWith("\n") ? l : l + "\n\\ No newline at end of file\n");
      if (t !== "+") { ca++; la++; } if (t !== "-") { cb++; lb++; } i++;
    }
    out += `@@ -${ca ? sa : sa - 1},${ca} +${cb ? sb : sb - 1},${cb} @@\n${body}`;
  }
  return out;
}
