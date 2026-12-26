import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enTrips from "@/messages/en/trips.json";
import esTrips from "@/messages/es/trips.json";
import itTrips from "@/messages/it/trips.json";
import ptTrips from "@/messages/pt/trips.json";
import TooFarNote from "./TooFarNote";

const ALL = { en: enTrips, es: esTrips, it: itTrips, pt: ptTrips } as const;
const say = (places: unknown, locale: keyof typeof ALL = "en") => {
  cleanup();
  render(
    <NextIntlClientProvider locale={locale} messages={{ trips: ALL[locale] }}>
      <TooFarNote places={places} />
    </NextIntlClientProvider>,
  );
  return screen.queryByTestId("too-far")?.textContent ?? null;
};

afterEach(cleanup);

describe("the must-dos left out for being too far", () => {
  it("are named in the reader's language", () => {
    expect(say(["Mount Etna"])).toBe("Mount Etna is too far for a day out from here, so it isn't in this plan.");
    expect(say(["Mount Etna", "Alhambra"])).toBe("Mount Etna and Alhambra are too far for a day out from here, so they aren't in this plan.");
    expect(say(["Etna"], "es")).toBe("Etna queda demasiado lejos para una excursión de un día, así que no está en este plan.");
    expect(say(["Etna"], "it")).toBe("Etna si trova troppo lontano per una gita in giornata, quindi non è in questo piano.");
    expect(say(["Etna", "Alhambra"], "pt")).toBe("Etna e Alhambra ficam longe demais para um bate-volta, por isso não estão neste plano.");
  });

  it("say nothing when there are none", () => {
    for (const none of [undefined, null, [], [""], "Etna", [3]]) expect(say(none)).toBeNull();
  });
});
