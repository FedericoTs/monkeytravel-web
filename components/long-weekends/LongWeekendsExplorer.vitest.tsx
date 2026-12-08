/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CALENDARS_2027 } from "@/lib/long-weekends/calendars-2027";
import { COPY } from "@/lib/long-weekends/copy";
import LongWeekendsExplorer, { monthGuideHref, plannerHref } from "./LongWeekendsExplorer";

vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const share = vi.hoisted(() => ({ native: false, whatsapp: vi.fn(() => true) }));
vi.mock("@/lib/share/channels", () => ({
  canShareNatively: () => share.native,
  openWhatsApp: share.whatsapp,
}));

/**
 * The long-weekend tool: the leave the reader has, the best way to spend it, every stretch around a holiday and the
 * holidays themselves, each run opening the planner on its days.
 */

afterEach(() => {
  cleanup();
  share.whatsapp.mockClear();
});

const plan = () => screen.getByRole("heading", { level: 2, name: /^Con |^With |^Com |^Sin |^Senza / });

describe("LongWeekendsExplorer", () => {
  it("opens on a week of leave and Italy's best use of it, each run with its leave and the planner on its days", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    expect(plan().textContent).toBe("Con 5 giorni di ferie: 18 giorni liberi");
    const runs = within(screen.getAllByRole("list")[0]).getAllByRole("listitem");
    expect(runs.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "1–6 gen: 6 giorni liberi",
      "27–30 mar: 4 giorni liberi",
      "2–5 ott: 4 giorni liberi",
      "30 ott – 2 nov: 4 giorni liberi",
    ]);
    expect(runs[0].textContent).toContain("Prendi 4–5 gen");
    const link = within(runs[0]).getByRole("link", { name: "Pianifica un viaggio per 1–6 gen" });
    expect(link.getAttribute("href")).toBe("/trips/new?start=2027-01-01&end=2027-01-06&from=bridge");
  });

  it("plans again as the leave changes, between one day and ten", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    const fewer = screen.getByRole("button", { name: COPY["ponti-2027"].fewer });
    for (let i = 0; i < 4; i++) fireEvent.click(fewer);
    expect(plan().textContent).toBe("Con 1 giorno di ferie: 4 giorni liberi");
    expect((fewer as HTMLButtonElement).disabled).toBe(true);
    const more = screen.getByRole("button", { name: COPY["ponti-2027"].more });
    for (let i = 0; i < 20; i++) fireEvent.click(more);
    expect(screen.getByText("10 giorni di ferie")).toBeTruthy();
    expect((more as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds a Spanish community's own days when it is chosen", () => {
    render(<LongWeekendsExplorer slug="puentes-2027" />);
    const holidays = () => screen.getByRole("heading", { name: COPY["puentes-2027"].holidaysTitle }).parentElement!.textContent!;
    expect(holidays()).not.toContain("Jueves Santo");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "MD" } });
    expect(holidays()).toContain("Jueves Santo");
    const row = (name: string) =>
      within(screen.getByRole("heading", { name: COPY["puentes-2027"].holidaysTitle }).parentElement!)
        .getByText(name)
        .closest("li")!.textContent!;
    expect(row("Jueves Santo")).toContain("festivo autonómico");
    expect(row("Viernes Santo")).not.toContain("festivo autonómico");
    // Holy Thursday and Good Friday make a four-day Easter for no leave.
    expect(screen.getAllByRole("link", { name: "Planifica un viaje para 25–28 mar" }).length).toBeGreaterThan(0);
  });

  it("adds an Italian city's patron day when it is chosen, with a link to where the date comes from", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    const list = () => screen.getByRole("heading", { name: COPY["ponti-2027"].holidaysTitle }).parentElement!;
    expect(screen.queryByRole("link", { name: /^Fonte per / })).toBeNull();
    expect(list().textContent).not.toContain("Sant'Ambrogio");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "MI" } });
    expect(within(list()).getByText("Sant'Ambrogio").closest("li")!.textContent).toContain("(a Milano)");
    expect(screen.getByRole("link", { name: "Fonte per Milano" }).getAttribute("href")).toBe(CALENDARS_2027.IT.regionSources!.MI.url);
    // Tuesday's patron day beside Wednesday's Immacolata: a ponte for one day of leave, and a better plan.
    expect(plan().textContent).toBe("Con 5 giorni di ferie: 21 giorni liberi");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(screen.queryByRole("link", { name: /^Fonte per / })).toBeNull();
    expect(plan().textContent).toBe("Con 5 giorni di ferie: 18 giorni liberi");
  });

  it("lists Santo Stefano once for Prato, whose patron it is, and marks a city's day that falls on a weekend", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    const list = () => screen.getByRole("heading", { name: COPY["ponti-2027"].holidaysTitle }).parentElement!;
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "PO" } });
    expect(within(list()).getAllByText("Santo Stefano")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Fonte per Prato" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "NA" } });
    expect(within(list()).getByText("San Gennaro").closest("li")!.textContent).toContain("(nel weekend, a Napoli)");
  });

  it("offers the UK's nations with no list of their own, and opens on England and Wales", () => {
    render(<LongWeekendsExplorer slug="bank-holidays-2027" />);
    const nations = within(screen.getByRole("combobox")).getAllByRole("option").map((o) => o.textContent);
    expect(nations).toEqual(["England and Wales", "Scotland", "Northern Ireland"]);
    expect(screen.getAllByRole("link", { name: "Plan a trip for 26–29 Mar" }).length).toBeGreaterThan(0);
  });

  it("lists Portugal's towns and its two regions under their headings, and says which day is a town's own", () => {
    render(<LongWeekendsExplorer slug="pontes-2027" />);
    const picker = screen.getByRole("combobox", { name: /^Onde trabalha/ });
    const groups = [...picker.querySelectorAll("optgroup")];
    expect(groups.map((g) => g.getAttribute("label"))).toEqual(["Municípios", "Regiões autónomas"]);
    expect(within(groups[0]).getAllByRole("option")).toHaveLength(30);
    expect(within(groups[1]).getAllByRole("option").map((o) => o.textContent)).toEqual(["Açores", "Madeira"]);
    // The national days alone come first, under no heading.
    expect(picker.firstElementChild?.tagName).toBe("OPTION");
    expect(picker.firstElementChild?.textContent).toBe("Só feriados nacionais");
    const list = () => screen.getByRole("heading", { name: COPY["pontes-2027"].holidaysTitle }).parentElement!;
    const row = (name: string) => within(list()).getByText(name).closest("li")!.textContent!;
    fireEvent.change(picker, { target: { value: "FNC" } });
    expect(row("Dia da Cidade")).toContain("feriado municipal");
    expect(row("Dia da Região e das Comunidades Madeirenses")).toContain("feriado regional");
    expect(row("Dia da Região e das Comunidades Madeirenses")).not.toContain("municipal");
    expect(screen.getByRole("link", { name: "Fonte: Funchal" }).getAttribute("href")).toBe(CALENDARS_2027.PT.regionSources!.FNC.url);
    fireEvent.change(picker, { target: { value: "MA" } });
    expect(within(list()).queryByText("Dia da Cidade")).toBeNull();
    expect(row("Primeira Oitava")).toContain("feriado regional");
    expect(screen.getByRole("link", { name: "Fonte: Madeira" }).getAttribute("href")).toBe(CALENDARS_2027.PT.regionSources!.MA.url);
  });

  it("lists Spain's cities before its communities, and gives a city its community's days and its own", () => {
    render(<LongWeekendsExplorer slug="puentes-2027" />);
    const picker = screen.getByRole("combobox", { name: /^Dónde trabajas/ });
    const groups = [...picker.querySelectorAll("optgroup")];
    expect(groups.map((g) => g.getAttribute("label"))).toEqual(["Ciudades", "Comunidades autónomas"]);
    expect(within(groups[0]).getAllByRole("option")).toHaveLength(28);
    expect(within(groups[1]).getAllByRole("option")).toHaveLength(19);
    expect(picker.firstElementChild?.textContent).toBe("Solo festivos nacionales");
    const list = () => screen.getByRole("heading", { name: COPY["puentes-2027"].holidaysTitle }).parentElement!;
    const row = (name: string) => within(list()).getByText(name).closest("li")!.textContent!;
    fireEvent.change(picker, { target: { value: "MAD" } });
    expect(row("Nuestra Señora de la Almudena")).toContain("festivo local");
    expect(row("Jueves Santo")).toContain("festivo autonómico");
    expect(row("Jueves Santo")).not.toContain("festivo local");
    expect(screen.getByRole("link", { name: "Fuente: Madrid" }).getAttribute("href")).toBe(CALENDARS_2027.ES.regionSources!.MAD.url);
    // The community alone: its days, none of the city's, and no city's source.
    fireEvent.change(picker, { target: { value: "MD" } });
    expect(within(list()).queryByText("Nuestra Señora de la Almudena")).toBeNull();
    expect(row("Jueves Santo")).toContain("festivo autonómico");
    expect(screen.queryByRole("link", { name: /^Fuente: / })).toBeNull();
    fireEvent.change(picker, { target: { value: "NC" } });
    expect(row("San Francisco Javier")).toContain("festivo local");
  });

  it("opens Canada's page on Ontario, with no national-only choice, and gives Quebec its own days", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027-canada" />);
    const picker = screen.getByRole("combobox", { name: /^Where you work/ }) as HTMLSelectElement;
    expect(picker.value).toBe("ON");
    expect([...picker.options].map((o) => o.value)).not.toContain("");
    expect(screen.getByRole("link", { name: "Source for Ontario" }).getAttribute("href")).toBe(CALENDARS_2027.CA.regionSources!.ON.url);
    const list = () => screen.getByRole("heading", { name: COPY["long-weekends-2027-canada"].holidaysTitle }).parentElement!;
    expect(within(list()).getByText("Boxing Day").closest("li")!.textContent).toContain("(on a weekend, in Ontario)");
    fireEvent.change(picker, { target: { value: "QC" } });
    expect(within(list()).queryByText("Boxing Day")).toBeNull();
    expect(within(list()).getByText("National Holiday (St. John the Baptist Day)").closest("li")!.textContent).toContain("(in Quebec)");
    expect(screen.getByRole("link", { name: "Source for Quebec" }).getAttribute("href")).toBe(CALENDARS_2027.CA.regionSources!.QC.url);
  });

  it("opens Australia's page on New South Wales, and gives Queensland its Anzac Day on the Monday", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027-australia" />);
    const picker = screen.getByRole("combobox", { name: /^Where you work/ }) as HTMLSelectElement;
    expect(picker.value).toBe("NSW");
    const list = () => screen.getByRole("heading", { name: COPY["long-weekends-2027-australia"].holidaysTitle }).parentElement!;
    const anzac = () => within(list()).getAllByText(/^Anzac Day/).map((el) => el.textContent);
    expect(anzac()).toEqual(["Anzac Day", "Anzac Day (additional day)"]);
    expect(within(list()).getByText("Anzac Day").closest("li")!.textContent).toContain("on a weekend");
    fireEvent.change(picker, { target: { value: "QLD" } });
    expect(anzac()).toEqual(["Anzac Day"]);
    expect(within(list()).getByText("Anzac Day").closest("li")!.textContent).not.toContain("on a weekend");
    expect(screen.getByRole("link", { name: "Source for Queensland" }).getAttribute("href")).toBe(CALENDARS_2027.AU.regionSources!.QLD.url);
    fireEvent.change(picker, { target: { value: "VIC" } });
    expect(within(list()).getByText("Melbourne Cup").closest("li")!.textContent).toContain("(in Victoria)");
  });

  it("adds Arica y Parinacota's day or Chillán's when it is chosen, with the law that makes it", () => {
    render(<LongWeekendsExplorer slug="feriados-2027-chile" />);
    const picker = screen.getByRole("combobox", { name: /^Dónde trabajas/ });
    expect(picker.firstElementChild?.textContent).toBe("Solo feriados nacionales");
    const list = () => screen.getByRole("heading", { name: COPY["feriados-2027-chile"].holidaysTitle }).parentElement!;
    const weekend = (range: string) => screen.queryAllByRole("link", { name: `Planea un viaje para ${range}` }).length > 0;
    expect(within(list()).queryByText("Asalto y Toma del Morro de Arica")).toBeNull();
    expect(screen.queryByRole("link", { name: /^Fuente: / })).toBeNull();
    expect(weekend("5–7 jun")).toBe(false);
    fireEvent.change(picker, { target: { value: "AP" } });
    expect(within(list()).getByText("Asalto y Toma del Morro de Arica").closest("li")!.textContent).toContain("(en Arica y Parinacota)");
    expect(screen.getByRole("link", { name: "Fuente: Arica y Parinacota" }).getAttribute("href")).toBe(CALENDARS_2027.CL.regionSources!.AP.url);
    // Monday 7 June makes a long weekend with no leave.
    expect(weekend("5–7 jun")).toBe(true);
    fireEvent.change(picker, { target: { value: "CHV" } });
    expect(within(list()).queryByText("Asalto y Toma del Morro de Arica")).toBeNull();
    expect(within(list()).getByText("Nacimiento del Prócer de la Independencia").closest("li")!.textContent).toContain("(en Chillán Viejo)");
    expect(screen.getByRole("link", { name: "Fuente: Chillán Viejo" }).getAttribute("href")).toBe(CALENDARS_2027.CL.regionSources!.CHV.url);
    expect(weekend("20–22 ago")).toBe(true);
    expect(weekend("5–7 jun")).toBe(false);
  });

  it("gives Singapore's Chinese New Year the Monday after its Sunday: a long weekend with no leave", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027-singapore" />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Plan a trip for 6–8 Feb" }).length).toBeGreaterThan(0);
    const list = screen.getByRole("heading", { name: COPY["long-weekends-2027-singapore"].holidaysTitle }).parentElement!;
    expect(within(list).getByText("Chinese New Year (observed)")).toBeTruthy();
  });

  it("opens Malaysia's page on Kuala Lumpur, and gives Sarawak no day yet for Awal Muharam", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027-malaysia" />);
    const picker = screen.getByRole("combobox", { name: /^Where you work/ }) as HTMLSelectElement;
    expect(picker.value).toBe("KUL");
    expect([...picker.options].map((o) => o.value)).not.toContain("");
    const trip = (range: string) => screen.queryAllByRole("link", { name: `Plan a trip for ${range}` }).length > 0;
    const list = () => screen.getByRole("heading", { name: COPY["long-weekends-2027-malaysia"].holidaysTitle }).parentElement!;
    // Chinese New Year's Sunday gives Monday 8 February; Awal Muharam's gives Tuesday 8 June, after the Agong's birthday.
    expect(trip("6–8 Feb")).toBe(true);
    expect(trip("5–8 Jun")).toBe(true);
    expect(within(list()).getByText("Federal Territory Day").closest("li")!.textContent).toContain("(in Kuala Lumpur)");
    fireEvent.change(picker, { target: { value: "JHR" } });
    // Johor's Monday is Awal Ramadan: four days, Saturday to Tuesday.
    expect(trip("6–9 Feb")).toBe(true);
    fireEvent.change(picker, { target: { value: "SWK" } });
    expect(within(list()).queryByText("Awal Muharam (replacement day)")).toBeNull();
    expect(trip("5–7 Jun")).toBe(true);
    expect(within(list()).getByText("Gawai Dayak").closest("li")!.textContent).toContain("(in Sarawak)");
  });

  it("counts Brazil's Carnaval unless the reader takes it out", () => {
    render(<LongWeekendsExplorer slug="feriados-prolongados-2027" />);
    const toggle = screen.getByRole("checkbox", { name: COPY["feriados-prolongados-2027"].optionalLabel });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByRole("link", { name: "Planejar uma viagem para 6–9 fev" }).length).toBeGreaterThan(0);
    fireEvent.click(toggle);
    expect(screen.queryAllByRole("link", { name: "Planejar uma viagem para 6–9 fev" })).toHaveLength(0);
  });

  it("writes each long weekend with no leave as its days, then its holidays, with no brackets inside brackets", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027" />);
    // A holiday's own name can carry brackets: "Juneteenth (observed)".
    const section = screen.getByRole("heading", { name: COPY["long-weekends-2027"].readyMadeTitle }).parentElement!;
    const juneteenth = within(section)
      .getAllByRole("listitem")
      .find((li) => li.textContent!.includes("Juneteenth"))!;
    expect(juneteenth.querySelector("p")?.textContent).toBe("Jun 18–20: 3 days off");
    expect(within(juneteenth).getByText("Juneteenth (observed)")).toBeTruthy();
    expect(section.textContent).not.toContain("))");
  });

  it("offers no choice where a page has no places or optional days", () => {
    render(<LongWeekendsExplorer slug="long-weekends-2027" />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("sends each stretch's readers to the month's guide", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    const guide = screen.getByRole("link", { name: "Dove andare a giugno" });
    expect(guide.getAttribute("href")).toBe("/blog/where-to-go-in-june");
    expect(monthGuideHref("2027-12-08")).toBe("/blog/where-to-go-in-december");
    expect(plannerHref({ start: "2027-06-02", end: "2027-06-06" })).toBe("/trips/new?start=2027-06-02&end=2027-06-06&from=bridge");
  });

  it("shares the plan and the page's own address", () => {
    render(<LongWeekendsExplorer slug="ponti-2027" />);
    fireEvent.click(screen.getByRole("button", { name: COPY["ponti-2027"].share }));
    expect(share.whatsapp).toHaveBeenCalledWith(
      "Con 5 giorni di ferie: 18 giorni liberi. I ponti del 2027: https://monkeytravel.app/it/ponti-2027",
    );
  });
});
