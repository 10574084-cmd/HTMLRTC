# HTMLRTC

Launcher web no oficial, inspirado en RTCV. Usa EmulatorJS (requiere internet).

Engines recreados en JavaScript: Nightmare, Hellgenie, Distortion, Freeze, Pipe y Vector. Corrompe con Tab + Q o con el botón.

## Memory Domains

Las áreas se localizan dentro del savestate de cada núcleo y se pueden corromper por separado. La lista aparece al arrancar el juego.

| Consola | Áreas |
|---|---|
| NES | RAM, WRAM, VRAM, PALRAM, OAM, CHR-RAM (según el juego) |
| SNES | WRAM, SRAM, VRAM, CGRAM, OAM, APURAM |
| Game Boy / Color | WRAM, HRAM, OAM, VRAM, SRAM (según el juego), BGPAL, OBJPAL, WAVERAM |
| GBA | EWRAM, IWRAM, VRAM, PALRAM, OAM |
| Genesis | 68K RAM, Z80 RAM, VRAM, CRAM, VSRAM, SAT |
| PS1 | MainRAM, Scratchpad, VRAM, SPU RAM |
| N64 | RDRAM (en dos mitades de 4 MB), RSP DMEM, RSP IMEM. Calculado desde el código fuente, sin probar con un juego real |
| MAME / Neo Geo | Sin mapa: tramos en % del savestate |

El botón **System Bus (solo RAM)** marca la RAM que ve la CPU. No incluye la ROM, porque el savestate no la guarda.
