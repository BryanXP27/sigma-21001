import { afterEach, describe, expect, it, vi } from "vitest";

async function loadAuthModule() {
  vi.resetModules();
  return import("./core/auth.js");
}

function stubProductionEnv(overrides: Record<string, string> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DATABASE_URL", "postgres://user:pass@example.test/db");
  vi.stubEnv("JWT_SECRET", "j".repeat(48));
  vi.stubEnv("OTP_SECRET", "o".repeat(48));
  vi.stubEnv("SMS_PROVIDER", "sandbox");
  vi.stubEnv("DEMO_MODE", "false");
  for (const [key, value] of Object.entries(overrides)) {
    vi.stubEnv(key, value);
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("production configuration", () => {
  it("rejects sandbox SMS in production without demo mode", async () => {
    stubProductionEnv();
    const { validateAuthConfiguration } = await loadAuthModule();

    expect(() => validateAuthConfiguration()).toThrow(/sandbox/i);
  });

  it("allows sandbox SMS only when demo mode is explicit", async () => {
    stubProductionEnv({ DEMO_MODE: "true" });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { validateAuthConfiguration, isDemoMode } = await loadAuthModule();

    expect(isDemoMode()).toBe(true);
    expect(() => validateAuthConfiguration()).not.toThrow();
  });

  it("requires Twilio credentials when the provider is twilio", async () => {
    stubProductionEnv({ SMS_PROVIDER: "twilio" });
    const { validateAuthConfiguration } = await loadAuthModule();

    expect(() => validateAuthConfiguration()).toThrow(/TWILIO_ACCOUNT_SID/);
  });

  it("requires a long OTP secret in production", async () => {
    stubProductionEnv({ DEMO_MODE: "true", OTP_SECRET: "short" });
    const { validateAuthConfiguration } = await loadAuthModule();

    expect(() => validateAuthConfiguration()).toThrow(/OTP_SECRET/);
  });
});
