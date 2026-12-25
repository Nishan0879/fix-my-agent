// Every sound is made here in code. Each recipe gets an audio context, where to play, a start time and a number.
const Sound = (() => {
  const NOTE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.7, 1318.5, 1568, 1760]; // C major, five notes, so nothing clashes
  const note = (n) => NOTE[Math.max(0, Math.min(NOTE.length - 1, n))];
  const tone = (c, out, t, f, dur, vol, { to, type = "sine", att = .004 } = {}) => {
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + dur); g.gain.linearRampToValueAtTime(0, t + dur + .01);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + .02);
  };
  const hiss = new WeakMap();
  const noise = (c, out, t, dur, vol, from, to, q = 1.2, att = .4) => {
    if (!hiss.has(c)) { const b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0); let s = 7; for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = s / 1073741823.5 - 1; } hiss.set(c, b); }
    const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); n.buffer = hiss.get(c); f.type = "bandpass"; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * att); g.gain.linearRampToValueAtTime(0, t + dur); n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + dur + .02);
  };
  const bell = (c, out, t, f, dur, vol) => { tone(c, out, t, f, dur, vol); tone(c, out, t, f * 2, dur * .6, vol * .3); tone(c, out, t, f * 4, dur * .2, vol * .12); };
  const make = {
    press: (c, o, t) => { tone(c, o, t, 260, .07, .22, { to: 130, type: "triangle" }); noise(c, o, t, .03, .1, 2600, 1800, 1, .1); },
    step: (c, o, t, n = 1) => { noise(c, o, t, .03, .08, 2400, 1800, 1, .1); bell(c, o, t, note(n - 1) / 2, .32, .2); },
    talk: (c, o, t) => { tone(c, o, t, 330, .13, .2, { to: 620 }); tone(c, o, t + .11, 620, .1, .1, { to: 700 }); },
    talk2: (c, o, t) => { tone(c, o, t, 330, .13, .2, { to: 620 }); tone(c, o, t + .12, 500, .28, .16, { to: 290, type: "triangle" }); },
    fly: (c, o, t) => noise(c, o, t, .75, .13, 500, 1900),
    bad: (c, o, t, n = 0) => { tone(c, o, t, 210 - n * 14, .2, .24, { to: 135, type: "triangle" }); tone(c, o, t, 105, .16, .14, { to: 70 }); },
    good: (c, o, t, n = 0) => bell(c, o, t, note(n + 2), .4, .16),
    split: (c, o, t) => { noise(c, o, t, .6, .1, 700, 2400); [0, 2, 3].forEach((n, i) => tone(c, o, t + i * .08, note(n), .22, .11)); },
    turn: (c, o, t) => { for (let i = 0; i < 3; i++) noise(c, o, t + i * .07, .025, .22, 3200, 2200, 3, .1); },
    change: (c, o, t) => { tone(c, o, t, note(0), .14, .12); tone(c, o, t + .1, note(3), .26, .14); },
    tile: (c, o, t) => tone(c, o, t, 300, .05, .13, { to: 200, type: "triangle" }),
    dotg: (c, o, t, n = 0) => tone(c, o, t, note(n % 5) , .07, .055),
    dotr: (c, o, t) => tone(c, o, t, 170, .06, .085, { to: 130, type: "triangle" }),
    stamp: (c, o, t) => { t += .16; tone(c, o, t, 150, .26, .5, { to: 48 }); noise(c, o, t, .09, .3, 900, 300, .8, .05); [0, 2, 3, 5].forEach((n, i) => bell(c, o, t + .1 + i * .07, note(n), .9, .12)); },
    fixed: (c, o, t) => { tone(c, o, t, 150, .2, .3, { to: 55 }); [0, 2, 3, 5].forEach((n, i) => bell(c, o, t + .06 + i * .07, note(n), .8, .12)); },
    wait: (c, o, t) => { bell(c, o, t, note(1) / 2, .35, .16); bell(c, o, t + .18, note(1) / 2, .5, .16); },
    calm: (c, o, t) => { bell(c, o, t, note(3) / 2, .5, .15); bell(c, o, t + .14, note(0) / 2, .7, .15); },
    copied: (c, o, t) => { bell(c, o, t, note(3), .16, .13); bell(c, o, t + .09, note(5), .4, .15); },
  };
  const chain = (c) => { const g = c.createGain(), k = c.createDynamicsCompressor(); g.gain.value = .9; k.threshold.value = -14; k.ratio.value = 4; k.attack.value = .003; k.release.value = .15; g.connect(k).connect(c.destination); return g; };
  let c, out, on = false; try { on = localStorage.getItem("sound") === "on"; } catch {}
  const wake = () => { if (!on) return; if (!c) { c = new AudioContext(); out = chain(c); } if (c.state !== "running") c.resume(); };
  addEventListener("pointerdown", wake, true); addEventListener("keydown", wake, true); // browsers stay silent until the visitor does something
  return {
    make, chain, tone, bell, noise,
    get on() { return on; }, get state() { return c?.state; },
    set(v) { on = v; try { localStorage.setItem("sound", v ? "on" : "off"); } catch {} if (v) wake(); else c?.suspend(); },
    play(name, n) { if (on && c?.state === "running" && !document.hidden) make[name](c, out, c.currentTime + .005, n); },
  };
})();
