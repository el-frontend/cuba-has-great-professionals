import { expect, it } from "vitest";
import { localTimeToIso, minorAmount } from "../../app/routes/evaluations/format.server";

it("convierte la hora local y pide otra hora cuando el cambio horario crea ambigüedad", () => {
  expect(localTimeToIso("2027-01-19T11:30", "America/Havana")).toBe("2027-01-19T16:30:00.000Z");
  expect(localTimeToIso("2026-03-29T02:30", "Europe/Madrid")).toBeNull();
  expect(localTimeToIso("2026-10-25T02:30", "Europe/Madrid")).toBeNull();
  expect(localTimeToIso("2027-02-30T11:30", "UTC")).toBeNull();
});

it("acepta la coma decimal y conserva las unidades de cada moneda", () => {
  expect(minorAmount("180,25", "EUR")).toBe(18025);
  expect(minorAmount("180", "JPY")).toBe(180);
  expect(minorAmount("180,2", "JPY")).toBeNull();
});
