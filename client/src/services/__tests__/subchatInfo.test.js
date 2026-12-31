import { afterEach, describe, expect, it, vi } from "vitest";
import { getSubchatInfo, getThreadInfo } from "../chatApi";

describe("floating chat parent navigation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not request history when a voice session ends before its first message", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await getSubchatInfo(null)).toBeNull();
    expect(await getSubchatInfo("9b254153-20c7-42a1-9afe-346720f80192")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still loads the return link for a subchat and allows direct metadata lookups", async () => {
    const child = { id: "subchat_42", parent_thread_id: "parent" };
    const parent = { id: "parent", parent_thread_id: null };
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => child })
      .mockResolvedValueOnce({ ok: true, json: async () => parent });
    vi.stubGlobal("fetch", fetch);
    expect(await getSubchatInfo(child.id)).toEqual(child);
    expect(fetch.mock.calls[0][0]).toMatch(/\/history\/subchat_42\/info$/);
    expect(await getThreadInfo(parent.id)).toEqual(parent);
    expect(fetch.mock.calls[1][0]).toMatch(/\/history\/parent\/info$/);
  });
});
