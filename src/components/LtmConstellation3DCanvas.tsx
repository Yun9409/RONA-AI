import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Orbit, Pause, RotateCcw, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
import type { CharacterCard, LtmMemoryNode } from '../types/studio';
import { inferLtmCategory, LTM_CATEGORY_META, RELATION_META } from '../utils/ltmEngine';

interface LtmConstellation3DCanvasProps {
  memories: LtmMemoryNode[];
  characters: CharacterCard[];
  userName: string;
  selectedMemoryId: string | null;
  focusedAnchorId: string | null;
  turnInterval: number;
  smoothMotionEnabled: boolean;
  onSelectMemory: (memoryId: string) => void;
  onToggleAnchor: (anchorId: string | null) => void;
}

interface Node3D {
  id: string;
  kind: 'anchor' | 'memory';
  isUser?: boolean;
  label: string;
  shortLabel: string;
  color: string;
  radius: number;
  importance: number;
  pinned: boolean;
  hasCharToChar: boolean;
  x: number;
  y: number;
  z: number;
  phase: number;
  twinkleSpeed: number;
  memory?: LtmMemoryNode;
}

interface Edge3D {
  id: string;
  fromId: string;
  toId: string;
  color: string;
  kind: 'anchor_link' | 'char_bridge' | 'timeline' | 'semantic';
  memoryId?: string;
  curveSign: number;
  pulseSpeed: number;
  pulseOffset: number;
}

interface DustStar {
  x: number;
  y: number;
  z: number;
  r: number;
  alpha: number;
  phase: number;
  tint: string;
}

interface ProjectedItem {
  node: Node3D;
  sx: number;
  sy: number;
  rz: number;
  scale: number;
  radiusPx: number;
  depthAlpha: number;
  linkedToFocus: boolean;
  isSelected: boolean;
  isFocusedAnchor: boolean;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#818CF8').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '8').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return `rgba(129, 140, 248, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function normalizeAngleDiff(target: number, current: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const ANCHOR_PALETTE = [
  '#38BDF8',
  '#A78BFA',
  '#F472B6',
  '#34D399',
  '#FBBF24',
  '#FB7185',
  '#60A5FA',
  '#2DD4BF',
];

