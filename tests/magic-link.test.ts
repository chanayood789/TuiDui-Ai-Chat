import { describe, expect, it } from "vitest";
import { MAGIC_LINK_TTL_MS, signMagicToken, verifyMagicToken } from "@/src/auth/magic";
import { liffChannelId, loadConfig, magicLinkSecret } from "@/src/config";

describe("magic link tokens", () => {
  const secret = "channel-secret";
  const now = Date.UTC(2026, 11, 12, 10, 0, 0);

  it("signs and verifies a 7-day token", () => {
    const token = signMagicToken("U123", secret, now);
    expect(verifyMagicToken(token, secret, now)?.uid).toBe("U123");
    expect(verifyMagicToken(token, secret, now + MAGIC_LINK_TTL_MS)?.uid).toBe("U123");
    expect(verifyMagicToken(token, secret, now + MAGIC_LINK_TTL_MS + 1)).toBeNull();
  });

  it("rejects tampering, the wrong secret, and malformed tokens", () => {
    const token = signMagicToken("U123", secret, now);
    const [body, sig] = token.split(".");
    expect(verifyMagicToken(`${body}x.${sig}`, secret, now)).toBeNull();
    expect(verifyMagicToken(`${body}.${sig?.slice(0, -1)}a`, secret, now)).toBeNull();
    expect(verifyMagicToken(token, "other-secret", now)).toBeNull();
    expect(verifyMagicToken("not-a-token", secret, now)).toBeNull();
    expect(verifyMagicToken("", secret, now)).toBeNull();
  });

  it("falls back to CRON_SECRET and reads the LIFF channel id", () => {
    expect(magicLinkSecret(loadConfig({ CRON_SECRET: "cron" }))).toBe("cron");
    expect(magicLinkSecret(loadConfig({ LINE_CHANNEL_SECRET: "line", CRON_SECRET: "cron" }))).toBe("line");
    expect(liffChannelId(loadConfig({ NEXT_PUBLIC_LIFF_ID: "1234567890-Abcd" }))).toBe("1234567890");
    expect(liffChannelId(loadConfig({ NEXT_PUBLIC_LIFF_ID: "123-Ab", LINE_LIFF_CHANNEL_ID: "999" }))).toBe("999");
  });
});
