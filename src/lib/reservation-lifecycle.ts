export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "seated"
  | "completed"
  | "cancelled"
  | "no-show";

export type ReservationTransitionResult =
  | { ok: true }
  | { ok: false; reason: string; code: "terminal" | "invalid" };

const TERMINAL: ReservationStatus[] = ["completed", "cancelled", "no-show"];

/**
 * Allowed lifecycle moves. Kept explicit so the UI and API agree.
 *
 * - pending   -> confirmed | cancelled | no-show
 * - confirmed -> seated | completed | cancelled | no-show
 * - seated    -> completed
 * - terminal  -> (none)
 */
const ALLOWED: Record<ReservationStatus, ReservationStatus[]> = {
  pending: ["confirmed", "cancelled", "no-show"],
  confirmed: ["seated", "completed", "cancelled", "no-show"],
  seated: ["completed"],
  completed: [],
  cancelled: [],
  "no-show": [],
};

export function canTransitionReservation(
  from: string,
  to: ReservationStatus
): ReservationTransitionResult {
  const current = from as ReservationStatus;
  if (TERMINAL.includes(current)) {
    return {
      ok: false,
      code: "terminal",
      reason: `This reservation is already ${current}.`,
    };
  }
  const allowed = ALLOWED[current] || [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: "invalid",
      reason: `A ${current} reservation cannot be marked ${to}.`,
    };
  }
  return { ok: true };
}

export function isSeatConflict(
  tableStatus: string | null | undefined
): boolean {
  // A table that is physically occupied/seated cannot take another party
  // without an explicit override.
  return tableStatus === "occupied" || tableStatus === "seated";
}
