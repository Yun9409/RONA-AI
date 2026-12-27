import React, { useEffect, useMemo, useRef } from 'react';
import { Sparkles } from 'lucide-react';
import type { CharacterCard, LtmMemoryNode, LtmRelationType } from '../types/studio';
import { inferLtmCategory, LTM_CATEGORY_META, RELATION_META } from '../utils/ltmEngine';

interface LtmConstellation3DCanvasProps {
  memories: LtmMemoryNode[];
  characters: CharacterCard[];
  userName: string;
  selectedMemoryId: string | null;
  focusedAnchorId: string | null;
  turnInterval: number;
  smoothMotionEnabled: boolean;
  showAllLabels?: boolean;
  autoOrbit?: boolean;
  resetSignal?: number;
  fullscreen?: boolean;
  onSelectMemory: (memoryId: string) => void;
  onToggleAnchor: (anchorId: string | null) => void;
}

interface Node3D {
  id: string;
  kind: 'anchor' | 'memory';
  isUser?: boolean;
  label: string;
  color: string;
  haloTint: string;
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
  dashed: boolean;
  kind: 'anchor_link' | 'char_bridge' | 'timeline' | 'semantic';
  relationType?: LtmRelationType;
  relationLabel?: string;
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

interface MidpointBadgeCandidate {
  x: number;
  y: number;
  label: string;
  color: string;
  priority: number;
  alpha: number;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#93C5FD').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '8').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [147, 197, 253];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function softenToPastelHex(hex: string, mixWhite = 0.28): string {
  const [r, g, b] = hexToRgb(hex);
  const nr = Math.round(r + (255 - r) * mixWhite);
  const ng = Math.round(g + (255 - g) * mixWhite);
  const nb = Math.round(b + (255 - b) * mixWhite);
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

function normalizeAngleDiff(target: number, current: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const ANCHOR_PASTEL_PALETTE = [
  '#93C5FD', // Ice Blue
  '#C4B5FD', // Soft Lavender
  '#FDA4AF', // Soft Rose
  '#FCD34D', // Warm Amber
  '#6EE7B7', // Soft Mint
  '#A5B4FC', // Periwinkle
  '#F9A8D4', // Rose Petal
  '#7DD3FC', // Sky Ice
];

const CATEGORY_PASTEL_TINT: Record<string, string> = {
  event: '#93C5FD',
  emotion: '#FDA4AF',
  relationship: '#C4B5FD',
  fact: '#FCD34D',
};

const RELATION_PASTEL_TINT: Partial<Record<LtmRelationType, string>> = {
  trust: '#93C5FD',
  affection: '#FDA4AF',
  promise: '#FCD34D',
  secret: '#C4B5FD',
  conflict: '#FCA5A5',
  event: '#7DD3FC',
  neutral: '#CBD5E1',
};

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
  const anchorRadius = entityList.length <= 2 ? 96 : 124;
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
    const tint = isUser ? '#93C5FD' : ANCHOR_PASTEL_PALETTE[(idx + 1) % ANCHOR_PASTEL_PALETTE.length];
    const node: Node3D = {
      id: `anchor:${ent.id}`,
      kind: 'anchor',
      isUser,
      label: isUser ? `${ent.name} · 나` : ent.name,
      color: tint,
      haloTint: tint,
      radius: isUser ? 6.4 : 5.8,
      importance: 5,
      pinned: true,
      hasCharToChar: false,
      x,
      y,
      z,
      phase: hashSeed(ent.id) * Math.PI * 2,
      twinkleSpeed: 0.9,
    };
    nodes.push(node);
    nodeMap.set(node.id, node);
  });

  // 2. Seed memory point-light nodes on 3D spherical shell biased toward connected anchors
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
    const rawColor =
      (primaryRel && RELATION_META[primaryRel]?.color) || catMeta?.color || '#93C5FD';
    const haloTint =
      (primaryRel && RELATION_PASTEL_TINT[primaryRel]) ||
      CATEGORY_PASTEL_TINT[cat] ||
      softenToPastelHex(rawColor, 0.34);

