// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "@/messages/en/trips.json";
import { GettingAroundToggle } from "./GettingAroundToggle";

afterEach(cleanup);

const show = (value: "transit" | "car" | null, onChange = vi.fn(), saving = false) => {
  render(
    <NextIntlClientProvider locale="en" messages={{ trips: messages }}>
      <GettingAroundToggle value={value} onChange={onChange} saving={saving} />
    </NextIntlClientProvider>
  );
  return onChange;
};

describe("GettingAroundToggle", () => {
  it("names the two ways under one label and says which is chosen", () => {
    show("transit");
    expect(screen.getByRole("group", { name: "Getting around" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Public transport" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Car" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("asks for the other way, and nothing for the one already chosen", () => {
    const onChange = show("transit");
    fireEvent.click(screen.getByRole("button", { name: "Public transport" }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Car" }));
    expect(onChange).toHaveBeenCalledWith("car");
  });

  it("presses neither way when the days differ, and asks for whichever is tapped", () => {
    const onChange = show(null);
    expect(screen.getByRole("button", { name: "Public transport" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "Car" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Public transport" }));
    expect(onChange).toHaveBeenCalledWith("transit");
  });

  it("takes no tap while a choice is being saved", () => {
    const onChange = show("car", vi.fn(), true);
    fireEvent.click(screen.getByRole("button", { name: "Public transport" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
