import { describe, expect, it } from "vitest";
import { withDayTripRides } from "@/lib/ai/day-trips";

/**
 * A day trip far from where the trip is based had no way there or back in either engine: Bangkok to the Maeklong
 * railway market, the market at 09:30 and dinner back in town at 18:30, nothing between.
 */

type Stop = {
  name: string;
  type: string;
  start_time: string;
  duration_minutes: number;
  location: string;
  coordinates: { lat: number; lng: number };
  transport_mode?: string;
};
const at = (lat: number, lng: number) => ({ lat, lng });
const stop = (start_time: string, name: string, type: string, coordinates: { lat: number; lng: number }, duration_minutes = 60, location = "Bangkok"): Stop => ({
  name,
  type,
  start_time,
  duration_minutes,
  location,
  coordinates,
});
const day = (n: number, activities: Stop[]) => ({ day_number: n, date: `2027-02-0${n}`, activities });
const names = (d: { activities?: Array<{ start_time?: string; name?: string }> }) => (d.activities ?? []).map((a) => `${a.start_time} ${a.name}`);

const MAEKLONG = at(13.4083, 100.0006);
const RAMA_II = at(13.4133, 99.9839);
const NOODLES = at(13.41, 99.999);
const away = (start: string, name: string, coordinates: { lat: number; lng: number }, type = "attraction", minutes = 60) =>
  stop(start, name, type, coordinates, minutes, "Samut Songkhram");
// The day's own rides, as a reply writes them: out of town in the morning, back in the afternoon.
const MINIVAN_THERE = { ...stop("07:30", "Minivan to Maeklong", "transport", at(13.7, 100.5), 90), transport_mode: "bus" };
const MINIVAN_BACK = { ...away("14:00", "Minivan to Bangkok", NOODLES, "transport", 90), transport_mode: "bus" };
const DINNER_IN_TOWN = stop("18:30", "Err Urban Local Thai", "restaurant", at(13.7445, 100.493), 90);

// Five days in Bangkok; the third goes to the Maeklong railway market, about 68 km out, and back for dinner.
const trip = (third: Stop[] = [away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("11:00", "King Rama II Memorial Park", RAMA_II, "park"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), stop("18:30", "Err Urban Local Thai", "restaurant", at(13.7445, 100.493), 90)]) => [
  day(1, [stop("09:00", "Grand Palace", "landmark", at(13.75, 100.4913), 120), stop("12:00", "The Sixth", "restaurant", at(13.7465, 100.493)), stop("14:00", "Wat Arun", "landmark", at(13.7437, 100.4889), 90)]),
  day(2, [stop("10:00", "Jim Thompson House", "museum", at(13.7492, 100.5283), 90), stop("12:30", "Som Tam Nua", "restaurant", at(13.7454, 100.5341)), stop("14:00", "Erawan Shrine", "landmark", at(13.7445, 100.5404), 30)]),
  day(3, third),
  day(4, [stop("09:00", "Lumphini Park", "park", at(13.7307, 100.5418), 90), stop("12:00", "Somtum Der", "restaurant", at(13.73, 100.54)), stop("14:00", "Siam Square", "attraction", at(13.7456, 100.534), 90)]),
  day(5, [stop("09:00", "Chatuchak Market", "market", at(13.7999, 100.55), 120), stop("12:00", "Or Tor Kor Food Court", "restaurant", at(13.7983, 100.5485))]),
];
const opts = { destination: "Bangkok, Thailand", language: "en", currency: "USD" };

