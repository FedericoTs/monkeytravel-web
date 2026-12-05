-- funnel_events accepts host_link_opened, host_plan_started and host_stats_opened.
--
-- A host's guest link opened, its "Plan my stay" pressed, and the host's own
-- stats page opened: each counted by the link's tag (a fingerprint of a key only
-- the host holds), never by who, so a host can see whether guests use the link.
ALTER TABLE public.funnel_events DROP CONSTRAINT IF EXISTS funnel_events_event_type_check;
ALTER TABLE public.funnel_events ADD CONSTRAINT funnel_events_event_type_check
  CHECK (event_type = ANY (ARRAY[
    'share_link_created'::text,
    'share_link_visited'::text,
    'vote_cast'::text,
    'plan_own_clicked'::text,
    'trip_claimed'::text,
    'trip_card_rendered'::text,
    'trip_card_shared'::text,
    'email_clicked'::text,
    'story_guessed'::text,
    'story_finished'::text,
    'host_link_opened'::text,
    'host_plan_started'::text,
    'host_stats_opened'::text
  ]));