function build3DConstellation(
  memories: LtmMemoryNode[],
  characters: CharacterCard[],
  userName: string
): { nodes: Node3D[]; edges: Edge3D[] } {
  const nodes: Node3D[] = [];
  const nodeMap = new Map<string, Node3D>();
  const edges: Edge3D[] = [];
  const edgeKeys = new Set<string>();

  // 1. Collect entity anchors present in memories
  const entityMap = new Map<string, { id: string; name: string; kind: 'user' | 'char' }>();
  for (const m of memories) {
    for (const p of m.participants || []) {
      if (p?.id && !entityMap.has(p.id)) {
        entityMap.set(p.id, { id: p.id, name: p.name || p.id, kind: p.kind });
      }
    }
    for (const l of m.interactions || []) {
      if (l.fromId && !entityMap.has(l.fromId)) {
        entityMap.set(l.fromId, {
          id: l.fromId,
          name: l.fromName || l.fromId,
          kind: l.fromId === 'user' ? 'user' : 'char',
        });
      }
      if (l.toId && !entityMap.has(l.toId)) {
        entityMap.set(l.toId, {
          id: l.toId,
          name: l.toName || l.toId,
          kind: l.toId === 'user' ? 'user' : 'char',
        });
      }
    }
    if (m.primaryCharId && !entityMap.has(m.primaryCharId)) {
      const card = characters.find((c) => c.id === m.primaryCharId);
      entityMap.set(m.primaryCharId, {
        id: m.primaryCharId,
        name: card?.name || '캐릭터',
        kind: 'char',
      });
    }
  }
  if (entityMap.size === 0 && memories.length > 0) {
    entityMap.set('user', { id: 'user', name: userName || '사용자', kind: 'user' });
  }

  const entityList = Array.from(entityMap.values());
  const anchorRadius = entityList.length <= 2 ? 92 : 120;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  entityList.forEach((ent, idx) => {
    let x = 0;
    let y = 0;
    let z = 0;
    if (entityList.length === 1) {
      x = 0;
      y = 0;
      z = 0;
    } else if (entityList.length === 2) {
      x = idx === 0 ? -anchorRadius : anchorRadius;
      y = idx === 0 ? -18 : 18;
      z = idx === 0 ? 28 : -28;
    } else {
      const t = (idx + 0.5) / entityList.length;
      const phi = Math.acos(1 - 2 * t);
      const theta = goldenAngle * idx;
      x = anchorRadius * Math.sin(phi) * Math.cos(theta);
      y = anchorRadius * Math.cos(phi) * 0.82;
      z = anchorRadius * Math.sin(phi) * Math.sin(theta);
    }
    const isUser = ent.kind === 'user';
    const node: Node3D = {
      id: `anchor:${ent.id}`,
      kind: 'anchor',
      isUser,
      label: isUser ? `${ent.name} (나)` : ent.name,
      shortLabel: ent.name.slice(0, 2),
      color: isUser ? '#38BDF8' : ANCHOR_PALETTE[(idx + 1) % ANCHOR_PALETTE.length],
      radius: isUser ? 14 : 12,
      importance: 5,
      pinned: true,
      hasCharToChar: false,
      x,
      y,
      z,
      phase: hashSeed(ent.id) * Math.PI * 2,
      twinkleSpeed: 1.1,
    };
    nodes.push(node);
    nodeMap.set(node.id, node);
  });

  // 2. Seed memory star nodes on 3D spherical nebula shell biased toward connected anchors
  const memCount = memories.length;
  memories.forEach((mem, idx) => {
    const cat = inferLtmCategory(mem);
    const catMeta = LTM_CATEGORY_META[cat];
    const s1 = hashSeed(`${mem.id}:a`);
    const s2 = hashSeed(`${mem.id}:b`);
    const s3 = hashSeed(`${mem.id}:c`);

    const linkedAnchorIds = new Set<string>();
    for (const p of mem.participants || []) {
      if (p?.id && nodeMap.has(`anchor:${p.id}`)) linkedAnchorIds.add(`anchor:${p.id}`);
    }
    for (const l of mem.interactions || []) {
      if (l.fromId && nodeMap.has(`anchor:${l.fromId}`)) linkedAnchorIds.add(`anchor:${l.fromId}`);
      if (l.toId && nodeMap.has(`anchor:${l.toId}`)) linkedAnchorIds.add(`anchor:${l.toId}`);
    }
    if (mem.primaryCharId && nodeMap.has(`anchor:${mem.primaryCharId}`)) {
      linkedAnchorIds.add(`anchor:${mem.primaryCharId}`);
    }

    // Initial Fibonacci sphere position blended with anchor centroid
    const t = (idx + 0.5) / Math.max(1, memCount);
    const phi = Math.acos(1 - 2 * t);
    const theta = goldenAngle * idx + s1 * 1.4;
    const shellR = 165 + s2 * 78;
    let x = shellR * Math.sin(phi) * Math.cos(theta);
    let y = shellR * Math.cos(phi) * 0.86;
    let z = shellR * Math.sin(phi) * Math.sin(theta);

    if (linkedAnchorIds.size > 0) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const aid of linkedAnchorIds) {
        const a = nodeMap.get(aid)!;
        cx += a.x;
        cy += a.y;
        cz += a.z;
      }
      cx /= linkedAnchorIds.size;
      cy /= linkedAnchorIds.size;
      cz /= linkedAnchorIds.size;
      x = x * 0.68 + cx * 0.62;
      y = y * 0.68 + cy * 0.62;
      z = z * 0.68 + cz * 0.62;
    }

    const imp = mem.importance || 3;
    const hasCharToChar = (mem.interactions || []).some((l) => l.isCharToChar);
    const primaryRel = mem.interactions?.[0]?.relationType;
    const color =
      (primaryRel && RELATION_META[primaryRel]?.color) || catMeta?.color || '#818CF8';

    const node: Node3D = {
      id: `mem:${mem.id}`,
      kind: 'memory',
      label: mem.title || '기억',
      shortLabel: (mem.title || '기억').slice(0, 12),
      color,
      radius: 4.8 + imp * 1.15 + (mem.pinned ? 1.4 : 0),
      importance: imp,
      pinned: Boolean(mem.pinned),
      hasCharToChar,
      x,
      y,
      z,
      phase: s3 * Math.PI * 2,
      twinkleSpeed: 1.5 + s1 * 1.8,
      memory: mem,
    };
    nodes.push(node);
    nodeMap.set(node.id, node);

    const addEdge = (
      fromId: string,
      toId: string,
      edgeColor: string,
      kind: Edge3D['kind'],
      memoryId?: string
    ) => {
      if (fromId === toId) return;
      const key = fromId < toId ? `${fromId}::${toId}::${kind}` : `${toId}::${fromId}::${kind}`;
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      const h = hashSeed(key);
      edges.push({
        id: key,
        fromId,
        toId,
        color: edgeColor,
        kind,
        memoryId,
        curveSign: h > 0.5 ? 1 : -1,
        pulseSpeed: 0.16 + h * 0.18,
        pulseOffset: h,
      });
    };

    for (const aid of linkedAnchorIds) {
      addEdge(aid, node.id, color, hasCharToChar ? 'char_bridge' : 'anchor_link', mem.id);
    }

    for (const inter of mem.interactions || []) {
      if (inter.isCharToChar && inter.fromId && inter.toId) {
        const a1 = `anchor:${inter.fromId}`;
        const a2 = `anchor:${inter.toId}`;
        if (nodeMap.has(a1) && nodeMap.has(a2)) {
          const rc = RELATION_META[inter.relationType]?.color || '#2DD4BF';
          addEdge(a1, a2, rc, 'char_bridge', mem.id);
        }
      }
    }
  });

  // 3. Connect timeline & shared-keyword synapses between memory nodes
  const bySession = new Map<string, LtmMemoryNode[]>();
  for (const m of memories) {
    const list = bySession.get(m.sessionId) || [];
    list.push(m);
    bySession.set(m.sessionId, list);
  }
  for (const list of bySession.values()) {
    for (let i = 0; i < list.length - 1; i += 1) {
      const a = list[i];
      const b = list[i + 1];
      const key = `mem:${a.id}::mem:${b.id}::timeline`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        const h = hashSeed(key);
        edges.push({
          id: key,
          fromId: `mem:${a.id}`,
          toId: `mem:${b.id}`,
          color: '#6366F1',
          kind: 'timeline',
          memoryId: a.id,
          curveSign: h > 0.5 ? 1 : -1,
          pulseSpeed: 0.14 + h * 0.12,
          pulseOffset: h,
        });
      }
    }
  }

  // Shared keyword semantic links (capped for crispness)
  const kwLimit = Math.min(memories.length, 60);
  for (let i = 0; i < kwLimit; i += 1) {
    const a = memories[i];
    const kwA = new Set((a.keywords || []).map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2));
    if (kwA.size === 0) continue;
    let addedForA = 0;
    for (let j = i + 1; j < kwLimit && addedForA < 2; j += 1) {
      const b = memories[j];
      const shared = (b.keywords || []).some((k) => kwA.has(k.trim().toLowerCase()));
      if (!shared) continue;
      const key = `mem:${a.id}::mem:${b.id}::semantic`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      const h = hashSeed(key);
      edges.push({
        id: key,
        fromId: `mem:${a.id}`,
        toId: `mem:${b.id}`,
        color: '#818CF8',
        kind: 'semantic',
        memoryId: a.id,
        curveSign: h > 0.5 ? 1 : -1,
        pulseSpeed: 0.19 + h * 0.15,
        pulseOffset: h,
      });
      addedForA += 1;
    }
  }

  // 4. Lightweight 3D Force-Directed relaxation (44 iterations)
  const iterations = nodes.length > 80 ? 28 : 44;
  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);
  const vz = new Float64Array(nodes.length);
  const idxById = new Map<string, number>();
  nodes.forEach((n, i) => idxById.set(n.id, i));

  for (let iter = 0; iter < iterations; iter += 1) {
    const cooling = 1 - iter / iterations;
    // Repulsion
    for (let i = 0; i < nodes.length; i += 1) {
      const ni = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const nj = nodes[j];
        let dx = nj.x - ni.x;
        let dy = nj.y - ni.y;
        let dz = nj.z - ni.z;
        const distSq = dx * dx + dy * dy + dz * dz + 16;
        const dist = Math.sqrt(distSq);
        const repulse = (ni.kind === 'anchor' && nj.kind === 'anchor' ? 4200 : 1850) / distSq;
        dx = (dx / dist) * repulse;
        dy = (dy / dist) * repulse;
        dz = (dz / dist) * repulse;
        vx[i] -= dx;
        vy[i] -= dy;
        vz[i] -= dz;
        vx[j] += dx;
        vy[j] += dy;
        vz[j] += dz;
      }
    }

    // Spring attraction along synapses
    for (const e of edges) {
      const i = idxById.get(e.fromId);
      const j = idxById.get(e.toId);
      if (i === undefined || j === undefined) continue;
      const ni = nodes[i];
      const nj = nodes[j];
      const dx = nj.x - ni.x;
      const dy = nj.y - ni.y;
      const dz = nj.z - ni.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const targetLen = e.kind === 'anchor_link' ? 112 : e.kind === 'char_bridge' ? 132 : 96;
      const k = e.kind === 'anchor_link' ? 0.024 : 0.014;
      const force = (dist - targetLen) * k;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;
      vx[i] += fx;
      vy[i] += fy;
      vz[i] += fz;
      vx[j] -= fx;
      vy[j] -= fy;
      vz[j] -= fz;
    }

    // Spherical nebula boundary gravity + apply velocity
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      const r = Math.sqrt(n.x * n.x + n.y * n.y + n.z * n.z) || 1;
      const desiredR = n.kind === 'anchor' ? 105 : 195;
      const radialPull = (desiredR - r) * 0.015;
      vx[i] = (vx[i] + (n.x / r) * radialPull) * 0.72 * cooling;
      vy[i] = (vy[i] + (n.y / r) * radialPull) * 0.72 * cooling;
      vz[i] = (vz[i] + (n.z / r) * radialPull) * 0.72 * cooling;

      n.x += Math.max(-18, Math.min(18, vx[i]));
      n.y += Math.max(-18, Math.min(18, vy[i]));
      n.z += Math.max(-18, Math.min(18, vz[i]));
    }
  }

  return { nodes, edges };
}

