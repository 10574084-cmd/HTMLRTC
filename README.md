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
| N64 | RDRAM (en dos mitades de 4 MB), RSP DMEM, RSP IMEM. RDRAM comprobada con una ROM casera; sin probar con un juego comercial |
| MAME / Neo Geo | Sin mapa: tramos en % del savestate |

El botón **System Bus (solo RAM)** marca la RAM que ve la CPU. No incluye la ROM, porque el savestate no la guarda.

## N64 Engine

Engine propia (no es de RTCV), solo para Nintendo 64. Busca en la RDRAM datos con forma de gráficos:

- **Modelos:** grupos de vértices. Mueve solo una parte, para estirar puntas como orejas o manos.
- **Texturas:** bloques de imagen RGBA de 16 bits. Pinta de blanco las zonas oscuras, invierte colores, corre la imagen o repite franjas.
- **Escalas:** tres números iguales seguidos. Cambia uno o dos para estirar o aplastar.

- **Instrumentos, timbre:** deforma los coeficientes de las muestras de audio ADPCM.
- **Instrumentos, tono:** cambia la afinación para que suene más agudo o grave.
- **Instrumentos cruzados:** dos instrumentos se reconstruyen con los coeficientes del otro.
- **Instrumento por separado:** con Buscar instrumentos se elige uno de la lista. Van numerados, sin nombres.
- **Colisiones: atravesar:** baja suelos, sube techos y desactiva paredes en un grupo de triángulos.
- **Colisiones: suelos invisibles:** deja la colisión más arriba o más abajo que el dibujo.
- **Colisiones: pendientes torcidas:** inclina suelos.
- **Colisiones: tipo de suelo:** resbaladizo, hielo, arena movediza o, en caótico, lava.
- **Corromper TODO:** aplica de una vez cada tipo que encuentre: gráficos, audio y colisiones.
- **Todo menos colisiones:** lo mismo, pero sin tocar las colisiones. Está en el menú y como botón.

Las colisiones usan el formato de Super Mario 64 (comprobado en la descompilación n64decomp/sm64); otros juegos suelen usar otro.

Los modos de audio no cambian punteros ni longitudes, y el tono tiene un tope, para reducir los crasheos. El tono busca el formato de audio que usan juegos como Super Mario 64; no sirven para todos. El audio se ha probado solo con datos simulados, y puede sonar muy fuerte.

La detección es por aproximación: no sabe qué objeto es cada dato. Probada con datos simulados dentro del emulador, no con un juego comercial.

## Engines por consola

Son propias (no son de RTCV). En el selector solo aparece la de la consola que estás emulando, junto con las engines generales.

| Engine | Qué puede corromper |
|---|---|
| NES | Tiles (también CHR-ROM, editado en la memoria del emulador), colores, fondos y textos, sprites, números |
| SNES | Gráficos y fondos, colores, sprites, números, audio (experimental) |
| Game Boy | Tiles, fondos y textos, tonos y colores, sprites, números, onda de audio |
| GBA | Gráficos y fondos, colores, sprites, números |
| Genesis | Gráficos y fondos, colores, sprites, scroll, números |
| PS1 | Texturas e imágenes, **modelos 3D que se estiran** (como N64), **escalas** (agrandar/aplastar), números, audio |
| Master System | Gráficos y fondos, colores, números |
| Game Gear | Gráficos y fondos, colores de 12 bits, números |
| PC Engine | Gráficos, colores, sprites, números |
| WonderSwan | Gráficos mono y color, colores, sprites, números |
| Neo Geo Pocket | Gráficos, fondos, colores, sprites, números |
| Virtual Boy | Gráficos, mapas y objetos, números |
| Commodore 64 | Pantalla de texto, colores, gráficos y letras, números |
| Commodore 128 | Pantalla de texto (40 columnas), números |
| VIC-20 | Pantalla, colores, números |
| Commodore PET | Pantalla de texto, números |
| Commodore Plus/4 | Pantalla, colores, gráficos, números |
| Nintendo DS | Gráficos y texturas, colores, sprites, números |

