import { expect } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Deletes a spec's own trip and waits until it is gone. A delete that fails
 * (the page under test can still be writing to the trip) used to pass
 * unnoticed, and the trip stayed on the account as its nearest upcoming one:
 * the specs after it then found that trip first on My trips and failed for a
 * reason that was not theirs.
 */
export async function removeTrip(admin: SupabaseClient, tripId: string | null | undefined): Promise<void> {
  if (!tripId) return;
  await expect
    .poll(
      async () => {
        await admin.from("trips").delete().eq("id", tripId);
        const { data, error } = await admin.from("trips").select("id").eq("id", tripId).maybeSingle();
        return error ? "not read" : (data?.id ?? null);
      },
      { timeout: 15_000, message: "the spec's own trip is still there after its test" },
    )
    .toBeNull();
}
