import { useLayoutEffect, useRef } from "react";
import { cursorPosition, getCurrentWindow, availableMonitors, PhysicalPosition } from "@tauri-apps/api/window";

const desktopTools = new Set([
  "mouse_click", "keyboard_type", "get_desktop_state", "scroll_mouse",
  "drag_mouse", "move_mouse", "press_keys", "app_control",
]);

export function isDesktopCall(call) {
  return desktopTools.has(call?.name)
    || (call?.name === "task" && call.args?.subagent_type === "desktop_controller")
    || (call?.name === "execute_batched_plan" && Array.isArray(call.args?.steps)
      && call.args.steps.some(step => desktopTools.has(step.tool_name)));
}

export function besidePointer(cursor, size, monitor) {
  const { position, size: area } = monitor.workArea || monitor;
  const gap = Math.round(24 * monitor.scaleFactor);
  function place(value, start, span, length) {
    const end = start + span - length;
    const next = value + gap <= end ? value + gap : value - length - gap;
    return Math.max(start, Math.min(end, next));
  }
  return {
    x: place(cursor.x, position.x, area.width, size.width),
    y: place(cursor.y, position.y, area.height, size.height),
  };
}

export function useBubbleFollow(active, busy, suspended) {
  const following = useRef(false);
  const home = useRef(null);
  const timer = useRef(null);
  const running = useRef(false);
  useLayoutEffect(() => {
    if (active) running.current = true;
    if (!busy && !active) running.current = false;
    if (!running.current && !following.current) return;
    let disposed = false;
    let last = null;
    let monitors;
    let movedAt = 0;
    const win = getCurrentWindow();

    async function tick() {
      if (disposed || suspended?.()) return;
      try {
        if (!running.current) {
          if (home.current) await win.setPosition(home.current);
          if (!disposed) {
            home.current = null;
            following.current = false;
          }
          return;
        }
        following.current = true;
        if (!home.current) {
          const start = await win.outerPosition();
          if (disposed) return;
          home.current = start;
        }
        monitors ??= await availableMonitors();
        const cursor = await cursorPosition();
        if (disposed || suspended?.()) return;
        const monitor = monitors.find(({position: p, size: s}) =>
          cursor.x >= p.x && cursor.x < p.x + s.width &&
          cursor.y >= p.y && cursor.y < p.y + s.height);
        if (monitor && (!last || last.x !== cursor.x || last.y !== cursor.y)) {
          const size = await win.outerSize();
          if (disposed || suspended?.()) return;
          const here = await win.outerPosition();
          if (disposed || suspended?.()) return;
          // Let the user reach Stop without the window dodging their mouse.
          const margin = (performance.now() - movedAt > 180 ? 24 : 12) * monitor.scaleFactor;
          const near = cursor.x >= here.x - margin && cursor.x <= here.x + size.width + margin
            && cursor.y >= here.y - margin && cursor.y <= here.y + size.height + margin;
          if (!near) {
            const {x, y} = besidePointer(cursor, size, monitor);
            await win.setPosition(new PhysicalPosition(x, y));
            movedAt = performance.now();
          }
          last = cursor;
        }
      } catch (error) {
        console.warn("Bubble follow unavailable", error);
        if (!disposed) {
          following.current = false;
          if (home.current && !suspended?.()) await win.setPosition(home.current).catch(() => {});
          home.current = null;
        }
        return;
      }
      if (!disposed) timer.current = setTimeout(tick, 32);
    }
    if (running.current) tick();
    else timer.current = setTimeout(tick, 250);
    return () => {
      disposed = true;
      clearTimeout(timer.current);
    };
  }, [active, busy, suspended]);
  return following;
}
