"use client";

import { useEffect, type ReactNode } from "react";
import { Link } from "@/lib/i18n/routing";

type HostEvent = "host_link_opened" | "host_plan_started";

/** One guest event for the host's count, by the link's tag. Sent from the browser, so crawlers don't count; never blocks. */
export function sendHostEvent(event_type: HostEvent, host: string): void {
  try {
    void fetch("/api/funnel-event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event_type, host }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Counting never stands between a guest and the planner.
  }
}

/** Counts the guest's visit once the page has loaded in their browser. */
export default function GuestLinkPing({ tag }: { tag: string }) {
  useEffect(() => {
    sendHostEvent("host_link_opened", tag);
  }, [tag]);
  return null;
}

/** The way on to the planner, counting the press for the host when the link has a tag. */
export function PlanMyStayLink({ href, tag, className, children }: { href: string; tag: string | null; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={className} onClick={() => tag && sendHostEvent("host_plan_started", tag)}>
      {children}
    </Link>
  );
}
