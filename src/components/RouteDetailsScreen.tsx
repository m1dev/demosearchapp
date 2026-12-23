// The route's details, asked once before a new route is planned: it is then saved to the route
// library with these, so it can be found and planned again later. Gym, wall and the climber's name
// are remembered on this device for the next route.
import { useState, type FormEvent } from "react";
import type { RouteDetails } from "../library";
import { Arrow, Back } from "./Icons";

const GRADES = ["VB", ...Array.from({ length: 13 }, (_, i) => `V${i}`)];
const COLOURS = ["yellow", "green", "blue", "red", "pink", "purple", "orange", "black", "white", "grey", "teal", "brown"];
const REMEMBERED = "demosearch.routeDetails";

/**
 * The gym, wall and climber's name entered last time on this device.
 *
 * @returns The remembered fields; empty when there are none.
 */
export function rememberedDetails(): Pick<RouteDetails, "gym" | "wall" | "uploaded_by"> {
  try {
    const saved = JSON.parse(localStorage.getItem(REMEMBERED) ?? "{}");
    return { gym: saved.gym ?? null, wall: saved.wall ?? null, uploaded_by: saved.uploaded_by ?? null };
  } catch {
    return { gym: null, wall: null, uploaded_by: null };
  }
}

/**
 * Remember the gym, wall and climber's name for the next route.
 *
 * @param details - The details just entered.
 * @returns Nothing.
 */
function remember(details: RouteDetails): void {
  try {
    localStorage.setItem(REMEMBERED, JSON.stringify({ gym: details.gym, wall: details.wall, uploaded_by: details.uploaded_by }));
  } catch {
    /* private mode: nothing to remember */
  }
}

/**
 * The details form.
 *
 * @param props.backdrop - The frontal photo, blurred behind the form.
 * @param props.initial - The fields' starting values.
 * @param props.holdCount - How many holds were picked.
 * @param props.onBack - Back to the hold picker.
 * @param props.onSubmit - Continues with the details.
 * @returns The screen.
 */
export function RouteDetailsScreen({ backdrop, initial, holdCount, onBack, onSubmit }: {
  backdrop: string | null;
  initial: RouteDetails;
  holdCount: number;
  onBack: () => void;
  onSubmit: (details: RouteDetails) => void;
}) {
  const [form, setForm] = useState<Record<keyof RouteDetails, string>>({
    name: initial.name, grade: initial.grade ?? "", color: initial.color ?? "", gym: initial.gym ?? "", wall: initial.wall ?? "",
    uploaded_by: initial.uploaded_by ?? "",
  });
  const set = (key: keyof RouteDetails) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const clean = (v: string) => v.trim() || null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const details: RouteDetails = {
      name: form.name.trim() || initial.name, grade: clean(form.grade), color: clean(form.color), gym: clean(form.gym),
      wall: clean(form.wall), uploaded_by: clean(form.uploaded_by),
    };
    remember(details);
    onSubmit(details);
  };

  return (
    <section className="screen">
      <div className={`backdrop${backdrop ? "" : " plain"}`} aria-hidden="true">{backdrop && <img src={backdrop} alt="" />}</div>
      <form className="screen scroll light-ui" onSubmit={submit}>
        <header className="top-bar">
          <button type="button" className="glass-btn icon-btn" aria-label="Back to route picking" onClick={onBack}><Back /></button>
          <span className="chip glass-btn">{holdCount} holds</span>
        </header>
        <div className="hero">
          <h1>Name your route</h1>
          <p>It is saved on this computer with its photos and 3D wall, so you can plan it again later without scanning.</p>
        </div>
        <div className="body">
          <section className="glass card form">
            <label>Name<input value={form.name} onChange={set("name")} maxLength={80} required autoFocus /></label>
            <div className="two">
              <label>Grade<input value={form.grade} onChange={set("grade")} maxLength={20} list="grades" placeholder="V4" /></label>
              <label>Colour<input value={form.color} onChange={set("color")} maxLength={30} list="colours" /></label>
            </div>
            <div className="two">
              <label>Gym<input value={form.gym} onChange={set("gym")} maxLength={80} placeholder="Optional" /></label>
              <label>Wall<input value={form.wall} onChange={set("wall")} maxLength={80} placeholder="Optional" /></label>
            </div>
            <label>Your name<input value={form.uploaded_by} onChange={set("uploaded_by")} maxLength={80} placeholder="Optional" /></label>
            <datalist id="grades">{GRADES.map((g) => <option key={g} value={g} />)}</datalist>
            <datalist id="colours">{COLOURS.map((c) => <option key={c} value={c} />)}</datalist>
          </section>
          <div style={{ flex: 1 }} />
        </div>
        <footer className="foot">
          <button type="submit" className="btn-xl glass-tint">Save and plan my beta <Arrow /></button>
        </footer>
      </form>
    </section>
  );
}
