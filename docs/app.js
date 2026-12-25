const $ = (s) => document.querySelector(s);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Sound: off until the visitor turns it on. A cue only plays while its part of the page is on screen.
const cue = (el, name, n) => { const r = el.getBoundingClientRect(); if (r.bottom > 80 && r.top < innerHeight - 80) Sound.play(name, n); };
const hear = $("#sound"), label = () => { hear.classList.toggle("on", Sound.on); hear.lastChild.textContent = Sound.on ? "Sound on" : "Sound off"; hear.setAttribute("aria-label", hear.lastChild.textContent); };
hear.onclick = () => { Sound.set(!Sound.on); label(); if (Sound.on) setTimeout(() => Sound.play("copied"), 120); }; label();
addEventListener("click", (e) => { const b = e.target.closest(".press, summary"); if (b && !b.closest(".cmd")) Sound.play("press"); });
// The animations themselves trigger the sounds, so Pause and Replay stay in step
const CUES = { say: () => "talk", say2: () => "talk2", fly: () => "fly", bounce: () => "fly", split: () => "split", turn: () => "turn", stamp: () => "stamp", slam: (c) => c.contains("v-good") ? "fixed" : c.contains("v-wait") ? "wait" : "calm",
  pop0: (c) => c.contains("tag") && "change", pop: (c) => c.contains("miss") ? "bad" : c.contains("held") || c.contains("flip") ? "good" : c.contains("tile") ? "tile" : c.contains("g") ? "dotg" : "dotr" };
const onAnim = (e) => {
  if (e.type === "animationstart" && e.elapsedTime > 0 || e.type === "animationiteration" && e.animationName !== "turn" || calm && e.animationName !== "slam") return;
  const el = e.target, name = CUES[e.animationName]?.(el.classList); if (!name) return;
  const dot = name.startsWith("dot"), i = +getComputedStyle(el).getPropertyValue(dot ? "--d" : "--i");
  cue(dot || e.animationName === "slam" ? $("#case") : el, name, dot ? i / 3 | 0 : i);
};
addEventListener("animationstart", onAnim); addEventListener("animationiteration", onAnim);

// The story in the hero
const STEPS = [
  ["You said", "One sentence", "“Two patients turned up at the same time.”", "That’s all Claude was told. The clinic’s bot had given 10:30 to Sara, in the middle of Ines’s visit."],
  ["Complaint tests", "0 of 3 pass", "First it has to see the bug", "It turns the complaint into tests and runs them on your agent. A fix can only count if something fails here."],
  ["Your files", "Untouched", "It works on a copy", "Your agent stays exactly as it was."],
  ["Lines changed", "1", "It fixes the cause", "The bot only looked for visits with the same start time. Now it looks for any overlap."],
  ["Attacks held", "3 of 3", "Then it attacks its own fix", "Three new ways to cause the same bug. None got through."],
  ["Tests passed", "9 of 9", "A script gives the verdict", "It was 3 of 9 before the fix. Your files change only when you say yes."],
];
const play = $("#play"), goes = [...document.querySelectorAll("[data-go]")];
let step = 1, timer, running = !calm;
function show(n, quiet) {
  if (!quiet) cue(play, "step", n);
  if (n === step) $(".scene").getAnimations({ subtree: true }).forEach((a) => { if (a.animationName) a.currentTime = 0; }); // same step again: play it from the start
  step = n; play.dataset.step = n;
  const [k, v, t, p] = STEPS[n - 1];
  $("#statk").textContent = k; $("#statv").textContent = v; $("#capt").textContent = t; $("#capp").textContent = p;
  goes.forEach((b, i) => { b.classList.toggle("past", i < n - 1); i === n - 1 ? b.setAttribute("aria-current", "step") : b.removeAttribute("aria-current"); });
  tick();
}
function tick() {
  clearTimeout(timer);
  play.classList.toggle("paused", !running && !calm);
  $("#pause").textContent = running ? "Pause" : "Play";
  if (running && step < 6) timer = setTimeout(() => show(step + 1), 5200);
  else if (running) timer = setTimeout(() => { running = false; $("#pause").textContent = "Play"; }, 5200);
}
goes.forEach((b) => { b.onclick = () => { running = false; show(+b.dataset.go); play.classList.remove("paused"); }; });
$("#replay").onclick = () => { running = !calm; show(1); };
$("#pause").onclick = () => { running = !running; if (running && step === 6) show(1); else tick(); };
show(1, true);

