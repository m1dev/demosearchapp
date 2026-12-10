// The 3D wall: the reconstructed wall.glb with the route's holds and, when the plan has poses, the
// planner's climber as a stick figure stepping through the moves. The wall, the hold positions and
// the poses share one frame (metres, Y up), so nothing is moved or rescaled here.
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Back } from "./Icons";
import { LIMB_COLOR } from "./ResultScreen";
import { boneLimb, contactPoints, lerpJoints, moveCaption, poseKeyframes, routeCamera, type Joints } from "../pose3d";
import type { BetaPath, Limb, Vec3 } from "../types";
import { showOwnColors } from "../wallMesh";

export interface Marker {
  position: [number, number, number];
  color: string;
}

/** The plan to show on the wall. */
export interface Climb {
  /** `betas[0]`, or `best_partial` on no_route. */
  path: BetaPath;
  /** `beta.stick_figure_segments`. */
  segments: [string, string][];
  /** `beta.smear_spots`. */
  smears: Record<string, number[]>;
  /** The planner scene's holds (3D IDs, positions and wall normals). */
  holds: { id: string; position: number[]; wall_normal?: number[] | null }[];
  /** True for a no_route best partial attempt. */
  partial: boolean;
}

const TORSO_COLOR = "#AEB6C1";
const SEGMENT_SECONDS = 0.5; // one pose to the next
const PLAY_SECONDS = 1.4; // per move while playing
const LIMBS: Limb[] = ["LH", "RH", "LF", "RF"];

/** The figure's three.js parts and a function that puts them in a pose. */
interface Figure {
  update: (joints: Joints) => void;
}

/**
 * Build the stick figure: one thin cylinder per bone, a small sphere per joint and a head.
 * Left and right arms and legs take the limb colours of the result screen; the torso is grey.
 *
 * @param scene - The three.js scene to add the figure to.
 * @param segments - The bones as pairs of joint names.
 * @returns The figure, ready to be posed.
 */
function buildFigure(scene: THREE.Scene, segments: [string, string][]): Figure {
  const group = new THREE.Group();
  scene.add(group);
  const material = (color: string) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.6 });
  const materials: Record<Limb | "torso", THREE.Material> = {
    LH: material(LIMB_COLOR.LH), RH: material(LIMB_COLOR.RH), LF: material(LIMB_COLOR.LF), RF: material(LIMB_COLOR.RF), torso: material(TORSO_COLOR),
  };
  const boneGeometry = new THREE.CylinderGeometry(1, 1, 1, 10);
  const jointGeometry = new THREE.SphereGeometry(0.026, 12, 8);
  const bones = segments.map(([a, b]) => {
    const limb = boneLimb(a, b);
    const mesh = new THREE.Mesh(boneGeometry, materials[limb]);
    group.add(mesh);
    return { a, b, mesh, radius: limb === "torso" ? 0.028 : 0.02 };
  });
  const names = [...new Set(segments.flat())].filter((n) => !/(fingertip|toe|heel|head_top)$/.test(n));
  const joints = names.map((name) => {
    const side = name.startsWith("l_") ? "L" : name.startsWith("r_") ? "R" : null;
    const mesh = new THREE.Mesh(jointGeometry, side ? materials[boneLimb(name, name)] : materials.torso);
    group.add(mesh);
    return { name, mesh };
  });
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 14), materials.torso);
  group.add(head);

  const up = new THREE.Vector3(0, 1, 0), pa = new THREE.Vector3(), pb = new THREE.Vector3(), dir = new THREE.Vector3();
  return {
    update(pose) {
      for (const bone of bones) {
        const p = pose[bone.a], q = pose[bone.b];
        bone.mesh.visible = !!(p && q);
        if (!p || !q) continue;
        pa.set(...p);
        pb.set(...q);
        dir.subVectors(pb, pa);
        const length = dir.length();
        bone.mesh.position.addVectors(pa, pb).multiplyScalar(0.5);
        if (length > 1e-6) bone.mesh.quaternion.setFromUnitVectors(up, dir.divideScalar(length));
        bone.mesh.scale.set(bone.radius, Math.max(length, 1e-4), bone.radius);
      }
      for (const joint of joints) {
        const p = pose[joint.name];
        joint.mesh.visible = !!p;
        if (p) joint.mesh.position.set(...p);
      }
      // The head sits 60% of the way from the neck to the top of the head.
      const neck = pose.neck, top = pose.head_top;
      head.visible = !!(neck && top);
      if (neck && top) head.position.set(neck[0] + (top[0] - neck[0]) * 0.6, neck[1] + (top[1] - neck[1]) * 0.6, neck[2] + (top[2] - neck[2]) * 0.6);
    },
  };
}

