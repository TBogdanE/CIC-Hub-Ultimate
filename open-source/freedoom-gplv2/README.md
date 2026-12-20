# Freedoom (CIC Port) — Corresponding Open-Source Code (GPLv2 & BSD 3-Clause)

This directory contains the complete corresponding source code and license texts for the **Freedoom** app distributed via **CIC Hub Ultimate**, in compliance with the **GNU General Public License v2.0 (GPLv2)** and the **3-Clause BSD License**.

> **Note:** Freedoom and the GPLv2 game engine are **free and open-source software**. Users are not charged for Freedoom or the GPLv2 engine; any optional CIC Hub Ultimate license covers only the independent desktop installer, signed Custom Apps plugin framework, and original TBE Dev utilities.

---

## Components & Licenses

### 1. Game Engine (`engine/` & `cic/`) — **GNU GPLv2**
- Based on **doomgeneric** / **Chocolate Doom** / original Linux Doom source code.
- **Copyright:**
  - Copyright © 1993–1996 id Software, Inc.
  - Copyright © Chocolate Doom & doomgeneric contributors
  - Copyright © 2026 TBE Dev (CIC QNX 6.3.2 SH-4 port in `cic/` and display/input headers in `common/`)
- **License:** GNU General Public License, Version 2 (`LICENSE.txt`).
- **Warranty:** Provided **AS-IS**, with **NO WARRANTY** of any kind (see GPLv2 Sections 11–12).

### 2. Game Data (`freedoom1.wad`) — **3-Clause BSD License**
- **Freedoom: Phase 1** (`freedoom1.wad`, shipped inside the app package alongside `COPYING.txt`).
- **Copyright:** Copyright © 2001–2024 Contributors to the Freedoom project.
- **License:** 3-Clause BSD License (`COPYING.txt`).
- Official project: https://freedoom.github.io/

---

## Directory Layout

- `engine/` — GPLv2 Doom engine (`doomgeneric` / Chocolate Doom C sources).
- `cic/` — QNX 6.3.2 SH-4 platform layer (`cic_doom.c`, `cic_input.c`, `cic_os_qnx.c`, `cic_ui.h`, `qr_enc.c`, `qr_enc.h`).
- `common/` — Minimal QNX GF display, font, and rotary controller headers required to compile `cic/` (`cap_gf.h`, `cap_bmw.h`, `cap_zbe.h`, `cap_sans.h`).
- `LICENSE.txt` — Full verbatim GNU General Public License v2.0 text.
- `COPYING.txt` — Full verbatim Freedoom 3-Clause BSD License text.

---

## Building for QNX 6.3.2 (SH-4 Little-Endian, Zero-FPU)

Compile all `.c` files in `cic/` (`cic_doom.c`, `cic_input.c`, `cic_os_qnx.c`, `qr_enc.c`) together with `engine/*.c` using an SH-4 little-endian `gcc` cross-compiler (`sh-elf-gcc` or QNX Momentics `qcc -Vgcc_ntoshle`) with:

- `-m4-single -ml -fno-leading-underscore -std=gnu99 -O2 -fno-strict-aliasing -fwrapv -fcommon -fno-builtin`
- `-DDOOMGENERIC_RESX=640 -DDOOMGENERIC_RESY=200`
- `-Icommon -Icic -Iengine`
- Link against QNX 6.3.2 shared libraries: `libgf.so.1`, `libproject_qnxapp_collect_srvlayermanager_client.so`, `libc.so.2`.
