-- funnel_events accepts booking_link_opened.
--
-- A trip card's flight or stay search opened, through app/api/go: the partner,
-- what it books, the place and where the card was, so the cards' use can be
-- read per partner and per surface.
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
    'host_stats_opened'::text,
    'booking_link_opened'::text
  ]));
