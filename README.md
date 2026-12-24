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
  - **Live Cockpit** 1.5 *(Beta)*: Speed, RPM, temperatures, fuel, range and trip data live on the CIC screen, in two looks: Standard and Sport.
  - **Sport Displays** 1.0 *(Beta)*: Power, torque, boost, rail pressure and temperatures, read from the engine and shown as large dials or large values.
  - **Fault Memory** 2.0 *(Beta)*: Reads the fault codes of the control units and shows which are present and which are stored. It can also ask a control unit to clear them. Clearing does not repair the cause and is not confirmed in a car yet.
  - **DPF Life** 1.0 *(Beta)*: Shows what the engine reports about its diesel particulate filter. It only reads and does not start a regeneration. The values are not confirmed in a car yet.
  - **Mini View** 1.0 *(Beta; Not tested in a car yet)*: One or two values of your choice, such as speed or coolant temperature, next to the clock of the CIC menus.
  - **Performance Timer** *(Beta)*: Acceleration timer for 0–100 km/h and split-speed runs.
  - **Ambient Mode** *(Beta)*: A calm, dark screen for night driving: the clock, with speed, RPM and temperatures.
  - **Live Data Reader** *(Beta)*: Add-on for Live Cockpit. Runs in the background and supplies the data for pages 2 and 3.
  - **System Information** *(Beta; Not tested in a car yet)*: Shows which CIC hardware, software and coding you have, and whether Android Auto fits it. It only reads.
  - **Error Snake** *(Beta)*: Snake game for the rotary controller: collect trailers, dodge the warnings. The best score is saved. Only while parked.
  - **Freedoom** *(Beta)*: Retro FPS powered by Freedoom Phase 1 (BSD) and the open-source GPLv2 Doom engine. Only while parked.
  - **xDrive Switch** *(Alpha; Paid add-on · €5 + tax)*: Turns xDrive off, so you drive with rear-wheel drive only, and turns it back on from the CIC screen. [Read the warning first](https://tbogdane.github.io/CIC-Hub-Ultimate/#xdrive-switch).
  - **MP4 Player** 1.0 *(Alpha; Not tested in a car yet)*: Plays videos from the USB stick or the hard disk, after you convert them on your PC with the included tool. Only while parked.
  - **Fuel Log** *(Alpha; Not tested in a car yet)*: Keeps your refuellings and works out consumption and cost. Exports to USB.
  - **Driving Log** *(Alpha; Not tested in a car yet)*: Records your trips in the background, with speed, RPM and temperatures. Exports to USB.
- **Free Read-Only Compatibility Check:** available inside the desktop app after creating an account (indicative check for OBD coding flags; zero Flash writes).
- **Clean Stock Uninstall Tool:** removes both Flash plugin/license and HDD runtime/apps completely, restoring stock behavior.

---

## Pricing & Licensing

- **One-Time Lifetime License: €20 + tax** *(1 Vehicle VIN)*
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
