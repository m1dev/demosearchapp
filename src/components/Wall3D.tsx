import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Back } from "./Icons";

export interface Marker {
  position: [number, number, number];
  color: string;
}

/**
 * The reconstructed wall (glb_url from the 3D analysis) with a marker on each hold of the route,
 * at its position_glb. Drag to orbit, pinch or scroll to zoom.
 */
export default function Wall3D({ url, markers, normal, onClose }: {
  url: string;
  markers: Marker[];
  normal: [number, number, number] | null;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.01, 200);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, -3);
    scene.add(sun);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    let raf = 0;
    const loop = () => {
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
      scene.add(gltf.scene);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      const r = Math.max(0.02, size.length() * 0.012);
      for (const m of markers) {
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14),
          new THREE.MeshStandardMaterial({ color: m.color, emissive: m.color, emissiveIntensity: 0.45 }));
        mesh.position.set(...m.position);
        scene.add(mesh);
      }
      // Look at the wall from the climber's side: along the holds' average wall normal.
      const n = new THREE.Vector3(...(normal ?? [0, 0, -1])).normalize();
      const dist = (Math.max(size.x, size.y) / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.15;
      camera.position.copy(centre).addScaledVector(n, dist);
      camera.near = dist / 100;
      camera.far = dist * 20;
      camera.updateProjectionMatrix();
      controls.target.copy(centre);
      setState("ok");
    }, undefined, () => !disposed && setState("failed"));
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [url, markers, normal]);

  return (
    <section className="screen" style={{ zIndex: 10 }}>
      <div className="viewer" ref={host}>
        {state !== "ok" && <div className="wall-msg">{state === "failed" ? "The 3D wall could not be loaded." : "Loading the 3D wall…"}</div>}
      </div>
      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label="Close the 3D wall" onClick={onClose}><Back /></button>
        <div className="glass-btn title-pill"><h1>3D wall</h1><span>Drag to turn · pinch to zoom</span></div>
        <span style={{ width: 44 }} />
      </header>
      <div className="glass sheet" style={{ padding: "12px 16px", flexDirection: "row", gap: 14, justifyContent: "center", fontSize: 13 }}>
        <span><i className="live-dot" style={{ display: "inline-block", background: "#D7F25C", boxShadow: "none", marginRight: 6 }} />Route</span>
        <span><i className="live-dot" style={{ display: "inline-block", boxShadow: "none", marginRight: 6 }} />Start</span>
        <span><i className="live-dot" style={{ display: "inline-block", background: "#FF8A3D", boxShadow: "none", marginRight: 6 }} />Finish</span>
      </div>
    </section>
  );
}
