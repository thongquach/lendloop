import { fail } from "./auth";

const DAY_MS = 86_400_000;
export const MAX_LOAN_DAYS = 60;

export function toDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function assertDay(value: string): void {
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(ms) || toDay(ms) !== value) {
    fail("Please enter a valid date.");
  }
}

/** One day of slack: "today" west of UTC can still be yesterday in UTC. */
export function isPast(day: string, now: number): boolean {
  return day < toDay(now - DAY_MS);
}

export function assertLoanDates(startDate: string, endDate: string, now: number): void {
  assertDay(startDate);
  assertDay(endDate);
  if (isPast(startDate, now)) fail("The start date is in the past.");
  if (endDate < startDate) fail("The end date must be on or after the start date.");
  if (daysBetween(startDate, endDate) >= MAX_LOAN_DAYS) {
    fail(`A loan can last at most ${MAX_LOAN_DAYS} days.`);
  }
}
