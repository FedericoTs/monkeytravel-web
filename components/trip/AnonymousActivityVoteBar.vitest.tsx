import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import { AnonymousActivityVoteBar, type MyVote } from "./AnonymousActivityVoteBar";

/**
 * A friend's tap on a thumb is their vote. It used to open a question about their name first, and the vote was
 * sent only after a second press: a friend who tapped and went on reading had voted for nothing.
 */

const show = (props: { myVote?: MyVote; hasDisplayName?: boolean; pending?: boolean } = {}) => {
  const onVote = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={{ common: enCommon }}>
      <AnonymousActivityVoteBar
        activityId="stop-1"
        tally={{ up: 2, down: 1 }}
        myVote={props.myVote ?? null}
        hasDisplayName={props.hasDisplayName ?? false}
        pending={props.pending}
        onVote={onVote}
      />
    </NextIntlClientProvider>,
  );
  return onVote;
};
const up = () => screen.getByRole("button", { name: /Upvote this activity|Remove your upvote/ });
const down = () => screen.getByRole("button", { name: /Downvote this activity|Remove your downvote/ });
const asked = () => screen.queryByText("Add your name?");

afterEach(cleanup);

describe("a friend's vote on a stop", () => {
  it("is sent on the tap itself, a first vote too", () => {
    const onVote = show();
    fireEvent.click(up());
    expect(onVote).toHaveBeenCalledTimes(1);
    expect(onVote).toHaveBeenCalledWith({ activityId: "stop-1", voteType: "up" });
  });

  it("then offers to add a name to that vote, once it is cast", () => {
    const onVote = show();
    expect(asked()).toBeNull();
    fireEvent.click(down());
    expect(onVote).toHaveBeenCalledWith({ activityId: "stop-1", voteType: "down" });
    expect(asked()).toBeTruthy();
    expect(screen.getByText("(so the trip owner knows who voted)")).toBeTruthy();
  });

  it("puts a typed name on the vote just cast, as the same vote", () => {
    const onVote = show();
    fireEvent.click(up());
    fireEvent.change(screen.getByPlaceholderText("Sarah"), { target: { value: "  Lina  " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(onVote).toHaveBeenCalledTimes(2);
    expect(onVote).toHaveBeenLastCalledWith({ activityId: "stop-1", voteType: "up", displayName: "Lina", naming: true });
    expect(asked()).toBeNull();
  });

  it("takes Enter for Add and Escape for no name", () => {
    const onVote = show();
    fireEvent.click(up());
    const field = screen.getByPlaceholderText("Sarah");
    fireEvent.change(field, { target: { value: "Lina" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onVote).toHaveBeenLastCalledWith({ activityId: "stop-1", voteType: "up", displayName: "Lina", naming: true });
    cleanup();
    const again = show();
    fireEvent.click(up());
    fireEvent.keyDown(screen.getByPlaceholderText("Sarah"), { key: "Escape" });
    expect(again).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
  });

  it("sends nothing more for no name: the vote stands as it was cast", () => {
    const onVote = show();
    fireEvent.click(up());
    fireEvent.click(screen.getByRole("button", { name: "No thanks" }));
    expect(onVote).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
    cleanup();
    const empty = show();
    fireEvent.click(up());
    fireEvent.change(screen.getByPlaceholderText("Sarah"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(empty).toHaveBeenCalledTimes(1);
  });

  it("asks no name of someone who has been asked before", () => {
    const onVote = show({ hasDisplayName: true });
    fireEvent.click(up());
    expect(onVote).toHaveBeenCalledWith({ activityId: "stop-1", voteType: "up" });
    expect(asked()).toBeNull();
  });

  it("takes a vote back on a second tap, and asks nothing", () => {
    const onVote = show({ myVote: "up" });
    expect(up().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(up());
    expect(onVote).toHaveBeenCalledWith({ activityId: "stop-1", voteType: null });
    expect(asked()).toBeNull();
  });

  it("changes the vote on a tap of the other thumb", () => {
    const onVote = show({ myVote: "up", hasDisplayName: true });
    fireEvent.click(down());
    expect(onVote).toHaveBeenCalledWith({ activityId: "stop-1", voteType: "down" });
  });

  it("shows the counts, says which is the friend's, and waits while a vote is on its way", () => {
    show({ myVote: "down", pending: true });
    expect(up().textContent).toBe("2");
    expect(down().textContent).toBe("1");
    expect(screen.getByText("Your vote")).toBeTruthy();
    expect((up() as HTMLButtonElement).disabled).toBe(true);
  });
});
