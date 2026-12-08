// A stand-in for the planner's search: climbs the selected holds bottom to top with simple
// rules, and returns the same beta.json shape as DeMoSearch-planner (planner/cli.py, beta_dict).
// It is only for UI work: the moves are plausible, not optimized.

export interface PlannerHold {
  id: string;
  position: [number, number, number];
  mean_color?: [number, number, number] | null;
  [key: string]: unknown;
}
export interface PlannerScene {
  schema_version: string;
  analysis_mode?: string;
  units: string | null;
  up_axis: string | null;
  holds: PlannerHold[];
  start_hold_ids: string[];
  top_hold_id: string | null;
  [key: string]: unknown;
}

type Limb = "LH" | "RH" | "LF" | "RF";
const REACH = 0.95; // metres a hand moves up at most
const FOOT_BELOW_HANDS = 0.85;

const short = (id: string) => (id.includes(".") ? id.split(".").pop()! : id.slice(-6));

export function mockBeta(scene: PlannerScene) {
  const holds = new Map(scene.holds.map((h) => [h.id, h]));
  const y = (id: string | null) => (id ? holds.get(id)!.position[1] : 0);
  // The wall faces -z, so the climber's left is +x.
  const x = (id: string) => holds.get(id)!.position[0];
  const starts = [...scene.start_hold_ids].sort((a, b) => x(b) - x(a));
  const top = scene.top_hold_id!;
  const byHeight = [...holds.keys()].sort((a, b) => y(a) - y(b));
  const state: Record<Limb, string | null> = { LH: starts[0], RH: starts[1] ?? starts[0], LF: null, RF: null };
  const lowHand = Math.min(y(state.LH), y(state.RH));
  const feet = byHeight.filter((id) => !starts.includes(id) && id !== top && y(id) < lowHand - FOOT_BELOW_HANDS + 0.3);
  state.LF = feet.length ? [...feet.slice(0, 3)].sort((a, b) => x(b) - x(a))[0] : null;
  state.RF = feet.length > 1 ? feet.slice(0, 3).filter((f) => f !== state.LF).sort((a, b) => x(a) - x(b))[0] : null;

  const stateStr = () => (["LH", "RH", "LF", "RF"] as Limb[]).map((l) => `${l} ${state[l] ? short(state[l]!) : "--"}`).join(" ");
  const startState = stateStr();
  const moves: Record<string, unknown>[] = [];
  const push = (limb: Limb, to: string | null, labels: string[], type: string, cost: number) => {
    const from = Object.values(state).filter((v): v is string => !!v);
    state[limb] = to;
    moves.push({
      index: moves.length + 1, limbs: [limb], from_holds: [...new Set(from)], to_hold: to,
      to_hold_short: to ? short(to) : null, contact: limb.endsWith("H") ? "hand" : "toe", move_type: type,
      to_hold_uses_defaults: [], cost: { total: cost }, max_load: null, labels, label_details: {},
      state_after: stateStr(),
    });
  };

  if (y(top) <= Math.max(y(state.LH), y(state.RH))) {
    return emptyBeta(scene, "No route: the finish hold is not above the start holds.");
  }

  let guard = 0;
  while (!(state.LH === top && state.RH === top) && guard++ < 40) {
    const hi = Math.max(y(state.LH), y(state.RH));
    const hand: Limb = y(state.LH) <= y(state.RH) ? "LH" : "RH";
    const other = hand === "LH" ? state.RH : state.LH;
    let target: string;
    if (other === top) target = top;
    else {
      const reachable = byHeight.filter((id) => y(id) > y(state[hand]) + 0.1 && y(id) - y(state[hand]) <= REACH
        && id !== other && !feetOn(state).includes(id));
      const past = reachable.filter((id) => y(id) > hi + 0.05);
      if (reachable.includes(top)) target = top;
      else if (past.length) target = past[past.length - 1];
      else if (reachable.length) target = reachable[reachable.length - 1];
      else return emptyBeta(scene, "No route within the climber's reach.");
    }
    const rise = y(target) - y(state[hand]);
    if (rise > REACH + 0.25) return emptyBeta(scene, "No route within the climber's reach.");
    const labels = target === other ? ["match"] : rise > 0.6 ? ["lock-off"] : [];
    push(hand, target, labels, rise > 0.75 ? "deadpoint" : "static", Math.round((1 + rise * 3) * 100) / 100);
    if (state.LH === top && state.RH === top) break;
    // Feet follow when they hang too far below the hands.
    const lowHandY = Math.min(y(state.LH), y(state.RH));
    for (const foot of ["LF", "RF"] as Limb[]) {
      if (state[foot] && lowHandY - y(state[foot]) < FOOT_BELOW_HANDS + 0.25) continue;
      const options = byHeight.filter((id) => y(id) < lowHandY - 0.6 && y(id) > y(state[foot]) + 0.15
        && id !== state.LH && id !== state.RH && id !== state[foot === "LF" ? "RF" : "LF"]);
      if (!options.length) continue;
      const to = options[options.length - 1];
      const footRise = y(to) - y(state[foot]);
      push(foot, to, footRise > 0.5 ? ["high step"] : [], "static", Math.round((0.6 + footRise) * 100) / 100);
    }
  }
  const total = moves.reduce((s, m) => s + (m.cost as { total: number }).total, 0);
  return {
    ...emptyBeta(scene, `found 1 beta (mock planner, ${moves.length} moves)`),
    betas: [{ rank: 1, total_cost: Math.round(total * 100) / 100, n_moves: moves.length, start: { state: startState, cost: 1 }, moves }],
  };
}

function feetOn(state: Record<Limb, string | null>) {
  return [state.LF, state.RF].filter(Boolean) as string[];
}

function emptyBeta(scene: PlannerScene, message: string) {
  return {
    route: String(scene.wall_object ?? "route"),
    body: { name: "mock climber" },
    search: { message, mock: true },
    route_warnings: [],
    holds_using_defaults: {},
    hold_default_sources: {},
    hold_warnings: {},
    smear_spots: {} as Record<string, number[]>,
    betas: [] as Record<string, unknown>[],
  };
}
