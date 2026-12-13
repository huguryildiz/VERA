// Shared assertion: an email sent through Resend loads its logos from
// the project's Storage bucket, never from the web app's static files.

import { assert } from "jsr:@std/assert@^1.0.0";

// Logo URLs the helper builds from the harness SUPABASE_URL.
export const TEST_LOGO_DARK =
  "https://test.supabase.co/storage/v1/object/public/vera_logo/email-logo-dark.png";
export const TEST_LOGO_WHITE =
  "https://test.supabase.co/storage/v1/object/public/vera_logo/email-logo-white.png";

/** Check the HTML of a captured Resend request body for Storage logos. */
export function assertStorageLogos(resendBody: string, opts: { qr?: boolean } = {}) {
  // The Resend payload is JSON with the rendered email in `html`.
  const html = String((JSON.parse(resendBody) as { html?: string }).html ?? "");
  // Header logo comes from the Storage bucket.
  assert(html.includes(TEST_LOGO_DARK), "expected the Storage header logo in the email HTML");
  // No logo is loaded from the web app's public folder.
  assert(!html.includes("vera-eval.app/vera_logo"), "email HTML must not load a logo from the web app");
  // QR codes carry the Storage white logo as their centre image.
  if (opts.qr) {
    assert(
      html.includes(encodeURIComponent(TEST_LOGO_WHITE)),
      "expected the Storage white logo in the QR code URL",
    );
  }
}
