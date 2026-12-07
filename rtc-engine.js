// Motores portados a JavaScript a partir de RTCV (CorruptCore), licencia MIT, Copyright (c) 2018-2020 Phil Girard & Daniel Barreiro. Ver LICENSE-RTCV.txt
// Adaptación: un "dominio" es un área de memoria localizada dentro del savestate (o un tramo %), con direcciones relativas a su inicio.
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
  // Mapas de memoria: dónde guarda cada núcleo sus áreas dentro del savestate
  const text = (s, a, n) => String.fromCharCode(...s.subarray(a, a + n));
  const le32 = (s, p) => (s[p] | s[p+1] << 8 | s[p+2] << 16 | s[p+3] << 24) >>> 0;
  // [id, nombre, inicio, tamaño, "main" (por defecto) | "bus" (RAM visible por la CPU) | ""]
  const D = (id, name, a, n, kind = "") => ({id, name, a, n, main: kind === "main", bus: kind !== ""});
  const MAPS = {
    nes(s, m) { // FCEUmm
      if (text(s, m, 3) !== "FCS") return null;
      const found = {};
      for (let p = m + 16; p + 5 <= s.length;) {
        const end = p + 5 + le32(s, p + 1);
        for (let q = p + 5; q + 8 <= end && end <= s.length; q += 8 + le32(s, q + 4)) {
          const key = text(s, q, 4).replace(/\0+$/, "");
          if (!found[key]) found[key] = [q + 8, le32(s, q + 4)];
        }
        p = end;
      }
      return [["RAM", "RAM", "RAM principal", "main"], ["WRAM", "WRAM", "RAM del cartucho", "bus"], ["NTAR", "VRAM", "nametables (fondos)", ""],
        ["PRAM", "PALRAM", "paletas", ""], ["SPRA", "OAM", "sprites", ""], ["CHRR", "CHR-RAM", "gráficos", ""]]
        .filter(([k]) => found[k]).map(([k, id, desc, kind]) => D(id, id + " · " + desc, ...found[k], kind));
    },
    snes(s, m) { // Snes9x: bloques "XXX:000000:" + datos
      if (text(s, m, 9) !== "#!s9xsnp:") return null;
      const found = {};
      for (let p = m + 14; p + 11 <= s.length;) {
        const head = text(s, p, 11), n = Number(head.slice(4, 10));
        if (head[3] !== ":" || head[10] !== ":" || !Number.isInteger(n)) break;
        found[head.slice(0, 3)] = [p + 11, n]; p += 11 + n;
      }
      if (!found.RAM || !found.VRA) return null;
      const out = [D("WRAM", "WRAM · RAM principal", ...found.RAM, "main")];
      if (found.SRA) out.push(D("SRAM", "SRAM · RAM del cartucho (primeros 32 KB)", found.SRA[0], Math.min(32768, found.SRA[1]), "bus"));
      out.push(D("VRAM", "VRAM · gráficos y mapas", ...found.VRA));
      if (found.PPU && found.PPU[1] >= 2547) out.push(D("CGRAM", "CGRAM · paletas", found.PPU[0] + 64, 512), D("OAM", "OAM · sprites", found.PPU[0] + 2003, 544));
      if (found.SND) out.push(D("APURAM", "APURAM · audio", found.SND[0], 65536));
      return out;
    },
    gb(s, m) { // Gambatte: etiqueta\0 + tamaño de 3 bytes (big endian) + datos
      const be24 = p => s[p] << 16 | s[p+1] << 8 | s[p+2], found = {};
      for (let p = m + 5 + be24(m + 2); p < s.length;) {
        let z = p; while (z < s.length && s[z] && z - p < 24) z++;
        if (z === p || s[z] !== 0) break;
        const n = be24(z + 1); found[text(s, p, z - p)] = [z + 4, n]; p = z + 4 + n;
      }
      if (!found.wram || !found.vram) return null;
      const out = [D("WRAM", "WRAM · RAM principal", ...found.wram, "main")];
      if (found.hram && found.hram[1] === 512) out.push(D("HRAM", "HRAM · RAM rápida", found.hram[0] + 384, 127, "bus"), D("OAM", "OAM · sprites", found.hram[0], 160, "bus"));
      if (found.sram && found.sram[1]) out.push(D("SRAM", "SRAM · RAM del cartucho", ...found.sram, "bus"));
      out.push(D("VRAM", "VRAM · gráficos y mapas (en juegos GB clásicos solo cuenta la mitad)", ...found.vram, "bus"));
      if (found.bgp) out.push(D("BGPAL", "BGPAL · paletas de fondo (solo juegos de Game Boy Color)", ...found.bgp));
      if (found.objp) out.push(D("OBJPAL", "OBJPAL · paletas de sprites (solo juegos de Game Boy Color)", ...found.objp));
      if (found.waveram) out.push(D("WAVERAM", "WAVERAM · audio", ...found.waveram));
      return out;
    },
    gba(s, m, len) { // mGBA: estructura GBASerializedState
      if (len < 0x61000 || (le32(s, m) >>> 8) !== 0x010000) return null;
      return [D("EWRAM", "EWRAM · RAM principal", m + 0x21000, 0x40000, "main"), D("IWRAM", "IWRAM · RAM rápida", m + 0x19000, 0x8000, "bus"),
        D("VRAM", "VRAM · gráficos y mapas", m + 0x1000, 0x18000, "bus"), D("PALRAM", "PALRAM · paletas", m + 0x800, 0x400, "bus"), D("OAM", "OAM · sprites", m + 0xC00, 0x400, "bus")];
    },
    segaMD(s, m, len) { // Genesis Plus GX en modo Mega Drive
      if (text(s, m, 10) !== "GENPLUS-GX" || len < 140581) return null;
      return [D("68KRAM", "68K RAM · RAM principal", m + 16, 0x10000, "main"), D("Z80RAM", "Z80 RAM · audio", m + 65552, 0x2000, "bus"),
        D("VRAM", "VRAM · gráficos y mapas", m + 74789, 0x10000), D("CRAM", "CRAM · paletas", m + 140325, 0x80),
        D("VSRAM", "VSRAM · scroll vertical", m + 140453, 0x80), D("SAT", "SAT · caché de sprites", m + 73765, 0x400)];
    },
    // Núcleos de Mednafen (PC Engine, WonderSwan, Neo Geo Pocket, Virtual Boy): "MDFNSVST" y secciones [nombre de 32][tamaño de 4] con
    // variables [largo del nombre][nombre][tamaño de 4][datos]. Se localizan por su nombre
    pce(s, m, len) {
      const f = mednafen(s, m, len); if (!f["BaseRAM"] || !f["VRAM"]) return null;
      return [D("RAM", "RAM · RAM principal (8 KB)", ...f["BaseRAM"], "main"), D("VRAM", "VRAM · gráficos y mapas", ...f["VRAM"], "bus"),
        f["color_table"] && D("PALRAM", "PALRAM · paletas", ...f["color_table"], "bus"), f["SAT"] && D("SAT", "SAT · sprites", ...f["SAT"], "bus")].filter(Boolean);
    },
    ws(s, m, len) {
      const f = mednafen(s, m, len), r = f["RAM"]; if (!r || r[1] !== 0x10000) return null;
      return [D("RAM", "RAM · RAM principal, gráficos y mapas", ...r, "main"), D("TILES", "TILES · gráficos de 2 colores (mono)", r[0] + 0x2000, 0x2000, "bus"),
        D("TILES2", "TILES2 · gráficos de color", r[0] + 0x4000, 0xC000, "bus"), D("PALRAM", "PALRAM · paletas de color", r[0] + 0xFE00, 0x200, "bus"),
        f["SpriteTable"] && D("SPR", "SPR · tabla de sprites", ...f["SpriteTable"], "bus")].filter(Boolean);
    },
    ngp(s, m, len) {
      const f = mednafen(s, m, len); if (!f["CPUExRAM"] || !f["CharacterRAM"]) return null;
      return [D("RAM", "RAM · RAM principal", ...f["CPUExRAM"], "main"), D("CHR", "CHR · gráficos (tiles)", ...f["CharacterRAM"], "bus"),
        f["ScrollVRAM"] && D("SCROLL", "SCROLL · mapas de fondo", ...f["ScrollVRAM"], "bus"), f["SpriteVRAM"] && D("SPR", "SPR · sprites", ...f["SpriteVRAM"], "bus"),
        f["ColorPaletteRAM"] && D("PALRAM", "PALRAM · paletas", ...f["ColorPaletteRAM"], "bus")].filter(Boolean);
    },
    vb(s, m, len) {
      const f = mednafen(s, m, len); if (!f["WRAM"] || !f["CHR_RAM"]) return null;
      return [D("WRAM", "WRAM · RAM principal", ...f["WRAM"], "main"), D("CHR", "CHR · gráficos (tiles)", ...f["CHR_RAM"], "bus"),
        f["DRAM"] && D("DRAM", "DRAM · mapas y objetos", ...f["DRAM"], "bus")].filter(Boolean);
    },
    c64(s, m, len) {
      const f = vice(s, m, len), mem = f["C64MEM"]; if (!mem || mem[1] < 65540) return null;
      const ram = mem[0] + 4, color = viceColor(s, f["VIC-II"], 761);
      return [D("RAM", "RAM · RAM principal (64 KB)", ram, 0x10000, "main"), D("SCREEN", "SCREEN · pantalla de texto", ram + 0x400, 1000, "bus"),
        D("GFX", "GFX · zona típica de gráficos y letras ($2000 a $3FFF)", ram + 0x2000, 0x2000, "bus"), color && D("COLOR", "COLOR · colores de la pantalla", ...color, "bus")].filter(Boolean);
    },
    c128(s, m, len) {
      const f = vice(s, m, len), mem = f["C128MEM"]; if (!mem || mem[1] < 11 + 0x20000) return null;
      const ram = mem[0] + 11;
      return [D("RAM", "RAM · banco 0 (64 KB)", ram, 0x10000, "main"), D("RAM1", "RAM1 · banco 1 (64 KB)", ram + 0x10000, 0x10000, "bus"),
        D("SCREEN", "SCREEN · pantalla de texto de 40 columnas", ram + 0x400, 1000, "bus")];
    },
    vic20(s, m, len) {
      const f = vice(s, m, len), mem = f["VIC20MEM"]; if (!mem || mem[1] < 4 + 1024 + 4096) return null;
      const color = f["VIC-I"] && f["VIC-I"][1] >= 82 + 1024 ? [f["VIC-I"][0] + 82, 1024] : null, low = mem[0] + 4, ram = low + 1024;
      return [D("RAM", "RAM · $1000 a $1FFF (programa, pantalla)", ram, 4096, "main"), D("RAM0", "RAM0 · $0000 a $03FF", low, 1024, "bus"),
        D("SCREEN", "SCREEN · pantalla de texto", ram + 0xE00, 506, "bus"), color && D("COLOR", "COLOR · memoria de colores ($9400 a $97FF)", ...color, "bus")].filter(Boolean);
    },
    plus4(s, m, len) {
      const f = vice(s, m, len), mem = f["PLUS4MEM"]; if (!mem || mem[1] < 4 + 0x10000) return null;
      const ram = mem[0] + 4;
      return [D("RAM", "RAM · RAM principal (64 KB)", ram, 0x10000, "main"), D("COLOR", "COLOR · colores de la pantalla", ram + 0x800, 1000, "bus"),
        D("SCREEN", "SCREEN · pantalla de texto", ram + 0xC00, 1000, "bus"), D("GFX", "GFX · zona típica de gráficos y letras", ram + 0x2000, 0x2000, "bus")];
    },
    pet(s, m, len) {
      const f = vice(s, m, len), mem = f["PETMEM"]; if (!mem || mem[1] < 5 + 0x8800) return null;
      const ram = mem[0] + 5;
      return [D("RAM", "RAM · RAM principal (32 KB)", ram, 0x8000, "main"), D("SCREEN", "SCREEN · pantalla de texto", ram + 0x8000, 0x800, "bus")];
    },
    segaMS(s, m, len) { // SMS Plus: VRAM (16 KB), paleta (32 bytes), variables del VDP y la RAM de 8 KB, en ese orden
      if (len < 16533 + 0x2000 || len > 400000) return null;
      return [D("RAM", "RAM · RAM principal", m + 16533, 0x2000, "main"), D("VRAM", "VRAM · gráficos y mapas", m, 0x4000, "bus"), D("CRAM", "CRAM · paleta", m + 0x4000, 0x20, "bus")];
    },
    segaGG(s, m, len) { // Genesis Plus GX en modo Game Gear
      if (text(s, m, 10) !== "GENPLUS-GX" || len < 74784 + 0x40) return null;
      return [D("RAM", "RAM · RAM principal", m + 16, 0x2000, "main"), D("VRAM", "VRAM · gráficos y mapas", m + 9248, 0x4000, "bus"), D("CRAM", "CRAM · paleta (12 bits)", m + 74784, 0x40, "bus")];
    },
    psx(s, m, len) { // PCSX ReARMed
      const ram = m + 36901, hw = ram + 0x280000, gpu = hw + 0x10000 + 792, vram = gpu + 1032, spu = vram + 0x100000 + 4;
      if (text(s, m, 8) !== "STv4 PCS" || spu + 528 + 0x80000 > m + len || le32(s, gpu) !== 1 || text(s, spu, 5) !== "PBOSS") return null;
      return [D("MAINRAM", "MainRAM · RAM principal", ram, 0x200000, "main"), D("SCRATCH", "Scratchpad · RAM rápida", hw, 0x400, "bus"),
        D("VRAM", "GPU RAM (VRAM) · imagen y texturas", vram, 0x100000), D("SPURAM", "SPU RAM · audio", spu + 528, 0x80000)];
    },
    desmume2015(s, m, len) { // DeSmuME: bloques [número][tamaño] con entradas [nombre][tamaño][cantidad][datos]
      if (text(s, m, 14) !== "DeSmuME SState") return null;
      const found = {};
      for (let p = m + 32; p + 8 <= m + len;) {
        const tag = le32(s, p), end = p + 8 + le32(s, p + 4);
        if (tag === 0xFFFFFFFF || end > m + len) break;
        if (tag === 4 || tag === 60) for (let q = p + 8; q + 12 <= end;) {
          const n = le32(s, q + 4) * le32(s, q + 8);
          if (q + 12 + n > end) break;
          found[text(s, q, 4)] = [q + 12, n]; q += 12 + n;
        }
        p = end;
      }
      if (!found.WRAM || !found.LCDM) return null;
      // Por defecto la VRAM: en la DS el código del juego vive en la RAM principal y corromperla entera lo cuelga enseguida
      return [["LCDM", "VRAM", "gráficos y texturas", "main"], ["VMEM", "PALRAM", "paletas", "bus"], ["OAMS", "OAM", "sprites", "bus"],
        ["WRAM", "MAINRAM", "RAM principal (incluye el código)", "bus"], ["DTCM", "DTCM", "RAM rápida de datos", "bus"],
        ["ITCM", "ITCM", "código rápido", "bus"], ["MSWI", "WRAM", "RAM compartida", "bus"], ["M7ER", "ARM7RAM", "RAM del procesador secundario", "bus"]]
        .filter(([k]) => found[k]).map(([k, id, desc, kind]) => D(id, id + " · " + desc, ...found[k], kind));
    },
    // FinalBurn Neo, solo Neo Geo: RAM 68000, RAM Z80, dos bancos de paleta y VRAM van seguidos. Delante hay variables
    // del sonido (1596 bytes en este núcleo) y, según la BIOS, la memory card (128 KB) y la NVRAM (64 KB)
    arcade(s, m, len) {
      // La VRAM se reconoce por el zoom (usa 12 bits) y la posición X (los 7 bits bajos no se usan)
      const score = ram => {
        const v = ram + 0x10000 + 0x800 + 0x4000; let zNon = 0, zOk = 0, xNon = 0, xOk = 0, y = 0;
        if (v + 0x20000 > m + len) return null;
        for (let i = 2; i < 381 * 2; i += 2) {
          const zw = s[v + 0x10000 + i] | s[v + 0x10001 + i], xw = s[v + 0x10800 + i] | s[v + 0x10801 + i];
          if (zw) { zNon++; if (s[v + 0x10001 + i] <= 0x0F) zOk++; }
          if (xw) { xNon++; if (!(s[v + 0x10800 + i] & 0x7F)) xOk++; }
          if (s[v + 0x10400 + i] | s[v + 0x10401 + i]) y++;
        }
        // En un juego los sprites usados tienen zoom y posición válidos; la basura o los ceros no lo cumplen
        // Las casillas 382 a 511 de cada tabla no se usan y están en cero: eso fija el punto exacto
        let tail = 0;
        for (let i = 382 * 2; i < 512 * 2; i += 2) for (const base of [0x10000, 0x10400, 0x10800]) if (!(s[v + base + i] | s[v + base + i + 1])) tail++;
        return zNon >= 8 && zOk >= zNon * 0.92 && xNon >= 4 && xOk >= xNon * 0.92 && y >= 4 ? {sc: zOk + xOk + y + tail * 8, tail} : null;
      };
      let best = null;
      const tryAt = ram => { const r = score(ram); if (r && (!best || r.sc > best.sc)) best = {ram, sc: r.sc, tail: r.tail}; };
      for (const extra of [0x30000, 0x20000, 0x10000, 0]) tryAt(m + 1596 + extra);
      // Con otras BIOS o juegos las variables de delante cambian de tamaño: si ninguna posición habitual vale, se busca por todo el principio
      if (!best) for (let p = m + 512; p < m + 0x50000 && p + 0x24800 < m + len; p += 2) tryAt(p);
      if (!best) return null;
      const {ram} = best, v = ram + 0x10000 + 0x800 + 0x4000;
      return [D("SPRMAP", "SPRMAP · piezas de sprites y fondos", v, 0xE000, "main"), D("FIXMAP", "FIXMAP · textos y marcador", v + 0xE000, 0xA00, ""),
        D("ZOOM", "ZOOM · tamaño de los sprites", v + 0x10000, 0x400, ""), D("POSY", "POSY · altura y unión de sprites", v + 0x10400, 0x400, ""),
        D("POSX", "POSX · posición horizontal", v + 0x10800, 0x400, ""), D("PALRAM", "PALRAM · paletas", ram + 0x10800, 0x4000, "bus"),
        D("68KRAM", "68KRAM · RAM principal", ram, 0x10000, "bus"), D("Z80RAM", "Z80RAM · RAM del sonido", ram + 0x10000, 0x800, "bus")];
    },
    n64(s, m, len) { // Mupen64Plus-Next: formato M64+SAVE
      const ram = m + 444, sp = ram + 0x800000;
      if (text(s, m, 8) !== "M64+SAVE" || len < 444 + 0x800000 + 0x2000) return null;
      return [D("RDRAM", "RDRAM · primeros 4 MB", ram, 0x400000, "main"), D("RDRAM2", "RDRAM · 4 a 8 MB (Expansion Pak)", ram + 0x400000, 0x400000, "bus"),
        D("DMEM", "RSP DMEM · datos del RSP", sp, 0x1000, "bus"), D("IMEM", "RSP IMEM · código del RSP", sp + 0x1000, 0x1000, "bus")];
    }
  };
  // Variables con nombre de un savestate de Mednafen -> {nombre: [dirección, tamaño]}
  function mednafen(s, m, len) {
    const found = {};
    if (text(s, m, 8) !== "MDFNSVST") return found;
    for (let p = m + 32; p + 36 <= m + len;) {
      const end = p + 36 + le32(s, p + 32);
      if (end > m + len) break;
      for (let q = p + 36; q < end;) {
        const l = s[q], n = le32(s, q + 1 + l);
        if (q + 5 + l + n > end) break;
        found[text(s, q + 1, l)] = [q + 5 + l, n]; q += 5 + l + n;
      }
      p = end;
    }
    return found;
  }
  // Savestates de VICE (Commodore): "VICE Snapshot File" y módulos [nombre de 16][versión de 2][tamaño de 4 con la cabecera][datos]
  function vice(s, m, len) {
    const found = {};
    if (text(s, m, 18) !== "VICE Snapshot File") return found;
    for (let p = m + 58; p + 22 <= m + len;) {
      const size = le32(s, p + 18), name = text(s, p, 16).replace(/\0.*$/, "");
      if (!name || size < 22 || p + size > m + len) break;
      found[name] = [p + 22, size - 22]; p += size;
    }
    return found;
  }
  const viceColor = (s, module, offset) => module && module[1] >= offset + 1024 && Array.from({length: 1000}, (_, i) => s[module[0] + offset + i]).every(v => v < 16) ? [module[0] + offset, 1000] : null;
  // null si ese núcleo no tiene mapa o el savestate no tiene el formato esperado
  function memoryMap(s, core) {
    if (!MAPS[core]) return null;
    const [a, b] = domain(s), map = MAPS[core](s, a, b - a);
    const ok = map && map.filter(d => d.n >= 16 && d.a >= a && d.a + d.n <= b);
    return ok && ok.length ? ok : null;
  }
  // ranges: [[desde%, hasta%], ...] o {core, ids} -> [[inicio, fin]] en bytes
  function domains(s, ranges) {
    if (!Array.isArray(ranges)) return (memoryMap(s, ranges.core) || []).filter(d => ranges.ids.includes(d.id)).map(d => [d.a, d.a + d.n]);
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

  // N64 Engine (propia, no es de RTCV). Busca en la RDRAM datos con forma de gráficos y cambia solo esos.
  // La RDRAM está guardada en palabras de 32 bits invertidas: un valor de 16 bits en la dirección c de la consola está en c ^ 2.
  const RDRAM = 0x800000;
  const s16 = (s, R, c) => { const p = R + (c ^ 2); return (s[p] | s[p+1] << 8) << 16 >> 16; };
  // Vértices (estructura Vtx de 16 bytes: x, y, z, flag = 0, s, t, r, g, b, a). Se exige a = 255 y varios seguidos
  function findModels(s, R) {
    const out = [];
    const valid = k => s[R+k+12] === 255 && !s[R+k+4] && !s[R+k+5] &&
      Math.abs(s16(s, R, k)) <= 12000 && Math.abs(s16(s, R, k+2)) <= 12000 && Math.abs(s16(s, R, k+4)) <= 12000;
    for (const phase of [0, 8]) {
      let start = -1;
      for (let k = 0x400 + phase; k <= RDRAM; k += 16) {
        if (k + 16 <= RDRAM && valid(k)) { if (start < 0) start = k; continue; }
        if (start < 0) continue;
        const count = (k - start) / 16;
        if (count >= 4) {
          const points = Array.from({length: count}, (_, i) => [0, 2, 4].map(j => s16(s, R, start + i * 16 + j)));
          const extent = Math.max(...[0, 1, 2].map(j => points.reduce((m, p) => Math.max(m, p[j]), -32768) - points.reduce((m, p) => Math.min(m, p[j]), 32767)));
          if (extent >= 8 && new Set(points.slice(0, 64).map(String)).size >= 3) out.push({k: start, points});
        }
        start = -1;
      }
    }
    return out;
  }
  // Texturas RGBA 5551 opacas: casi todos los píxeles con el bit alfa, colores variados y suaves
  function findTextures(s, R) {
    const good = [];
    for (let k = 0x400; k + 512 <= RDRAM; k += 512) {
      let alpha = 0, rough = 0, last = -1, miss = 0; const colors = new Set();
      for (let i = 0; i < 512 && miss <= 6; i += 2) {
        const v = s[R+k+i] | s[R+k+i+1] << 8, red = v >> 11;
        if (v & 1) alpha++; else miss++;
        if (last >= 0) rough += Math.abs(red - last);
        last = red; if (colors.size < 8) colors.add(v);
      }
      if (alpha >= 250 && colors.size >= 8 && rough <= 255 * 5) good.push(k);
    }
    // los tramos enormes y seguidos suelen ser el framebuffer, que se redibuja solo
    const out = [];
    for (let i = 0, j; i < good.length; i = j) {
      for (j = i + 1; j < good.length && good[j] === good[j-1] + 512; j++);
      if (j - i <= 64) for (let n = i; n < j; n++) out.push({k: good[n], left: j - n});
    }
    return out;
  }
  // Escalas: exactamente tres floats iguales seguidos (como un vector de escala 1, 1, 1)
  function findScales(s, R) {
    const out = [], view = new DataView(s.buffer, s.byteOffset + R, RDRAM);
    for (let k = 0x400; k + 16 <= RDRAM; k += 4) {
      const raw = view.getUint32(k, true);
      if (raw < 0x3D4CCCCD || raw > 0x41A00000) continue;
      if (view.getUint32(k + 4, true) === raw && view.getUint32(k + 8, true) === raw && view.getUint32(k - 4, true) !== raw && view.getUint32(k + 12, true) !== raw)
        out.push({k, value: view.getFloat32(k, true)});
    }
    return out;
  }
  const pick = a => a[rnd(a.length)];
  const between = (a, b) => a + Math.random() * (b - a);
  const gfxUnit = (a, value, o) => unit({a, n: value.length, value, life: o.gfxHold ? 0 : 1, gfx: true});
  // Estira solo una parte de un modelo (una oreja, una punta) y deja el resto igual
  function stretch(s, R, models, o, level) {
    // los modelos con más vértices salen más veces
    let roll = rnd(models.reduce((n, m) => n + m.points.length, 0)), model = models[0];
    for (const m of models) { model = m; if ((roll -= m.points.length) < 0) break; }
    const first = Math.max(0, rnd(model.points.length) - 16), points = model.points.slice(first, first + 32);
    const axes = [0, 1, 2], mean = axes.map(j => points.reduce((n, p) => n + p[j], 0) / points.length);
    const extent = Math.max(8, ...axes.map(j => Math.max(...points.map(p => p[j])) - Math.min(...points.map(p => p[j]))));
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const tip = pick(points), part = points.map(p => dist(p, tip) <= extent * [0.15, 0.22, 0.35][level]);
    let dir = axes.map(j => tip[j] - mean[j]), size = Math.hypot(...dir);
    if (size < 1) { const j = rnd(3); dir = axes.map(i => +(i === j)); size = 1; }
    const push = extent * [between(0.4, 0.9), between(1, 2.2), between(2.5, 6)][level];
    const shift = dir.map(v => Math.round(v / size * push)), out = [];
    points.forEach((p, i) => {
      if (!part[i]) return;
      for (const j of axes) {
        const v = Math.max(-32768, Math.min(32767, p[j] + shift[j])) & 0xFFFF;
        if (shift[j]) out.push(gfxUnit(R + ((model.k + (first + i) * 16 + j * 2) ^ 2), [v & 255, v >> 8], o));
      }
    });
    return out;
  }
  function paint(s, R, textures, o, level) {
    const t = pick(textures), n = 512 * Math.min(t.left, [1, 2, 4][level]), a = R + t.k;
    const old = bytes(s, a, n), v = old.slice(), effect = rnd(4);
    if (effect === 0) { // manchas blancas (ojos en blanco): las zonas oscuras pasan a blanco
      for (let i = 0; i < n; i += 2) if ((old[i+1] >> 3) < [8, 12, 18][level]) v[i] = v[i+1] = 255;
      if (v.every((b, i) => b === old[i])) v.fill(255, 0, n >> 2);
    } else if (effect === 1) { // colores invertidos
      for (let i = 0; i < n; i += 2) { v[i] ^= 0xFE; v[i+1] ^= 0xFF; }
    } else if (effect === 2) { // imagen corrida
      const move = 8 * (1 + rnd(15));
      for (let i = 0; i < n; i++) v[i] = old[(i + move) % n];
    } else { // franjas repetidas
      const stripe = pick([16, 32, 64]);
      for (let i = 0; i < n; i++) v[i] = old[i % stripe];
    }
    return [gfxUnit(a, v, o)];
  }
  function rescale(s, R, scales, o, level) {
    const t = pick(scales), axis = rnd(3), both = Math.random() < 0.25, out = [];
    const grow = between(...[[1.3, 1.8], [1.8, 3], [3, 6]][level]), factor = Math.random() < 0.65 ? grow : 1 / grow;
    for (const j of both ? [axis, (axis + 1) % 3] : [axis]) {
      const raw = new Uint8Array(4); new DataView(raw.buffer).setFloat32(0, t.value * factor, true);
      out.push(gfxUnit(R + t.k + j * 4, Array.from(raw), o));
    }
    return out;
  }
  // Audio. Los instrumentos usan muestras ADPCM; cada una apunta a un "libro" de coeficientes con forma reconocible:
  // orden = 2, número de predictores = 1..8 y 16 valores de 16 bits por predictor. Solo cuenta si algo apunta a él.
  function findAudio(s, R) {
    const view = new DataView(s.buffer, s.byteOffset + R, RDRAM), word = k => view.getUint32(k, true);
    const isPointer = v => v >= 0x80000400 && v < 0x80800000;
    const candidates = new Map();
    for (let k = 0x400; k + 8 + 256 <= RDRAM; k += 4) {
      if (word(k) !== 2) continue;
      const predictors = word(k + 4);
      if (predictors < 1 || predictors > 8) continue;
      const coefs = Array.from({length: predictors * 16}, (_, i) => s16(s, R, k + 8 + i * 2));
      if (coefs.every(v => Math.abs(v) <= 16000) && new Set(coefs).size >= 4) candidates.set(k, {k, predictors, coefs, refs: []});
    }
    for (let k = 0x400; k < RDRAM; k += 4) {
      const v = word(k);
      if (isPointer(v)) candidates.get(v - 0x80000000)?.refs.push(k);
    }
    const books = [...candidates.values()].filter(b => b.refs.length);
    // Muestra al estilo de Super Mario 64, Mario Kart 64 y Zelda: [datos][bucle][libro]
    const samples = [], starts = new Map();
    for (const book of books) for (const p of book.refs) {
      const data = word(p - 8);
      if (p < 0x40C || !isPointer(word(p - 4)) || data === 0 || data === 0x10000) continue;
      samples.push({p, book: book.k});
      starts.set(0x80000000 + p - 12, book.k);
    }
    // Tono: [puntero a la muestra][afinación en float]
    const tunings = [];
    for (let k = 0x400; k + 8 <= RDRAM; k += 4) {
      const book = starts.get(word(k));
      if (book === undefined) continue;
      const value = view.getFloat32(k + 4, true);
      if (value >= 0.03 && value <= 32) tunings.push({k: k + 4, value, book});
    }
    return {books, samples, tunings};
  }
  // Los modos de audio nunca cambian punteros ni longitudes: el juego puede estar reproduciendo ese sonido en ese momento
  const bookUnits = (R, b, v, o) => v.map(x => Math.max(-8192, Math.min(8192, Math.round(x))))
    .map((x, i) => gfxUnit(R + ((b.k + 8 + i * 2) ^ 2), [x & 255, (x >> 8) & 255], o));
  // cada libro se cambia una sola vez por golpe
  const take = list => { const free = list.filter(x => !x.used); if (!free.length) return null; const x = pick(free); x.used = true; return x; };
  // Deforma el libro: cambia cómo suena esa muestra. Cada punto de intensidad toca hasta 3 instrumentos
  function timbre(s, R, books, o, level) {
    const out = [];
    for (let n = 0; n < 3; n++) {
      const b = take(books); if (!b) break;
      const rows = Array.from({length: b.predictors * 2}, (_, i) => b.coefs.slice(i * 8, i * 8 + 8));
      let effect = rnd(level === 0 ? 1 : 4);
      // si ya está casi en silencio, se le mete ruido en vez de bajarlo más (así se sigue reconociendo)
      if (b.coefs.every(x => Math.abs(x) < 600)) effect = 3;
      let v;
      if (effect === 0) { const f = between(...[[0.6, 0.85], [0.2, 0.55], [-1, -0.4]][level]); v = rows.flat().map(x => x * f); }
      else if (effect === 1) v = rows.map((_, i) => rows[i ^ 1]).flat();
      else if (effect === 2) v = rows.map((r, i) => i % 2 ? r.slice().reverse() : r).flat();
      else { const noise = [250, 800, 2000][level]; v = rows.flat().map(x => x + between(-noise, noise)); }
      out.push(...bookUnits(R, b, v, o));
    }
    return out;
  }
  // Tono: siempre se calcula sobre la afinación original y con tope, para que los golpes no se acumulen.
  // Subirlo mucho hace que el motor de audio pida demasiados datos, así que hacia arriba el límite es menor
  const pitches = new Map();
  function retune(s, R, tunings, o, level) {
    const t = take(tunings); if (!t) return [];
    let saved = pitches.get(t.k);
    if (!saved || Math.abs(saved.last - t.value) > 1e-4) saved = {original: t.value};
    const factor = Math.random() < 0.5 ? between(...[[1.06, 1.15], [1.18, 1.35], [1.35, 1.5]][level])
      : between(...[[0.82, 0.92], [0.6, 0.75], [0.4, 0.55]][level]);
    const value = Math.min(saved.original * factor, Math.max(saved.original, 2));
    const raw = new Uint8Array(4), view = new DataView(raw.buffer); view.setFloat32(0, value, true);
    saved.last = view.getFloat32(0, true); pitches.set(t.k, saved);
    return [gfxUnit(R + t.k, Array.from(raw), o)];
  }
  // Cruza dos instrumentos: cada muestra se reconstruye con el libro de la otra
  function cross(s, R, chosen, o, level, all) {
    const a = take(chosen); if (!a) return [];
    const b = take(all); if (!b) return [];
    const n = Math.min(a.coefs.length, b.coefs.length);
    return [...bookUnits(R, a, b.coefs.slice(0, n), o), ...bookUnits(R, b, a.coefs.slice(0, n), o)];
  }

  // Colisiones al estilo de Super Mario 64 (struct Surface, 48 bytes): tipo, límites en Y, tres vértices, normal y distancia.
  // Solo se acepta si todo cuadra: normal de largo 1, límites = vértices ± 5 y los tres vértices sobre el mismo plano
  function findCollisions(s, R) {
    const view = new DataView(s.buffer, s.byteOffset + R, RDRAM), out = [];
    for (let k = 0x400; k + 48 <= RDRAM; k += 4) {
      const nx = view.getFloat32(k + 28, true);
      if (!(nx >= -1.001 && nx <= 1.001)) continue;
      const ny = view.getFloat32(k + 32, true), nz = view.getFloat32(k + 36, true);
      if (!(Math.abs(nx * nx + ny * ny + nz * nz - 1) < 0.01)) continue;
      const oo = view.getFloat32(k + 40, true), v = [0, 1, 2].map(i => [0, 1, 2].map(j => s16(s, R, k + 10 + i * 6 + j * 2)));
      const ys = v.map(p => p[1]), lower = s16(s, R, k + 6), upper = s16(s, R, k + 8);
      if (lower !== Math.min(...ys) - 5 || upper !== Math.max(...ys) + 5) continue;
      if (!v.every(p => Math.abs(nx * p[0] + ny * p[1] + nz * p[2] + oo) < 4)) continue;
      out.push({k, type: s16(s, R, k) & 0xFFFF, n: [nx, ny, nz], oo, v});
    }
    return out;
  }
  const short = (R, c, v, o) => gfxUnit(R + (c ^ 2), [v & 255, (v >> 8) & 255], o);
  const float = (R, c, v, o) => { const raw = new Uint8Array(4); new DataView(raw.buffer).setFloat32(0, v, true); return gfxUnit(R + c, Array.from(raw), o); };
  const isFloor = t => t.n[1] > 0.01, isCeiling = t => t.n[1] < -0.01;
  // Un parche: triángulos seguidos en memoria, que suelen estar juntos en el nivel
  function patch(list, level, fits) {
    const usable = list.filter(t => !t.used && fits(t));
    if (!usable.length) return [];
    const size = [4, 12, 35][level], from = rnd(Math.max(1, usable.length - size + 1));
    return usable.slice(from, from + size).map(t => (t.used = true, t));
  }
  // Atravesar: baja suelos, sube techos y desactiva paredes
  function ghost(s, R, list, o, level) {
    return patch(list, level, () => true).flatMap(t => isFloor(t) || isCeiling(t)
      ? [float(R, t.k + 40, t.oo + 3000 * Math.abs(t.n[1]), o)]
      : [short(R, t.k + 6, 32767, o), short(R, t.k + 8, -32768, o)]);
  }
  // Suelos invisibles: la colisión queda más arriba o más abajo que el dibujo
  function lift(s, R, list, o, level) {
    const height = between(...[[30, 70], [80, 250], [250, 800]][level]) * (Math.random() < 0.5 ? -1 : 1);
    return patch(list, level, isFloor).map(t => float(R, t.k + 40, t.oo - height * t.n[1], o));
  }
  // Pendientes torcidas: inclina la colisión sin mover su centro
  function tilt(s, R, list, o, level) {
    const amount = [0.15, 0.4, 0.9][level], dx = between(-amount, amount), dz = between(-amount, amount);
    return patch(list, level, isFloor).flatMap(t => {
      let n = [t.n[0] + dx, t.n[1], t.n[2] + dz];
      const size = Math.hypot(...n); n = n.map(x => x / size);
      if (n[1] < 0.2) return [];
      const center = [0, 1, 2].map(j => (t.v[0][j] + t.v[1][j] + t.v[2][j]) / 3);
      return [...n.map((x, j) => float(R, t.k + 28 + j * 4, x, o)), float(R, t.k + 40, -(n[0] * center[0] + n[1] * center[1] + n[2] * center[2]), o)];
    });
  }
  // Tipo de suelo. Solo toca suelos normales, para no romper puertas, warps ni cintas
  const PLAIN_FLOORS = [0x00, 0x13, 0x14, 0x15, 0x29, 0x2E, 0x30];
  function surface(s, R, list, o, level) {
    const soft = [0x14, 0x15, 0x29], medium = [0x13, 0x2E, 0x21, 0x14], kind = pick([soft, medium, [...medium, 0x01, 0x30]][level]);
    return patch(list, level, t => isFloor(t) && PLAIN_FLOORS.includes(t.type)).map(t => short(R, t.k, kind, o));
  }
  const COLLISION = {colghost: ghost, colheight: lift, coltilt: tilt, coltype: surface};

  const GFX = {models: [findModels, stretch, "modelos"], textures: [findTextures, paint, "texturas"], scales: [findScales, rescale, "escalas"]};
  const SOUND = {timbre: ["books", timbre], pitch: ["tunings", retune], swap: ["books", cross]};
  const GROUPS = {mix: Object.keys(GFX), audio: Object.keys(SOUND), collision: Object.keys(COLLISION), nocol: [...Object.keys(GFX), ...Object.keys(SOUND)], all: [...Object.keys(GFX), ...Object.keys(SOUND), ...Object.keys(COLLISION)]};
  const instruments = (s, core = "n64") => { const map = memoryMap(s, core); return map ? findAudio(s, map[0].a).books : []; };
  function n64graphics(s, o) {
    const map = memoryMap(s, "n64");
    if (!map) throw new Error("La N64 Engine solo funciona con juegos de Nintendo 64");
    const R = map[0].a, level = {soft: 0, medium: 1, wild: 2}[o.gfxStrength] ?? 1;
    const ids = GROUPS[o.gfxMode] || (GFX[o.gfxMode] || SOUND[o.gfxMode] || COLLISION[o.gfxMode] ? [o.gfxMode] : GROUPS.mix);
    // se puede elegir un solo instrumento (la dirección de su libro)
    const only = o.gfxInstrument ? Number(o.gfxInstrument) : null;
    let audio = null, collisions = null;
    const kinds = ids.map(id => {
      if (GFX[id]) return {found: GFX[id][0](s, R), apply: GFX[id][1]};
      if (COLLISION[id]) { collisions ||= findCollisions(s, R); return {found: collisions, apply: COLLISION[id]}; }
      audio ||= findAudio(s, R);
      const [key, apply] = SOUND[id], all = audio[key];
      return {found: only === null ? all : all.filter(x => (x.book ?? x.k) === only), apply, all};
    }).filter(k => k.found.length);
    const count = Math.min(o.intensity, 200), layer = [], run = k => layer.push(...k.apply(s, R, k.found, o, level, k.all));
    // "todo" aplica la intensidad a cada tipo; los demás la reparten
    if (o.gfxMode === "all" || o.gfxMode === "nocol") kinds.forEach(k => { for (let i = 0; i < count; i++) run(k); });
    else if (kinds.length) for (let i = 0; i < count; i++) run(pick(kinds));
    if (!layer.length) {
      if (only !== null) throw new Error("Ese instrumento no tiene datos para este modo. Vuelve a buscar instrumentos o prueba el modo Instrumentos: timbre");
      throw new Error("No encontré datos de ese tipo en la memoria. Entra a un nivel o carrera, o prueba otro modo");
    }
    return layer;
  }

  // ---- Engines por consola (propias, no son de RTCV). Cada una conoce el formato de gráficos y datos de su consola ----
  const STRENGTH = {soft: 0, medium: 1, wild: 2};
  // Filas de un tile de 8x8: posiciones de los bytes de la fila r
  const TILES = {
    nes: {size: 16, row: r => [r, r + 8]},                      // 2 bits, dos planos separados
    gb: {size: 16, row: r => [r * 2, r * 2 + 1]},               // 2 bits intercalados
    snes: {size: 32, row: r => [r * 2, r * 2 + 1, r * 2 + 16, r * 2 + 17]}, // 4 bits en dos mitades
    packed: {size: 32, row: r => [r * 4, r * 4 + 1, r * 4 + 2, r * 4 + 3]}  // 4 bits empaquetados (Genesis, GBA)
  };
  // Cambia un grupo de tiles seguidos. read(desde, n) devuelve bytes; devuelve [[desde, bytes nuevos]]
  function tileEdit(read, length, format, level) {
    const {size, row} = TILES[format], count = [1, 4, 16][level], n = size * count, total = Math.floor(length / size) - count;
    if (total < 1) return [];
    const used = () => { for (let i = 0; i < 40; i++) { const a = rnd(total) * size, v = read(a, n); if (new Set(v).size > 2) return [a, v]; } return null; };
    const first = used(); if (!first) return [];
    const [a, old] = first, v = old.slice(), effect = rnd(6);
    if (effect === 0) { const second = used(); if (!second) return []; return [[a, second[1]], [second[0], old]]; } // intercambiar
    for (let t = 0; t < n; t += size) {
      if (effect === 1) for (let r = 0; r < 8; r++) row(r).forEach((p, j) => v[t + p] = old[t + row(7 - r)[j]]); // de cabeza
      if (effect === 2) for (let i = 0; i < size; i++) v[t + i] ^= 255;                                          // invertir
      if (effect === 3) for (let r = 0; r < 8; r++) row(r).forEach((p, j) => v[t + p] = old[t + row((r + 3) % 8)[j]]); // corrido
      if (effect === 4) for (let i = 0; i < 3; i++) row(rnd(8)).forEach(p => v[t + p] = rnd(256));               // rayas de ruido
      if (effect === 5) for (let i = 0; i < size; i++) v[t + i] = old[i];                                        // un tile repetido
    }
    return [[a, v]];
  }
  const fxUnit = (a, value, o, life = 1) => unit({a, n: value.length, value, life: o.fxHold ? 0 : life, gfx: true});
  const area = (map, id) => map.find(d => d.id === id);
  const stateTiles = (id, format, limit) => (s, map, o, level) => {
    const d = area(map, id); if (!d) return [];
    return tileEdit((a, n) => bytes(s, d.a + a, n), Math.min(d.n, limit || d.n), format, level).map(([a, v]) => fxUnit(d.a + a, v, o));
  };
  // Paletas. kind: "nes" = 1 byte (0-63); "le" / "be" = color de 16 bits; mask = bits que usa la consola
  const palettes = (ids, kind, mask) => (s, map, o, level) => {
    const list = ids.map(id => area(map, id)).filter(Boolean); if (!list.length) return [];
    const d = pick(list), width = kind === "nes" ? 1 : 2, total = Math.floor(d.n / width), out = [];
    const read = i => width === 1 ? s[d.a + i] : kind === "le" ? s[d.a + i*2] | s[d.a + i*2 + 1] << 8 : s[d.a + i*2] << 8 | s[d.a + i*2 + 1];
    const write = (i, c) => out.push(fxUnit(d.a + i * width, width === 1 ? [c] : kind === "le" ? [c & 255, c >> 8] : [c >> 8, c & 255], o));
    const count = [1, 4, 16][level], from = rnd(Math.max(1, total - count)), effect = rnd(3);
    for (let n = 0; n < count && n < total; n++) {
      const i = from + n;
      if (effect === 0) write(i, rnd(mask + 1));
      else if (effect === 1) write(i, (read(i) ^ mask) & mask);   // negativo
      else write(i, read(from + (n + 1 + rnd(3)) % count) & mask || rnd(mask + 1)); // colores cambiados de sitio
    }
    return out;
  };
  // Números: busca valores pequeños (vidas, puntos, tiempo, contadores) y los cambia. width = bytes por valor
  const numbers = (ranges, width) => (s, map, o, level) => {
    const out = [], spots = ranges.map(([id, from, trim]) => ({d: area(map, id), from, trim})).filter(x => x.d);
    if (!spots.length) return [];
    let wanted = [1, 3, 8][level];
    for (let tries = 0; tries < 3000 && wanted; tries++) {
      const {d, from, trim} = pick(spots), length = d.n - from - trim;
      const a = d.a + from + rnd(Math.floor(length / width)) * width, value = Number(toInt(bytes(s, a, width)));
      if (value < 1 || value > (width === 1 ? 99 : 999)) continue;
      let next;
      if (value <= 9) next = (value + 1 + rnd(9)) % 10;                       // un dígito cambia por otro
      else { const step = [3, 25, 150][level]; next = Math.max(0, value + (rnd(2) ? 1 : -1) * (1 + rnd(step))); }
      if (width === 1) next = Math.min(255, next);
      out.push(fxUnit(a, fromInt(BigInt(next), width), o)); wanted--;
    }
    return out;
  };
  // Sprites: cambia qué dibujo usan y sus atributos. El juego los reescribe seguido, así que se mantienen unos segundos
  const scramble = (s, a, entry, fields, o, level) => {
    const out = [];
    for (let n = [1, 5, 16][level]; n > 0; n--) {
      const at = a + rnd(entry.count) * entry.size;
      for (const f of level === 2 ? fields.concat(entry.position) : fields) out.push(fxUnit(at + f, [rnd(256)], o, 180));
    }
    return out;
  };
  const spritesIn = (id, size, fields, position) => (s, map, o, level) => {
    const d = area(map, id); return d ? scramble(s, d.a, {size, count: Math.floor(d.n / size), position}, fields, o, level) : [];
  };
  // NES: además de la OAM, la copia que casi todos los juegos guardan en la RAM (0x200)
  function nesSprites(s, map, o, level) {
    const ram = area(map, "RAM"), oam = area(map, "OAM"), entry = {size: 4, count: 64, position: [0, 3]};
    return [...(ram ? scramble(s, ram.a + 0x200, entry, [1, 2], o, level) : []), ...(oam ? scramble(s, oam.a, entry, [1, 2], o, level) : [])];
  }
  // Genesis: la tabla de sprites está en la VRAM, donde diga el registro 5 del chip de video
  function mdSprites(s, map, o, level) {
    const vram = area(map, "VRAM"), vsram = area(map, "VSRAM"); if (!vram || !vsram) return [];
    const base = (s[vsram.a + 0x80 + 5] & 0x7E) << 9;
    return scramble(s, vram.a + base, {size: 8, count: 80, position: [0, 6]}, [4, 5, 2], o, level);
  }
  // Mapas de fondo: rectángulos de casillas cambiadas o copiadas de otra parte (también afecta textos)
  const tilemap = (id, start, length) => (s, map, o, level) => {
    const d = area(map, id); if (!d) return [];
    const w = [2, 5, 12][level], h = [1, 3, 5][level], out = [], size = length || d.n;
    const at = () => start + rnd(Math.floor(size / 32) - h) * 32 + rnd(32 - w);
    const to = at(), from = at(), mode = rnd(3), fill = s[d.a + from];
    for (let y = 0; y < h; y++) out.push(fxUnit(d.a + to + y * 32, mode === 0 ? bytes(s, d.a + from + y * 32, w) : mode === 1 ? randomBytes(w) : Array(w).fill(fill), o));
    return out;
  };
  // Genesis: el scroll vertical por columnas
  function mdScroll(s, map, o, level) {
    const d = area(map, "VSRAM"); if (!d) return [];
    return Array.from({length: [1, 4, 20][level]}, () => { const v = rnd([16, 80, 512][level]); return fxUnit(d.a + rnd(40) * 2, [v & 255, v >> 8], o, 120); });
  }
  // PS1: la VRAM es una imagen de 1024 x 512 (texturas, paletas y pantalla). Se cambian rectángulos
  function psxTextures(s, map, o, level) {
    const d = area(map, "VRAM"); if (!d) return [];
    const w = [16, 48, 96][level] * 2, h = [16, 32, 96][level];
    const used = () => { for (let i = 0; i < 40; i++) { const x = rnd((2048 - w) / 2) * 2, y = rnd(512 - h);
      if (new Set(bytes(s, d.a + (y + (h >> 1)) * 2048 + x, w)).size > 6) return [x, y]; } return null; };
    const to = used(), from = used(); if (!to || !from) return [];
    const effect = rnd(5), move = 2 * (1 + rnd(12)), out = [];
    const line = (p, y) => bytes(s, d.a + (p[1] + y) * 2048 + p[0], w);
    for (let y = 0; y < h; y++) {
      let v = line(to, y);
      if (effect === 0) v = line(from, y);                                   // pega otra textura encima
      if (effect === 1) v = line(to, h - 1 - y);                             // de cabeza
      if (effect === 2) v = v.map((b, i) => b ^ (i % 2 ? 0x7F : 0xFF));      // colores invertidos
      if (effect === 3) { const old = v; v = old.map((_, i) => old[(i + move * (y % 4)) % w]); } // imagen movida
      if (effect === 4 && y % 4 < 2) v = line(to, 0);                        // franjas
      out.push(fxUnit(d.a + (to[1] + y) * 2048 + to[0], v, o));
    }
    return out;
  }
  // PS1: modelos 3D. Los vértices de la GTE son SVECTOR: x, y, z de 16 bits y un relleno en 0 (8 bytes). Se buscan tiras seguidas
  const i16 = (s, p) => (s[p] | s[p+1] << 8) << 16 >> 16;
  function psxModels(s, d) {
    const out = [], end = d.n - 8, ok = k => {
      const p = d.a + k; if (s[p+6] || s[p+7]) return false;
      const x = i16(s, p), y = i16(s, p+2), z = i16(s, p+4);
      return (x || y || z) && Math.abs(x) <= 9000 && Math.abs(y) <= 9000 && Math.abs(z) <= 9000;
    };
    for (const phase of [0, 4]) {
      let start = -1;
      for (let k = 0x10000 + phase; k <= end + 8; k += 8) {
        if (k <= end && ok(k)) { if (start < 0) start = k; continue; }
        if (start >= 0) {
          const count = (k - start) / 8;
          if (count >= 6 && count <= 6000) {
            const points = Array.from({length: count}, (_, i) => [0, 2, 4].map(j => i16(s, d.a + start + i * 8 + j)));
            const spread = [0, 1, 2].map(j => Math.max(...points.map(p => p[j])) - Math.min(...points.map(p => p[j])));
            if (Math.max(...spread) >= 24 && spread.filter(v => v > 0).length >= 2 && new Set(points.slice(0, 64).map(String)).size >= 4) out.push({k: start, points});
          }
          start = -1;
        }
      }
    }
    return out;
  }
  function psxStretch(s, map, o, level) {
    const d = area(map, "MAINRAM"); if (!d) return [];
    const models = psxModels(s, d); if (!models.length) return [];
    let roll = rnd(models.reduce((n, m) => n + m.points.length, 0)), model = models[0];
    for (const m of models) { model = m; if ((roll -= m.points.length) < 0) break; }
    const first = Math.max(0, rnd(model.points.length) - 16), points = model.points.slice(first, first + 32);
    const axes = [0, 1, 2], mean = axes.map(j => points.reduce((n, p) => n + p[j], 0) / points.length);
    const extent = Math.max(24, ...axes.map(j => Math.max(...points.map(p => p[j])) - Math.min(...points.map(p => p[j]))));
    const tip = pick(points), dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const part = points.map(p => dist(p, tip) <= extent * [0.2, 0.3, 0.45][level]);
    let dir = axes.map(j => tip[j] - mean[j]), size = Math.hypot(...dir);
    if (size < 1) { const j = rnd(3); dir = axes.map(i => +(i === j)); size = 1; }
    const push = extent * [between(0.4, 0.9), between(1, 2.2), between(2.5, 6)][level];
    const shift = dir.map(v => Math.round(v / size * push)), out = [];
    points.forEach((p, i) => {
      if (!part[i]) return;
      for (const j of axes) {
        if (!shift[j]) continue;
        const v = Math.max(-32768, Math.min(32767, p[j] + shift[j])) & 0xFFFF;
        out.push(fxUnit(d.a + model.k + (first + i) * 8 + j * 2, [v & 255, v >> 8], o));
      }
    });
    return out;
  }
  // PS1: matrices de rotación/escala de la GTE (3 x 3 de 16 bits, 4096 = 1.0). Tres filas del mismo tamaño y perpendiculares
  function psxMatrices(s, d) {
    const out = [];
    for (let k = 0x10000; k + 18 <= d.n; k += 4) {
      const m = Array.from({length: 9}, (_, i) => i16(s, d.a + k + i * 2));
      const row = r => m.slice(r * 3, r * 3 + 3), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const r0 = row(0), r1 = row(1), r2 = row(2), n = dot(r0, r0);
      if (n < 0x400 * 0x400 || n > 0x2000 * 0x2000) continue;
      if (Math.abs(dot(r1, r1) - n) > n * 0.06 || Math.abs(dot(r2, r2) - n) > n * 0.06) continue;
      if (Math.abs(dot(r0, r1)) > n * 0.05 || Math.abs(dot(r0, r2)) > n * 0.05 || Math.abs(dot(r1, r2)) > n * 0.05) continue;
      out.push({k, m});
    }
    return out;
  }
  function psxScales(s, map, o, level) {
    const d = area(map, "MAINRAM"); if (!d) return [];
    const list = psxMatrices(s, d); if (!list.length) return [];
    const t = pick(list), axis = rnd(3), both = Math.random() < 0.25, out = [];
    const grow = between(...[[1.3, 1.8], [1.8, 3], [3, 6]][level]), factor = Math.random() < 0.65 ? grow : 1 / grow;
    for (const r of both ? [axis, (axis + 1) % 3] : [axis]) for (let c = 0; c < 3; c++) {
      const v = Math.max(-32768, Math.min(32767, Math.round(t.m[r * 3 + c] * factor))) & 0xFFFF;
      out.push(fxUnit(d.a + t.k + (r * 3 + c) * 2, [v & 255, v >> 8], o));
    }
    return out;
  }
  // Audio. PS1: bloques ADPCM de 16 bytes; solo se tocan los 14 de sonido, no la cabecera
  function psxAudio(s, map, o, level) {
    const d = area(map, "SPURAM"); if (!d) return [];
    const count = [8, 48, 192][level];
    for (let tries = 0; tries < 200; tries++) {
      const from = 0x1000 + rnd((d.n - 0x1000) / 16 - count) * 16, v = bytes(s, d.a + from, count * 16);
      let good = new Set(v).size > 40;
      for (let i = 0; good && i < v.length; i += 16) good = (v[i] & 15) <= 12 && v[i] >> 4 <= 4 && v[i+1] <= 7;
      if (!good) continue;
      const effect = rnd(3), out = [];
      for (let i = 0; i < v.length; i += 16) {
        const data = v.slice(i + 2, i + 16);
        out.push(fxUnit(d.a + from + i + 2, effect === 0 ? data.reverse() : effect === 1 ? data.map(b => b ^ 0x88) : data.map(b => Math.random() < [0.08, 0.2, 0.5][level] ? rnd(256) : b), o));
      }
      return out;
    }
    return [];
  }
  // SNES (experimental): bloques BRR de 9 bytes reconocidos por sus cabeceras
  function snesAudio(s, map, o, level) {
    const d = area(map, "APURAM"); if (!d) return [];
    const count = [8, 24, 64][level];
    for (let tries = 0; tries < 6000; tries++) {
      const from = 0x200 + rnd(d.n - 0x200 - count * 9);
      let good = true;
      for (let i = 0; good && i < count; i++) { const h = s[d.a + from + i * 9]; good = h >> 4 >= 1 && h >> 4 <= 12 && !(h & 1); }
      if (!good || new Set(bytes(s, d.a + from, count * 9)).size < 30) continue;
      return Array.from({length: count}, (_, i) => { const a = d.a + from + i * 9 + 1;
        return fxUnit(a, bytes(s, a, 8).map(b => Math.random() < [0.1, 0.3, 0.7][level] ? rnd(256) : b), o); });
    }
    return [];
  }
  function gbAudio(s, map, o) {
    const d = area(map, "WAVERAM"); return d ? [fxUnit(d.a, Math.random() < 0.5 ? randomBytes(16) : bytes(s, d.a, 16).map(b => b ^ 255), o, 600)] : [];
  }
  // Game Boy: paletas de color (GBC) y los registros de paleta clásicos (FF47-FF49, dentro del bloque de HRAM)
  function gbPalettes(s, map, o, level) {
    const oam = area(map, "OAM");
    const color = palettes(["BGPAL", "OBJPAL"], "le", 0x7FFF)(s, map, o, level);
    return oam ? [...color, fxUnit(oam.a + 0x147 + rnd(3), [rnd(256)], o, 120)] : color;
  }
  const word = (s, a) => s[a] | s[a+1] << 8;
  const toWords = list => list.flatMap(w => [w & 255, w >> 8 & 255]);
  // Busca un tramo con datos (no vacío) de "length" bytes dentro de una zona
  const busy = (s, a, n, length, align, test) => {
    for (let i = 0; i < 80 && n > length; i++) {
      const at = a + rnd(Math.floor((n - length) / align)) * align, v = bytes(s, at, length);
      if (test ? test(v) : new Set(v).size > 2) return [at, v];
    }
    return null;
  };
  // Neo Geo: cada casilla de un sprite son 2 palabras (número de dibujo y atributos: paleta y volteo)
  function neoTiles(s, map, o, level) {
    const d = area(map, "SPRMAP"), count = [12, 48, 160][level];
    const to = d && busy(s, d.a, d.n, count * 4, 4); if (!to) return [];
    const [a, old] = to, effect = rnd(5), delta = 1 + rnd([4, 32, 512][level]);
    const from = busy(s, d.a, d.n, count * 4, 4) || to;
    const out = [];
    for (let i = 0; i < count; i++) {
      let tile = old[i*4] | old[i*4+1] << 8, attr = old[i*4+2] | old[i*4+3] << 8;
      if (effect === 0) tile = tile + delta & 0xFFFF;                 // piezas corridas
      if (effect === 1) { tile = word(s, from[0] + i*4); attr = word(s, from[0] + i*4 + 2); } // piezas de otro sprite
      if (effect === 2) attr ^= 1 + rnd(3);                           // volteadas
      if (effect === 3) attr = attr & 0x00FF | rnd(256) << 8;         // otra paleta
      if (effect === 4) tile = word(s, a);                            // una pieza repetida
      out.push(...toWords([tile, attr]));
    }
    return [fxUnit(a, out, o, 90)];
  }
  // Neo Geo: cambia las paletas que de verdad usan los sprites y la capa fija (cada una son 16 colores de 16 bits)
  function neoPalettes(s, map, o, level) {
    const pal = area(map, "PALRAM"), spr = area(map, "SPRMAP"), fix = area(map, "FIXMAP"); if (!pal) return [];
    const used = new Set();
    for (let i = 0; i < 400; i++) {
      if (spr) used.add(s[spr.a + rnd(Math.floor(spr.n / 4)) * 4 + 3]);
      if (fix) used.add(s[fix.a + rnd(Math.floor(fix.n / 2)) * 2 + 1] >> 4);
    }
    const list = [...used].filter(p => p < pal.n / 32 / 2 * 2 && new Set(bytes(s, pal.a + p * 32, 32)).size > 2); if (!list.length) return [];
    const out = [], count = [1, 3, 8][level], effect = rnd(3);
    for (let n = 0; n < count; n++) {
      const at = pal.a + pick(list) * 32, c = Array.from({length: 15}, (_, i) => word(s, at + 2 + i * 2));
      const v = effect === 0 ? c.map(() => rnd(0x10000)) : effect === 1 ? c.map(w => w ^ 0x0FFF) : c.slice(1).concat(c[0]);
      out.push(fxUnit(at + 2, toWords(v), o, 240));
    }
    return out;
  }
  // Neo Geo: el chip encoge cada sprite por separado (ancho en 4 bits, alto en 8)
  function neoZoom(s, map, o, level) {
    const d = area(map, "ZOOM"), sy = area(map, "POSY"); if (!d || !sy) return [];
    const count = [4, 12, 40][level], first = 1 + rnd(380 - count), effect = rnd(3), same = rnd(0x1000);
    const out = [fxUnit(d.a + first * 2, toWords(Array.from({length: count}, (_, i) =>
      effect === 0 ? same : effect === 1 ? rnd(0x1000) : (15 - i % 16) << 8 | 255 - (i * 24) % 256)), o, 180)];
    if (level) out.push(fxUnit(sy.a + first * 2, toWords(Array.from({length: count}, (_, i) =>
      word(s, sy.a + (first + i) * 2) & ~0x3F | 1 + rnd(33))), o, 180)); // estira o corta la altura
    return out;
  }
  // Neo Geo: mueve grupos de sprites o rompe la unión entre sus columnas (bit 6 de la palabra de altura)
  function neoPositions(s, map, o, level) {
    const y = area(map, "POSY"), x = area(map, "POSX"); if (!y || !x) return [];
    const count = [4, 12, 40][level], first = 1 + rnd(380 - count), move = (1 + rnd([12, 60, 255][level])) << 7;
    const read = d => Array.from({length: count}, (_, i) => word(s, d.a + (first + i) * 2));
    const effect = rnd(4);
    if (effect === 0) return [fxUnit(x.a + first * 2, toWords(read(x).map(w => w + move & 0xFF80)), o, 150)];
    if (effect === 1) return [fxUnit(y.a + first * 2, toWords(read(y).map(w => w + move & 0xFFFF)), o, 150)];
    if (effect === 2) return [fxUnit(x.a + first * 2, toWords(read(x).map((w, i) => w + (i * move >> 2 & 0xFF80) & 0xFF80)), o, 150)]; // en abanico
    return [fxUnit(y.a + first * 2, toWords(read(y).map(w => w ^ (Math.random() < 0.4 ? 0x40 : 0))), o, 150)];
  }
  // Neo Geo: la capa fija (marcador y textos); cada palabra es un dibujo de 12 bits y una paleta de 4
  function neoText(s, map, o, level) {
    const d = area(map, "FIXMAP"), count = [2, 8, 28][level];
    const to = d && busy(s, d.a, d.n, count * 2, 2); if (!to) return [];
    const effect = rnd(3), delta = 1 + rnd([3, 16, 128][level]), from = busy(s, d.a, d.n, count * 2, 2) || to;
    return [fxUnit(to[0], toWords(Array.from({length: count}, (_, i) => {
      const w = word(s, to[0] + i * 2);
      return effect === 0 ? w & 0xF000 | w + delta & 0x0FFF : effect === 1 ? word(s, from[0] + i * 2) : w & 0x0FFF | rnd(16) << 12;
    })), o, 60)];
  }
  // MAME: cada placa guarda su memoria a su manera y el savestate no pone nombres, así que las zonas se reconocen por sus datos
  const lively = v => { let zero = 0; for (const b of v) if (!b) zero++; return zero < v.length * 0.5; };
  const mameWhere = (s, map, length, test) => { const d = area(map, "DATA"); return d && busy(s, d.a, d.n, length, 2, test); };
  function mameScreen(s, map, o, level) {
    const length = [16, 64, 192][level], test = v => lively(v) && new Set(v).size > 2;
    const to = mameWhere(s, map, length, test); if (!to) return [];
    const [a, old] = to, effect = rnd(5), delta = 1 + rnd([4, 24, 128][level]), step = 1 + rnd(2);
    const from = mameWhere(s, map, length, test) || to, shift = 1 + rnd(length - 1);
    const v = effect === 0 ? old.map((b, i) => i % step ? b : b + delta & 255) // casillas corridas
      : effect === 1 ? from[1]                                               // trozo de otra parte
      : effect === 2 ? old.map((_, i) => old[i % (2 << rnd(3))])             // patrón repetido
      : effect === 3 ? old.map((_, i) => old[(i + shift) % length])          // desplazado
      : old.slice().reverse();
    return [fxUnit(a, v, o)];
  }
  function mameColors(s, map, o, level) {
    const length = [16, 64, 256][level];
    // zonas con pocos valores distintos suelen ser atributos de color
    const flat = Math.random() < 0.6 && mameWhere(s, map, length, v => lively(v) && new Set(v).size <= 12);
    if (flat) { const add = 1 + rnd(15); return [fxUnit(flat[0], flat[1].map(b => b + add & 255), o)]; }
    const spot = mameWhere(s, map, length, v => lively(v) && new Set(v).size > 8); if (!spot) return [];
    const effect = rnd(2), out = [];
    for (let i = 0; i + 1 < length; i += 2) { // trata el tramo como colores de 16 bits
      const w = spot[1][i] | spot[1][i+1] << 8;
      out.push(...toWords([effect ? w & 0x8000 | (w << 5 | w >> 10) & 0x7FFF : w ^ 0x7FFF]));
    }
    return [fxUnit(spot[0], out, o)];
  }
  function mameObjects(s, map, o, level) {
    const size = pick([4, 8]), count = [3, 8, 24][level];
    const to = mameWhere(s, map, size * count, v => new Set(v).size > 6); if (!to) return [];
    const [a, old] = to, v = old.slice(), field = rnd(size), effect = rnd(3), move = 1 + rnd([8, 48, 255][level]);
    for (let i = 0; i < count; i++) {
      if (effect === 0) v[i * size + field] = old[i * size + field] + move & 255;      // todos corridos
      if (effect === 1) v[i * size + field] = old[(count - 1 - i) * size + field];     // intercambiados
      if (effect === 2) v[i * size + field] = old[i * size + field] + i * move & 255;  // en abanico
    }
    return [fxUnit(a, v, o, 120)];
  }
  const mameMap = s => {
    const [a, b] = domain(s);
    return text(s, a, 8) === "MAMESAVE" && b - a > 512 ? [{id: "DATA", a: a + 24, n: b - a - 24}] : null; // sin tocar la cabecera
  };
  const mode = (label, apply) => ({label, apply});
  // chrLive: la NES guarda los gráficos de muchos juegos en el cartucho, fuera del savestate; el launcher los cambia en la memoria del emulador
  const CONSOLES = {
    neofx: {core: "arcade", name: "Neo Geo Engine", info: "Estilo Neo Geo: sprites en piezas, estirados y descolocados, paletas, marcador y números.", modes: {
      tiles: mode("Sprites y fondos (piezas)", neoTiles), zoom: mode("Estirar y encoger", neoZoom), positions: mode("Posiciones y uniones", neoPositions),
      palettes: mode("Colores", neoPalettes), text: mode("Marcador y textos", neoText),
      numbers: mode("Números y valores (RAM del juego)", numbers([["68KRAM", 0, 0x1000]], 2))}},
    mamefx: {core: "mame", name: "MAME Engine", map: mameMap, info: "Para juegos de MAME: pantalla, colores, objetos y números. Reconoce las zonas por sus datos, así que el resultado cambia mucho de un juego a otro.", modes: {
      screen: mode("Pantalla (mapas y gráficos)", mameScreen), colors: mode("Colores", mameColors), objects: mode("Objetos y posiciones", mameObjects),
      numbers: mode("Números y valores", numbers([["DATA", 0, 0]], 1))}},
    dsfx: {core: "desmume2015", name: "DS Engine", info: "Estilo DS: gráficos y texturas, colores, sprites y números de las dos pantallas.", modes: {
      tiles: mode("Gráficos y texturas", stateTiles("VRAM", "packed")), palettes: mode("Colores", palettes(["PALRAM"], "le", 0x7FFF)),
      sprites: mode("Sprites", spritesIn("OAM", 8, [1, 3, 4, 5], [0, 2])), numbers: mode("Números y valores", numbers([["MAINRAM", 0, 0], ["DTCM", 0, 0x1000]], 4))}},
    nesfx: {core: "nes", name: "NES Engine", info: "Corrompe casi todo: gráficos, colores, fondos y textos, sprites y números.", modes: {
      tiles: mode("Gráficos (tiles)", stateTiles("CHR-RAM", "nes")), palettes: mode("Colores", palettes(["PALRAM"], "nes", 63)),
      maps: mode("Fondos y textos", tilemap("VRAM", 0)), sprites: mode("Sprites", nesSprites),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0x700], ["RAM", 0x300, 0], ["RAM", 0x300, 0]], 1))}},
    snesfx: {core: "snes", name: "SNES Engine", info: "Estilo SNES: tiles de 16 colores, paletas de color, sprites y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "snes")), palettes: mode("Colores", palettes(["CGRAM"], "be", 0x7FFF)),
      sprites: mode("Sprites", spritesIn("OAM", 4, [2, 3], [0, 1])), numbers: mode("Números y valores", numbers([["WRAM", 0, 0x1FF00], ["WRAM", 0x2000, 0]], 1)),
      audio: mode("Audio (experimental)", snesAudio)}},
    gbfx: {core: "gb", name: "Game Boy Engine", info: "Estilo Game Boy: tiles, mapas de fondo, tonos, sprites y números.", modes: {
      tiles: mode("Gráficos (tiles)", stateTiles("VRAM", "gb")), maps: mode("Fondos y textos", tilemap("VRAM", 0x1800, 0x800)),
      palettes: mode("Tonos y colores", gbPalettes), sprites: mode("Sprites", spritesIn("OAM", 4, [2, 3], [0, 1])),
      numbers: mode("Números y valores", numbers([["WRAM", 0, 0x100]], 1)), audio: mode("Audio (onda)", gbAudio)}},
    gbafx: {core: "gba", name: "GBA Engine", info: "Estilo GBA: gráficos, paletas, sprites y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "packed")), palettes: mode("Colores", palettes(["PALRAM"], "le", 0x7FFF)),
      sprites: mode("Sprites", spritesIn("OAM", 8, [1, 3, 4, 5], [0, 2])), numbers: mode("Números y valores", numbers([["EWRAM", 0, 0], ["IWRAM", 0, 0x400]], 2))}},
    smsfx: {core: "segaMS", name: "Master System Engine", info: "Estilo Master System: gráficos, colores y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "packed")), palettes: mode("Colores", palettes(["CRAM"], "nes", 63)),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0], ["RAM", 0x100, 0]], 1))}},
    ggfx: {core: "segaGG", name: "Game Gear Engine", info: "Estilo Game Gear: gráficos, colores de 12 bits y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "packed")), palettes: mode("Colores", palettes(["CRAM"], "le", 0x0FFF)),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0], ["RAM", 0x100, 0]], 1))}},
    pcefx: {core: "pce", name: "PC Engine Engine", info: "Estilo PC Engine: gráficos, colores, sprites y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "snes")), palettes: mode("Colores", palettes(["PALRAM"], "le", 0x1FF)),
      sprites: mode("Sprites", spritesIn("SAT", 8, [4, 6], [0, 2])), numbers: mode("Números y valores", numbers([["RAM", 0, 0]], 1))}},
    wsfx: {core: "ws", name: "WonderSwan Engine", info: "Estilo WonderSwan: gráficos (mono y color), colores, sprites y números.", modes: {
      tiles: mode("Gráficos mono", stateTiles("TILES", "gb")), tiles2: mode("Gráficos de color", stateTiles("TILES2", "packed")),
      palettes: mode("Colores", palettes(["PALRAM"], "le", 0x0FFF)), sprites: mode("Sprites", spritesIn("SPR", 4, [0, 1], [2, 3])),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0]], 1))}},
    ngpfx: {core: "ngp", name: "Neo Geo Pocket Engine", info: "Estilo Neo Geo Pocket: gráficos, mapas, colores, sprites y números.", modes: {
      tiles: mode("Gráficos (tiles)", stateTiles("CHR", "gb")), maps: mode("Fondos y textos", tilemap("SCROLL", 0)),
      palettes: mode("Colores", palettes(["PALRAM"], "le", 0x0FFF)), sprites: mode("Sprites", spritesIn("SPR", 4, [0, 1], [2, 3])),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0]], 1))}},
    vbfx: {core: "vb", name: "Virtual Boy Engine", info: "Estilo Virtual Boy: gráficos, mapas y objetos, y números.", modes: {
      tiles: mode("Gráficos (tiles)", stateTiles("CHR", "gb")), maps: mode("Mapas y objetos", stateTiles("DRAM", "packed")),
      numbers: mode("Números y valores", numbers([["WRAM", 0, 0]], 2))}},
    c64fx: {core: "c64", name: "Commodore 64 Engine", info: "Estilo C64: pantalla de texto, colores, gráficos y números.", modes: {
      screen: mode("Pantalla de texto", tilemap("SCREEN", 0)), colors: mode("Colores de la pantalla", palettes(["COLOR"], "nes", 15)),
      gfx: mode("Gráficos y letras", stateTiles("GFX", "gb")), numbers: mode("Números y valores", numbers([["RAM", 0x2, 0xE000], ["RAM", 0x800, 0xA000]], 1))}},
    c128fx: {core: "c128", name: "Commodore 128 Engine", info: "Estilo C128: pantalla de texto de 40 columnas y números.", modes: {
      screen: mode("Pantalla de texto", tilemap("SCREEN", 0)),
      numbers: mode("Números y valores", numbers([["RAM", 0x2, 0xE000], ["RAM", 0x1C00, 0x6000], ["RAM1", 0, 0]], 1))}},
    vic20fx: {core: "vic20", name: "VIC-20 Engine", info: "Estilo VIC-20: pantalla, colores y números.", modes: {
      screen: mode("Pantalla de texto", tilemap("SCREEN", 0)), colors: mode("Colores de la pantalla", palettes(["COLOR"], "nes", 15)),
      numbers: mode("Números y valores", numbers([["RAM", 0, 0x200], ["RAM0", 0x2, 0]], 1))}},
    plus4fx: {core: "plus4", name: "Plus/4 Engine", info: "Estilo Plus/4: pantalla de texto, colores, gráficos y números.", modes: {
      screen: mode("Pantalla de texto", tilemap("SCREEN", 0)), colors: mode("Colores de la pantalla", palettes(["COLOR"], "nes", 127)),
      gfx: mode("Gráficos y letras", stateTiles("GFX", "gb")), numbers: mode("Números y valores", numbers([["RAM", 0x2, 0xE000], ["RAM", 0x1000, 0x8000]], 1))}},
    petfx: {core: "pet", name: "PET Engine", info: "Estilo PET: pantalla de texto y números.", modes: {
      screen: mode("Pantalla de texto", tilemap("SCREEN", 0)),
      numbers: mode("Números y valores", numbers([["RAM", 0x2, 0x7C00], ["RAM", 0x400, 0x3000]], 1))}},
    mdfx: {core: "segaMD", name: "Genesis Engine", info: "Estilo Genesis: tiles, colores, sprites, scroll y números.", modes: {
      tiles: mode("Gráficos y fondos", stateTiles("VRAM", "packed")), palettes: mode("Colores", palettes(["CRAM"], "le", 0x1FF)),
      sprites: mode("Sprites", mdSprites), scroll: mode("Pantalla que se tuerce (scroll)", mdScroll),
      numbers: mode("Números y valores", numbers([["68KRAM", 0, 0x400]], 2))}},
    psxfx: {core: "psx", name: "PS1 Engine", info: "Estilo PS1: texturas, modelos 3D que se estiran, escalas, sonido y números.", modes: {
      tiles: mode("Texturas e imágenes", psxTextures), models: mode("Modelos 3D (estirar)", psxStretch), scales: mode("Escalas (agrandar / aplastar)", psxScales), numbers: mode("Números y valores", numbers([["MAINRAM", 0x10000, 0]], 4)),
      audio: mode("Audio", psxAudio)}}
  };
  function consoleFx(s, o) {
    const engine = CONSOLES[o.engine], map = engine.map ? engine.map(s) : memoryMap(s, engine.core);
    if (!map) throw new Error(o.engine === "neofx" ? "No reconozco la memoria de Neo Geo: esta engine solo sirve con juegos de Neo Geo, ya en marcha"
      : "La " + engine.name + " solo funciona con su consola");
    const level = STRENGTH[o.fxStrength] ?? 1, all = !engine.modes[o.fxMode];
    const list = all ? Object.values(engine.modes) : [engine.modes[o.fxMode]], layer = [];
    // en TODO cada tipo recibe la intensidad completa
    for (const m of list) for (let i = Math.min(o.intensity, 100); i > 0; i--) layer.push(...m.apply(s, map, o, level));
    if (!layer.length && !o.chrLive) throw new Error("No encontré datos para ese modo en este momento. Avanza en el juego o prueba otro modo");
    return layer;
  }

  // Blast Radius
  function generate(s, o) {
    if (o.engine === "n64gfx") return n64graphics(s, o);
    if (CONSOLES[o.engine]) return consoleFx(s, o);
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
  return {CONSOLES, tileEdit, domain, domains, memoryMap, findModels, findTextures, findScales, findAudio, findCollisions, instruments, parseList, LISTS, generate, activate, step, reroll, PERSISTENT};
})();
if (typeof module !== "undefined") module.exports = RTC;
