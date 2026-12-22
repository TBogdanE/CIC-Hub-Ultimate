# CIC Hub Ultimate

Windows desktop utility & USB installer for classic **CIC** infotainment systems — crafted by an independent developer (**TBE Dev**).

> **Website & Legal:** https://tbogdane.github.io/CIC-Hub-Ultimate/  
> **Download Latest Windows App:** https://github.com/TBogdanE/CIC-Hub-Ultimate/releases  
> **Support:** tbogdane.co@gmail.com

> [!IMPORTANT]
> **BETA Notice:** Everything in CIC Hub and all included apps is currently in **BETA** — some features and behavior may vary from vehicle to vehicle depending on CIC firmware, hardware variant, or OBD coding. Provided **"AS IS"** without warranties — see [Terms of Service & Disclaimer](https://tbogdane.github.io/CIC-Hub-Ultimate/legal.html#terms).

---

## What It Includes

- **Clean Windows USB Builder:** detects removable USB drives, formats safely to **FAT32 (MBR)**, verifies SHA-256 checksums on every package, and protects system drives.
- **One-Time Flash Plugin + VIN-Bound License:** cryptographically signed (`Ed25519`) per-VIN license (`license.lic`) issued automatically upon purchase.
- **TBE Dev Custom Apps Suite (HDD-only installs & updates — zero Flash writes after Step 1):**
  - **Live Cockpit** — live vehicle telemetry dashboard *(Working)*
  - **Live Data Reader** — companion add-on for Live Cockpit (must run in the background to supply live vehicle data for Pages 2 and 3 of Live Cockpit) *(Working)*
  - **Performance Timer** — acceleration timing & stats *(Working · Improving)*
  - **Ambient Mode** — clean ambient screen *(Working)*
  - **Error Snake** — retro arcade mini-game *(Working)*
  - **Freedoom** — retro FPS port, open-source BSD/GPLv2 assets & engine *(Working)*
  - **Welcome Sound** — custom startup chime *(Work in Progress · Unavailable)*
- **Free Read-Only Compatibility Check:** available inside the desktop app after creating an account (indicative check for OBD coding flags; zero Flash writes).
- **Clean Stock Uninstall Tool:** removes both Flash plugin/license and HDD runtime/apps completely, restoring stock behavior.

---

## Pricing & Licensing

- **One-Time Lifetime License: €15 + tax** *(launch discount from ~~€20~~ until December 24, 2026, 00:00 EET / UTC+2, then €20 — 1 Vehicle VIN)*
- Ongoing updates & fixes to included apps — **free forever**.
- Payments, VAT/sales tax, and invoices are handled securely by **Polar.sh** (Merchant of Record).
- 1 account = 1 registered 17-character VIN.

---

## Quick Start

1. Download the latest **CIC Hub** Windows release from [**Releases**](https://github.com/TBogdanE/CIC-Hub-Ultimate/releases).
2. Create an account, confirm your email, and enter your 17-character VIN carefully.
3. Review the **How To** section inside the app (OBD coding prerequisites & FAT32 MBR USB guide).
4. *(Optional)* Run the free read-only **Compatibility Check** USB test inside the app.
   - *Note:* The Compatibility Check is purely indicative — it only reports whether the OBD coding flags are currently enabled. Depending on your vehicle/firmware, Custom Apps require either all 4 flags (`A4A_REMOTE_APPS`, `REMOTE_HMI`, `A4A`, `TERMINAL_UI`) or `TERMINAL_UI` (HMI Terminal).
5. Unlock your license via **Polar.sh**, prepare your Flash USB (Step 1) and App Store USB (Step 2), and enjoy!

---

## Support the Project

This is an independent passion project with no affiliation with any automotive brand.  
If you'd like to support ongoing research, hardware test benches, and upcoming apps:

- **Buy Me a Coffee:** https://buymeacoffee.com/tbogdane
- **Support Email:** tbogdane.co@gmail.com

---

## Legal & Open Source

- [Terms of Service](https://tbogdane.github.io/CIC-Hub-Ultimate/legal.html#terms)
- [Refund Policy](https://tbogdane.github.io/CIC-Hub-Ultimate/legal.html#refunds)
- [Privacy Policy (GDPR)](https://tbogdane.github.io/CIC-Hub-Ultimate/legal.html#privacy)
- [Open-Source Notices](https://tbogdane.github.io/CIC-Hub-Ultimate/legal.html#oss) — GPLv2 source for the retro FPS engine is published in [`open-source/freedoom-gplv2/`](./open-source/freedoom-gplv2/).

*Disclaimer: Independent aftermarket software in BETA. Provided "AS IS" without warranties and with no affiliation, endorsement, or connection to any vehicle manufacturer.*
