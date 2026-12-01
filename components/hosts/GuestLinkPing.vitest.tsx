/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, className, onClick }: { href: string; children: ReactNode; className?: string; onClick?: () => void }) => (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));

import GuestLinkPing, { PlanMyStayLink, sendHostEvent } from "./GuestLinkPing";

/** A guest's visit and their way to the planner, counted for the host by the link's tag and nothing else. */

const fetchMock = vi.fn();
const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url, body: JSON.parse(String((init as RequestInit).body)), keepalive: (init as RequestInit).keepalive }));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("GuestLinkPing", () => {
  it("counts the visit once the page has loaded, by the tag alone", () => {
    render(<GuestLinkPing tag="a1b2c3d4" />);
    expect(sent()).toEqual([{ url: "/api/funnel-event", body: { event_type: "host_link_opened", host: "a1b2c3d4" }, keepalive: true }]);
  });
});

describe("PlanMyStayLink", () => {
  it("counts the press on the way to the planner", () => {
    render(
      <PlanMyStayLink href="/trips/new?destination=Rome" tag="a1b2c3d4" className="cta">
        Plan my stay
      </PlanMyStayLink>
    );
    const link = screen.getByRole("link", { name: "Plan my stay" });
    expect(link.getAttribute("href")).toBe("/trips/new?destination=Rome");
    fireEvent.click(link);
    expect(sent()).toEqual([{ url: "/api/funnel-event", body: { event_type: "host_plan_started", host: "a1b2c3d4" }, keepalive: true }]);
  });

  it("counts nothing for a link without a tag", () => {
    render(
      <PlanMyStayLink href="/trips/new" tag={null}>
        Plan my stay
      </PlanMyStayLink>
    );
    fireEvent.click(screen.getByRole("link", { name: "Plan my stay" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("sendHostEvent", () => {
  it("never throws, whatever the network does", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(() => sendHostEvent("host_link_opened", "a1b2c3d4")).not.toThrow();
    fetchMock.mockImplementationOnce(() => {
      throw new Error("no fetch here");
    });
    expect(() => sendHostEvent("host_link_opened", "a1b2c3d4")).not.toThrow();
  });
});
