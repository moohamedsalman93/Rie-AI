import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SwarmPanel } from "../SwarmPanel";

describe("SwarmPanel", () => {
  it("groups items into This Chat and Other Chats without filter tabs, and shows stop and navigation buttons", () => {
    const html = renderToStaticMarkup(
      <SwarmPanel
        currentThreadId="thread_1"
        jobs={[
          {
            job_id: "job_abc123",
            thread_id: "thread_1",
            task: "Research latest Vite 7 release notes",
            status: "running",
            mode: "background",
            started_at: new Date().toISOString(),
            events: [{ message: "Searching web for Vite 7" }],
          },
          {
            job_id: "job_other99",
            thread_id: "thread_2",
            task: "Summarize project README",
            status: "completed",
            mode: "background",
            started_at: new Date().toISOString(),
            result: "Summary ready.",
            events: [],
          },
        ]}
        subchats={[
          {
            id: "subchat_1",
            parent_thread_id: "thread_2",
            parent_title: "Refactor Backend",
            title: "Coding Specialist: Fix header",
            subagent_type: "coding_specialist",
            subagent_status: "running",
            message_count: 3,
            updated_at: new Date().toISOString(),
          },
        ]}
        runningCount={2}
        isRefreshing={false}
        onRefresh={vi.fn()}
        onCancelJob={vi.fn()}
        onCancelSubchat={vi.fn()}
        onOpenSubchat={vi.fn()}
        onSelectThread={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Agents");
    expect(html).toContain("2 running");
    expect(html).toContain("This Chat (1)");
    expect(html).toContain("Other Chats (2)");
    expect(html).toContain("Research latest Vite 7 release notes");
    expect(html).toContain("Searching web for Vite 7");
    expect(html).toContain("Summarize project README");
    expect(html).toContain("Coding Specialist: Fix header");
    expect(html).toContain("From: Refactor Backend");
    expect(html).toContain('aria-label="Stop subagent"');
    expect(html).toContain("Main Chat");
    expect(html).toContain("Main");
    expect(html).toContain("Open conversation");
  });

  it("renders empty state when no subagents exist", () => {
    const html = renderToStaticMarkup(
      <SwarmPanel
        currentThreadId="thread_1"
        jobs={[]}
        subchats={[]}
        runningCount={0}
        isRefreshing={false}
        onRefresh={vi.fn()}
        onCancelJob={vi.fn()}
        onCancelSubchat={vi.fn()}
        onOpenSubchat={vi.fn()}
        onSelectThread={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Idle");
    expect(html).toContain("No agent activity yet");
  });
});
