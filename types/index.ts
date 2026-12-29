import type { SupportedLanguage } from "@/lib/ai/language";
import type { PlanChecks } from "@/lib/ai/plan-checks";
import type { Arrival, ChildAgeBand, ChosenTripIntent, Departure, Occasion } from "@/lib/wizard/answers";
// Bananas currency system types
export * from './bananas';

// User types
export interface User {
  id: string;
  email: string;
  /**
   * Unique, case-insensitive handle. Auto-minted on insert (DB trigger)
   * and used to build the public creator-profile URL `/creator/{username}`.
   */
  username?: string;
  display_name: string;
  avatar_url?: string;
  preferences: UserPreferences;
}

export interface UserPreferences {
  default_budget_tier?: BudgetTier;
  default_pace?: TripPace;
  interests?: string[];
}

// ============================================================================
// CENTRALIZED CONSTANTS
// Use these arrays for validation; use the types for TypeScript
// ============================================================================

/** All valid trip statuses */
export const TRIP_STATUSES = ['planning', 'confirmed', 'active', 'completed', 'cancelled'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

/** All valid time slots for activities */
export const TIME_SLOTS = ['morning', 'afternoon', 'evening'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

/** All valid collaborator roles */
export const COLLABORATOR_ROLES = ['owner', 'editor', 'voter', 'viewer'] as const;

/** Roles that can be assigned via invite (excludes owner) */
export const INVITABLE_ROLES = ['editor', 'voter', 'viewer'] as const;

/** All valid proposal statuses */
export const PROPOSAL_STATUSES = ['pending', 'voting', 'approved', 'rejected', 'withdrawn', 'expired'] as const;

/** All valid activity voting statuses */
export const ACTIVITY_VOTING_STATUSES = ['proposed', 'voting', 'confirmed', 'rejected', 'deadlock', 'completed', 'skipped'] as const;

// ============================================================================

// Trip types
export interface Trip {
  id: string;
  user_id: string;
  title: string;
  description?: string;
  start_date: string;
  end_date: string;
  status: TripStatus;
  visibility: "private" | "shared" | "public";
  cover_image_url?: string;
  tags?: string[];
  destination_ids?: string[];
  budget?: TripBudget;
  itinerary?: ItineraryDay[];
  share_token?: string;
  shared_at?: string;
  /**
   * Stable, human-readable public URL slug (e.g. `santorini-6c40f334`).
   * UNIQUE. Auto-set by a BEFORE trigger whenever visibility='public'.
   * Drives the indexable public trip page `/trip/{public_slug}`.
   */
  public_slug?: string | null;
  is_archived?: boolean;
  archived_at?: string;
  created_at: string;
  updated_at: string;
}

export interface TripBudget {
  total: number;
  spent: number;
  currency: string;
  category_budgets?: Record<string, number>;
}

// Itinerary types
export interface ItineraryDay {
  day_number: number;
  date: string;
  /**
   * City this day takes place in. Set on multi-city trips so the UI can render
   * per-city "chapters" and edit paths can regenerate against the correct city.
   * Absent/undefined on single-city trips (backward compatible).
   */
  city?: string;
  title?: string;
  theme?: string;
  activities: Activity[];
  daily_budget?: DailyBudget;
  notes?: string;
}

export interface Activity {
  id?: string;
  time_slot: TimeSlot;
  start_time: string;
  duration_minutes: number;
  name: string;
  type:
    | "attraction" | "restaurant" | "activity" | "transport"
    | "food" | "cafe" | "bar" | "foodie" | "market" | "shopping"
    | "cultural" | "museum" | "landmark" | "spa" | "wellness"
    | "entertainment" | "nightlife" | "nature" | "park" | "event"
    | string;  // Allow custom types from AI generation
  /**
   * P4 transport spine: set on code-generated inter-city transfer legs
   * (lib/ai/transfer-legs.ts) so the JourneyRibbon can label the hop
   * ("TRAIN · 4h 10m") without string-matching activity names.
   */
  transport_mode?: "train" | "flight" | "bus" | "ferry" | "ground";
  description: string;
  location: string;
  address?: string; // Full street address for map links
  coordinates?: {
    lat: number;
    lng: number;
  };
  google_place_id?: string; // Google Maps Place ID for lookups
  /**
   * OPTIONAL on purpose. The itinerary is model-generated JSON and Gemini
   * regularly omits this block — Sentry JAVASCRIPT-NEXTJS-12 was
   * "Cannot read properties of undefined (reading 'amount')" on /trips/:id,
   * 17 occurrences, from an unguarded `activity.estimated_cost.amount` inside
   * a nested map. Declaring it required made TypeScript vouch for a field the
   * model does not guarantee. Same failure family as the missing trip_summary
   * that ensureTripSummary() backfills.
   */
  estimated_cost?: {
    amount: number;
    currency: string;
    tier: "free" | "budget" | "moderate" | "expensive";
  };
  tips: string[];
  booking_required: boolean;
  booking_url?: string;
  /**
   * The trip's dates the place is shut on, from the checked list of closing days (lib/ai/known-closings.ts), with
   * the official page that says so. Only for a listed place shut on at least one of its city's trip dates.
   */
  closing?: { dates: string[]; source: string };
  official_website?: string;
  image_url?: string;
  /**
   * Anchored-trip support (F1 of docs/CONSTRAINT_PLANNER_PLAN.md): true when
   * this activity is a user-fixed commitment (flight, wedding, booked night)
   * materialized deterministically from a TripAnchor — editors, regeneration
   * and the AI assistant must never move, replace or delete it.
   */
  locked?: boolean;
  /** Id of the TripAnchor this locked activity was materialized from. */
  anchor_id?: string;
  /**
   * A place to eat a diet plan's check couldn't find on Google Maps, with no
   * open place to put instead: kept, and shown as not verified.
   */
  unverified?: boolean;
  /** The first name of someone going who asked for this stop, when the owner fitted it in for them. */
  picked_by?: string;
}

export interface DailyBudget {
  total: number;
  breakdown: {
    activities: number;
    food: number;
    transport: number;
  };
}

// Generated itinerary from AI
export interface GeneratedItinerary {
  destination: {
    name: string;
    country: string;
    description: string;
    best_for: string[];
    weather_note: string;
  };
  days: ItineraryDay[];
  /**
   * Language the generate routes produced this in (Phase 1.3). Stamped on
   * the response so the save arms can write trip_meta.locale without the
   * client guessing from its UI locale.
   */
  language?: SupportedLanguage;
  /**
   * IANA timezone derived from the itinerary coordinates by the generate
   * routes (Phase 3.1). Stamped on the response so the client save path
   * writes trip_meta.timezone without importing the coordinate table.
   */
  timezone?: string;
  /**
   * What was checked for the trip's own dates before the plan was shown
   * (lib/ai/plan-checks.ts). Stamped on the response by the generate routes;
   * the plan screen says it. Absent when nothing was looked at.
   */
  checked?: PlanChecks;
  /** The must-dos left out because no day of the trip can reach them, as typed; the plan screen names them. */
  too_far?: string[];
  trip_summary: {
    total_estimated_cost: number;
    currency: string;
    highlights: string[];
    packing_suggestions: string[];
  };
  booking_links?: {
    flights: BookingLink[];
    hotels: BookingLink[];
    /** Tours and tickets in the place; a plan made before these were offered has none. */
    tours?: BookingLink[];
    /** A route: the way from each city to the next. */
    rides?: BookingLink[];
  };
}

export interface BookingLink {
  provider: string;
  url: string;
  label: string;
  /** On a trip across several cities, the city a stay is in. */
  city?: string;
}

// Place autocomplete prediction (Google Places API)
export interface PlacePrediction {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  countryCode: string | null;
  flag: string;
  types: string[];
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  source?: "local" | "google" | "manual"; // Track where result came from
}

// Travel segment for cached travel distances
export interface CachedTravelSegment {
  fromActivityId: string;
  toActivityId: string;
  mode: "WALKING" | "DRIVING" | "TRANSIT";
  distanceMeters: number;
  durationSeconds: number;
  distanceText: string;
  durationText: string;
}

// Cached travel data for a day
export interface CachedDayTravelData {
  dayNumber: number;
  segments: CachedTravelSegment[];
  totalDistanceMeters: number;
  totalDurationSeconds: number;
}

// Trip metadata stored in trip_meta JSONB column
// This data is generated by AI and preserved from the preview page
/** How a traveller gets between stops, as they chose it on the trip page. */
export type GettingAround = "transit" | "car";

export interface TripMeta {
  // Canonical destination name set by the wizard ("Rome", "Tokyo",
  // "Cusco"). See getTripDestination() in lib/trips/destination.ts for why
  // this matters (title-strip fallback breaks for non-English/renamed trips).
  destination?: string;
  country_code?: string;           // ISO 3166-1 alpha-2 (e.g. "IT", "JP")
  budget_tier?: BudgetTier;
  /**
   * Travel style preset, copied from the wizard's TripCreationParams.
   * "backpacker" trips light up hostel CTAs + multi-city affordances on
   * the trip detail / share view (see Hostelworld partnership wedge).
   */
  travel_style?: "classic" | "backpacker";
  /**
   * The wizard's "Who's coming?" answer. Only written when the user actually
   * picked, so `undefined` means unanswered rather than "solo" — the two are
   * different and the share prompt branches on that distinction.
   */
  trip_intent?: ChosenTripIntent;
  /** When they arrive on the first day and leave on the last, when they said on step 2. */
  arrival?: Arrival;
  departure?: Departure;
  /** A family's children's ages, youngest first, when they said on step 1. */
  children_ages?: ChildAgeBand[];
  /** A special trip and the evening its plan gave it (lib/wizard/answers.ts occasionEvening). */
  occasion?: { kind: Occasion; date: string };
  /**
   * Language the itinerary text is written in (Live Trip plan, Phase 1.3).
   * Stamped from the generation language at creation; every route that
   * writes AI text into an existing trip reads this BEFORE the visitor's
   * cookie, so a trip generated in English is never edited into Italian
   * because the owner opened it from /it. Older rows are backfilled from
   * their content by scripts/backfill-trip-locale.mts.
   */
  locale?: SupportedLanguage;
  /**
   * IANA timezone of the trip (e.g. "Europe/Lisbon"), derived from the first
   * activity's coordinates at save time (Live Trip plan, Phase 3.1). Decides
   * which calendar day is "today" for the trip in Today mode, independent of
   * where the viewer is. Absent on trips created before 3.1 until backfilled.
   */
  timezone?: string;
  weather_note?: string;           // Weather info for the destination
  highlights?: string[];           // Trip highlights (3-5 bullet points)
  booking_links?: {                // Search links to book the trip
    flights: BookingLink[];
    hotels: BookingLink[];
    tours?: BookingLink[];
    rides?: BookingLink[];
  };
  destination_best_for?: string[]; // Tags like "Culture", "Food", "Architecture"
  packing_suggestions?: string[];  // Suggested packing items
  packing_checked?: string[];      // Items user has marked as packed
  booked_ids?: string[];           // Stops an owner ticked as booked in a list no longer shown; older trips keep it
  // Cached travel distances to avoid API calls on repeat visits
  travel_distances?: CachedDayTravelData[];
  travel_distances_hash?: string;  // Hash of itinerary used to validate cache
  /**
   * How the owner gets around between stops, when they chose: public transport or a car. Unset, the page goes by
   * public transport in a city visitors get around that way (lib/trip/transit-cities.ts) and drives elsewhere.
   */
  getting_around?: GettingAround;
  /**
   * Fixed commitments this trip was generated around (F1 anchored planning).
   * Persisted so regeneration/editing can keep honouring them. JSONB-only —
   * no migration needed (trip_meta.cities precedent).
   */
  anchors?: TripAnchor[];
  /**
   * Must-do wishlist from wizard step 2. Written by both save arms; source
   * of truth for the traveller's explicit wishes even when an edit drops the
   * generated activity. Older rows lack it.
   */
  must_dos?: string[];
  /**
   * Travel pace the trip was generated at (the feasibility strip). Written
   * on save; older rows lack it and read as "moderate" via normalizePace()
   * in lib/trip/pace.ts.
   */
  pace?: TripPace;
}

// ============================================================================
// EXPORT TYPES (PDF, Calendar)
// ============================================================================

/**
 * Base trip data structure for export (PDF, calendar, ICS)
 * Used by both basic and premium PDF generators
 */
export interface TripForExport {
  // Required fields
  title: string;
  startDate: string;
  endDate: string;
  itinerary: ItineraryDay[];
  // Optional fields (used by PDF exports)
  description?: string;
  budget?: { total: number; currency: string } | null;
}

// ============================================================================

// Trip vibe types
// UI shows 6 core vibes: adventure, cultural, foodie, romantic, nature, urban
// Legacy vibes kept for backwards compatibility with existing trips
export const TRIP_VIBES = [
  "adventure",    // Outdoor activities, hiking, water sports, adrenaline
  "cultural",     // Museums, heritage sites, local traditions, history
  "foodie",       // Food markets, cooking classes, local cuisine, fine dining
  "wellness",     // Spa, yoga, meditation, peaceful retreats
  "romantic",     // Intimate experiences, sunset views, couple activities
  "urban",        // City life, nightlife, architecture, trendy spots
  "nature",       // Wildlife, national parks, wilderness, eco-tourism
  "offbeat",      // Hidden gems, local secrets, non-touristy experiences
  "wonderland",   // Alice in Wonderland vibes - quirky, whimsical, surreal spots
  "movie-magic",  // Film locations, cinematic experiences, famous backdrops
  "fairytale",    // Castles, enchanted forests, storybook villages
  "retro",        // Vintage cafes, historic districts, nostalgic experiences
] as const;
export type TripVibe = (typeof TRIP_VIBES)[number];

/** Whether a value, such as a stored tag or a request's field, is one of the vibes. */
export function isTripVibe(value: unknown): value is TripVibe {
  return (TRIP_VIBES as readonly unknown[]).includes(value);
}

/** A trip's budget tiers, in the order the wizard offers them. */
export const BUDGET_TIERS = ["budget", "balanced", "premium"] as const;
export type BudgetTier = (typeof BUDGET_TIERS)[number];

/** Whether a value, such as a stored tier or a request's field, is one of the tiers. */
export function isBudgetTier(value: unknown): value is BudgetTier {
  return (BUDGET_TIERS as readonly unknown[]).includes(value);
}

/** How full a trip's days are (lib/trip/pace.ts says what each means), in the wizard's order. */
export const TRIP_PACES = ["relaxed", "moderate", "active"] as const;
export type TripPace = (typeof TRIP_PACES)[number];

// Seasonal context for trip planning
export interface SeasonalContext {
  season: "spring" | "summer" | "autumn" | "winter";
  hemisphere: "northern" | "southern" | "tropical";
  avgTemp: { min: number; max: number };
  weather: string;
  holidays: string[];
  events: string[];
  crowdLevel: "low" | "moderate" | "high" | "peak";
}

// Vibe option for UI display
export interface VibeOption {
  id: TripVibe;
  label: string;
  emoji: string;
  color: string;
  description: string;
  details: string[];
  category: "practical" | "fantasy";
}

// User profile preferences that affect trip generation
export interface UserProfilePreferences {
  dietaryPreferences?: string[];  // e.g., ["vegetarian", "halal", "gluten-free"]
  travelStyles?: string[];        // e.g., ["adventure", "luxury", "solo"]
  accessibilityNeeds?: string[];  // e.g., ["wheelchair", "limited-mobility", "visual", "hearing"]
  // Scheduling preferences (from quiet hours settings)
  activeHoursStart?: number;      // Hour when user prefers to start activities (e.g., 8 = 8:00 AM)
  activeHoursEnd?: number;        // Hour when user prefers to end activities (e.g., 22 = 10:00 PM)
}

// ============================================================================
// TRIP ANCHORS (F1 — constraint-aware planning, docs/CONSTRAINT_PLANNER_PLAN.md)
// ============================================================================

/**
 * When during the day an anchor happens. Extends activity TimeSlot with
 * "all_day" — an all-day anchor locks the whole day (the generator plans
 * nothing on it). Travellers who are DONE after a commitment (e.g. a
 * departure flight) should use "all_day" so nothing gets planned after it.
 */
export type AnchorSlot = TimeSlot | "all_day";

/** What kind of fixed commitment an anchor represents. */
export type AnchorType = "transport" | "event" | "lodging" | "meetup" | "custom";

/**
 * A fixed, user-owned commitment the generated trip MUST plan around:
 * a flight, a wedding, a night that has to end in a specific town.
 * Pure data — all solving logic lives in lib/ai/anchors-core.ts.
 */
export interface TripAnchor {
  /** Client-generated stable id (uuid). */
  id: string;
  /** YYYY-MM-DD — must fall inside the trip range. */
  date: string;
  /**
   * Omitted ⇒ "all_day" for transport/event/meetup/custom, "evening" for
   * lodging. Lodging never locks a day — it constrains where the day ENDS.
   */
  time_slot?: AnchorSlot;
  /** Optional exact start "HH:MM" (24h). */
  start_time?: string;
  type: AnchorType;
  /** Short human label ("Wedding in Trieste", "Land at VCE 09:40"). */
  title: string;
  /** Free-text place ("Trieste", "Venice Marco Polo Airport"). */
  location?: string;
  /**
   * Optional resolved coordinates. Only ever set from the existing
   * rate-limited autocomplete — NEVER from a new paid Places lookup
   * (cost invariant, plan §6).
   */
  place?: { lat: number; lng: number; place_id?: string };
  notes?: string;
}

// Trip creation params
/** The sun on one day, local "HH:MM"; null on a day it doesn't rise or set. */
export interface SunClock {
  sunrise: string | null;
  sunset: string | null;
  polar?: "day" | "night";
}

/** The sun on a trip's first and last day. */
export interface TripDaylight {
  first: SunClock;
  last: SunClock;
}

/** Where the traveller is staying: a hotel, an address or an area, as they typed or picked it. */
export interface TripStay {
  /** One short line of their words (lib/trips/stay.ts cleanStayName). */
  name: string;
  /** Where it is, when it was picked from a list. */
  coordinates?: { lat: number; lng: number };
}

export interface TripCreationParams {
  destination: string;
  startDate: string;
  endDate: string;
  budgetTier: BudgetTier;
  pace: TripPace;
  vibes: TripVibe[];  // Array of 1-3 vibes (ordered by priority)
  seasonalContext?: SeasonalContext;
  interests: string[];
  requirements?: string;
  /**
   * Must-do wishlist (P3a, docs/PRODUCT_PLAN_COCREATION_2026_08.md). Undated,
   * unlocated things the traveller explicitly wants — "Great Wall", "eat
   * Peking duck", "Zhangjiajie". Distinct from `anchors` (date-pinned
   * commitments) and from `requirements` (constraints prose): these are
   * positive wishes the generator must SCHEDULE, each on a sensible day.
   * Presence of must-dos makes the generation personalized, which bypasses
   * the cross-user itinerary cache (a cached generic plan would silently
   * ignore them). Max 10 items, each ≤80 chars (validateTripParams).
   */
  mustDos?: string[];
  /**
   * Travel style preset, the wedge for partner conversations (Hostelworld
   * in particular — backpacker is their core demo).
   *   - "classic"    → default behaviour (mid-range, hotel-eligible)
   *   - "backpacker" → hostel-first, budget-conscious, multi-city
   *                    friendly, social/free activities preferred
   * When "backpacker", the AI receives an additional system directive
   * (see lib/gemini.ts → buildUserPrompt). Defaults to "classic" when
   * omitted so existing callers don't break.
   */
  travelStyle?: "classic" | "backpacker";
  /**
   * The answer to "Who's coming?". It shapes the plan (lib/ai/trip-prompt.ts),
   * so a plan with it neither comes from the shared cache nor goes into it.
   */
  tripIntent?: ChosenTripIntent;
  /** The children's ages on a family trip (lib/wizard/answers.ts), youngest first: they shape the plan. */
  childrenAges?: ChildAgeBand[];
  /** A special trip, and the day its evening is on (lib/ai/generation-caller.ts withOccasion). */
  occasion?: { kind: Occasion; date: string };
  /**
   * When they arrive and leave, on the trip's first and last dates (lib/ai/generation-caller.ts withTravelDays): on a
   * trip through several cities only the city whose days hold that date plans for it.
   */
  arrival?: { when: Arrival; date: string };
  departure?: { when: Departure; date: string };
  /**
   * On a trip through several cities, how a later city's first day begins: the ride from the city before, and about
   * when it gets in (lib/ai/multi-city.ts), so its plan starts then rather than having its morning moved after it.
   */
  arrivesBy?: { from: string; mode: "train" | "flight" | "bus" | "ferry" | "ground"; at: string };
  /**
   * On a trip through several cities, the city they ride on to from this one, the morning after its last day
   * (lib/ai/multi-city.ts): that day is a full one, not the day they leave.
   */
  ridesOnTo?: string;
  /** Sunrise and sunset at the destination, worked out by the server (lib/ai/daylight.ts). */
  daylight?: TripDaylight;
  /**
   * What is on at the destination on the trip's dates, worked out by the server
   * (lib/ai/whats-on.ts). The shared plan pool has no dates, so a plan with it
   * neither comes from the pool nor goes into it.
   */
  whatsOn?: string[];
  /**
   * Where the traveller is staying, when they said (lib/trips/stay.ts). Each day
   * starts near it and ends a short ride from it, so a plan with it neither
   * comes from the shared cache nor goes into it. Single-city trips only.
   */
  stay?: TripStay;
  /**
   * Multi-city wedge (§3.1). When present with >1 leg, /api/ai/generate routes
   * to the per-city parallel generator (lib/ai/multi-city) and merges the
   * cities into one itinerary. Absent ⇒ existing single-`destination` path
   * (full back-compat). `destination` still carries the combined display label.
   */
  destinations?: { city: string; nights: number; country?: string }[];
  /**
   * One stay of a city a route comes back to: the places its earlier stay there holds, for this stay to plan
   * others (lib/ai/multi-city).
   */
  alreadyPlanned?: string[];
  /**
   * Constraint-aware planning (F1, docs/CONSTRAINT_PLANNER_PLAN.md). When
   * present with ≥1 anchor, /api/ai/generate routes to the anchored planner
   * (lib/ai/anchored): deterministic segmentation around the anchors →
   * per-segment generation, in the trip's order → deterministic merge.
   * Absent ⇒ existing paths (full back-compat). Mutually exclusive with
   * `destinations` in v1.
   */
  anchors?: TripAnchor[];
  // Profile-based preferences (fetched automatically from user profile)
  profilePreferences?: UserProfilePreferences;
}

   // Duration was adjusted

export interface AssistantActivityCard {
  type: "activity_suggestion" | "activity_added";
  activity: Activity;
  dayNumber?: number;
  reason?: string;
}

export interface AssistantReplacementCard {
  type: "activity_replacement";
  oldActivity: {
    id: string;
    name: string;
    type: Activity["type"];
  };
  newActivity: Activity;
  dayNumber: number;
  reason?: string;
  autoApplied?: boolean;  // Whether the change was automatically applied
}

export interface AssistantTipCard {
  type: "tip";
  icon: "lightbulb" | "warning" | "info" | "clock" | "money" | "weather";
  title: string;
  content: string;
}

export interface AssistantComparisonCard {
  type: "comparison";
  title: string;
  options: Array<{
    name: string;
    pros: string[];
    cons: string[];
    recommended?: boolean;
  }>;
}

export interface AssistantConfirmationCard {
  type: "confirmation";
  icon: "check" | "swap" | "plus" | "trash";
  title: string;
  description: string;
}

export interface AssistantErrorCard {
  type: "error";
  message: string;
}

export interface AssistantDurationCard {
  type: "duration_adjusted";
  activity: {
    id: string;
    name: string;
    type: Activity["type"];
  };
  oldDuration: number;
  newDuration: number;
  dayNumber: number;
  reason?: string;
  autoApplied?: boolean;
}

export interface AssistantScheduleReorderedCard {
  type: "schedule_reordered";
  dayNumber: number;
  reason: string;
  activities: {
    id: string;
    name: string;
    time: string;
    timeSlot: "morning" | "afternoon" | "evening";
  }[];
  autoApplied?: boolean;
}

export interface AssistantScheduleOptimizedCard {
  type: "schedule_optimized";
  dayNumber: number;
  reason: string;
  activities: {
    id: string;
    name: string;
    time: string;
    timeSlot: "morning" | "afternoon" | "evening";
  }[];
  autoApplied?: boolean;
}

export type AssistantCard =
  | AssistantActivityCard
  | AssistantReplacementCard
  | AssistantTipCard
  | AssistantComparisonCard
  | AssistantConfirmationCard
  | AssistantErrorCard
  | AssistantDurationCard
  | AssistantScheduleReorderedCard
  | AssistantScheduleOptimizedCard;

export interface StructuredAssistantResponse {
  summary: string;           // Brief text summary (1-2 sentences max)
  cards?: AssistantCard[];   // Optional structured cards
  action?: {
    type: "replace_activity" | "add_activity" | "remove_activity" | "reorder" | "adjust_duration" | "add_day" | "apply_draft";
    /**
     * TRUE only when a database write for this change SUCCEEDED. Never set
     * from the model's own output, and never set before the write is
     * attempted.
     */
    applied: boolean;
    /** Prepared, nothing saved, waiting on the user's Apply. Never true alongside `applied`. */
    pending?: boolean;
    activityId?: string;     // For replace/remove actions
    dayNumber?: number;
    newActivity?: Activity;  // For add/replace actions
    // Structural actions (transcript-driven: "add a day to travel to Voss",
    // pasted multi-day drafts — see lib/ai/assistant/structural.ts):
    newDay?: ItineraryDay;   // add_day: the generated day awaiting confirm
    newEndDate?: string;     // add_day, or apply_draft adding days: trips.end_date after the change
    revisedDays?: ItineraryDay[]; // apply_draft: replacement days, then any new days
    dayCount?: number;       // apply_draft: how many days changed (badge "{count} days updated")
  };
}

// =====================================================
// Collaboration Types
// =====================================================

export type CollaboratorRole = (typeof COLLABORATOR_ROLES)[number];
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export interface TripCollaborator {
  id: string;
  trip_id: string;
  user_id: string;
  role: CollaboratorRole;
  invited_by: string | null;
  joined_at: string;
  // Joined from profiles table; null when the person never set a name
  // (shown through useCollaboratorName).
  display_name: string | null;
  avatar_url: string | null;
  email?: string;
}

export interface TripInvite {
  id: string;
  trip_id: string;
  token: string;
  role: InvitableRole; // Can't invite as owner
  created_by: string | null;
  created_at: string;
  expires_at: string;
  max_uses: number;
  use_count: number;
  is_active: boolean;
}

// Role permissions helper
export const ROLE_PERMISSIONS: Record<CollaboratorRole, {
  canEdit: boolean;
  canVote: boolean;
  canSuggest: boolean;
  canView: boolean;
  canInvite: boolean;
  canRemove: boolean;
}> = {
  owner: { canEdit: true, canVote: true, canSuggest: true, canView: true, canInvite: true, canRemove: true },
  editor: { canEdit: true, canVote: true, canSuggest: true, canView: true, canInvite: true, canRemove: false },
  voter: { canEdit: false, canVote: true, canSuggest: true, canView: true, canInvite: false, canRemove: false },
  viewer: { canEdit: false, canVote: false, canSuggest: false, canView: true, canInvite: false, canRemove: false },
};

// Role display info
export const ROLE_INFO: Record<CollaboratorRole, {
  label: string;
  emoji: string;
  description: string;
  permissions: string[];
  restrictions: string[];
}> = {
  owner: {
    label: 'Owner',
    emoji: '👑',
    description: 'Full control over the trip',
    permissions: ['Edit activities', 'Manage team', 'Delete trip'],
    restrictions: [],
  },
  editor: {
    label: 'Editor',
    emoji: '✏️',
    description: 'Can edit and invite others',
    permissions: ['Edit activities', 'Vote on changes', 'Invite others'],
    restrictions: ['Cannot delete trip', 'Cannot remove owner'],
  },
  voter: {
    label: 'Voter',
    emoji: '🗳️',
    description: 'Can vote and suggest activities',
    permissions: ['Vote on activities', 'Suggest new places', 'View itinerary'],
    restrictions: ['Cannot edit directly', 'Cannot invite others'],
  },
  viewer: {
    label: 'Viewer',
    emoji: '👀',
    description: 'Read-only access',
    permissions: ['View full itinerary', 'See trip details'],
    restrictions: ['Cannot vote', 'Cannot suggest', 'Cannot edit'],
  },
};

// =====================================================
// Activity Voting Types
// =====================================================

export type VoteType = 'love' | 'flexible' | 'concerns' | 'no';

export type ActivityVotingStatus = (typeof ACTIVITY_VOTING_STATUSES)[number];

export interface ActivityVote {
  id: string;
  trip_id: string;
  activity_id: string;
  user_id: string;
  vote_type: VoteType;
  comment?: string;
  vote_weight: number;
  voted_at: string;
  updated_at?: string;
  // Joined user info
  user?: {
    display_name: string;
    avatar_url?: string;
  };
}

/**
 * Activity confirmation/voting record from database
 * Renamed from ActivityStatus to avoid collision with ActivityStatus in types/timeline.ts
 */
export interface ActivityConfirmationRecord {
  id: string;
  trip_id: string;
  activity_id: string;
  status: ActivityVotingStatus;
  proposed_by?: string;
  proposed_at: string;
  voting_started_at?: string;
  confirmed_at?: string;
  rejected_at?: string;
  confirmation_method?: 'unanimous' | 'majority' | 'auto_confirm' | 'owner_override' | 'timeout';
}

export interface ConsensusResult {
  status: 'waiting' | 'voting' | 'likely_yes' | 'confirmed' | 'rejected' | 'deadlock';
  score: number;              // Weighted average of votes
  participation: number;      // 0-1, percentage of voters who voted
  hasStrongObjection: boolean; // Any "no" votes
  canAutoConfirm: boolean;    // Can be auto-confirmed based on time + score
  voteCounts: {
    love: number;
    flexible: number;
    concerns: number;
    no: number;
  };
  pendingVoters: string[];    // User IDs who haven't voted yet
}

// Vote weights for consensus calculation
export const VOTE_WEIGHTS: Record<VoteType, number> = {
  love: 2,      // Strong positive
  flexible: 1,  // Weak positive
  concerns: -1, // Weak negative
  no: -2,       // Strong negative (veto power)
};

// Vote display information - unified for both activities and proposals
// Uses translation keys for labels/descriptions (translate at render time with common.voting namespace)
export const VOTE_INFO: Record<VoteType, {
  labelKey: string;
  emoji: string;
  color: string;
  bgColor: string;
  requiresComment: boolean;
  descriptionKey: string;
}> = {
  love: {
    labelKey: 'types.love.label',
    emoji: '😍',
    color: 'text-green-600',
    bgColor: 'bg-green-100',
    requiresComment: false,
    descriptionKey: 'types.love.description',
  },
  flexible: {
    labelKey: 'types.flexible.label',
    emoji: '👌',
    color: 'text-blue-600',
    bgColor: 'bg-blue-100',
    requiresComment: false,
    descriptionKey: 'types.flexible.description',
  },
  concerns: {
    labelKey: 'types.concerns.label',
    emoji: '🤔',
    color: 'text-amber-600',
    bgColor: 'bg-amber-100',
    requiresComment: true,
    descriptionKey: 'types.concerns.description',
  },
  no: {
    labelKey: 'types.no.label',
    emoji: '👎',
    color: 'text-red-600',
    bgColor: 'bg-red-100',
    requiresComment: true,
    descriptionKey: 'types.no.description',
  },
};

// Voting timing constants
export const VOTING_TIMING = {
  AUTO_CONFIRM_HOURS: 48,     // Auto-confirm if majority after 48h
  DEADLOCK_HOURS: 72,         // Escalate to owner after 72h
  REMINDER_HOURS: 24,         // Send reminder after 24h of inactivity
  MIN_PARTICIPATION: 0.5,     // At least 50% must vote
  STRONG_CONSENSUS_SCORE: 1.5, // Instant confirm if score >= 1.5
  REJECTION_THRESHOLD: -1,    // Reject if score <= -1
} as const;

// =====================================================
// Activity Proposal Types
// =====================================================

/**
 * Proposal type: what kind of change is being proposed
 * - 'new': Add new activity to an empty slot
 * - 'replacement': Replace an existing activity with a different one
 */
export type ProposalType = 'new' | 'replacement';

/**
 * Proposal lifecycle status (derived from PROPOSAL_STATUSES constant)
 * - 'pending': Just created, awaiting votes
 * - 'voting': Has at least one vote, voting in progress
 * - 'approved': Approved by consensus or owner
 * - 'rejected': Rejected by consensus or owner
 * - 'withdrawn': Withdrawn by proposer
 * - 'expired': Expired without resolution
 */
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/**
 * Proposal resolution method (how it was resolved)
 */
export type ProposalResolutionMethod =
  | 'consensus'        // Approved by group vote
  | 'owner_override'   // Owner force-approved/rejected
  | 'auto_approve'     // Auto-approved after timeout with positive score
  | 'timeout'          // Expired without resolution
  | 'withdrawn';       // Proposer withdrew

/**
 * Vote type for proposals - unified with activity votes for consistency
 * Uses same 4-level system: love (+2), flexible (+1), concerns (-1), no (-2)
 */
export type ProposalVoteType = VoteType;

/**
 * Activity proposal from a collaborator
 */
export interface ActivityProposal {
  id: string;
  trip_id: string;
  proposed_by: string;
  type: ProposalType;
  activity_data: Activity;
  target_activity_id?: string;  // For replacement: which activity to replace
  target_day: number;  // The day's day_number (1-based)
  target_time_slot?: 'morning' | 'afternoon' | 'evening';
  note?: string;
  status: ProposalStatus;
  resolved_at?: string;
  resolved_by?: string;
  resolution_method?: ProposalResolutionMethod;
  created_at: string;
  updated_at: string;
  expires_at: string;
  // The proposer's public profile (no public name: undefined)
  proposer?: {
    display_name: string;
    avatar_url?: string;
  };
}

/**
 * Vote on a proposal
 */
export interface ProposalVote {
  id: string;
  proposal_id: string;
  user_id: string;
  vote_type: ProposalVoteType;
  comment?: string;
  rank?: number;  // For future tournament ranking
  voted_at: string;
  updated_at: string;
  // Joined data from users table
  user?: {
    display_name: string;
    avatar_url?: string;
  };
}

/**
 * Proposal consensus result (similar to ConsensusResult but for proposals)
 */
export interface ProposalConsensusResult {
  status: 'waiting' | 'voting' | 'likely_approve' | 'approved' | 'rejected' | 'deadlock' | 'expired';
  score: number;
  participation: number;
  hasStrongObjection: boolean;
  canAutoApprove: boolean;
  voteCounts: {
    love: number;
    flexible: number;
    concerns: number;
    no: number;
  };
  pendingVoters: string[];
  hoursRemaining: number;
}

/**
 * Proposal with votes and computed consensus
 */
export interface ProposalWithVotes extends ActivityProposal {
  votes: ProposalVote[];
  vote_summary: {
    love: number;
    flexible: number;
    concerns: number;
    no: number;
    total: number;
  };
  consensus?: ProposalConsensusResult;
  current_user_vote?: ProposalVoteType;
}

/**
 * Vote weights for proposal consensus calculation
 * Now uses unified VOTE_WEIGHTS for consistency with activity voting
 * @deprecated Use VOTE_WEIGHTS instead
 */
export const PROPOSAL_VOTE_WEIGHTS = VOTE_WEIGHTS;

/**
 * Proposal timing constants (similar to voting)
 */
export const PROPOSAL_TIMING = {
  EXPIRY_DAYS: 7,             // Proposals expire after 7 days
  AUTO_APPROVE_HOURS: 48,     // Auto-approve if majority after 48h
  DEADLOCK_HOURS: 72,         // Escalate to owner if mixed votes after 72h
  MIN_PARTICIPATION: 0.5,     // At least 50% must vote
  STRONG_CONSENSUS_SCORE: 1.5, // Instant approve if score >= 1.5
  REJECTION_THRESHOLD: -1,    // Reject if score <= -1
} as const;