    const node: Node3D = {
      id: `mem:${mem.id}`,
      kind: 'memory',
      label: mem.title || '기억',
      color: rawColor,
      haloTint,
      radius: 3.5 + imp * 0.45 + (mem.pinned ? 0.5 : 0),
      importance: imp,
      pinned: Boolean(mem.pinned),
      hasCharToChar,
      x,
      y,
      z,
      phase: s3 * Math.PI * 2,
      twinkleSpeed: 1.15 + s1 * 1.1,
      memory: mem,
    };
    nodes.push(node);
    nodeMap.set(node.id, node);

    const addEdge = (
      fromId: string,
      toId: string,
      edgeColor: string,
      dashed: boolean,
      kind: Edge3D['kind'],
      relationType?: LtmRelationType,
      relationLabel?: string,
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
        dashed,
        kind,
        relationType,
        relationLabel,
        memoryId,
        curveSign: h > 0.5 ? 1 : -1,
        pulseSpeed: 0.14 + h * 0.14,
        pulseOffset: h,
      });
    };

    for (const aid of linkedAnchorIds) {
      const rawEntityId = aid.replace(/^anchor:/, '');
      const matchedInter = (mem.interactions || []).find(
        (l) => l.fromId === rawEntityId || l.toId === rawEntityId
      );
      const relType = matchedInter?.relationType || primaryRel;
      const isPromise = relType === 'promise';
      const relLabel = relType ? RELATION_META[relType]?.label : catMeta?.label;
      const lineColor = isPromise
        ? '#FCD34D'
        : relType === 'affection'
          ? '#FDA4AF'
          : relType === 'conflict'
            ? '#FCA5A5'
            : relType === 'secret'
              ? '#C4B5FD'
              : '#93C5FD';
      addEdge(
        aid,
        node.id,
        lineColor,
        isPromise,
        hasCharToChar ? 'char_bridge' : 'anchor_link',
        relType,
        relLabel,
        mem.id
      );
    }

    for (const inter of mem.interactions || []) {
      if (inter.isCharToChar && inter.fromId && inter.toId) {
        const a1 = `anchor:${inter.fromId}`;
        const a2 = `anchor:${inter.toId}`;
        if (nodeMap.has(a1) && nodeMap.has(a2)) {
          const isPromise = inter.relationType === 'promise';
          const rc = isPromise
            ? '#FCD34D'
            : RELATION_PASTEL_TINT[inter.relationType] || '#93C5FD';
          addEdge(
            a1,
            a2,
            rc,
            isPromise,
            'char_bridge',
            inter.relationType,
            RELATION_META[inter.relationType]?.label,
            mem.id
          );
        }
      }
    }
  });

  // 3. Connect timeline (warm amber dashed) & shared-keyword (silver-blue solid) links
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
          color: '#FCD34D',
          dashed: true,
          kind: 'timeline',
          relationLabel: '시간순',
          memoryId: a.id,
          curveSign: h > 0.5 ? 1 : -1,
          pulseSpeed: 0.12 + h * 0.1,
          pulseOffset: h,
        });
      }
    }
  }

  const kwLimit = Math.min(memories.length, 60);
  for (let i = 0; i < kwLimit; i += 1) {
    const a = memories[i];
    const kwA = new Set(
      (a.keywords || []).map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2)
    );
    if (kwA.size === 0) continue;
    let addedForA = 0;
    for (let j = i + 1; j < kwLimit && addedForA < 2; j += 1) {
      const b = memories[j];
      const sharedKw = (b.keywords || []).find((k) => kwA.has(k.trim().toLowerCase()));
      if (!sharedKw) continue;
      const key = `mem:${a.id}::mem:${b.id}::semantic`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      const h = hashSeed(key);
      edges.push({
        id: key,
        fromId: `mem:${a.id}`,
        toId: `mem:${b.id}`,
        color: '#CBD5E1',
        dashed: false,
        kind: 'semantic',
        relationLabel: sharedKw.slice(0, 10),
        memoryId: a.id,
        curveSign: h > 0.5 ? 1 : -1,
        pulseSpeed: 0.15 + h * 0.12,
        pulseOffset: h,
      });
      addedForA += 1;
    }
  }

  // 4. Lightweight 3D Force-Directed relaxation
  const iterations = nodes.length > 80 ? 28 : 44;
  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);
  const vz = new Float64Array(nodes.length);
  const idxById = new Map<string, number>();
  nodes.forEach((n, i) => idxById.set(n.id, i));

  for (let iter = 0; iter < iterations; iter += 1) {
    const cooling = 1 - iter / iterations;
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
      const targetLen = e.kind === 'anchor_link' ? 114 : e.kind === 'char_bridge' ? 136 : 98;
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

// Restrained, ultra-faint distant dust so primary point lights dominate the pitch-black void
const BACKGROUND_DUST: DustStar[] = Array.from({ length: 56 }, (_, i) => {
  const s1 = hashSeed(`dust-x-${i}`);
  const s2 = hashSeed(`dust-y-${i}`);
  const s3 = hashSeed(`dust-z-${i}`);
  const theta = s1 * Math.PI * 2;
  const phi = Math.acos(1 - 2 * s2);
  const rad = 340 + s3 * 240;
  return {
    x: rad * Math.sin(phi) * Math.cos(theta),
    y: rad * Math.cos(phi),
    z: rad * Math.sin(phi) * Math.sin(theta),
    r: 0.4 + (i % 5 === 0 ? 0.45 : 0.2),
    alpha: 0.045 + s3 * 0.095,
    phase: s1 * Math.PI * 2,
    tint: i % 4 === 0 ? '#CBD5E1' : '#E2E8F0',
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
  showAllLabels = false,
  autoOrbit = true,
  resetSignal = 0,
  fullscreen = false,
  onSelectMemory,
  onToggleAnchor,
}) => {
  const MIN_ZOOM = 0.55;
  const MAX_ZOOM = 2.8;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const autoOrbitRef = useRef(autoOrbit);
  autoOrbitRef.current = autoOrbit;
  const showAllLabelsRef = useRef(showAllLabels);
  showAllLabelsRef.current = showAllLabels;

  const graph3D = useMemo(
    () => build3DConstellation(memories, characters, userName),
    [memories, characters, userName]
  );

  // Camera state stored in ref for 60fps rendering without React re-renders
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

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef({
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
    const targetYaw = Math.atan2(-node.x, node.z);
    const horiz = Math.hypot(node.x, node.z);
    const targetPitch = Math.max(-1.05, Math.min(1.05, Math.atan2(node.y, horiz || 1)));
    camRef.current.targetYaw = targetYaw;
    camRef.current.targetPitch = targetPitch;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  };

  useEffect(() => {
    if (!selectedMemoryId) return;
    const node = graph3D.nodes.find((n) => n.id === `mem:${selectedMemoryId}`);
    if (node) focusNode3D(node);
  }, [selectedMemoryId, graph3D.nodes]);

  // Reset camera angle & zoom when parent triggers resetSignal
  useEffect(() => {
    if (resetSignal <= 0) return;
    camRef.current.targetYaw = 0.35;
    camRef.current.targetPitch = 0.22;
    camRef.current.targetZoom = 1;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  }, [resetSignal]);

  // Non-passive wheel zoom listener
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

  // Main 3D HTML5 Canvas render loop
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

    let rafId = 0;
    let paused = false;
    let lastTime = performance.now();

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      paused = true;
    };

    const resumeLoop = () => {
      if (rafId || document.hidden || canvas.offsetParent === null) return;
      paused = false;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const renderFrame = (now: number) => {
      rafId = 0;
      if (document.hidden || canvas.offsetParent === null) {
        paused = true;
        lastTime = now;
        return;
      }
      rafId = window.requestAnimationFrame(renderFrame);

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
          cam.yaw += dt * 0.1;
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
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseScale = Math.min(width, height) / 480;
      const focal = 620;
      const camDist = 560 / cam.zoom;

      // 1. Deep, pure pitch-black dark void backdrop (#050508 ~ #08090E)
      const bgGrad = ctx.createRadialGradient(
        cx,
        cy,
        0,
        cx,
        cy,
        Math.max(width, height) * 0.72
      );
      bgGrad.addColorStop(0, '#08090E');
      bgGrad.addColorStop(0.55, '#06070B');
      bgGrad.addColorStop(1, '#050508');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      const projectPoint = (px: number, py: number, pz: number) => {
        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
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

      // 2. Ultra-faint distant dust (subdued so primary point lights carry all contrast)
      for (const dust of BACKGROUND_DUST) {
        const p = projectPoint(dust.x, dust.y, dust.z);
        if (p.sx < -4 || p.sx > width + 4 || p.sy < -4 || p.sy > height + 4) continue;
        const twinkle = motionOn ? 0.75 + 0.25 * Math.sin(tSec * 1.1 + dust.phase) : 0.85;
        ctx.fillStyle = hexToRgba(dust.tint, dust.alpha * twinkle);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, Math.max(0.4, dust.r * Math.min(1.15, p.scale * 0.8)), 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Project all 3D nodes
      const selMemId = selectedMemoryIdRef.current;
      const focAncId = focusedAnchorIdRef.current;
      const projMap = new Map<string, ProjectedItem>();
      const projectedList: ProjectedItem[] = [];

      for (const node of graph3D.nodes) {
        const p = projectPoint(node.x, node.y, node.z);
        const depthNorm = Math.max(0, Math.min(1, (p.rz + 260) / 520));
        const depthAlpha = 0.32 + depthNorm * 0.68;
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
          radiusPx: Math.max(3.2, node.radius * Math.min(1.55, Math.max(0.75, p.scale))),
          depthAlpha,
          linkedToFocus,
          isSelected,
          isFocusedAnchor,
        };
        projMap.set(node.id, item);
        projectedList.push(item);
      }

      // 4. Delicate 0.9~1.2px Optical-Fiber Filaments (solid ice-blue/silver & dashed amber/gold)
      const selectedNodeKey = selMemId ? `mem:${selMemId}` : null;
      const focusedAnchorKey = focAncId ? `anchor:${focAncId}` : null;
      const badgeCandidates: MidpointBadgeCandidate[] = [];

      for (const edge of graph3D.edges) {
        const a = projMap.get(edge.fromId);
        const b = projMap.get(edge.toId);
        if (!a || !b) continue;

        const isActiveLink =
          (selectedNodeKey &&
            (edge.fromId === selectedNodeKey ||
              edge.toId === selectedNodeKey ||
              edge.memoryId === selMemId)) ||
          (focusedAnchorKey &&
            (edge.fromId === focusedAnchorKey || edge.toId === focusedAnchorKey));

        const avgDepth = (a.depthAlpha + b.depthAlpha) * 0.5;
        const lineAlpha = isActiveLink
          ? Math.min(0.82, 0.44 + avgDepth * 0.38)
          : selectedNodeKey
            ? avgDepth * 0.14
            : edge.dashed
              ? avgDepth * 0.3
              : avgDepth * 0.34;

        const mx = (a.sx + b.sx) * 0.5;
        const my = (a.sy + b.sy) * 0.5;
        const dx = b.sx - a.sx;
        const dy = b.sy - a.sy;
        const len = Math.hypot(dx, dy) || 1;
        // Subtle refined filament curvature
        const bend = Math.min(14, len * 0.065) * edge.curveSign;
        const cpx = mx - (dy / len) * bend;
        const cpy = my + (dx / len) * bend;

        ctx.save();
        if (edge.dashed) {
          ctx.setLineDash([4, 4]);
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.quadraticCurveTo(cpx, cpy, b.sx, b.sy);
        ctx.strokeStyle = hexToRgba(edge.color, lineAlpha);
        ctx.lineWidth = isActiveLink ? 1.18 : 0.92;
        ctx.stroke();
        ctx.restore();

        // Restrained micro photon travel along active links only
        if (motionOn && isActiveLink && len > 42) {
          const u = (tSec * edge.pulseSpeed * 1.5 + edge.pulseOffset) % 1;
          const inv = 1 - u;
          const px = inv * inv * a.sx + 2 * inv * u * cpx + u * u * b.sx;
          const py = inv * inv * a.sy + 2 * inv * u * cpy + u * u * b.sy;
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          const pGlow = ctx.createRadialGradient(px, py, 0, px, py, 5.5);
          pGlow.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
          pGlow.addColorStop(0.45, hexToRgba(edge.color, 0.28));
          pGlow.addColorStop(1, hexToRgba(edge.color, 0));
          ctx.fillStyle = pGlow;
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Collect midpoint capsule badge candidates for selected links & zoomed-in front links
        const wantsBadge =
          Boolean(edge.relationLabel) &&
          len >= 50 &&
          (isActiveLink || (cam.zoom >= 1.25 && avgDepth >= 0.62 && edge.kind !== 'semantic'));
        if (wantsBadge && edge.relationLabel) {
          const midX = 0.25 * a.sx + 0.5 * cpx + 0.25 * b.sx;
          const midY = 0.25 * a.sy + 0.5 * cpy + 0.25 * b.sy;
          const relBoost =
            edge.kind === 'anchor_link' || edge.kind === 'char_bridge' ? 70 : 0;
          badgeCandidates.push({
            x: midX,
            y: midY,
            label: edge.relationLabel,
            color: edge.color,
            priority:
              (isActiveLink ? 200 : 80) + relBoost + avgDepth * 40 + Math.min(30, len * 0.1),
            alpha: isActiveLink ? 0.96 : Math.min(0.84, avgDepth),
          });
        }
      }

      // 5. Sort back-to-front by rotated Z
      projectedList.sort((a, b) => a.rz - b.rz);
      projectedRef.current = projectedList;

      // 6. Additive Screen-Blend Radial Point-Light Bloom (Zero spikes, zero rings, zero badges)
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (const item of projectedList) {
        const { node, sx, sy, scale, depthAlpha, linkedToFocus, isSelected, isFocusedAnchor } =
          item;
        const baseAlpha = linkedToFocus ? depthAlpha : depthAlpha * 0.22;
        const isAnchor = node.kind === 'anchor';
        const isHighlighted = isSelected || isFocusedAnchor;

        const breath = motionOn
          ? 0.92 + 0.08 * Math.sin(tSec * node.twinkleSpeed + node.phase)
          : 0.96;

        const scaleClamp = Math.max(0.76, Math.min(1.42, scale));
        const importanceFactor = isAnchor
          ? 1.24
          : 0.78 + (node.importance - 1) * 0.11 + (node.pinned ? 0.08 : 0);
        const highlightBoost = isHighlighted ? 1.24 : 1;

        // Layer A: Wide Atmospheric Halo (28~52px for memories, brighter & wider primary star for anchors)
        const wideHaloR = Math.max(
          26,
          Math.min(
            isAnchor ? 64 : 56,
            (isAnchor ? 46 : 34) * importanceFactor * scaleClamp * highlightBoost * breath
          )
        );
        const haloIntensity = Math.min(1.18, baseAlpha * (isHighlighted ? 1.2 : isAnchor ? 1.1 : 1));
        const wideGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, wideHaloR);
        wideGrad.addColorStop(0, hexToRgba(node.haloTint, 0.22 * haloIntensity));
        wideGrad.addColorStop(0.35, hexToRgba(node.haloTint, 0.09 * haloIntensity));
        wideGrad.addColorStop(0.7, hexToRgba(node.haloTint, 0.025 * haloIntensity));
        wideGrad.addColorStop(1, hexToRgba(node.haloTint, 0));
        ctx.fillStyle = wideGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, wideHaloR, 0, Math.PI * 2);
        ctx.fill();

        // Layer B: Mid Optical Glow (12~20px for memories, 18~24px for anchors)
        const midGlowR = Math.max(
          11,
          Math.min(
            isAnchor ? 26 : 22,
            (isAnchor ? 19.5 : 14.5) * importanceFactor * scaleClamp * highlightBoost * breath
          )
        );
        const midGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, midGlowR);
        midGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.58 * haloIntensity).toFixed(3)})`);
        midGrad.addColorStop(0.38, hexToRgba(node.haloTint, 0.26 * haloIntensity));
        midGrad.addColorStop(0.72, hexToRgba(node.haloTint, 0.06 * haloIntensity));
        midGrad.addColorStop(1, hexToRgba(node.haloTint, 0));
        ctx.fillStyle = midGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, midGlowR, 0, Math.PI * 2);
        ctx.fill();

        // Layer C: Incandescent Pure White Point-Light Core (3.5~6px, borderless radial falloff)
        const coreR = Math.max(
          3.4,
          Math.min(
            isAnchor ? 7.2 : 6.2,
            (isAnchor ? 5.6 : 4.1) *
              (0.86 + (node.importance - 1) * 0.06) *
              Math.min(1.25, scaleClamp) *
              (isHighlighted ? 1.18 : 1)
          )
        );
        const coreAlpha = Math.min(1, (baseAlpha + 0.16) * (isHighlighted ? 1.15 : 1));
        const coreGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, coreR);
        coreGrad.addColorStop(0, `rgba(255, 255, 255, ${coreAlpha.toFixed(3)})`);
        coreGrad.addColorStop(0.36, `rgba(255, 255, 255, ${(0.9 * coreAlpha).toFixed(3)})`);
        coreGrad.addColorStop(0.72, hexToRgba(node.haloTint, 0.26 * coreAlpha));
        coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 7. Zero-Overlap AABB Collision Culling for Frameless Labels + Midpoint Relation Badges
      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      const collidesWithPlaced = (box: { x1: number; y1: number; x2: number; y2: number }) =>
        placedBoxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );

      // Reserve tiny keep-out rects around incandescent point-light cores so text never covers cores
      for (const it of projectedList) {
        if (it.depthAlpha < 0.45 && !it.isSelected && !it.isFocusedAnchor) continue;
        const kr = it.node.kind === 'anchor' ? 7.5 : 5.5;
        placedBoxes.push({
          x1: it.sx - kr,
          y1: it.sy - kr,
          x2: it.sx + kr,
          y2: it.sy + kr,
        });
      }

      const showAll = showAllLabelsRef.current;
      const labelCandidates = projectedList
        .filter((it) => {
          if (it.sx < -36 || it.sx > width + 36 || it.sy < -18 || it.sy > height + 18) return false;
          if (it.isSelected || it.isFocusedAnchor || it.node.kind === 'anchor') return true;
          if (!it.linkedToFocus) return false;
          if (showAll) return it.depthAlpha >= 0.28;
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

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 7a. Frameless Floating Silver-White Typography (zero box background)
      for (const { it } of labelCandidates) {
        const text =
          it.node.kind === 'anchor'
            ? it.node.label
            : it.node.label.length > 14
              ? `${it.node.label.slice(0, 14)}…`
              : it.node.label;
        const isPrimary = it.isSelected || it.isFocusedAnchor || it.node.kind === 'anchor';
        const fontSize = isPrimary
          ? 11
          : Math.max(9.5, Math.min(10.8, 9.5 + it.depthAlpha * 1.2));
        ctx.font = `${isPrimary ? 600 : 500} ${fontSize}px system-ui, -apple-system, sans-serif`;
        const metrics = ctx.measureText(text);
        const boxW = metrics.width + 8;
        const boxH = fontSize + 5;
        const offset = it.node.kind === 'anchor' ? 14 : 11;
        const ly =
          it.node.kind === 'anchor'
            ? it.sy - offset - boxH * 0.5
            : it.sy + offset + boxH * 0.5;
        const box = {
          x1: it.sx - boxW * 0.5 - 3,
          y1: ly - boxH * 0.5 - 2,
          x2: it.sx + boxW * 0.5 + 3,
          y2: ly + boxH * 0.5 + 2,
        };
        if (box.x1 < 6 || box.x2 > width - 6 || box.y1 < 6 || box.y2 > height - 6) continue;
        if (collidesWithPlaced(box)) continue;
        placedBoxes.push(box);

        const labelAlpha = isPrimary
          ? 0.94
          : Math.min(0.84, 0.36 + it.depthAlpha * 0.48);

        ctx.save();
        ctx.shadowColor = 'rgba(3, 5, 10, 0.96)';
        ctx.shadowBlur = 7;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = isPrimary
          ? `rgba(248, 250, 252, ${labelAlpha.toFixed(3)})`
          : `rgba(226, 232, 240, ${labelAlpha.toFixed(3)})`;
        ctx.fillText(text, it.sx, ly);
        ctx.restore();
      }

      // 7b. Midpoint Translucent Relation Capsule Badges (1px hairline border + rgba(10,12,18,0.88))
      badgeCandidates.sort((a, b) => b.priority - a.priority);
      let drawnBadges = 0;
      const maxBadges = cam.zoom >= 1.35 ? 6 : 4;
      for (const badge of badgeCandidates) {
        if (drawnBadges >= maxBadges) break;
        ctx.font = '500 9.5px system-ui, -apple-system, sans-serif';
        const textW = ctx.measureText(badge.label).width;
        const padX = 7;
        const pillW = textW + padX * 2;
        const pillH = 17;
        const box = {
          x1: badge.x - pillW * 0.5 - 2,
          y1: badge.y - pillH * 0.5 - 2,
          x2: badge.x + pillW * 0.5 + 2,
          y2: badge.y + pillH * 0.5 + 2,
        };
        if (box.x1 < 8 || box.x2 > width - 8 || box.y1 < 8 || box.y2 > height - 8) continue;
        if (collidesWithPlaced(box)) continue;
        placedBoxes.push(box);
        drawnBadges += 1;

        const rx = badge.x - pillW * 0.5;
        const ry = badge.y - pillH * 0.5;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(rx, ry, pillW, pillH, pillH * 0.5);
        ctx.fillStyle = `rgba(10, 12, 18, ${(0.88 * badge.alpha).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = hexToRgba(badge.color, 0.58 * badge.alpha);
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = hexToRgba(softenToPastelHex(badge.color, 0.45), badge.alpha);
        ctx.fillText(badge.label, badge.x, badge.y + 0.5);
        ctx.restore();
      }
    };

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else resumeLoop();
    };
    const resizeResume = new ResizeObserver(() => {
      syncSize();
      if (paused) resumeLoop();
    });
    resizeResume.observe(container);
    document.addEventListener('visibilitychange', onVisibility);
    resumeLoop();
    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibility);
      resizeResume.disconnect();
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
      const list = projectedRef.current;
      let bestHit: ProjectedItem | null = null;
      let bestDist = Infinity;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const it = list[i];
        const hitR = Math.max(24, it.radiusPx + 14);
        const d = Math.hypot(tapX - it.sx, tapY - it.sy);
        if (d <= hitR && d < bestDist) {
          bestDist = d;
          bestHit = it;
          if (d <= it.radiusPx + 6) break;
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
      className={`relative flex-1 bg-[#050508] select-none overflow-hidden ${
        fullscreen ? 'h-full min-h-0' : 'min-h-[360px] sm:min-h-[450px]'
      }`}
    >
      {memories.length === 0 ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
          <Sparkles className="w-7 h-7 text-indigo-300/70" />
          <p className="text-sm font-semibold text-slate-100">
            아직 기록된 장기기억이 없습니다
          </p>
          <p className="text-xs text-slate-400 max-w-sm">
            {turnInterval}턴마다 자동 요약되거나 상단에서 직접 추가할 수 있습니다.
          </p>
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
      )}
    </div>
  );
};
