/**
 * Build-time configuration. Edit before producing the client's release APK.
 */
export const CONFIG = {
  /**
   * Base URL of the licence server in /server (e.g. https://license.example.com).
   * Empty = licensing disabled (development builds run unlocked).
   */
  LICENSE_SERVER_URL: '',

  /**
   * SHA-256 of the release signing certificate (lowercase hex, no colons).
   * When set, a re-signed (tampered) APK locks itself. Get it from the app's
   * Settings → Licence → "Signature" line after installing your release build.
   */
  EXPECTED_SIGNATURE_SHA256: '',

  /** Days the app keeps working offline after the last successful licence check. */
  OFFLINE_GRACE_DAYS: 7,

  /** Hours between background licence re-checks. */
  RECHECK_HOURS: 12,

  /** Lock on rooted devices (Shizuku itself does not need root). */
  BLOCK_ROOTED: false,

  /** Lock on emulators. */
  BLOCK_EMULATORS: true,
};
