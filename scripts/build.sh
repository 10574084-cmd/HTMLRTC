#!/usr/bin/env bash
# Arma el sitio con EmulatorJS incluido (sin depender de un CDN externo)
set -euo pipefail
V=4.2.3
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/_site"
TMP="$(mktemp -d)"
rm -rf "$OUT"; mkdir -p "$OUT/data/cores/reports"
cp "$ROOT/index.html" "$ROOT/rtc-engine.js" "$ROOT/intro.webp" "$ROOT/LICENSE-RTCV.txt" "$ROOT/manifest.webmanifest" "$ROOT/lab.html" "$ROOT/lab-frame.html" "$OUT/"
cp -r "$ROOT/icons" "$OUT/"

fetch() { # paquete destino
  mkdir -p "$2"
  (cd "$2" && npm pack "$1@$V" --silent >/dev/null && tar xzf ./*.tgz && rm ./*.tgz)
}

fetch @emulatorjs/emulatorjs "$TMP/main"
cp -r "$TMP/main/package/data/." "$OUT/data/"

for core in fceumm nestopia snes9x gambatte mgba genesis_plus_gx picodrive \
            mupen64plus_next parallel_n64 pcsx_rearmed mednafen_psx_hw \
            mame2003_plus mame2003 fbneo desmume2015 \
            smsplus stella2014 a5200 prosystem handy virtualjaguar mednafen_pce mednafen_pcfx \
            mednafen_wswan mednafen_ngp beetle_vb opera yabause gearcoleco puae \
            vice_x64sc vice_x128 vice_xpet vice_xplus4 vice_xvic; do
  fetch "@emulatorjs/core-$core" "$TMP/$core"
  cp "$TMP/$core/package/"*.data "$OUT/data/cores/"
  cp "$TMP/$core/package/reports/"*.json "$OUT/data/cores/reports/"
done
rm -rf "$TMP"
du -sh "$OUT"
