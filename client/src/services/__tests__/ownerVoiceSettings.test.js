import { afterEach, describe, expect, it, vi } from "vitest";

describe("Only My Voice settings test", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("selects the local live filter without changing normal verification", async () => {
    vi.stubEnv("VITE_API_URL", "http://localhost:14300");
    const { verifySpeakerAudio } = await import("../chatApi");
    const result = { only_my_voice: true, accepted_blocks: 2, total_blocks: 3 };
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => result });
    vi.stubGlobal("fetch", fetch);
    expect(await verifySpeakerAudio({ audio: "AAAA", only_my_voice: true })).toEqual(result);
    expect(fetch.mock.calls[0][0]).toBe("http://localhost:14300/api/speaker/verify");
    expect(fetch.mock.calls[0][1].redirect).toBe("error");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      only_my_voice: true, audio: "AAAA", sample_rate: 16000,
    });
    await verifySpeakerAudio({ audio: "AAAA" });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ audio: "AAAA", sample_rate: 16000 });
  });

  it("does not send local test recordings to a remote API", async () => {
    vi.stubEnv("VITE_API_URL", "https://example.org");
    const { verifySpeakerAudio } = await import("../chatApi");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(verifySpeakerAudio({ audio: "AAAA", only_my_voice: true })).rejects.toThrow(/local/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a raw score from a backend without Only My Voice support", async () => {
    vi.stubEnv("VITE_API_URL", "http://127.0.0.1:14300");
    const { verifySpeakerAudio } = await import("../chatApi");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ score: 0.87 }) }));
    await expect(verifySpeakerAudio({ audio: "AAAA", only_my_voice: true })).rejects.toThrow(/updated/);
  });
});
