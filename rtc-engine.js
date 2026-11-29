// Motores portados a JavaScript a partir de RTCV (CorruptCore), licencia MIT, Copyright (c) 2018-2020 Phil Girard & Daniel Barreiro. Ver LICENSE-RTCV.txt
// Adaptación: el "dominio" es un tramo del savestate y las direcciones son relativas al bloque de memoria.
const RTC = (() => {
  const rnd = n => Math.floor(Math.random() * n);
  const MAX = p => (1n << BigInt(p * 8)) - 1n;
  function domain(s) {
    if (String.fromCharCode(...s.subarray(0, 7)) === "RASTATE") {
      let p = 8;
      while (p + 8 <= s.length) {
        const tag = String.fromCharCode(...s.subarray(p, p + 4));
        const len = (s[p+4] | s[p+5] << 8 | s[p+6] << 16 | s[p+7] << 24) >>> 0;
        if (tag === "MEM ") return [p + 8, Math.min(s.length, p + 8 + len)];
        p += 8 + ((len + 7) & ~7);
      }
    }
    return [0, s.length];
  }
  // ranges: [[desde%, hasta%], ...] -> [[inicio, fin]] en bytes
  function domains(s, ranges) {
    const [a, b] = domain(s), len = b - a;
    const at = x => a + (Math.floor(len * x / 100) & ~7); // múltiplo de 8 para no romper la alineación
    return ranges.map(([x, y]) => [at(x), at(y)]).filter(d => d[1] - d[0] >= 64);
  }
  const bytes = (s, a, n) => Array.from(s.subarray(a, a + n));
  const randomBytes = n => Array.from({length: n}, () => rnd(256));
  const fromInt = (v, n) => Array.from({length: n}, (_, i) => Number((v >> BigInt(8 * i)) & 255n));
  const toInt = b => b.reduceRight((v, x) => (v << 8n) | BigInt(x), 0n);
  const addTilt = (b, t) => t ? fromInt(BigInt.asUintN(b.length * 8, toInt(b) + BigInt(t)), b.length) : b.slice();
  function inRange(min, max, n) { // aleatorio inclusivo de hasta 64 bits
    let lo = BigInt(min), hi = BigInt(max); if (hi > MAX(n)) hi = MAX(n); if (lo > hi) lo = hi;
    return fromInt(lo + toInt(randomBytes(12)) % (hi - lo + 1n), n);
  }
  // Listas en formato RTCV: un valor hexadecimal por línea, escrito en big endian
  function parseList(text) {
    const values = text.split(/\r?\n/).map(l => l.trim().replace(/^0x/i, "")).filter(l => l && l.length % 2 === 0 && /^[0-9a-f]+$/i.test(l))
      .map(l => l.match(/../g).map(h => parseInt(h, 16)).reverse());
    if (!values.length) throw new Error("La lista no tiene valores hexadecimales válidos");
    const precision = values[0].length;
    const same = values.filter(v => v.length === precision);
    return {precision, values: same, keys: new Set(same.map(v => v.join()))};
  }
  const floats = a => a.map(f => { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, f); return d.getUint32(0).toString(16).padStart(8, "0"); }).join("\n");
  const LISTS = {
    "Float 1.0": parseList(floats([1])),
    "Float 0.5 / 1 / 2": parseList(floats([0.5, 1, 2, -0.5, -1, -2])),
    "Float enteros": parseList(floats([1,2,3,4,5,8,10,16,32,64,100,128,256,-1,-2,-4,-8])),
    "Float extremos": parseList(floats([0, 0.001, 0.1, 0.99, 1.01, 10, 1000, 65536, -1000])),
    "16 bits comunes": parseList("0000\n0001\n0010\n0100\n7FFF\n8000\nFFFF")
  };
  const listAs = (l, p) => { const v = l.values[rnd(l.values.length)].slice(0, p); while (v.length < p) v.push(0); return v; };

  function aligned(d, raw, p, alignment) {
    let a = d[0] + (raw - d[0]) - ((raw - d[0]) % p) + (alignment % p);
    if (a > d[1] - p) a -= p;
    return Math.max(d[0], a);
  }
  const pickAddr = (d, p, al) => aligned(d, d[0] + rnd(d[1] - d[0] - p), p, al);
  const target = (ds, p, al) => pickAddr(ds[rnd(ds.length)], p, al);

  const unit = o => Object.assign({source: "value", value: null, tilt: 0, src: 0, store: "once", time: "pre", delay: 0, life: 1, loop: false}, o);

  function generateUnit(s, ds, d, o) {
    const e = o.engine;
    const list = name => { const l = LISTS[name]; if (!l) throw new Error("Elige una lista válida"); return l; };
    if (e === "vector") {
      const lim = list(o.limiterList), p = o.unlockPrecision ? o.precision : lim.precision, a = pickAddr(d, p, o.alignment);
      if (!lim.keys.has(bytes(s, a, p).join())) return [];
      return [unit({a, n: p, value: listAs(list(o.valueList), p)})];
    }
    if (e === "cluster") {
      const lim = list(o.clusterList), p = lim.precision, k = o.chunkSize, a = pickAddr(d, p, o.alignment);
      if (a + k * p > d[1]) return [];
      const back = o.clusterDir === "Backwards", src = back ? k - 1 : 0;
      const match = j => lim.keys.has(bytes(s, a + j * p, p).join());
      if (o.filterAll ? !Array.from({length: k}, (_, j) => j).every(match) : !match(src)) return [];
      const c = Array.from({length: k}, (_, j) => bytes(s, a + j * p, p));
      if (o.method === "Reverse") c.reverse();
      else if (o.method === "Rotate Forwards") for (let i = 0; i < o.modifier; i++) c.unshift(c.pop());
      else if (o.method === "Rotate Backwards") for (let i = 0; i < o.modifier; i++) c.push(c.shift());
      else if (o.method === "Overwrite") { const v = c[src]; c.fill(v); }
      else for (let n = c.length - 1; n > 0; n--) { const j = rnd(n + 1); [c[n], c[j]] = [c[j], c[n]]; }
      return o.splitUnits ? c.map((v, j) => unit({a: a + j * p, n: p, value: v})) : [unit({a, n: p * k, value: c.flat()})];
    }
    const p = o.precision, a = pickAddr(d, p, o.alignment), base = {a, n: p};
    if (e === "nightmare") {
      let type = "set";
      if (o.algo === "TILT") type = ["add", "sub"][rnd(2)];
      if (o.algo === "RANDOMTILT") type = ["add", "sub", "set"][rnd(3)];
      return [unit(type === "set" ? {...base, value: inRange(o.min, o.max, p)} : {...base, source: "store", src: a, tilt: type === "add" ? 1 : -1})];
    }
    if (e === "hellgenie") return [unit({...base, value: inRange(o.min, o.max, p), life: 0})];
    if (e === "distortion") return [unit({...base, source: "store", src: a, time: "imm", delay: o.distortionDelay})];
    if (e === "freeze") return [unit({...base, source: "store", src: a, life: 0})];
    if (e === "pipe") return [unit({...base, source: "store", src: target(ds, p, o.alignment), store: "continuous", life: 0})];
    if (e === "custom") {
      const c = {...base, delay: o.delay, life: o.lifetime, loop: o.loop, tilt: o.tilt,
        limiter: o.customLimiter || null, limiterTime: o.limiterTime, inverted: o.inverted};
      if (c.limiter && c.limiterTime === "GENERATE" && !passes(s, {...c, a}, list(c.limiter))) return [];
      if (o.unitSource === "STORE") Object.assign(c, {source: "store", store: o.storeType.toLowerCase(), time: o.storeTime === "IMMEDIATE" ? "imm" : "pre",
        src: o.storeAddress === "RANDOM" ? target(ds, p, o.alignment) : a});
      else c.value = o.valueSource === "VALUELIST" ? listAs(list(o.customValueList), p) : o.valueSource === "RANGE" ? inRange(o.min, o.max, p) : randomBytes(p);
      return [unit(c)];
    }
    throw new Error("Engine desconocido");
  }
  function passes(s, u, list) {
    const match = list.keys.has(bytes(s, u.a, list.precision).join());
    return u.inverted ? !match : match;
  }
  const PERSISTENT = o => ["hellgenie", "freeze", "pipe"].includes(o.engine) || (o.engine === "custom" && o.lifetime === 0);

  // Blast Radius
  function generate(s, o) {
    const ds = domains(s, o.ranges);
    if (!ds.length) throw new Error("Selecciona al menos un dominio de memoria suficientemente grande");
    const intensity = PERSISTENT(o) ? Math.min(o.intensity, o.maxInfinite) : o.intensity;
    const layer = [];
    const shoot = (d, times) => { for (let i = 0; i < times; i++) layer.push(...generateUnit(s, ds, d, o)); };
    const any = () => ds[rnd(ds.length)];
    const size = d => d[1] - d[0];
    if (o.radius === "CHUNK") shoot(any(), intensity);
    else if (o.radius === "BURST") for (let j = 0; j < 10; j++) shoot(any(), Math.floor(intensity / 10));
    else if (o.radius === "EVEN") ds.forEach(d => shoot(d, Math.floor(intensity / ds.length)));
    else if (o.radius === "PROPORTIONAL") { const total = ds.reduce((n, d) => n + size(d), 0); ds.forEach(d => shoot(d, Math.round(intensity * size(d) / total))); }
    else if (o.radius === "NORMALIZED") { const big = Math.max(...ds.map(size)); ds.forEach(d => shoot(d, Math.ceil(intensity / Math.floor(big / size(d))))); }
    else for (let i = 0; i < intensity; i++) shoot(any(), 1);
    return layer;
  }
  // Ejecución: cada unidad activa guarda su estado de trabajo
  const fits = (s, u) => u.a + u.n <= s.length && (u.source !== "store" || u.src + u.n <= s.length);
  function activate(s, layer, frame) {
    return layer.filter(u => fits(s, u)).map(u => {
      const w = {...u, start: frame + u.delay, backup: null, ran: 0};
      if (u.source === "store" && u.store === "once" && u.time === "imm") w.backup = bytes(s, u.src, u.n);
      return w;
    });
  }
  // Modifica s en el sitio. Devuelve {units, changed}
  function step(s, units, frame) {
    let changed = false; const alive = [];
    for (const w of units) {
      if (frame < w.start) { alive.push(w); continue; }
      let skip = false;
      if (w.limiter && w.limiterTime !== "GENERATE" && (w.limiterTime === "EXECUTE" || !w.ran)) {
        skip = !passes(s, w, LISTS[w.limiter]);
        if (skip && w.limiterTime === "PREEXECUTE") continue;
      }
      if (!skip) {
        let v;
        if (w.source === "value") v = addTilt(w.value, w.tilt);
        else {
          if (w.store === "continuous") v = addTilt(bytes(s, w.src, w.n), w.tilt);
          else { if (!w.backup) w.backup = bytes(s, w.src, w.n); v = addTilt(w.backup, w.tilt); }
        }
        s.set(v, w.a); changed = true;
      }
      w.ran++;
      if (w.life === 0 || frame - w.start + 1 < w.life) alive.push(w);
      else if (w.loop) { w.start = frame + Math.max(1, w.delay); w.backup = null; w.ran = 0; alive.push(w); }
    }
    return {units: alive, changed};
  }
  // Reroll: nuevos valores u orígenes para las mismas direcciones
  function reroll(layer, s, ranges) {
    const ds = domains(s, ranges);
    return layer.map(u => u.source === "value" ? {...u, value: randomBytes(u.n)}
      : u.src !== u.a && ds.length ? {...u, src: target(ds, u.n, u.a % u.n)} : {...u});
  }
  return {domain, domains, parseList, LISTS, generate, activate, step, reroll, PERSISTENT};
})();
if (typeof module !== "undefined") module.exports = RTC;