La PS1 Engine busca vértices de la GTE (SVECTOR de 16 bits con relleno en 0) y matrices 3x3 en la RAM principal. Se probó con una demo casera que dibuja un cubo con la GTE (estirar y escalar se ven en pantalla); con juegos reales depende de que el juego deje esos datos en RAM tal cual, así que algunos no responderán. También acepta homebrew `.exe`. Otras consolas 3D (Saturn, 3DO, DS, Jaguar) todavía no tienen estirado. Master System y Game Gear se verificaron con una ROM casera que escribe patrones conocidos en RAM, VRAM y paleta; PC Engine, WonderSwan, Neo Geo Pocket y Virtual Boy leen las variables con nombre del savestate de Mednafen (comprobado con savestates reales de esos núcleos, pero no con juegos). Los Commodore (C64, C128, VIC-20, PET, Plus/4) leen los módulos del savestate de VICE; sus direcciones se comprobaron con programas caseros que escriben patrones en RAM, pantalla y color (el VIC-20 no se pudo recargar en el navegador, el núcleo se cuelga con cualquier estado). El resto de consolas añadidas (Saturn, PC-FX, Atari, Amiga, 3DO, ColecoVision, 32X…) siguen con los dominios por porcentaje.

En NES, los cambios de CHR-ROM no se deshacen con Deshacer ni se guardan en el Glitch Harvester: se usa **Restaurar gráficos originales**.
MAME y Neo Geo no tienen engine propia.

## MAME con CHD

Algunos juegos necesitan el romset `.zip` y además un `.chd`. El `.zip` va en la casilla del juego y el `.chd` en la casilla CHD, sin cambiar los nombres. El launcher lo coloca en una carpeta con el nombre del `.zip`, como pide MAME 2003-Plus. No todos los juegos con CHD funcionan.

El núcleo MAME 2003-Plus incluido (EmulatorJS 4.2.3, julio de 2025) lee CHD hasta la versión 3. Para Killer Instinct espera el romset antiguo (con `u98-l14`) y `kinst.chd`; el soporte nuevo del proyecto original es posterior y no está incluido.

## Nintendo DS

Usa el núcleo DeSmuME 2015, que no pide BIOS. Memory Domains: VRAM, PALRAM, OAM, MAINRAM, DTCM, ITCM, WRAM compartida y RAM del ARM7. La VRAM y la MAINRAM se comprobaron con una ROM de prueba propia; no se ha probado con juegos comerciales.

## Neo Geo y MAME

- **Neo Geo Engine** (solo con Neo Geo): sprites en piezas, estirar y encoger, posiciones y uniones, colores, marcador y números. Memory Domains: SPRMAP, FIXMAP, ZOOM, POSY, POSX, PALRAM, 68KRAM, Z80RAM.
- **MAME Engine** (solo con MAME): pantalla, colores, objetos y números. El savestate de MAME no trae nombres de zonas, así que las reconoce por sus datos y el resultado varía mucho según el juego.
- La BIOS `neogeo.zip` ahora se pasa sin descomprimir, porque el núcleo la busca como zip.
- Probado con juegos y BIOS de prueba hechos a mano, no con juegos comerciales.

## Más consolas

Se añadieron las demás consolas de EmulatorJS 4.2.3: Master System, Game Gear, Sega CD, 32X, Saturn, Atari 2600/5200/7800/Lynx/Jaguar, PC Engine, PC-FX, WonderSwan, Neo Geo Pocket, Virtual Boy, 3DO, ColecoVision, Amiga y la familia Commodore (64, 128, VIC-20, PET, Plus/4).

- Para estas consolas valen las engines generales y los Memory Domains en porcentajes; no tienen engine propia.
- Probado solo que cada núcleo se descarga y arranca con un archivo de prueba, no con juegos reales. Algunos núcleos pueden no entregar savestates y entonces no se podrán corromper.
- **PSP y DOS no están**: necesitan hilos del navegador (cabeceras especiales) que GitHub Pages no permite.
