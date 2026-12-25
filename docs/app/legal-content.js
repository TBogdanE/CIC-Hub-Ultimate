'use strict';

window.CIC_LEGAL_DOCS = {
  terms: {
    label: 'Terms',
    title: 'Terms of Service',
    html: `
      <p><strong>Version:</strong> 2026-12-20-v1 &middot; <strong>Developer:</strong> TBE Dev (<code>tbogdane.co@gmail.com</code>)</p>
      <h4>1. Personal Independent Project &amp; No Brand Affiliation</h4>
      <p><strong>CIC Hub</strong> and the <strong>Custom Apps</strong> ecosystem are an independent, personal aftermarket software project developed by an individual developer. This project has <strong>no affiliation, endorsement, partnership, or connection with any automotive brand or manufacturer</strong>.</p>
      <h4>2. Per-VIN Lifetime License &amp; Retrofitted Units</h4>
      <p>Purchasing a license grants you a personal, non-exclusive, non-transferable lifetime license to use the cryptographically signed Flash plugin (<code>license.lic</code>) and TBE Dev Custom Apps on <strong>one (1) specific vehicle</strong> identified by your registered 17-character VIN. On <strong>retrofitted CIC headunits</strong>, the license verifies the VIN stored internally inside the CIC unit (if a retrofitted unit retains a donor VIN rather than your chassis VIN, you must enter the CIC unit&rsquo;s internal VIN). You are solely responsible for verifying the correct VIN before payment (1 account = 1 VIN). Reselling, sharing, redistributing, reverse-engineering, or bypassing the license mechanism is strictly prohibited.</p>
      <h4>3. BETA Status, Compatibility &amp; OBD Prerequisites</h4>
      <p>This software is provided in <strong>BETA</strong> strictly for classic <strong>CIC Professional</strong> headunits (not CCC, NBT, or NBT EVO). Depending on vehicle model year, hardware, or firmware version, <strong>some features or apps may work only partially or may not work at all on certain vehicles</strong>. A free, read-only <strong>Compatibility Check</strong> USB test is available after creating an account — its output is purely indicative (it only reports whether OBD coding flags are active). Running Custom Apps requires enabling either all 4 OBD coding parameters (<code>A4A_REMOTE_APPS</code>, <code>REMOTE_HMI</code>, <code>A4A</code>, <code>TERMINAL_UI</code>) or <code>TERMINAL_UI</code> (HMI Terminal) depending on the vehicle/firmware via your own OBD coding tool. <strong>If these required OBD parameters are not active, Custom Apps may not appear or may fail to function.</strong></p>
      <h4>4. Safety &amp; Zero Liability</h4>
      <p>Software is provided on an <strong>&ldquo;AS IS&rdquo;</strong> basis without warranties. Always keep the engine running during Flash installation, never cut power while writing, and keep backups. Only use entertainment apps while safely parked. To the maximum extent permitted by applicable law, <strong>TBE Dev assumes zero responsibility or liability</strong> for any vehicle, headunit, hardware, or software malfunction or damage. Use strictly at your own risk.</p>
      <h4>5. Violations &amp; Legal Consequences</h4>
      <p>Any violation of these Terms (including piracy, unauthorized redistribution, license tampering, API abuse, or fraudulent chargebacks) may result in <strong>immediate account deactivation and license revocation</strong> without notice, and <strong>may carry civil and/or criminal legal consequences</strong> under applicable law.</p>
    `,
  },
  refunds: {
    label: 'Refund Policy',
    title: 'Refund Policy & EU Digital Content Notice',
    html: `
      <p>Payments, VAT/sales tax, and invoices are handled by our Merchant of Record, <strong>Polar.sh</strong>.</p>
      <h4>1. Immediate Personalized Digital Delivery &amp; Final Sale</h4>
      <p>Once payment is confirmed, your unique Ed25519 license (<code>license.lic</code>) is immediately generated and cryptographically bound to your 17-character VIN. Once generation begins, <strong>purchases are final and non-refundable</strong> for change of mind, uncoded/missing OBD parameters, or entering an incorrect VIN (except where mandatory consumer law applies or for accidental duplicate payments). Double-check your VIN before completing checkout.</p>
      <h4>2. EU/UK 14-Day Right of Withdrawal Waiver</h4>
      <p>Under Article 16(m) of the <strong>EU Consumer Rights Directive (2011/83/EU)</strong>, by ticking the pre-payment confirmation checkboxes before checkout, you expressly agree to immediate digital delivery of your personalized VIN-bound license and acknowledge that you <strong>waive your 14-day right of withdrawal</strong> once license generation begins.</p>
      <h4>3. Polar.sh Terms, Support &amp; Statutory Rights</h4>
      <p>All payments, invoices, refunds, and disputes are processed by <strong>Polar.sh</strong> as Merchant of Record in accordance with Polar&rsquo;s Terms of Service and mandatory consumer law. Any approved full refund or chargeback automatically deactivates the associated account and revokes server access. Made a typo in your VIN or need help? Email <code>tbogdane.co@gmail.com</code> before opening a payment dispute and we will help review your case.</p>
    `,
  },
  privacy: {
    label: 'Privacy (GDPR)',
    title: 'Privacy Policy (GDPR)',
    html: `
      <p>We collect only the minimum data needed to run your account, issue your VIN-bound license, and prevent fraud.</p>
      <h4>1. Data Controller &amp; Legal Basis (GDPR)</h4>
      <p><strong>Data Controller:</strong> TBE Dev, independent individual developer based in Romania (EU), contact: <code>tbogdane.co@gmail.com</code>. Legal basis: <strong>Article 6(1)(b) GDPR</strong> (performance of a contract — account creation and VIN-bound license delivery) and <strong>Article 6(1)(f) GDPR</strong> (legitimate interest — anti-fraud protection and security audit logs).</p>
      <h4>2. Data Collected</h4>
      <p><strong>Full name</strong>, <strong>email address</strong> (login, password reset, support), <strong>17-character vehicle VIN</strong> (strictly to sign your <code>license.lic</code>), consent timestamps, and basic license/order metadata (order ID, license ID, voucher usage).</p>
      <p><strong>App Store likes:</strong> Likes in the App Store are optional. We store which apps you like with your account. Other license holders see only the number of likes, never your name, email or VIN. You can take a like back at any time.</p>
      <p><strong>Issues:</strong> An issue you send holds your car model, year, engine, your description and the Compatibility Check report, which can contain your VIN. Only you and the developer can read it. It is deleted together with your account, or earlier if you ask by email.</p>
      <h4>3. Payment Processing</h4>
      <p>Card, Apple Pay, Google Pay, billing address, and tax details are processed exclusively by <strong>Polar.sh</strong> (Merchant of Record). CIC Hub never sees or stores payment card details.</p>
      <h4>4. Infrastructure &amp; Local Security</h4>
      <p>Backend services run on <strong>Supabase</strong> (authentication, Postgres with strict Row Level Security, private signed downloads). On Windows, your local session is encrypted via Windows DPAPI (<code>safeStorage</code>). We never sell or share your data with advertisers.</p>
      <h4>5. Your GDPR Rights</h4>
      <p>You may request <strong>access</strong>, <strong>rectification</strong>, <strong>data export/portability</strong>, or <strong>erasure/deletion</strong> by emailing <code>tbogdane.co@gmail.com</code>. Minimal anti-fraud logs and statutory tax/invoice records managed by Polar.sh may be retained where legally required.</p>
    `,
  },
  oss: {
    label: 'Open Source',
    title: 'Open-Source & Third-Party Notices',
    html: `
      <h4>Freedoom Phase 1 (<code>freedoom1.wad</code>)</h4>
      <p>Copyright &copy; Contributors to the Freedoom project. Licensed under the <strong>BSD 3-Clause License</strong> (full text included in <code>COPYING.txt</code> inside the Freedoom app package).</p>
      <h4>Retro FPS Engine (<code>04-freedoom/caprun</code>)</h4>
      <p>Based on the open-source Doom engine (doomgeneric / id Software GPL release). Licensed under the <strong>GNU General Public License v2.0 (GPLv2)</strong>. Full license text is included in <code>LICENSE.txt</code> and the corresponding source code is available at <code>github.com/TBogdanE/CIC-Hub-Ultimate</code>.</p>
      <h4>Desktop Libraries</h4>
      <p>Built with Electron, Node.js, AdmZip, and Supabase JS under their respective open-source (MIT) licenses.</p>
    `,
  },
};