/**
 * The 3D wall screen. Drag to orbit, pinch or scroll to zoom. With a plan that has poses, the sheet
 * steps through the moves (previous, play, next, or a move's number) and the figure animates from
 * one pose to the next through the move's in-between pose.
 *
 * @param props.url - The 3D job's `glb_url`, fetched through the app's proxy.
 * @param props.markers - The route's holds at their `position_glb`, coloured route, start or finish.
 * @param props.normal - The mean wall normal of the 3D scene, for the camera when there is no plan.
 * @param props.climb - The plan to show, or null to show the wall and holds only.
 * @param props.startMove - The planner move to open at (0 = the start position).
 * @param props.onClose - Closes the 3D wall.
 * @returns The 3D wall screen.
 */
export default function Wall3D({ url, markers, normal, climb = null, startMove = 0, onClose }: {
  url: string;
  markers: Marker[];
  normal: [number, number, number] | null;
  climb?: Climb | null;
  startMove?: number;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  const [progress, setProgress] = useState<number | null>(null);
  const keyframes = useMemo(() => (climb ? poseKeyframes(climb.path) : []), [climb]);
  const moves = climb?.path.moves ?? [];
  const total = keyframes.length ? moves.length : 0;
  const [step, setStep] = useState(Math.max(0, Math.min(startMove, total)));
  const [playing, setPlaying] = useState(false);
  const stage = useRef<{ goTo: (step: number, animate: boolean) => void } | null>(null);
  const shown = useRef(step);
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.05, 100);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, -3);
    scene.add(sun);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const addMarkers = (radius: number) => {
      for (const m of markers) {
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 14),
          new THREE.MeshStandardMaterial({ color: m.color, emissive: m.color, emissiveIntensity: 0.45 }));
        mesh.position.set(...m.position);
        scene.add(mesh);
      }
    };

    // With a plan: aim at the route from 3.5 m in front of the wall, and draw the figure.
    const view = climb ? routeCamera(climb.holds) : null;
    if (view) {
      camera.position.set(...view.position);
      controls.target.set(...view.target);
      addMarkers(0.03);
    }
    const holdPositions = new Map((climb?.holds ?? []).filter((h) => h.position?.length === 3).map((h) => [h.id, h.position as Vec3]));
    const figure = climb && keyframes.length ? buildFigure(scene, climb.segments) : null;
    const halos = LIMBS.map((limb) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 14),
        new THREE.MeshBasicMaterial({ color: LIMB_COLOR[limb], transparent: true, opacity: 0.4, depthWrite: false }));
      mesh.visible = false;
      scene.add(mesh);
      return { limb, mesh };
    });
    // The centre of mass path of each dynamic move, dashed, shown on that move.
    const arcs = new Map<number, THREE.Line>();
    moves.forEach((move, i) => {
      const arc = move.dynamic?.com_arc;
      if (!arc || arc.length < 2) return;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc.map((p) => new THREE.Vector3(...p))),
        new THREE.LineDashedMaterial({ color: 0xd7f25c, dashSize: 0.05, gapSize: 0.035 }));
      line.computeLineDistances();
      line.visible = false;
      scene.add(line);
      arcs.set(i + 1, line);
    });

    // Animation: where the current leg starts, the poses still to pass through, when the leg began,
    // and the pose on screen (a new step starts from there, even mid-animation).
    let from: Joints | null = keyframes.length ? keyframes[0][0] : null;
    let current: Joints | null = from;
    let queue: Joints[] = [];
    let legStart = 0;
    const goTo = (k: number, animate: boolean) => {
      if (!keyframes.length || !climb) return;
      const keys = keyframes[k];
      queue = animate ? [...keys] : [];
      from = animate ? current : keys[keys.length - 1];
      legStart = performance.now();
      const contacts = k === 0 ? climb.path.start.contacts : climb.path.moves[k - 1].contacts_after;
      const points = contactPoints(contacts, holdPositions, climb.smears);
      for (const halo of halos) {
        const point = points.find((p) => p.limb === halo.limb);
        halo.mesh.visible = !!point;
        if (point) halo.mesh.position.set(...point.position);
      }
      arcs.forEach((line, move) => { line.visible = move === k; });
    };
    stage.current = { goTo };
    goTo(stepRef.current, false);

    let raf = 0;
    const loop = () => {
      if (figure && from) {
        while (queue.length && performance.now() - legStart >= SEGMENT_SECONDS * 1000) {
          from = queue.shift()!;
          legStart += SEGMENT_SECONDS * 1000;
        }
        if (queue.length) {
          const t = (performance.now() - legStart) / (SEGMENT_SECONDS * 1000);
          current = lerpJoints(from, queue[0], t * t * (3 - 2 * t));
        } else current = from;
        figure.update(current);
      }
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    const resize = () => {
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    let disposed = false;
    new GLTFLoader().load(url, (gltf) => {
      if (disposed) return;
      showOwnColors(gltf.scene);
      scene.add(gltf.scene);
      if (!view) {
        // No plan: frame the whole wall along the holds' average wall normal.
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        addMarkers(Math.max(0.02, size.length() * 0.012));
        const n = new THREE.Vector3(...(normal ?? [0, 0, -1])).normalize();
        const dist = (Math.max(size.x, size.y) / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.15;
        camera.position.copy(centre).addScaledVector(n, dist);
        camera.near = dist / 100;
        camera.far = dist * 20;
        camera.updateProjectionMatrix();
        controls.target.copy(centre);
      }
      setState("ok");
    }, (event) => {
      if (!disposed && event.total) setProgress(event.loaded / event.total);
    }, () => !disposed && setState("failed"));
    loop();

    return () => {
      disposed = true;
      stage.current = null;
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(material) ? material : material ? [material] : []).forEach((m) => m.dispose());
      });
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [url, markers, normal, climb, keyframes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step changes: animate one move forward through its in-between pose, jump otherwise.
  useEffect(() => {
    stage.current?.goTo(step, step === shown.current + 1);
    shown.current = step;
  }, [step]);

  // Play: one move every PLAY_SECONDS until the last.
  useEffect(() => {
    if (!playing) return;
    if (step >= total) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setStep((s) => Math.min(total, s + 1)), PLAY_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [playing, step, total]);

  const loadingText = state === "failed" ? "The 3D wall could not be loaded."
    : `Loading the 3D wall…${progress !== null ? ` ${Math.round(progress * 100)}%` : ""}`;

  return (
    <section className="screen" style={{ zIndex: 10 }}>
      <div className="viewer" ref={host}>
        {state !== "ok" && <div className="wall-msg">{loadingText}</div>}
      </div>
      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label="Close the 3D wall" onClick={onClose}><Back /></button>
        <div className="glass-btn title-pill"><h1>3D wall</h1><span>Drag to turn · pinch to zoom</span></div>
        <span style={{ width: 44 }} />
      </header>
      {climb && total > 0 ? (
        <section className="glass sheet" style={{ padding: "14px 14px 12px" }}>
          <div className="move-head">
            <span className="num" style={{ fontSize: 13, fontWeight: 600, color: "rgba(245,245,247,.75)" }}>
              {climb.partial ? "How far the planner got · " : ""}{step === 0 ? "Start" : `Move ${step} of ${total}`}
            </span>
            <span style={{ display: "flex", gap: 8, fontSize: 12 }} aria-label="Limb colours">
              {LIMBS.map((l) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <i style={{ width: 8, height: 8, borderRadius: 4, background: LIMB_COLOR[l], display: "inline-block" }} />{l}
                </span>
              ))}
            </span>
          </div>
          <p className="move-text" style={{ fontSize: 17, minHeight: 0 }}>{step === 0 ? "Start position" : moveCaption(moves[step - 1])}</p>
          <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "0 6px" }} role="group" aria-label="Jump to a move">
            {Array.from({ length: total + 1 }, (_, i) => (
              <button key={i} type="button" className="chip glass-btn" aria-pressed={i === step}
                style={{ height: 30, minWidth: 34, justifyContent: "center", flex: "none", ...(i === step ? { background: "var(--lime)", color: "#0E1013" } : {}) }}
                onClick={() => { setPlaying(false); setStep(i); }}>
                {i === 0 ? "S" : i}
              </button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            <button type="button" className="btn-l glass-btn dark-fill" disabled={step === 0} onClick={() => { setPlaying(false); setStep(step - 1); }}>Previous</button>
            <button type="button" className="btn-l glass-tint" onClick={() => {
              if (playing) setPlaying(false);
              else {
                if (step >= total) setStep(0);
                setPlaying(true);
              }
            }}>{playing ? "Pause" : step >= total ? "Replay" : "Play"}</button>
            <button type="button" className="btn-l glass-btn dark-fill" disabled={step >= total} onClick={() => { setPlaying(false); setStep(step + 1); }}>Next</button>
          </div>
        </section>
      ) : (
        <div className="glass sheet" style={{ padding: "12px 16px", flexDirection: "row", gap: 14, justifyContent: "center", fontSize: 13 }}>
          <span><i className="live-dot" style={{ display: "inline-block", background: "#D7F25C", boxShadow: "none", marginRight: 6 }} />Route</span>
          <span><i className="live-dot" style={{ display: "inline-block", boxShadow: "none", marginRight: 6 }} />Start</span>
          <span><i className="live-dot" style={{ display: "inline-block", background: "#FF8A3D", boxShadow: "none", marginRight: 6 }} />Finish</span>
        </div>
      )}
    </section>
  );
}
