"use client";

/**
 * Inline thumbs-up/down bar for anonymous voters on a shared trip page.
 *
 * Renders below each activity card on /shared/[token]. A tap is a vote, sent at
 * once. After a viewer's first vote a small inline prompt offers to add their
 * name to it (optional: it lets the trip owner see WHO voted). Asking for the
 * name before sending left a tap uncounted until a second press.
 *
 * State is fully controlled by the parent (SharedTripView owns the tallies/
 * myVotes maps); this component just renders + emits intent.
 */

import { useState } from "react";
import { ThumbsUp, ThumbsDown } from "lucide-react";
import { useTranslations } from "next-intl";

export interface VoteTally {
  up: number;
  down: number;
}

export type MyVote = "up" | "down" | null;

interface AnonymousActivityVoteBarProps {
  activityId: string;
  tally: VoteTally;
  myVote: MyVote;
  /** Whether we've already collected this viewer's name (across all activities). */
  hasDisplayName: boolean;
  /** Disable interaction while a request is in flight. */
  pending?: boolean;
  /**
   * Fire a vote. Pass `null` for vote_type to remove an existing vote.
   * `naming` adds displayName to the vote just cast: the same vote, not another.
   */
  onVote: (args: {
    activityId: string;
    voteType: "up" | "down" | null;
    displayName?: string;
    naming?: boolean;
  }) => void;
}

export function AnonymousActivityVoteBar({
  activityId,
  tally,
  myVote,
  hasDisplayName,
  pending = false,
  onVote,
}: AnonymousActivityVoteBarProps) {
  const t = useTranslations("common.shared.vote");
  // Local state for the name prompt — only opens after a click, never on its own.
  const [showNamePrompt, setShowNamePrompt] = useState(false);
  // The vote the prompt would put a name on.
  const [castVoteType, setCastVoteType] = useState<"up" | "down" | null>(null);
  const [nameInput, setNameInput] = useState("");

  const closeNamePrompt = () => {
    setShowNamePrompt(false);
    setNameInput("");
    setCastVoteType(null);
  };

  const handleClick = (clicked: "up" | "down") => {
    // Toggle behavior: clicking your existing vote removes it.
    const nextVote: "up" | "down" | null = myVote === clicked ? null : clicked;

    // The tap is the vote.
    onVote({ activityId, voteType: nextVote });

    if (!hasDisplayName && nextVote !== null) {
      // First vote of the session: it is cast; now offer to say whose it is.
      setCastVoteType(nextVote);
      setShowNamePrompt(true);
    } else {
      closeNamePrompt();
    }
  };

  const handleConfirmWithName = () => {
    const trimmed = nameInput.trim();
    // Nothing typed adds nothing: the vote stands as it was cast.
    if (trimmed.length > 0 && castVoteType !== null) {
      onVote({ activityId, voteType: castVoteType, displayName: trimmed, naming: true });
    }
    closeNamePrompt();
  };

  const handleSkipName = closeNamePrompt;

  const upActive = myVote === "up";
  const downActive = myVote === "down";

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => handleClick("up")}
          disabled={pending}
          aria-pressed={upActive}
          aria-label={upActive ? t("removeUpvoteAria") : t("upvoteAria")}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors min-h-[36px] pointer-coarse:min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed ${
            upActive
              ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
              : "bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 border border-transparent"
          }`}
        >
          <ThumbsUp className="w-3.5 h-3.5" />
          <span>{tally.up}</span>
        </button>

        <button
          type="button"
          onClick={() => handleClick("down")}
          disabled={pending}
          aria-pressed={downActive}
          aria-label={downActive ? t("removeDownvoteAria") : t("downvoteAria")}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors min-h-[36px] pointer-coarse:min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed ${
            downActive
              ? "bg-rose-100 text-rose-700 border border-rose-300"
              : "bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-700 border border-transparent"
          }`}
        >
          <ThumbsDown className="w-3.5 h-3.5" />
          <span>{tally.down}</span>
        </button>

        {myVote !== null && !showNamePrompt && (
          <span className="text-[11px] text-slate-500 ml-1">{t("yourVote")}</span>
        )}
      </div>

      {showNamePrompt && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
          <label htmlFor={`anon-name-${activityId}`} className="text-xs text-slate-600">
            {t("nameQuestion")} <span className="text-slate-500">{t("nameHint")}</span>
          </label>
          <input
            id={`anon-name-${activityId}`}
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder={t("namePlaceholder")}
            maxLength={60}
            autoFocus
            className="flex-1 min-w-[120px] px-2 py-1 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
            onKeyDown={(e) => {
              if (e.key === "Enter") handleConfirmWithName();
              if (e.key === "Escape") handleSkipName();
            }}
          />
          <button
            type="button"
            onClick={handleConfirmWithName}
            className="px-2.5 py-1 text-xs font-medium rounded bg-[var(--primary)] text-white hover:opacity-90"
          >
            {t("submit")}
          </button>
          <button
            type="button"
            onClick={handleSkipName}
            className="px-2.5 py-1 text-xs font-medium rounded text-slate-500 hover:text-slate-700"
          >
            {t("skip")}
          </button>
        </div>
      )}
    </div>
  );
}
