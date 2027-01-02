import { expect, it, vi } from "vitest";
import { besidePointer, isDesktopCall, useBubbleFollow } from "../useBubbleFollow";

const mock = vi.hoisted(() => ({ refs: [], index: 0, position: {x: 40, y: 80} }));
vi.mock("react", () => ({
  useRef: value => mock.refs[mock.index++] ??= {current: value},
  useLayoutEffect: fn => { mock.cleanup = fn(); },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    outerPosition: async () => mock.position,
    outerSize: async () => ({width: 180, height: 50}),
    setPosition: async position => { mock.position = position; },
  }),
  availableMonitors: async () => [monitor],
  cursorPosition: async () => ({x: 500, y: 300}),
  PhysicalPosition: class { constructor(x, y) { this.x = x; this.y = y; } },
}));
const monitor = {position: {x: 0, y: 0}, size: {width: 1920, height: 1080}, scaleFactor: 1};

it("keeps the bubble on a scaled monitor left of the primary screen", () => {
  expect(besidePointer({x: -5, y: 990}, {width: 180, height: 50}, {
    scaleFactor: 1.5, workArea: {position: {x: -1600, y: 0}, size: {width: 1600, height: 1000}},
  })).toEqual({x: -221, y: 904});
});

it("recognizes direct, batched and delegated computer use", () => {
  expect(isDesktopCall({name:"mouse_click"})).toBe(true);
  expect(isDesktopCall({name:"task", args:{subagent_type:"desktop_controller"}})).toBe(true);
  expect(isDesktopCall({name:"execute_batched_plan", args:{steps:[{tool_name:"keyboard_type"}]}})).toBe(true);
  expect(isDesktopCall({name:"internet_search"})).toBe(false);
});

it("keeps the original position through thinking and restores it after completion", async () => {
  vi.useFakeTimers();
  async function render(active, busy) {
    mock.cleanup?.();
    mock.index = 0;
    useBubbleFollow(active, busy);
    await vi.advanceTimersByTimeAsync(300);
  }
  try {
    await render(true, true);
    expect(mock.position).toMatchObject({x:524, y:324});
    await render(false, true);
    expect(mock.position).toMatchObject({x:524, y:324});
    await render(false, false);
    expect(mock.position).toEqual({x:40, y:80});
  } finally {
    mock.cleanup?.();
    vi.useRealTimers();
  }
});
