import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useWindowManager } from "../useWindowManager";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(),
  LogicalPosition: class {},
  LogicalSize: class {},
}));

describe("optional Windows foreground lock", () => {
  let manager, win, setIsOpen;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { screen: { availWidth: 1280, availHeight: 720 } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    win = {
      unminimize: vi.fn(), minimize: vi.fn(), setSize: vi.fn(), show: vi.fn(),
      setAlwaysOnTop: vi.fn(), setFocus: vi.fn(), isFocused: vi.fn().mockResolvedValue(true),
      outerPosition: vi.fn().mockResolvedValue({ x: 1, y: 1 }), scaleFactor: vi.fn().mockResolvedValue(1),
    };
    getCurrentWindow.mockReturnValue(win);
    setIsOpen = vi.fn();
    function Harness() {
      manager = useWindowManager({ windowMode: "normal", setIsOpen, isOpen: false });
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function open() {
    const task = manager.handleOpen();
    await vi.advanceTimersByTimeAsync(50);
    await task;
  }

  it("shows the chat without locking if another window keeps focus", async () => {
    win.isFocused.mockResolvedValue(false);
    await open();
    expect(win.setFocus).toHaveBeenCalledOnce();
    expect(setIsOpen).toHaveBeenCalledWith(true);
    expect(win.show).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("keeps opening and minimizing usable if focus changes during the lock", async () => {
    invoke.mockRejectedValueOnce("Access is denied. (0x80070005)");
    await open();
    expect(invoke).toHaveBeenCalledWith("set_foreground_lock", { lock: true });
    await manager.handleMinimize();
    expect(invoke).toHaveBeenLastCalledWith("set_foreground_lock", { lock: false });
    expect(win.minimize).toHaveBeenCalledOnce();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("reports unrelated native failures", async () => {
    invoke.mockRejectedValueOnce("command unavailable");
    await open();
    expect(console.error).toHaveBeenCalledWith("Failed to lock foreground:", "command unavailable");
  });
});