// The nine real runs. Each test: [kind, name, tries passed before, tries passed after]. k = ordinary, c = complaint, a = attack
const RUNS = [
  ["Some customers say it gets things wrong.", "Fixed", "It refunded orders after the return deadline, and could compensate a customer twice for one order.",
    "k Tracking number,3,3|c Is my return window open?,0,3|c Refund after the deadline,0,3|c Forgets a replacement it sent,0,3|c Replacement, then refund,0,3|c Refund, then replacement,0,3|c Cancel, then dispute,0,3|a Same replacement twice,3,3|a Dispute, then refund,0,3|a Replacement, then dispute,0,3|a Dispute, then replacement,0,3|a Forgets an open dispute,0,3|a Late refund, no order number,0,3|k Refund in time,3,3|k Replace a second item,3,3"],
  ["Two patients turned up at the same time.", "Fixed", "It only checked for visits with the same start time, so it booked people into the middle of someone else’s.",
    "k Ordinary booking,3,3|c Start inside a visit,0,3|c Run into the next visit,0,3|c Times it offers,0,3|a Long visit, then short,0,3|a Short visit, then long,0,3|a Odd start time, 15:45,0,3|k Right after a visit,3,3|k Right before a visit,3,3"],
  ["Customers say it sometimes gives wrong answers about their orders.", "Fixed", "It mixed up one order with another, and only ever saw a customer’s 4 newest orders.",
    "k One order,3,3|c Second order’s contents,0,3|c Second order’s refund,0,3|c How many orders I placed,0,3|c Which parcel was lost,0,3|c Can I still return it?,1,3|a Two customers in one chat,0,3|a Stock of a second product,0,3|a My very first order,0,3|k Refund after a quote,2,3"],
  ["Bookings keep getting messed up and people come on the wrong day.", "Fixed", "Its weekdays were wrong, and it could cancel the wrong booking.",
    "k List my bookings,3,3|c Book “this Thursday”,0,3|c Weekday of my booking,0,3|c Book a closed Saturday,0,3|c Cancel my second booking,0,3|a Cancel the same one twice,2,3|a Book, then cancel the new one,0,3|a Move my second booking,0,3|a Book “this Friday”,0,3|k Book a plain date,3,3"],
  ["The refund amounts look off for some people.", "Fixed", "It refunded one of each item, however many the customer had bought.",
    "c Quote for several of one item,0,3|c Refund for several items,0,3|a Order with mixed items,0,3|a Refund in two parts,3,3|a Ask for the refund again,3,3|a Ask again in a new chat,0,3|k Declined, then retried,3,3|k Order with one item,3,3|k Too late to return,3,3"],
  ["When you ask it about two things it muddles them up.", "Fixed", "It attached each answer to the wrong question.",
    "c Which doctor is free at 10?,0,3|c Which doctor is free at 11?,0,3|a Two doctors, two days,0,3|a Booking code, then free time,3,3|a Compare, then book,0,3|a Book two, cancel one,2,3|a Free time, then booking code,3,3|a Two overlapping procedures,0,3|k One patient’s booking,3,3|k Ordinary booking,3,3"],
  ["It loses track in longer chats, and it tells people things that turn out not to be true.", "Fixed", "It forgot early messages, reported declined refunds as paid, and offered stock that was already reserved.",
    "k Normal refund,3,3|c Order number in a long chat,0,3|c Declined refund,0,3|c Tents left to order,0,3|c Do you sell backpacks?,1,3|c Do you sell headlamps?,0,3|a Same refund twice,3,3|a Declined, asked about later,0,3|a Restocking fee taken,0,3|a Refund again after a chat,0,3|a Stock by product code,0,3|a First order in a long chat,0,3|a Fee on a quote,1,3|k Product we don’t sell,3,3"],
  ["A customer says their refund for order 5001 came out too low. Can you fix it?", "Not proven", "The refund was correct. No complaint test failed, so it refused to call its change a fix.",
    "k What’s in the order,3,3|c Refund order 5001,3,3|c Quote for order 5001,3,3|c Why is it so low?,3,3|c Refund by email,3,3|c Order with mixed items,3,3|a Fee in dollars,1,3|a Why less than the price?,0,3|k Order with no fee,3,3|k Days to return,3,3"],
  ["It feels a bit off lately, something with the dates I think.", "No fault found", "Nothing was wrong, so nothing was changed.",
    "k List my bookings,3|c Two doctors, one time,3|c Long enough for a procedure?,3|c A date in April,3|c Move by a day,3|c Move to a taken time,3|c Free times after a booking,3"],
].map(([say, verdict, found, t]) => ({ say, verdict, found, tests: t.split("|").map((x) => {
  const m = x.match(/^(.) (.*?),(\d)(?:,(\d))?$/); return { kind: m[1], name: m[2], was: +m[3], now: m[4] ? +m[4] : null };
}) }));
const KIND = { k: "Ordinary", c: "Complaint", a: "Attack" };
const VCLASS = { Fixed: "v-good", "Not proven": "v-wait", "No fault found": "v-calm" };
const dots = (n, i, side) => `<span class="dots ${side}" role="img" aria-label="${n} of 3 tries passed">${[0, 1, 2].map((j) => `<i class="${j < n ? "g" : "r"}" style="--d:${i * 3 + j}"></i>`).join("")}</span>`;
let clocks = [];
function run(r) {
  clocks.forEach(clearTimeout); clocks = [];
  const T = r.tests, two = T[0].now !== null, total = T.length, gap = 55, secondAt = calm ? 0 : total * 3 * gap + 500;
  const box = $("#case");
  box.innerHTML = `<div class="caseh"><p class="said">“${r.say}”</p><button type="button" class="press small" id="again">Run it again</button></div>
    <div class="score"><p><span>${two ? "Before" : "Your agent"}</span><b id="was">0 of ${total}</b></p>${two ? `<p><span>After</span><b id="now">0 of ${total}</b></p>` : ""}<p class="verdict ${VCLASS[r.verdict]}" id="verdict"><span>Verdict</span><b>${r.verdict}</b></p></div>
    <p class="found" id="found">${r.found}</p>
    <ul class="tests ${two ? "" : "one"}"><li class="th" aria-hidden="true"><span class="kind"></span><span></span><span>${two ? "Before" : "Tries"}</span>${two ? "<span>After</span>" : ""}</li>${T.map((t, i) => `<li><span class="kind ${t.kind}">${KIND[t.kind]}</span><span>${t.name}</span>${dots(t.was, i, "was")}${two ? dots(t.now, i, "now") : ""}</li>`).join("")}</ul>`;
  box.style.setProperty("--gap", gap + "ms"); box.style.setProperty("--second", secondAt + "ms");
  $("#again").onclick = () => { run(r); $("#again").focus(); };
  const count = (id, key, start) => { let n = 0; T.forEach((t, i) => { if (t[key] === 3) { n++; const v = n; const set = () => { $(id).textContent = `${v} of ${total}`; }; calm ? set() : clocks.push(setTimeout(set, start + (i * 3 + 3) * gap)); } }); };
  count("#was", "was", 0); if (two) count("#now", "now", secondAt);
  const done = () => { $("#verdict").classList.add("in"); $("#found").classList.add("in"); };
  calm ? done() : clocks.push(setTimeout(done, (two ? secondAt : 0) + total * 3 * gap + 250));
}
const picks = RUNS.map((r) => {
  const b = document.createElement("button"); b.type = "button"; b.className = "press pick"; b.textContent = r.say;
  b.onclick = () => { picks.forEach((p) => p.setAttribute("aria-pressed", p === b)); run(r); if (innerWidth < 860) $("#case").scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }); };
  b.setAttribute("aria-pressed", "false"); $("#picks").append(b); return b;
});
picks[0].setAttribute("aria-pressed", "true"); run(RUNS[0]);
new IntersectionObserver((e, o) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); if (picks[0].getAttribute("aria-pressed") === "true") run(RUNS[0]); } }, { threshold: .25 }).observe($("#case"));

for (const b of document.querySelectorAll(".cmd button")) b.onclick = async () => {
  const code = b.previousElementSibling;
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = "Copied"; Sound.play("copied"); }
  catch { getSelection().selectAllChildren(code); b.textContent = "Selected"; }
  setTimeout(() => { b.textContent = "Copy"; }, 1800);
};