describe("a day trip far from the base", () => {
  it("gets a ride out before its first stop there and one back after its last, the rest of the trip as it was", () => {
    const out = withDayTripRides(trip(), opts);
    expect(names(out.days[2])).toEqual([
      "07:40 Transfer to Samut Songkhram",
      "09:30 Maeklong Railway Market",
      "11:00 King Rama II Memorial Park",
      "12:30 Mae Klong Boat Noodle",
      "13:45 Transfer to Bangkok",
      "18:30 Err Urban Local Thai",
    ]);
    const [rideOut] = out.days[2].activities;
    expect(rideOut).toMatchObject({ type: "transport", transport_mode: "ground", duration_minutes: 100, booking_required: true });
    expect(rideOut).not.toHaveProperty("coordinates");
    expect(out.days.filter((_, i) => i !== 2)).toEqual(trip().filter((_, i) => i !== 2));
    expect(out).toMatchObject({ found: 1, added: 1 });
  });

  it("leaves at seven at the earliest, the day's stops moved on to after the ride", () => {
    const early = trip([away("08:00", "Maeklong Railway Market", MAEKLONG, "market"), away("09:30", "King Rama II Memorial Park", RAMA_II, "park"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    expect(names(withDayTripRides(early, opts).days[2])).toEqual([
      "07:00 Transfer to Samut Songkhram",
      "08:50 Maeklong Railway Market",
      "10:20 King Rama II Memorial Park",
      "13:20 Mae Klong Boat Noodle",
      "14:35 Transfer to Bangkok",
    ]);
  });

  it("moves what follows back in town on when the ride home runs into it", () => {
    const evening = trip([away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), stop("15:00", "Asiatique The Riverfront", "market", at(13.7046, 100.5032), 120)]);
    expect(names(withDayTripRides(evening, opts).days[2])).toEqual([
      "07:40 Transfer to Samut Songkhram",
      "09:30 Maeklong Railway Market",
      "12:30 Mae Klong Boat Noodle",
      "13:45 Transfer to Bangkok",
      "15:35 Asiatique The Riverfront",
    ]);
  });

  it("names the rides in the plan's language", () => {
    const out = withDayTripRides(trip(), { ...opts, language: "it" });
    expect(out.days[2].activities.filter((a) => a.type === "transport").map((a) => a.name)).toEqual(["Trasferimento a Samut Songkhram", "Trasferimento a Bangkok"]);
  });

  // The outline puts the days further out last: Tokyo's last day at Hakone, Mexico City's at Teotihuacan, no ride.
  it("on the last day too, when no time of leaving is given and the trip stays at its base", () => {
    const days = trip();
    days[4] = day(5, [away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    days[2] = { ...trip()[1], day_number: 3 };
    const out = withDayTripRides(days, opts);
    expect(names(out.days[4])).toEqual(["07:40 Transfer to Samut Songkhram", "09:30 Maeklong Railway Market", "12:30 Mae Klong Boat Noodle", "13:45 Transfer to Bangkok"]);
    expect(out).toMatchObject({ found: 1, added: 1 });
    // Three of its other four days at the base is a trip based there: an outing 27 km out on day 2 doesn't change it.
    days[1] = day(2, [away("09:30", "Wat Phai Lom", at(13.9902, 100.5636), "landmark"), away("12:30", "Pak Kret riverside", at(13.9131, 100.4985), "restaurant")]);
    expect(withDayTripRides(days, opts)).toMatchObject({ found: 1, added: 1 });
  });

  // A reply that adds a day trip writes the ride there and leaves dinner back in town with no way back between.
  it("with a ride there and none back, gets the ride back after its last stop out there", () => {
    const there = trip([MINIVAN_THERE, away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), DINNER_IN_TOWN]);
    const out = withDayTripRides(there, opts);
    expect(names(out.days[2])).toEqual([
      "07:30 Minivan to Maeklong",
      "09:30 Maeklong Railway Market",
      "12:30 Mae Klong Boat Noodle",
      "13:45 Transfer to Bangkok",
      "18:30 Err Urban Local Thai",
    ]);
    expect(out).toMatchObject({ found: 1, added: 1 });
    // A day that ends out there too: the next is back in town.
    const ends = trip([MINIVAN_THERE, away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    expect(names(withDayTripRides(ends, opts).days[2]).at(-1)).toBe("13:45 Transfer to Bangkok");
    // A tour out there after their own ride doesn't bring them back either.
    const tour = trip([MINIVAN_THERE, away("09:30", "Maeklong Railway Market Walking Tour", MAEKLONG, "tour", 120), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), DINNER_IN_TOWN]);
    expect(names(withDayTripRides(tour, opts).days[2])).toContain("13:45 Transfer to Bangkok");
  });

  it("with a ride back and none there, gets the ride there before its first stop out there", () => {
    const back = trip([away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), MINIVAN_BACK, DINNER_IN_TOWN]);
    const out = withDayTripRides(back, opts);
    expect(names(out.days[2])).toEqual([
      "07:40 Transfer to Samut Songkhram",
      "09:30 Maeklong Railway Market",
      "12:30 Mae Klong Boat Noodle",
      "14:00 Minivan to Bangkok",
      "18:30 Err Urban Local Thai",
    ]);
    expect(out).toMatchObject({ found: 1, added: 1 });
  });

  it("changes and counts only the days it is given, by number, all of them telling the base", () => {
    expect(withDayTripRides(trip(), { ...opts, only: [2, 4] })).toEqual({ days: trip(), found: 0, added: 0 });
    expect(withDayTripRides(trip(), { ...opts, only: [3] })).toMatchObject({ found: 1, added: 1 });
  });
});

describe("what is left as it is", () => {
  it("a first day out there: they may be arriving from elsewhere", () => {
    const days = trip();
    days[0] = day(1, [away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    days[2] = trip()[1];
    expect(withDayTripRides(days, opts)).toMatchObject({ days, found: 0, added: 0 });
  });

  it("a last day out there when they leave that day at a time they gave: it may be the way home", () => {
    const days = trip();
    days[4] = day(5, [away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    days[2] = { ...trip()[1], day_number: 3 };
    expect(withDayTripRides(days, { ...opts, leaving: true })).toMatchObject({ days, found: 0, added: 0 });
  });

  // A trip through a region typed as one place (the North Island, Torres del Paine) ends in a town of the region.
  it("a last day out there on a trip whose days spread far from the base", () => {
    const north = (n: number, name: string, point: { lat: number; lng: number }) => day(n, [stop("10:00", name, "landmark", point, 120, "North")]);
    const days = [
      north(1, "Doi Suthep", at(18.8048, 98.9216)),
      north(2, "Wat Rong Khun", at(19.8244, 99.7631)),
      north(3, "Sukhothai Historical Park", at(17.0204, 99.7036)),
      north(4, "Wat Mahathat Phitsanulok", at(16.8247, 100.2597)),
      trip()[0],
      { ...trip()[1], day_number: 6 },
      day(7, [away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]),
    ];
    expect(withDayTripRides(days, { ...opts, stay: at(13.75, 100.4913) })).toMatchObject({ days, found: 0, added: 0 });
  });

  it("two days out there in a row: the base moved", () => {
    const days = trip();
    days[3] = day(4, [away("09:30", "Amphawa Floating Market", at(13.425, 99.955), "market"), away("12:30", "Baan Amphawa", at(13.4253, 99.9561), "restaurant")]);
    expect(withDayTripRides(days, opts).added).toBe(0);
  });

  it("a day with its rides there and back, one with a ride between its stops out there, a tour from the city, and a place under 40 km out", () => {
    const ridden = trip([MINIVAN_THERE, away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), away("12:30", "Mae Klong Boat Noodle", NOODLES, "restaurant"), MINIVAN_BACK]);
    expect(withDayTripRides(ridden, opts)).toMatchObject({ found: 0, added: 0 });
    expect(withDayTripRides(ridden, opts).days[2]).toEqual(ridden[2]);
    const boat = { ...away("11:00", "Boat to Amphawa", at(13.42, 99.98), "transport", 30), transport_mode: "boat" };
    const between = trip([away("09:30", "Maeklong Railway Market", MAEKLONG, "market"), boat, away("12:30", "Baan Amphawa", at(13.4253, 99.9561), "restaurant")]);
    expect(withDayTripRides(between, opts)).toMatchObject({ found: 0, added: 0 });
    const tour = trip([away("08:00", "Maeklong Railway & Floating Market Tour", MAEKLONG, "tour", 360), away("14:30", "Mae Klong Boat Noodle", NOODLES, "restaurant")]);
    expect(withDayTripRides(tour, opts)).toMatchObject({ found: 1, added: 0 });
    // Ayutthaya's outskirts at about 30 km: an outing, not a trip out.
    const near = trip([away("09:30", "Wat Phai Lom", at(13.9902, 100.5636), "landmark"), away("12:30", "Pak Kret riverside", at(13.9131, 100.4985), "restaurant")]);
    expect(withDayTripRides(near, opts).found).toBe(0);
  });

  it("a day the ride home would bring back past half past eleven at night", () => {
    const late = trip([away("16:00", "Maeklong Railway Market", MAEKLONG, "market"), away("21:30", "Maeklong night market dinner", NOODLES, "restaurant", 120)]);
    expect(withDayTripRides(late, opts)).toMatchObject({ found: 1, added: 0 });
    expect(withDayTripRides(late, opts).days[2]).toEqual(late[2]);
  });

  it("measures from where they stay when they said: staying out there, the town days are the trips", () => {
    const out = withDayTripRides(trip(), { ...opts, stay: MAEKLONG });
    // From a stay in Maeklong, Bangkok's days follow one another: none is a trip out between days at the base.
    expect(out).toMatchObject({ found: 0, added: 0 });
  });

  it("a trip with too few days to tell its base", () => {
    expect(withDayTripRides(trip().slice(1, 3), opts)).toMatchObject({ found: 0, added: 0 });
  });
});
