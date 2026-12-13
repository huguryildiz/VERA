// supabase/functions/_shared/email-logo.ts
// ============================================================
// Logo URLs for outgoing notification emails.
//
// The logos live in the public Storage bucket `vera_logo` of the
// project the function runs in, so every project serves its own
// copy and no email depends on the web app's static files.
//
//   defaultLogoUrl() — header logo used when NOTIFICATION_LOGO_URL is unset
//   qrCenterLogoUrl() — white logo placed in the centre of QR codes
//
// Both read SUPABASE_URL at call time, so tests can change it.
// ============================================================

// Public object path of the email logos inside the `vera_logo` bucket.
const LOGO_BUCKET_PATH = "/storage/v1/object/public/vera_logo";

// Object names of the two email logos.
export const EMAIL_LOGO_DARK = "email-logo-dark.png";
export const EMAIL_LOGO_WHITE = "email-logo-white.png";

/** Public Storage URL of a file in the logo bucket, or "" without SUPABASE_URL. */
function storageLogoUrl(file: string): string {
  // Strip trailing slashes so the joined URL has exactly one "/".
  const base = (Deno.env.get("SUPABASE_URL") || "").trim().replace(/\/+$/, "");
  return base ? `${base}${LOGO_BUCKET_PATH}/${file}` : "";
}

/** Header logo URL for emails when no NOTIFICATION_LOGO_URL override is set. */
export function defaultLogoUrl(): string {
  return storageLogoUrl(EMAIL_LOGO_DARK);
}

/** White logo URL for the centre of QR codes. */
export function qrCenterLogoUrl(): string {
  return storageLogoUrl(EMAIL_LOGO_WHITE);
}
