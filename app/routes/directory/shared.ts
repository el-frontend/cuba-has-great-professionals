import type { ModalityKind } from "../../../workers/modules/directory/directory";

export const modalityLabels: Record<ModalityKind, string> = {
  remote_cuba: "Remoto desde Cuba",
  visa_sponsorship: "Patrocinio de visa",
};

const countries = new Intl.DisplayNames("es", { type: "region" });
const dates = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });

export const countryName = (code: string) => countries.of(code) ?? code;
export const directoryDate = (date: string) => dates.format(new Date(date));

export const directoryFormHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "strict-origin",
};