const BACKGROUND_DUST: DustStar[] = Array.from({ length: 130 }, (_, i) => {
  const s1 = hashSeed(`dust-x-${i}`);
  const s2 = hashSeed(`dust-y-${i}`);
  const s3 = hashSeed(`dust-z-${i}`);
  const theta = s1 * Math.PI * 2;
  const phi = Math.acos(1 - 2 * s2);
  const rad = 320 + s3 * 240;
  return {
    x: rad * Math.sin(phi) * Math.cos(theta),
    y: rad * Math.cos(phi),
    z: rad * Math.sin(phi) * Math.sin(theta),
    r: 0.55 + (i % 4 === 0 ? 0.95 : i % 2 === 0 ? 0.45 : 0.2),
    alpha: 0.16 + s3 * 0.44,
    phase: s1 * Math.PI * 2,
    tint: i % 5 === 0 ? '#BAE6FD' : i % 7 === 0 ? '#DDD6FE' : '#E2E8F0',
  };
});

export const LtmConstellation3DCanvas: React.FC<LtmConstellation3DCanvasProps> = ({
  memories,
  characters,
  userName,
  selectedMemoryId,
  focusedAnchorId,
  turnInterval,
  smoothMotionEnabled,
  onSelectMemory,
  onToggleAnchor,
}) => {
  const MIN_ZOOM = 0.55;
  const MAX_ZOOM = 2.8;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const autoOrbitRef = useRef(true);
  autoOrbitRef.current = autoOrbit;

  const graph3D = useMemo(
    () => build3DConstellation(memories, characters, userName),
    [memories, characters, userName]
  );

  // Camera state stored in ref for 60fps butter-smooth rendering without React re-renders
  const camRef = useRef({
    yaw: 0.35,
    pitch: 0.22,
    velYaw: 0,
    velPitch: 0,
    zoom: 1,
    targetYaw: null as number | null,
    targetPitch: null as number | null,
    targetZoom: null as number | null,
  });

  const selectedMemoryIdRef = useRef(selectedMemoryId);
  selectedMemoryIdRef.current = selectedMemoryId;
  const focusedAnchorIdRef = useRef(focusedAnchorId);
  focusedAnchorIdRef.current = focusedAnchorId;
  const smoothMotionRef = useRef(smoothMotionEnabled);
  smoothMotionRef.current = smoothMotionEnabled;
  const projectedRef = useRef<ProjectedItem[]>([]);

  // Pointer & pinch tracking
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    dragging: boolean;
    pinching: boolean;
    downX: number;
    downY: number;
    lastX: number;
    lastY: number;
    totalMove: number;
    startPinchDist: number;
    startZoom: number;
  }>({
    dragging: false,
    pinching: false,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    totalMove: 0,
    startPinchDist: 1,
    startZoom: 1,
  });

  const focusNode3D = (node: Node3D | undefined) => {
    if (!node) return;
    // Rotate camera so `node` faces front (+Z after rotation)
    const targetYaw = Math.atan2(-node.x, node.z);
    const horiz = Math.hypot(node.x, node.z);
    const targetPitch = Math.max(-1.05, Math.min(1.05, Math.atan2(node.y, horiz || 1)));
    camRef.current.targetYaw = targetYaw;
    camRef.current.targetPitch = targetPitch;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  };

  // Focus camera smoothly whenever selectedMemoryId changes externally (e.g. clicking list card)
  useEffect(() => {
    if (!selectedMemoryId) return;
    const node = graph3D.nodes.find((n) => n.id === `mem:${selectedMemoryId}`);
    if (node) focusNode3D(node);
  }, [selectedMemoryId, graph3D.nodes]);

  const handleZoomBy = (delta: number) => {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camRef.current.zoom + delta));
    camRef.current.targetZoom = next;
  };

  const handleResetView = () => {
    camRef.current.targetYaw = 0.35;
    camRef.current.targetPitch = 0.22;
    camRef.current.targetZoom = 1;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
    onToggleAnchor(null);
  };

  // Wheel zoom listener (non-passive so we prevent page scroll while zooming graph)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0014);
      const cur = camRef.current.targetZoom ?? camRef.current.zoom;
      camRef.current.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cur * factor));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [memories.length]);

  // Main 3D HTML5 Canvas render loop with ResizeObserver + visibility pause
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || memories.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth || 640;
    let height = container.clientHeight || 400;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    };
    syncSize();

    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    const nodeById = new Map<string, Node3D>();
    for (const n of graph3D.nodes) nodeById.set(n.id, n);

    let rafId = 0;
    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      rafId = window.requestAnimationFrame(renderFrame);
      if (document.hidden || canvas.offsetParent === null) {
        lastTime = now;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now * 0.001;

      const cam = camRef.current;
      const motionOn = smoothMotionRef.current;

      // Update camera rotation / inertia / smooth focus lerp
      if (cam.targetYaw !== null) {
        const diffY = normalizeAngleDiff(cam.targetYaw, cam.yaw);
        cam.yaw += diffY * Math.min(1, dt * 6.5);
        if (Math.abs(diffY) < 0.004) {
          cam.yaw = cam.targetYaw;
          cam.targetYaw = null;
        }
      } else if (!gestureRef.current.dragging && !gestureRef.current.pinching) {
        if (Math.abs(cam.velYaw) > 0.0001) {
          cam.yaw += cam.velYaw;
          cam.velYaw *= Math.pow(0.04, dt);
        } else if (autoOrbitRef.current && motionOn) {
          cam.yaw += dt * 0.11;
        }
      }

      if (cam.targetPitch !== null) {
        const diffP = cam.targetPitch - cam.pitch;
        cam.pitch += diffP * Math.min(1, dt * 6.5);
        if (Math.abs(diffP) < 0.004) {
          cam.pitch = cam.targetPitch;
          cam.targetPitch = null;
        }
      } else if (!gestureRef.current.dragging && !gestureRef.current.pinching) {
        if (Math.abs(cam.velPitch) > 0.0001) {
          cam.pitch = Math.max(-1.25, Math.min(1.25, cam.pitch + cam.velPitch));
          cam.velPitch *= Math.pow(0.04, dt);
        }
      }

      if (cam.targetZoom !== null) {
        const diffZ = cam.targetZoom - cam.zoom;
        cam.zoom += diffZ * Math.min(1, dt * 9);
        if (Math.abs(diffZ) < 0.003) {
          cam.zoom = cam.targetZoom;
          cam.targetZoom = null;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseScale = Math.min(width, height) / 480;
      const focal = 620;
      const camDist = 560 / cam.zoom;

      // 1. Deep space cosmic nebula backdrop
      const bgGrad = ctx.createRadialGradient(
        cx + Math.sin(cam.yaw) * 32,
        cy - Math.sin(cam.pitch) * 24,
        10,
        cx,
        cy,
        Math.max(width, height) * 0.78
      );
      bgGrad.addColorStop(0, '#0F1733');
      bgGrad.addColorStop(0.42, '#080D1F');
      bgGrad.addColorStop(1, '#03050D');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Soft dual nebula cloud tints
      const neb1 = ctx.createRadialGradient(
        cx - width * 0.18 + Math.cos(cam.yaw) * 24,
        cy - height * 0.14,
        0,
        cx - width * 0.18,
        cy - height * 0.14,
        width * 0.45
      );
      neb1.addColorStop(0, 'rgba(99, 102, 241, 0.14)');
      neb1.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.fillStyle = neb1;
      ctx.fillRect(0, 0, width, height);

      const neb2 = ctx.createRadialGradient(
        cx + width * 0.22 - Math.sin(cam.yaw) * 26,
        cy + height * 0.18,
        0,
        cx + width * 0.22,
        cy + height * 0.18,
        width * 0.42
      );
      neb2.addColorStop(0, 'rgba(56, 189, 248, 0.11)');
      neb2.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = neb2;
      ctx.fillRect(0, 0, width, height);

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      const projectPoint = (px: number, py: number, pz: number) => {
        // Yaw around Y
        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
        // Pitch around X
        const y2 = py * cosP - z1 * sinP;
        const z2 = py * sinP + z1 * cosP;
        const denom = Math.max(90, camDist - z2);
        const scale = (focal / denom) * baseScale;
        return {
          sx: cx + x1 * scale,
          sy: cy + y2 * scale,
          rz: z2,
          scale,
        };
      };

      // 2. Parallax 3D Stardust Field
      for (const dust of BACKGROUND_DUST) {
        const p = projectPoint(dust.x, dust.y, dust.z);
        if (p.sx < -8 || p.sx > width + 8 || p.sy < -8 || p.sy > height + 8) continue;
        const twinkle = motionOn ? 0.65 + 0.35 * Math.sin(tSec * 1.4 + dust.phase) : 0.85;
        ctx.fillStyle = hexToRgba(dust.tint, dust.alpha * twinkle);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, Math.max(0.5, dust.r * Math.min(1.4, p.scale * 0.9)), 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Project all nodes
      const selMemId = selectedMemoryIdRef.current;
      const focAncId = focusedAnchorIdRef.current;
      const projMap = new Map<string, ProjectedItem>();
      const projectedList: ProjectedItem[] = [];

      for (const node of graph3D.nodes) {
        const p = projectPoint(node.x, node.y, node.z);
        const depthNorm = Math.max(0, Math.min(1, (p.rz + 260) / 520));
        const depthAlpha = 0.28 + depthNorm * 0.72;
        const isSelected = Boolean(selMemId && node.id === `mem:${selMemId}`);
        const isFocusedAnchor = Boolean(focAncId && node.id === `anchor:${focAncId}`);
        let linkedToFocus = true;
        if (focAncId && node.kind === 'memory' && node.memory) {
          linkedToFocus =
            node.memory.participants.some((pt) => pt.id === focAncId) ||
            node.memory.interactions.some((l) => l.fromId === focAncId || l.toId === focAncId) ||
            node.memory.primaryCharId === focAncId;
        }
        const item: ProjectedItem = {
          node,
          sx: p.sx,
          sy: p.sy,
          rz: p.rz,
          scale: p.scale,
          radiusPx: Math.max(2.6, node.radius * Math.min(1.9, p.scale)),
          depthAlpha,
          linkedToFocus,
          isSelected,
          isFocusedAnchor,
        };
        projMap.set(node.id, item);
        projectedList.push(item);
      }

      // 4. Draw Curved Neural Synapse Pathways + Flowing Signal Pulse Particles
      const selectedNodeKey = selMemId ? `mem:${selMemId}` : null;
      const focusedAnchorKey = focAncId ? `anchor:${focAncId}` : null;

      for (const edge of graph3D.edges) {
        const a = projMap.get(edge.fromId);
        const b = projMap.get(edge.toId);
        if (!a || !b) continue;

        const isActiveSynapse =
          (selectedNodeKey &&
            (edge.fromId === selectedNodeKey ||
              edge.toId === selectedNodeKey ||
              edge.memoryId === selMemId)) ||
          (focusedAnchorKey &&
            (edge.fromId === focusedAnchorKey || edge.toId === focusedAnchorKey));

        const avgDepth = (a.depthAlpha + b.depthAlpha) * 0.5;
        const baseAlpha = isActiveSynapse
          ? Math.min(0.95, 0.55 + avgDepth * 0.42)
          : selectedNodeKey
            ? avgDepth * 0.2
            : edge.kind === 'char_bridge'
              ? avgDepth * 0.52
              : edge.kind === 'timeline'
                ? avgDepth * 0.34
                : avgDepth * 0.42;

        // Curved quadratic Bezier control point (organic neural dendrite curve)
        const mx = (a.sx + b.sx) * 0.5;
        const my = (a.sy + b.sy) * 0.5;
        const dx = b.sx - a.sx;
        const dy = b.sy - a.sy;
        const len = Math.hypot(dx, dy) || 1;
        const bend = Math.min(28, len * 0.14) * edge.curveSign;
        const cpx = mx - (dy / len) * bend;
        const cpy = my + (dx / len) * bend;

        ctx.save();
        if (edge.kind === 'timeline' && !isActiveSynapse) {
          ctx.setLineDash([4, 5]);
        } else if (edge.kind === 'char_bridge' && !isActiveSynapse) {
          ctx.setLineDash([6, 4]);
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.quadraticCurveTo(cpx, cpy, b.sx, b.sy);
        ctx.strokeStyle = hexToRgba(edge.color, baseAlpha);
        ctx.lineWidth = isActiveSynapse ? 2.1 : edge.kind === 'char_bridge' ? 1.35 : 0.95;
        ctx.stroke();

        // Active synapse firing outer glow
        if (isActiveSynapse) {
          ctx.strokeStyle = hexToRgba(edge.color, 0.24);
          ctx.lineWidth = 5.2;
          ctx.stroke();
        }
        ctx.restore();

        // Flowing Neural Pulse Particles along synapse
        if (motionOn && (isActiveSynapse || avgDepth > 0.48)) {
          const speed = isActiveSynapse ? edge.pulseSpeed * 2.1 : edge.pulseSpeed;
          const pulseCount = isActiveSynapse ? 2 : 1;
          for (let pi = 0; pi < pulseCount; pi += 1) {
            const u = (tSec * speed + edge.pulseOffset + pi * 0.5) % 1;
            const inv = 1 - u;
            const px = inv * inv * a.sx + 2 * inv * u * cpx + u * u * b.sx;
            const py = inv * inv * a.sy + 2 * inv * u * cpy + u * u * b.sy;
            const pr = isActiveSynapse ? 2.5 : 1.55;
            const pGlow = ctx.createRadialGradient(px, py, 0, px, py, pr * 3.4);
            pGlow.addColorStop(0, '#FFFFFF');
            pGlow.addColorStop(0.35, hexToRgba(edge.color, isActiveSynapse ? 0.9 : 0.65));
            pGlow.addColorStop(1, hexToRgba(edge.color, 0));
            ctx.fillStyle = pGlow;
            ctx.beginPath();
            ctx.arc(px, py, pr * 3.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 5. Sort back-to-front by rotated z for proper 3D painter order
      projectedList.sort((a, b) => a.rz - b.rz);
      projectedRef.current = projectedList;

      // 6. Render Nodes (Entity Hubs + Sparkling Memory Stars)
      for (const item of projectedList) {
        const { node, sx, sy, radiusPx, depthAlpha, linkedToFocus, isSelected, isFocusedAnchor } =
          item;
        const alpha = linkedToFocus ? depthAlpha : depthAlpha * 0.24;

        if (node.kind === 'anchor') {
          // Entity Hub Node
          const auraR = radiusPx * (isFocusedAnchor ? 3.2 : 2.3);
          const aura = ctx.createRadialGradient(sx, sy, radiusPx * 0.4, sx, sy, auraR);
          aura.addColorStop(0, hexToRgba(node.color, (isFocusedAnchor ? 0.42 : 0.24) * alpha));
          aura.addColorStop(1, hexToRgba(node.color, 0));
          ctx.fillStyle = aura;
          ctx.beginPath();
          ctx.arc(sx, sy, auraR, 0, Math.PI * 2);
          ctx.fill();

          // Orbit ring
          ctx.beginPath();
          ctx.arc(sx, sy, radiusPx + 3.5, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(node.color, (isFocusedAnchor ? 0.9 : 0.42) * alpha);
          ctx.lineWidth = isFocusedAnchor ? 1.8 : 1;
          ctx.stroke();

          // Core disc
          ctx.beginPath();
          ctx.arc(sx, sy, radiusPx, 0, Math.PI * 2);
          ctx.fillStyle = node.isUser ? 'rgba(15, 23, 42, 0.94)' : 'rgba(12, 18, 34, 0.92)';
          ctx.fill();
          ctx.strokeStyle = hexToRgba(node.color, Math.min(1, alpha + 0.2));
          ctx.lineWidth = isFocusedAnchor ? 2.4 : 1.6;
          ctx.stroke();

          // Short initials inside hub
          ctx.fillStyle = `rgba(248, 250, 252, ${Math.min(1, alpha + 0.15)})`;
          ctx.font = `700 ${Math.max(8, Math.round(radiusPx * 0.72))}px system-ui, -apple-system, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(node.shortLabel, sx, sy + 0.5);
          continue;
        }

        // Memory Star Node: Twinkle + Nebula Corona + 4-Point Diffraction Flare + White Stellar Core
        const twinkle = motionOn
          ? 0.84 + 0.16 * Math.sin(tSec * node.twinkleSpeed + node.phase)
          : 0.95;

        const coronaR = radiusPx * (isSelected ? 4.2 : node.importance >= 4 || node.pinned ? 3.2 : 2.5);
        const corona = ctx.createRadialGradient(sx, sy, 0, sx, sy, coronaR);
        corona.addColorStop(0, hexToRgba('#FFFFFF', 0.95 * alpha * twinkle));
        corona.addColorStop(0.28, hexToRgba(node.color, 0.62 * alpha * twinkle));
        corona.addColorStop(0.62, hexToRgba(node.color, 0.16 * alpha * twinkle));
        corona.addColorStop(1, hexToRgba(node.color, 0));
        ctx.fillStyle = corona;
        ctx.beginPath();
        ctx.arc(sx, sy, coronaR, 0, Math.PI * 2);
        ctx.fill();

        // 4-point diffraction star spikes for ★4~5, pinned, or selected stars
        if (isSelected || node.pinned || node.importance >= 4) {
          const spikeLen = radiusPx * (isSelected ? 3.3 : 2.45) * twinkle;
          const spikeWidth = Math.max(1.1, radiusPx * 0.24);
          ctx.save();
          ctx.translate(sx, sy);
          ctx.fillStyle = hexToRgba('#FFFFFF', (isSelected ? 0.92 : 0.68) * alpha);
          ctx.beginPath();
          ctx.moveTo(0, -spikeLen);
          ctx.lineTo(spikeWidth, -spikeWidth);
          ctx.lineTo(spikeLen, 0);
          ctx.lineTo(spikeWidth, spikeWidth);
          ctx.lineTo(0, spikeLen);
          ctx.lineTo(-spikeWidth, spikeWidth);
          ctx.lineTo(-spikeLen, 0);
          ctx.lineTo(-spikeWidth, -spikeWidth);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Luminous star body
        ctx.beginPath();
        ctx.arc(sx, sy, radiusPx * 0.78, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(node.color, Math.min(1, alpha + 0.15));
        ctx.fill();

        // Pure white stellar core
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.6, radiusPx * 0.42), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, (alpha + 0.2) * twinkle)})`;
        ctx.fill();

        // Animated dashed selection ring
        if (isSelected) {
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(motionOn ? tSec * 0.6 : 0);
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(0, 0, radiusPx + 8, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 7. Zero-Overlap Smart Depth & AABB Collision Culling for Labels
      const labelCandidates = projectedList
        .filter((it) => {
          if (it.sx < -40 || it.sx > width + 40 || it.sy < -20 || it.sy > height + 20) return false;
          if (it.isSelected || it.isFocusedAnchor || it.node.kind === 'anchor') return true;
          if (!it.linkedToFocus) return false;
          // Reveal progressively more labels as zoom increases or star is closer to viewer
          if (it.node.pinned || it.node.importance >= 4) return it.depthAlpha >= 0.42;
          if (cam.zoom >= 1.55) return it.depthAlpha >= 0.48;
          if (cam.zoom >= 1.15) return it.depthAlpha >= 0.62;
          return it.depthAlpha >= 0.72;
        })
        .map((it) => {
          let priority = it.depthAlpha * 25;
          if (it.isSelected) priority = 1000;
          else if (it.isFocusedAnchor) priority = 900;
          else if (it.node.kind === 'anchor') priority = 700 + it.depthAlpha * 50;
          else if (it.node.pinned) priority = 500 + it.depthAlpha * 50;
          else priority += it.node.importance * 30;
          return { it, priority };
        })
        .sort((a, b) => b.priority - a.priority);

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const { it } of labelCandidates) {
        const text =
          it.node.kind === 'anchor'
            ? it.node.label
            : it.node.label.length > 13
              ? `${it.node.label.slice(0, 13)}…`
              : it.node.label;
        const fontSize =
          it.isSelected || it.node.kind === 'anchor'
            ? 11
            : Math.max(9.5, Math.min(11, 9.5 + it.depthAlpha * 1.4));
        ctx.font = `${it.isSelected || it.node.kind === 'anchor' ? 700 : 500} ${fontSize}px system-ui, -apple-system, sans-serif`;
        const metrics = ctx.measureText(text);
        const padX = 6;
        const boxW = metrics.width + padX * 2;
        const boxH = fontSize + 7;
        const ly =
          it.node.kind === 'anchor'
            ? it.sy - it.radiusPx - boxH * 0.5 - 6
            : it.sy + it.radiusPx + boxH * 0.5 + 6;
        const box = {
          x1: it.sx - boxW * 0.5 - 3,
          y1: ly - boxH * 0.5 - 2,
          x2: it.sx + boxW * 0.5 + 3,
          y2: ly + boxH * 0.5 + 2,
        };
        if (box.x1 < 4 || box.x2 > width - 4 || box.y1 < 4 || box.y2 > height - 4) continue;
        const collides = placedBoxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );
        if (collides) continue;
        placedBoxes.push(box);

        const labelAlpha =
          it.isSelected || it.isFocusedAnchor
            ? 0.98
            : Math.min(0.94, 0.35 + it.depthAlpha * 0.65);

        // Subtle dark pill backing for legibility over dense synapses
        ctx.fillStyle = `rgba(4, 8, 22, ${(0.58 * labelAlpha).toFixed(3)})`;
        ctx.beginPath();
        const rx = it.sx - boxW * 0.5;
        const ry = ly - boxH * 0.5;
        ctx.roundRect(rx, ry, boxW, boxH, 6);
        ctx.fill();

        if (it.isSelected || it.isFocusedAnchor) {
          ctx.strokeStyle = hexToRgba(it.node.color, 0.65);
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.fillStyle =
          it.isSelected || it.node.kind === 'anchor'
            ? `rgba(255, 255, 255, ${labelAlpha.toFixed(3)})`
            : `rgba(226, 232, 240, ${labelAlpha.toFixed(3)})`;
        ctx.fillText(text, it.sx, ly + 0.5);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [graph3D, memories.length]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }

    if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      gestureRef.current.dragging = false;
      gestureRef.current.pinching = true;
      gestureRef.current.startPinchDist = dist;
      gestureRef.current.startZoom = camRef.current.zoom;
      camRef.current.targetZoom = null;
      return;
    }

    gestureRef.current.dragging = true;
    gestureRef.current.pinching = false;
    gestureRef.current.downX = e.clientX;
    gestureRef.current.downY = e.clientY;
    gestureRef.current.lastX = e.clientX;
    gestureRef.current.lastY = e.clientY;
    gestureRef.current.totalMove = 0;
    camRef.current.targetYaw = null;
    camRef.current.targetPitch = null;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (gestureRef.current.pinching && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, gestureRef.current.startZoom * (dist / gestureRef.current.startPinchDist))
      );
      camRef.current.zoom = nextZoom;
      camRef.current.targetZoom = null;
      return;
    }

    if (!gestureRef.current.dragging) return;
    const dx = e.clientX - gestureRef.current.lastX;
    const dy = e.clientY - gestureRef.current.lastY;
    gestureRef.current.lastX = e.clientX;
    gestureRef.current.lastY = e.clientY;
    gestureRef.current.totalMove += Math.hypot(dx, dy);

    const rotScale = 0.0072;
    camRef.current.yaw += dx * rotScale;
    camRef.current.pitch = Math.max(-1.25, Math.min(1.25, camRef.current.pitch + dy * rotScale));
    camRef.current.velYaw = dx * rotScale * 0.85;
    camRef.current.velPitch = dy * rotScale * 0.85;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasTap =
      gestureRef.current.dragging &&
      !gestureRef.current.pinching &&
      gestureRef.current.totalMove <= 8;

    pointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (pointersRef.current.size < 2) {
      gestureRef.current.pinching = false;
    }
    if (pointersRef.current.size === 1) {
      const [rem] = Array.from(pointersRef.current.values());
      gestureRef.current.dragging = true;
      gestureRef.current.lastX = rem.x;
      gestureRef.current.lastY = rem.y;
      return;
    }
    gestureRef.current.dragging = false;

    if (wasTap && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const tapX = e.clientX - rect.left;
      const tapY = e.clientY - rect.top;
      // Search front-most projected nodes first
      const list = projectedRef.current;
      let bestHit: ProjectedItem | null = null;
      let bestDist = Infinity;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const it = list[i];
        const hitR = Math.max(22, it.radiusPx + 12);
        const d = Math.hypot(tapX - it.sx, tapY - it.sy);
        if (d <= hitR && d < bestDist) {
          bestDist = d;
          bestHit = it;
          if (d <= it.radiusPx + 4) break;
        }
      }
      if (bestHit) {
        focusNode3D(bestHit.node);
        if (bestHit.node.kind === 'memory' && bestHit.node.memory) {
          onSelectMemory(bestHit.node.memory.id);
        } else if (bestHit.node.kind === 'anchor') {
          const rawId = bestHit.node.id.replace(/^anchor:/, '');
          onToggleAnchor(focusedAnchorIdRef.current === rawId ? null : rawId);
        }
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-[360px] sm:min-h-[450px] bg-[#040713] select-none overflow-hidden"
    >
      {memories.length === 0 ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
          <Sparkles className="w-7 h-7 text-indigo-400/75" />
          <p className="text-sm font-semibold text-slate-100">
            아직 기록된 별자리 기억이 없습니다
          </p>
          <p className="text-xs text-slate-400 max-w-sm">
            {turnInterval}턴마다 자동 요약되거나 상단에서 직접 추가할 수 있습니다.
          </p>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />

          {/* Top-right floating 3D viewport controls */}
          <div className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-xl bg-slate-950/65 backdrop-blur-md border border-white/12 p-1">
            <button
              type="button"
              onClick={() => handleZoomBy(0.28)}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-200 hover:bg-white/12 transition-colors"
              aria-label="확대"
              title="확대"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoomBy(-0.28)}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-200 hover:bg-white/12 transition-colors"
              aria-label="축소"
              title="축소"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setAutoOrbit((v) => !v)}
              className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                autoOrbit
                  ? 'bg-[var(--kora-accent)] text-white'
                  : 'text-slate-300 hover:bg-white/12'
              }`}
              aria-label={autoOrbit ? '자동 공전 정지' : '자동 공전 켜기'}
              title={autoOrbit ? '자동 공전 정지' : '자동 공전 켜기'}
            >
              {autoOrbit ? <Pause className="w-3.5 h-3.5" /> : <Orbit className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-200 hover:bg-white/12 transition-colors"
              aria-label="시점 초기화"
              title="시점 초기화"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
};
