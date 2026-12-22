import { describe, it, expect } from "vitest";
import { canTransitionReservation, isSeatConflict } from "./reservation-lifecycle";

describe("canTransitionReservation", () => {
  it("allows the happy path confirmed -> seated -> completed", () => {
    expect(canTransitionReservation("confirmed", "seated")).toEqual({ ok: true });
    expect(canTransitionReservation("seated", "completed")).toEqual({ ok: true });
  });

  it("allows confirming a pending reservation", () => {
    expect(canTransitionReservation("pending", "confirmed")).toEqual({ ok: true });
  });

  it("allows cancelling or no-show from pending or confirmed", () => {
    expect(canTransitionReservation("pending", "cancelled").ok).toBe(true);
    expect(canTransitionReservation("pending", "no-show").ok).toBe(true);
    expect(canTransitionReservation("confirmed", "cancelled").ok).toBe(true);
    expect(canTransitionReservation("confirmed", "no-show").ok).toBe(true);
  });

  it("rejects transitions from terminal states", () => {
    for (const terminal of ["completed", "cancelled", "no-show"] as const) {
      const r = canTransitionReservation(terminal, "confirmed");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("terminal");
    }
  });

  it("rejects invalid moves like pending -> seated or seated -> cancelled", () => {
    expect(canTransitionReservation("pending", "seated").ok).toBe(false);
    expect(canTransitionReservation("seated", "cancelled").ok).toBe(false);
    expect(canTransitionReservation("seated", "no-show").ok).toBe(false);
  });

  it("rejects confirming an already confirmed reservation as a no-op error is avoided? (idempotent not allowed)", () => {
    // confirmed -> confirmed is not a meaningful transition
    expect(canTransitionReservation("confirmed", "confirmed").ok).toBe(false);
  });
});

describe("isSeatConflict", () => {
  it("flags occupied/seated tables", () => {
    expect(isSeatConflict("occupied")).toBe(true);
    expect(isSeatConflict("seated")).toBe(true);
  });

  it("allows available/reserved/cleaning/unknown tables", () => {
    expect(isSeatConflict("available")).toBe(false);
    expect(isSeatConflict("reserved")).toBe(false);
    expect(isSeatConflict("cleaning")).toBe(false);
    expect(isSeatConflict(undefined)).toBe(false);
    expect(isSeatConflict(null)).toBe(false);
  });
});
