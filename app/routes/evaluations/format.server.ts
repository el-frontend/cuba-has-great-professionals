export function minorAmount(raw: string, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(raw.replace(",", "."));
  if (!parts) return null;
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const fraction = parts[2] ?? "";
  if (fraction.length > digits) return null;
  const result = Number(parts[1] + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}

export function localTimeToIso(value: string, zone: string): string | null {
  const requested = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!requested || Number(requested[1]) < 1970) return null;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch { return null; }

  const toUtc = (year: string, month: string, day: string, hour: string, minute: string) =>
    Date.UTC(+year, +month - 1, +day, +hour, +minute);
  const asLocalEpoch = (timestamp: number) => {
    const values = Object.fromEntries(format.formatToParts(timestamp).map(({ type, value: part }) => [type, part]));
    return toUtc(values.year, values.month, values.day, values.hour, values.minute);
  };
  const wallClock = toUtc(requested[1], requested[2], requested[3], requested[4], requested[5]);
  if (new Date(wallClock).toISOString().slice(0, 16) !== value) return null;
  // Sample both sides of local transitions, so skipped or repeated times are rejected explicitly.
  const offsets = new Set([-36, 0, 36].map((hours) => {
    const timestamp = wallClock + hours * 3_600_000;
    return asLocalEpoch(timestamp) - timestamp;
  }));
  const candidates = [...offsets].map((offset) => wallClock - offset).filter((timestamp) => asLocalEpoch(timestamp) === wallClock);
  return candidates.length === 1 ? new Date(candidates[0]).toISOString() : null;
}
