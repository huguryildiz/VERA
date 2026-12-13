import { assertEquals } from "jsr:@std/assert@^1.0.0";
import { defaultLogoUrl, qrCenterLogoUrl } from "./email-logo.ts";

// qa: edge.shared.email-logo.01
Deno.test("email-logo — builds Storage URLs from SUPABASE_URL", () => {
  Deno.env.set("SUPABASE_URL", "https://abc.supabase.co/");
  try {
    // A trailing slash on SUPABASE_URL does not double the separator.
    assertEquals(
      defaultLogoUrl(),
      "https://abc.supabase.co/storage/v1/object/public/vera_logo/email-logo-dark.png",
    );
    assertEquals(
      qrCenterLogoUrl(),
      "https://abc.supabase.co/storage/v1/object/public/vera_logo/email-logo-white.png",
    );
  } finally {
    Deno.env.delete("SUPABASE_URL");
  }
});

// qa: edge.shared.email-logo.02
Deno.test("email-logo — returns empty strings without SUPABASE_URL", () => {
  Deno.env.delete("SUPABASE_URL");
  assertEquals(defaultLogoUrl(), "");
  assertEquals(qrCenterLogoUrl(), "");
});
