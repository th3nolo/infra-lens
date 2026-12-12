/**
 * Deterministic, zero-dependency Auto-Layout & Liang-Barsky Orthogonal Edge Router Engine
 * for infra-lens v2.2.0.
 *
 * Turns coordinate-less topologies (or re-lays out existing topologies with `force: true`)
 * into crisp, balanced, obstacle-free SVG diagrams guaranteed to pass `validate-spec.mjs --strict`.
 */

const DEFAULT_NODE_W = 196;
const DEFAULT_NODE_H = 84;
const MIN_COL_GAP = 88;
const DEFAULT_COL_GAP = 136;
const MIN_ROW_GAP = 52;
const DEFAULT_ROW_GAP = 72;

function rectsOverlap(a, b, pad = 0) {
  return (
    a.x - pad < b.x + b.w &&
    a.x + a.w + pad > b.x &&
    a.y - pad < b.y + b.h &&
    a.y + a.h + pad > b.y
  );
}

/**
 * Exact Liang-Barsky line-segment vs axis-aligned rectangle intersection test.
 * Positive `pad` expands the rectangle outward (safety clearance); negative `pad` shrinks it.
 */
export function segmentIntersectsRect(x1, y1, x2, y2, r, pad = 0) {
  const minX = r.x - pad;
  const maxX = r.x + r.w + pad;
  const minY = r.y - pad;
  const maxY = r.y + r.h + pad;
  if (minX >= maxX || minY >= maxY) return false;

  if (
    Math.max(x1, x2) < minX ||
    Math.min(x1, x2) > maxX ||
    Math.max(y1, y2) < minY ||
    Math.min(y1, y2) > maxY
  ) {
    return false;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function simplifyOrthogonalPts(rawPts) {
  const dedup = [];
  for (const pt of rawPts) {
    const x = Math.round(pt[0]);
    const y = Math.round(pt[1]);
    const prev = dedup[dedup.length - 1];
    if (!prev || prev[0] !== x || prev[1] !== y) {
      dedup.push([x, y]);
    }
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const collinearX = a[0] === b[0] && b[0] === c[0];
    const collinearY = a[1] === b[1] && b[1] === c[1];
    if (!collinearX && !collinearY) {
      out.push(b);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function pathHitsObstacles(pts, nodes, fromId, toId, obstaclePad = 10) {
  if (!Array.isArray(pts) || pts.length < 2) return true;
  for (let k = 0; k < pts.length - 1; k++) {
    const [x1, y1] = pts[k];
    const [x2, y2] = pts[k + 1];
    const isInteriorSeg = k > 0 && k < pts.length - 2;
    for (const n of nodes) {
      if (n.id === fromId || n.id === toId) {
        if (isInteriorSeg && segmentIntersectsRect(x1, y1, x2, y2, n, 2)) {
          return true;
        }
        continue;
      }
      if (segmentIntersectsRect(x1, y1, x2, y2, n, obstaclePad)) {
        return true;
      }
    }
  }
  return false;
}

function computeDagRanks(nodeIds, directedEdges) {
  const idSet = new Set(nodeIds);
  const adj = new Map(nodeIds.map((id) => [id, []]));
  for (const [u, v] of directedEdges) {
    if (u !== v && idSet.has(u) && idSet.has(v)) {
      adj.get(u).push(v);
    }
  }

  // Deterministic 3-color DFS to break directed cycles (ignore back-edges)
  const color = new Map();
  const dagAdj = new Map(nodeIds.map((id) => [id, []]));
  const inDeg = new Map(nodeIds.map((id) => [id, 0]));

  const dfs = (u) => {
    color.set(u, 1);
    for (const v of adj.get(u) || []) {
      const c = color.get(v) || 0;
      if (c === 1) {
        // Back-edge: skip for ranking
        continue;
      }
      dagAdj.get(u).push(v);
      inDeg.set(v, (inDeg.get(v) || 0) + 1);
      if (c === 0) dfs(v);
    }
    color.set(u, 2);
  };

  for (const id of nodeIds) {
    if ((color.get(id) || 0) === 0) dfs(id);
  }

  // Kahn's topological longest-path rank
  const rank = new Map(nodeIds.map((id) => [id, 0]));
  const queue = nodeIds.filter((id) => (inDeg.get(id) || 0) === 0);
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    const rU = rank.get(u) || 0;
    for (const v of dagAdj.get(u) || []) {
      if (rU + 1 > (rank.get(v) || 0)) {
        rank.set(v, rU + 1);
      }
      const nextIn = (inDeg.get(v) || 1) - 1;
      inDeg.set(v, nextIn);
      if (nextIn === 0) queue.push(v);
    }
  }
  return rank;
}

function assignColumns(nodes, edges, existingZones = []) {
  const nodeIds = nodes.map((n) => n.id);
  const idSet = new Set(nodeIds);
  const outDeg = new Map(nodeIds.map((id) => [id, 0]));
  const inDeg = new Map(nodeIds.map((id) => [id, 0]));
  const validPairs = [];

  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    validPairs.push([e.from, e.to]);
  }

  // Check if nodes declare explicit `zone` membership
  const explicitZones = [];
  const nodeZoneKey = new Map();
  const existingZoneOrder = new Map(
    (existingZones || []).map((z, idx) => [String(z.id || z.label || idx), idx]),
  );

  for (const n of nodes) {
    if (n.zone !== undefined && n.zone !== null && String(n.zone).trim() !== "") {
      const zKey = String(n.zone).trim();
      nodeZoneKey.set(n.id, zKey);
      if (!explicitZones.includes(zKey)) explicitZones.push(zKey);
    }
  }

  // Case A: Explicit zone membership on nodes (at least 2 distinct zones)
  if (explicitZones.length >= 2) {
    // Sort explicit zones by existingZones order if available, preserving first-seen order on ties
    const zoneIndex = new Map(explicitZones.map((z, i) => [z, i]));
    explicitZones.sort((a, b) => {
      const oa = existingZoneOrder.has(a) ? existingZoneOrder.get(a) : 1e6 + zoneIndex.get(a);
      const ob = existingZoneOrder.has(b) ? existingZoneOrder.get(b) : 1e6 + zoneIndex.get(b);
      return oa - ob;
    });

    // Assign unzoned nodes to their most-connected neighbor's zone (or first/last zone)
    for (const n of nodes) {
      if (nodeZoneKey.has(n.id)) continue;
      if (n.external && (outDeg.get(n.id) || 0) > (inDeg.get(n.id) || 0)) {
        nodeZoneKey.set(n.id, explicitZones[0]);
      } else if (n.external && (inDeg.get(n.id) || 0) > 0) {
        nodeZoneKey.set(n.id, explicitZones[explicitZones.length - 1]);
      } else {
        const neighborCounts = new Map();
        for (const [u, v] of validPairs) {
          const other = u === n.id ? v : v === n.id ? u : null;
          if (other && nodeZoneKey.has(other)) {
            const zk = nodeZoneKey.get(other);
            neighborCounts.set(zk, (neighborCounts.get(zk) || 0) + 1);
          }
        }
        let bestZ = explicitZones[Math.floor(explicitZones.length / 2)];
        let bestC = -1;
        for (const [zk, c] of neighborCounts) {
          if (c > bestC) {
            bestC = c;
            bestZ = zk;
          }
        }
        nodeZoneKey.set(n.id, bestZ);
      }
    }

    // Within each zone, compute local DAG ranks so multi-hop zones expand into contiguous sub-columns
    const colMap = new Map();
    const colZoneMap = new Map();
    let nextCol = 0;

    for (const zKey of explicitZones) {
      const members = nodes.filter((n) => nodeZoneKey.get(n.id) === zKey).map((n) => n.id);
      if (members.length === 0) continue;
      const memberSet = new Set(members);
      const localEdges = validPairs.filter(([u, v]) => memberSet.has(u) && memberSet.has(v));
      const localRanks = computeDagRanks(members, localEdges);
      const uniqueLocal = [...new Set(members.map((id) => localRanks.get(id) || 0))].sort((a, b) => a - b);
      const localToOffset = new Map(uniqueLocal.map((r, i) => [r, i]));

      for (const id of members) {
        const c = nextCol + localToOffset.get(localRanks.get(id) || 0);
        colMap.set(id, c);
        colZoneMap.set(c, zKey);
      }
      nextCol += uniqueLocal.length;
    }

    return { colMap, colZoneMap, numCols: nextCol, usedExplicitZones: true };
  }

  // Case B: Topological longest-path ranking respecting `external: true`
  const baseRank = computeDagRanks(nodeIds, validPairs);

  const ingressExternals = new Set();
  const depExternals = new Set();
  for (const n of nodes) {
    if (!n.external) continue;
    const o = outDeg.get(n.id) || 0;
    const i = inDeg.get(n.id) || 0;
    if (o > 0 && (i === 0 || o > i)) {
      ingressExternals.add(n.id);
    } else {
      depExternals.add(n.id);
    }
  }

  const rawRank = new Map();
  const hasIngressExt = ingressExternals.size > 0;
  const nonExtMinRank = nodes
    .filter((n) => !ingressExternals.has(n.id) && !depExternals.has(n.id))
    .reduce((m, n) => Math.min(m, baseRank.get(n.id) || 0), Infinity);

  const shift = hasIngressExt && nonExtMinRank === 0 ? 1 : 0;

  let maxInternalRank = 0;
  for (const n of nodes) {
    if (ingressExternals.has(n.id)) {
      rawRank.set(n.id, 0);
    } else if (!depExternals.has(n.id)) {
      const r = (baseRank.get(n.id) || 0) + shift;
      rawRank.set(n.id, r);
      if (r > maxInternalRank) maxInternalRank = r;
    }
  }

  for (const id of depExternals) {
    rawRank.set(id, maxInternalRank + 1);
  }

  // Compress ranks to contiguous 0..numCols-1
  const distinctRanks = [...new Set(nodes.map((n) => rawRank.get(n.id) ?? 0))].sort((a, b) => a - b);
  const rankToCol = new Map(distinctRanks.map((r, i) => [r, i]));
  const colMap = new Map(nodes.map((n) => [n.id, rankToCol.get(rawRank.get(n.id) ?? 0)]));

  return { colMap, colZoneMap: null, numCols: distinctRanks.length, usedExplicitZones: false };
}

function orderColumnRows(nodes, edges, colMap, numCols) {
  const columns = Array.from({ length: numCols }, () => []);
  const origIdx = new Map(nodes.map((n, i) => [n.id, i]));
  for (const n of nodes) {
    columns[colMap.get(n.id) || 0].push(n);
  }

  // Build undirected neighbor lookup by column
  const neighbors = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!neighbors.has(e.from) || !neighbors.has(e.to) || e.from === e.to) continue;
    neighbors.get(e.from).push(e.to);
    neighbors.get(e.to).push(e.from);
  }

  const rowOf = () => {
    const m = new Map();
    for (let c = 0; c < numCols; c++) {
      columns[c].forEach((n, r) => m.set(n.id, r));
    }
    return m;
  };

  // 4 deterministic barycenter sweeps (L->R then R->L) to minimize edge crossings
  for (let pass = 0; pass < 4; pass++) {
    const forward = pass % 2 === 0;
    const start = forward ? 1 : numCols - 2;
    const end = forward ? numCols : -1;
    const step = forward ? 1 : -1;

    for (let c = start; c !== end; c += step) {
      const rMap = rowOf();
      const refCol = c - step;
      const scored = columns[c].map((n) => {
        const refNeighbors = (neighbors.get(n.id) || []).filter((nb) => colMap.get(nb) === refCol);
        const bary =
          refNeighbors.length > 0
            ? refNeighbors.reduce((s, nb) => s + (rMap.get(nb) ?? 0), 0) / refNeighbors.length
            : rMap.get(n.id) ?? 0;
        return { n, bary, tie: origIdx.get(n.id) ?? 0 };
      });
      scored.sort((a, b) => a.bary - b.bary || a.tie - b.tie);
      columns[c] = scored.map((x) => x.n);
    }
  }

  return columns;
}

function buildAutoZones(columns, colZoneMap, usedExplicitZones, viewObj, zonePadX, zonePadTop, zonePadBottom) {
  const numCols = columns.length;
  if (numCols === 0) return [];

  const groups = [];
  if (usedExplicitZones && colZoneMap) {
    for (let c = 0; c < numCols; c++) {
      const label = colZoneMap.get(c) || `ZONE ${c + 1}`;
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.cols.push(c);
      } else {
        groups.push({ label, cols: [c] });
      }
    }
  } else {
    const existingLabels = (viewObj.zones || []).map((z) => z.label).filter(Boolean);
    const isL3 = Boolean(viewObj.parentNodeId || (viewObj.level && /^L[34]/i.test(String(viewObj.level))));

    if (existingLabels.length === numCols) {
      for (let c = 0; c < numCols; c++) {
        groups.push({ label: existingLabels[c], cols: [c] });
      }
    } else if (numCols === 1) {
      groups.push({ label: existingLabels[0] || (isL3 ? "SERVICE INTERNALS" : "SYSTEM TOPOLOGY"), cols: [0] });
    } else if (numCols === 2) {
      groups.push({ label: existingLabels[0] || "CLIENTS & COMPUTE", cols: [0] });
      groups.push({ label: existingLabels[1] || "DATA & DEPENDENCIES", cols: [1] });
    } else {
      const firstAllExt = columns[0].length > 0 && columns[0].every((n) => n.external);
      const lastAllExt = columns[numCols - 1].length > 0 && columns[numCols - 1].every((n) => n.external);
      const midCols = [];
      for (let c = 1; c < numCols - 1; c++) midCols.push(c);

      groups.push({
        label: existingLabels[0] || (firstAllExt ? "EXTERNAL INGRESS" : "CLIENTS / EDGE"),
        cols: [0],
      });
      groups.push({
        label: existingLabels[1] || (isL3 ? `${String(viewObj.title || "SERVICE").toUpperCase().slice(0, 22)} INTERNALS` : "APPLICATION & COMPUTE"),
        cols: midCols,
      });
      groups.push({
        label: existingLabels[2] || (lastAllExt ? "EXTERNAL DEPENDENCIES" : "DATA & DEPENDENCIES"),
        cols: [numCols - 1],
      });
    }
  }

  let globalMinY = Infinity;
  let globalMaxY = -Infinity;
  for (const col of columns) {
    for (const n of col) {
      if (n.y < globalMinY) globalMinY = n.y;
      if (n.y + n.h > globalMaxY) globalMaxY = n.y + n.h;
    }
  }
  const zoneY = Math.max(12, Math.round(globalMinY - zonePadTop));
  const zoneH = Math.round(globalMaxY + zonePadBottom - zoneY);

  return groups
    .map((g) => {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const c of g.cols) {
        for (const n of columns[c]) {
          if (n.x < minX) minX = n.x;
          if (n.x + n.w > maxX) maxX = n.x + n.w;
        }
      }
      if (!Number.isFinite(minX)) return null;
      return {
        x: Math.max(10, Math.round(minX - zonePadX)),
        y: zoneY,
        w: Math.round(maxX - minX + zonePadX * 2),
        h: zoneH,
        label: g.label,
      };
    })
    .filter(Boolean);
}

function estimatePillW(label) {
  return Math.max(66, String(label || "").length * 6.8 + 18);
}

function placeEdgeLabel(edge, pts, nodes, placedLabelBoxes, bounds) {
  if (!edge.label) return;
  const pillW = estimatePillW(edge.label);
  const pillH = 22;

  const isValidPos = (cx, cy, nodePad, labelPad, allowExpandBottom = false) => {
    const box = { x: cx - pillW / 2, y: cy - pillH / 2, w: pillW, h: pillH };
    if (box.x < 4 || box.y < 4) return false;
    if (box.x + box.w > bounds.w - 4) return false;
    if (!allowExpandBottom && box.y + box.h > bounds.h - 4) return false;
    for (const n of nodes) {
      if (rectsOverlap(box, n, nodePad)) return false;
    }
    for (const prev of placedLabelBoxes) {
      if (rectsOverlap(box, prev, labelPad)) return false;
    }
    return true;
  };

  // Build segments sorted by length descending (slight preference for horizontal segments)
  const segments = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [x1, y1] = pts[k];
    const [x2, y2] = pts[k + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const isHoriz = Math.abs(y1 - y2) <= 1;
    if (len >= 10) {
      segments.push({ x1, y1, x2, y2, len, isHoriz, score: len * (isHoriz ? 1.2 : 1.0) });
    }
  }
  segments.sort((a, b) => b.score - a.score);

  const tryPick = (nodePad, labelPad, allowExpandBottom = false) => {
    for (const seg of segments) {
      const fracs = [0.5, 0.38, 0.62, 0.25, 0.75, 0.15, 0.85];
      const offsets = seg.isHoriz
        ? [-18, 0, 18, -32, 32, -46, 46]
        : [0, -24, 24, -48, 48, -72, 72];
      for (const off of offsets) {
        for (const f of fracs) {
          const bx = seg.x1 + (seg.x2 - seg.x1) * f;
          const by = seg.y1 + (seg.y2 - seg.y1) * f;
          const cx = Math.round(seg.isHoriz ? bx : bx + off);
          const cy = Math.round(seg.isHoriz ? by + off : by);
          if (isValidPos(cx, cy, nodePad, labelPad, allowExpandBottom)) {
            return [cx, cy];
          }
        }
      }
    }
    return null;
  };

  let chosen =
    tryPick(4, 6, false) ||
    tryPick(2, 3, false) ||
    tryPick(2, 3, true);

  // Deterministic spiral fallback around longest segment midpoint if dense graph crowded all direct candidates
  if (!chosen && segments.length > 0) {
    const best = segments[0];
    const mx = Math.round((best.x1 + best.x2) / 2);
    const my = Math.round((best.y1 + best.y2) / 2);
    outer: for (let radius = 16; radius <= 320; radius += 16) {
      const probes = [
        [mx, my - radius],
        [mx, my + radius],
        [mx - radius, my],
        [mx + radius, my],
        [mx - radius, my - radius],
        [mx + radius, my - radius],
        [mx - radius, my + radius],
        [mx + radius, my + radius],
      ];
      for (const [cx, cy] of probes) {
        if (isValidPos(cx, cy, 2, 3, true)) {
          chosen = [cx, cy];
          break outer;
        }
      }
    }
  }

  if (!chosen) {
    // Guaranteed open slot below all content
    const maxY = Math.max(
      ...nodes.map((n) => n.y + n.h),
      ...placedLabelBoxes.map((b) => b.y + b.h),
      0,
    );
    chosen = [Math.round(Math.max(pillW / 2 + 12, bounds.w / 2)), Math.round(maxY + 28)];
  }

  const [lx, ly] = chosen;
  edge.lx = lx;
  edge.ly = ly;
  edge.labelPos = [lx, ly];
  placedLabelBoxes.push({ x: lx - pillW / 2, y: ly - pillH / 2, w: pillW, h: pillH });
  if (ly + pillH / 2 + 16 > bounds.h) {
    bounds.h = Math.ceil((ly + pillH / 2 + 16) / 10) * 10;
  }
  if (lx + pillW / 2 + 16 > bounds.w) {
    bounds.w = Math.ceil((lx + pillW / 2 + 16) / 10) * 10;
  }
}

function routeEdgesOrthogonally(nodes, edges, colMeta, bounds, onlyMissing = false) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const { colMap, colRanges, rowHighways, topHighwayY, bottomHighwayBaseY } = colMeta;

  // Determine which side each edge exits from and enters on, for clean port spreading
  const portBuckets = new Map(); // `${nodeId}:${side}` -> Array<{ edgeIdx, sortVal }>
  const edgeSides = new Map();

  const addPort = (nodeId, side, edgeIdx, sortVal) => {
    const key = `${nodeId}:${side}`;
    if (!portBuckets.has(key)) portBuckets.set(key, []);
    portBuckets.get(key).push({ edgeIdx, sortVal });
  };

  edges.forEach((e, idx) => {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b || a.id === b.id) return;
    if (onlyMissing && Array.isArray(e.pts) && e.pts.length >= 2) return;

    const cA = colMap.get(a.id) ?? 0;
    const cB = colMap.get(b.id) ?? 0;
    let outSide = "right";
    let inSide = "left";

    if (cA < cB) {
      outSide = "right";
      inSide = "left";
    } else if (cA > cB) {
      outSide = "left";
      inSide = "right";
    } else {
      // Same column
      const aCy = a.y + a.h / 2;
      const bCy = b.y + b.h / 2;
      const sameColNodes = nodes.filter((n) => (colMap.get(n.id) ?? 0) === cA);
      const between = sameColNodes.some(
        (n) => n.id !== a.id && n.id !== b.id && n.y > Math.min(a.y, b.y) && n.y < Math.max(a.y, b.y),
      );
      if (!between) {
        outSide = aCy <= bCy ? "bottom" : "top";
        inSide = aCy <= bCy ? "top" : "bottom";
      } else {
        outSide = "right";
        inSide = "right";
      }
    }

    edgeSides.set(idx, { outSide, inSide });
    const aCx = a.x + a.w / 2;
    const aCy = a.y + a.h / 2;
    const bCx = b.x + b.w / 2;
    const bCy = b.y + b.h / 2;
    addPort(a.id, outSide, idx, outSide === "left" || outSide === "right" ? bCy : bCx);
    addPort(b.id, inSide, idx, inSide === "left" || inSide === "right" ? aCy : aCx);
  });

  // Compute exact port coordinates spread evenly along each side
  const portCoord = new Map(); // `${nodeId}:${side}:${edgeIdx}` -> [x, y]
  for (const [key, list] of portBuckets) {
    const [nodeId, side] = key.split(":");
    const n = nodeMap.get(nodeId);
    list.sort((p, q) => p.sortVal - q.sortVal || p.edgeIdx - q.edgeIdx);
    const count = list.length;
    list.forEach((item, rank) => {
      const t = count === 1 ? 0.5 : (rank + 1) / (count + 1);
      if (side === "right") {
        const y = Math.round(n.y + 14 + t * (n.h - 28));
        portCoord.set(`${key}:${item.edgeIdx}`, [Math.round(n.x + n.w), y]);
      } else if (side === "left") {
        const y = Math.round(n.y + 14 + t * (n.h - 28));
        portCoord.set(`${key}:${item.edgeIdx}`, [Math.round(n.x), y]);
      } else if (side === "bottom") {
        const x = Math.round(n.x + 24 + t * (n.w - 48));
        portCoord.set(`${key}:${item.edgeIdx}`, [x, Math.round(n.y + n.h)]);
      } else {
        const x = Math.round(n.x + 24 + t * (n.w - 48));
        portCoord.set(`${key}:${item.edgeIdx}`, [x, Math.round(n.y)]);
      }
    });
  }

  // Track usage counters so parallel corridor / highway segments stay cleanly separated
  const corridorUsage = new Map();
  const highwayUsage = new Map();
  let bottomExtraCount = 0;

  const allocCorridorX = (corridorKey, leftX, rightX) => {
    const used = corridorUsage.get(corridorKey) || 0;
    corridorUsage.set(corridorKey, used + 1);
    const mid = (leftX + rightX) / 2;
    const span = Math.max(0, rightX - leftX - 28);
    if (used === 0 || span < 12) return Math.round(mid);
    const step = Math.min(14, span / Math.max(2, used + 2));
    const dir = used % 2 === 1 ? 1 : -1;
    const mag = Math.ceil(used / 2);
    return Math.round(Math.max(leftX + 14, Math.min(rightX - 14, mid + dir * mag * step)));
  };

  const allocHighwayY = (baseY) => {
    const key = Math.round(baseY);
    const used = highwayUsage.get(key) || 0;
    highwayUsage.set(key, used + 1);
    if (used === 0) return key;
    const dir = used % 2 === 1 ? 1 : -1;
    const mag = Math.ceil(used / 2);
    return Math.round(key + dir * mag * 12);
  };

  const corridorBetween = (cLeft, cRight) => {
    const rL = colRanges[cLeft];
    const rR = colRanges[cRight];
    if (rL && rR && rR.minX > rL.maxX) {
      return [rL.maxX, rR.minX];
    }
    return null;
  };

  // Seed existing label boxes if onlyMissing is true
  const placedLabelBoxes = [];
  if (onlyMissing) {
    for (const e of edges) {
      if (typeof e.lx === "number" && typeof e.ly === "number" && e.label && Array.isArray(e.pts) && e.pts.length >= 2) {
        const pw = estimatePillW(e.label);
        placedLabelBoxes.push({ x: e.lx - pw / 2, y: e.ly - 11, w: pw, h: 22 });
      }
    }
  }

  edges.forEach((e, idx) => {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b || a.id === b.id) return;

    const alreadyRouted = onlyMissing && Array.isArray(e.pts) && e.pts.length >= 2;
    if (alreadyRouted) {
      if (e.label && (typeof e.lx !== "number" || typeof e.ly !== "number")) {
        placeEdgeLabel(e, e.pts, nodes, placedLabelBoxes, bounds);
      }
      return;
    }

    const sides = edgeSides.get(idx) || { outSide: "right", inSide: "left" };
    const start = portCoord.get(`${a.id}:${sides.outSide}:${idx}`) || [Math.round(a.x + a.w), Math.round(a.y + a.h / 2)];
    const end = portCoord.get(`${b.id}:${sides.inSide}:${idx}`) || [Math.round(b.x), Math.round(b.y + b.h / 2)];
    const [x1, y1] = start;
    const [x2, y2] = end;

    const cA = colMap.get(a.id) ?? 0;
    const cB = colMap.get(b.id) ?? 0;
    const candidates = [];

    if (cA === cB) {
      if (sides.outSide === "bottom" || sides.outSide === "top") {
        // Direct vertical between adjacent rows in same column
        const midX = Math.round((x1 + x2) / 2);
        candidates.push([[midX, y1], [midX, y2]]);
        candidates.push([[x1, y1], [x1, Math.round((y1 + y2) / 2)], [x2, Math.round((y1 + y2) / 2)], [x2, y2]]);
      } else {
        // Non-adjacent rows in same column: U-route into adjacent right (or left) corridor
        const rightSpan = corridorBetween(cA, cA + 1);
        if (rightSpan) {
          const cx = allocCorridorX(`u-r-${cA}`, rightSpan[0], rightSpan[1]);
          candidates.push([[x1, y1], [cx, y1], [cx, y2], [x2, y2]]);
        }
        const outerX = Math.round(Math.max(a.x + a.w, b.x + b.w) + 26 + (idx % 4) * 12);
        candidates.push([[x1, y1], [outerX, y1], [outerX, y2], [x2, y2]]);
      }
    } else if (Math.abs(cB - cA) === 1) {
      // Adjacent columns
      const leftCol = Math.min(cA, cB);
      const rightCol = Math.max(cA, cB);
      const span = corridorBetween(leftCol, rightCol);
      const midX = span
        ? allocCorridorX(`adj-${leftCol}-${rightCol}`, span[0], span[1])
        : Math.round((x1 + x2) / 2);

      if (Math.abs(y1 - y2) <= 4) {
        const ym = Math.round((y1 + y2) / 2);
        candidates.push([[x1, ym], [x2, ym]]);
      }
      candidates.push([[x1, y1], [midX, y1], [midX, y2], [x2, y2]]);
    } else {
      // Multi-column skip (|cB - cA| >= 2): try direct clear lane first, else Liang-Barsky highway bypass!
      const stepDir = cB > cA ? 1 : -1;
      const corrASpan = stepDir > 0 ? corridorBetween(cA, cA + 1) : corridorBetween(cA - 1, cA);
      const corrBSpan = stepDir > 0 ? corridorBetween(cB - 1, cB) : corridorBetween(cB, cB + 1);

      const xCorrA = corrASpan
        ? allocCorridorX(`skip-a-${cA}-${stepDir}`, corrASpan[0], corrASpan[1])
        : Math.round(x1 + stepDir * 28);
      const xCorrB = corrBSpan
        ? allocCorridorX(`skip-b-${cB}-${stepDir}`, corrBSpan[0], corrBSpan[1])
        : Math.round(x2 - stepDir * 28);

      if (Math.abs(y1 - y2) <= 4) {
        const ym = Math.round((y1 + y2) / 2);
        candidates.push([[x1, ym], [x2, ym]]);
      }
      candidates.push([[x1, y1], [xCorrA, y1], [xCorrA, y2], [x2, y2]]);
      candidates.push([[x1, y1], [xCorrB, y1], [xCorrB, y2], [x2, y2]]);

      // Sorted horizontal bypass highways (inter-row channels closest to midpoint, then top, then bottom)
      const midY = (y1 + y2) / 2;
      const allHighways = [...rowHighways, topHighwayY, bottomHighwayBaseY]
        .filter((y) => Number.isFinite(y) && y >= 14)
        .sort((h1, h2) => Math.abs(h1 - midY) - Math.abs(h2 - midY));

      for (const hBase of allHighways) {
        const hy = allocHighwayY(hBase);
        candidates.push([
          [x1, y1],
          [xCorrA, y1],
          [xCorrA, hy],
          [xCorrB, hy],
          [xCorrB, y2],
          [x2, y2],
        ]);
      }
    }

    // Pick first candidate with ZERO Liang-Barsky obstacle collisions (10px clearance)
    let chosenPts = null;
    for (const raw of candidates) {
      const clean = simplifyOrthogonalPts(raw);
      if (!pathHitsObstacles(clean, nodes, e.from, e.to, 10)) {
        chosenPts = clean;
        break;
      }
    }

    // Relax clearance to 4px (still strictly passing validate-spec's inset=2) before bottom-bypass fallback
    if (!chosenPts) {
      for (const raw of candidates) {
        const clean = simplifyOrthogonalPts(raw);
        if (!pathHitsObstacles(clean, nodes, e.from, e.to, 4)) {
          chosenPts = clean;
          break;
        }
      }
    }

    // Guaranteed obstacle-free bottom bypass highway fallback
    if (!chosenPts) {
      const maxNodeBottom = Math.max(...nodes.map((n) => n.y + n.h), 100);
      const safeY = Math.round(maxNodeBottom + 32 + bottomExtraCount * 16);
      bottomExtraCount++;
      const stepDir = cB >= cA ? 1 : -1;
      const xOut = Math.round(x1 + (sides.outSide === "left" ? -24 : 24));
      const xIn = Math.round(x2 + (sides.inSide === "right" ? 24 : -24));
      chosenPts = simplifyOrthogonalPts([
        [x1, y1],
        [xOut, y1],
        [xOut, safeY],
        [xIn, safeY],
        [xIn, y2],
        [x2, y2],
      ]);
      if (pathHitsObstacles(chosenPts, nodes, e.from, e.to, 2)) {
        // Exit bottom face directly down to safeY
        const aBotX = Math.round(a.x + a.w / 2);
        const bBotX = Math.round(b.x + b.w / 2);
        chosenPts = simplifyOrthogonalPts([
          [aBotX, Math.round(a.y + a.h)],
          [aBotX, safeY],
          [bBotX, safeY],
          [bBotX, Math.round(b.y + b.h)],
        ]);
      }
      if (safeY + 34 > bounds.h) {
        bounds.h = Math.ceil((safeY + 34) / 10) * 10;
      }
    }

    e.pts = chosenPts;

    // Expand bounds if any routed vertex exceeded current viewBox
    for (const [px, py] of chosenPts) {
      if (px + 24 > bounds.w) bounds.w = Math.ceil((px + 24) / 10) * 10;
      if (py + 28 > bounds.h) bounds.h = Math.ceil((py + 28) / 10) * 10;
    }

    if (e.label) {
      placeEdgeLabel(e, chosenPts, nodes, placedLabelBoxes, bounds);
    }
  });
}

function buildMetaFromExistingNodes(nodes) {
  // Cluster existing nodes into columns by X overlap for partial-edge routing
  const sorted = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
  const clusters = [];
  for (const n of sorted) {
    const match = clusters.find((cl) => n.x < cl.maxX + 20 && n.x + n.w > cl.minX - 20);
    if (match) {
      match.nodes.push(n);
      match.minX = Math.min(match.minX, n.x);
      match.maxX = Math.max(match.maxX, n.x + n.w);
    } else {
      clusters.push({ nodes: [n], minX: n.x, maxX: n.x + n.w });
    }
  }
  const colMap = new Map();
  const colRanges = [];
  clusters.forEach((cl, idx) => {
    colRanges.push({ minX: cl.minX, maxX: cl.maxX });
    for (const n of cl.nodes) colMap.set(n.id, idx);
  });

  // Identify unobstructed horizontal bands between nodes
  const ySorted = [...nodes].sort((a, b) => a.y - b.y);
  const rowHighways = [];
  for (let i = 0; i < ySorted.length; i++) {
    const bottom = ySorted[i].y + ySorted[i].h;
    const nextBelow = ySorted.find((n) => n.y > bottom + 24);
    if (nextBelow) {
      const mid = Math.round((bottom + nextBelow.y) / 2);
      const blocked = nodes.some((n) => mid >= n.y - 10 && mid <= n.y + n.h + 10);
      if (!blocked && !rowHighways.includes(mid)) rowHighways.push(mid);
    }
  }
  const minY = Math.min(...nodes.map((n) => n.y), 60);
  const maxBottom = Math.max(...nodes.map((n) => n.y + n.h), 400);
  return {
    colMap,
    colRanges,
    rowHighways,
    topHighwayY: Math.max(16, Math.round(minY - 22)),
    bottomHighwayBaseY: Math.round(maxBottom + 32),
  };
}

/**
 * Deterministically computes clean coordinates, zones, viewBox, and Liang-Barsky obstacle-free
 * orthogonal edge routes for any environment or C4 child view.
 *
 * Pure function: returns a deep-cloned view without mutating the input.
 */
export function autoLayoutView(view, opts = {}) {
  const out = JSON.parse(JSON.stringify(view || {}));
  const nodes = out.nodes || [];
  const edges = out.edges || [];
  if (nodes.length === 0) return out;

  const force = Boolean(opts.force);
  const allNodesHaveCoords = nodes.every(
    (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.w) && Number.isFinite(n.h),
  );
  const allEdgesRouted = edges.every(
    (e) =>
      Array.isArray(e.pts) &&
      e.pts.length >= 2 &&
      (!e.label || (Number.isFinite(e.lx) && Number.isFinite(e.ly))),
  );
  const hasZones = Array.isArray(out.zones) && out.zones.length > 0;

  // Backwards-compatible fast path: already fully laid out and force !== true
  if (!force && allNodesHaveCoords && allEdgesRouted && hasZones && out.viewBox) {
    return out;
  }

  // Partial path: nodes already placed, only missing edges/zones/viewBox
  if (!force && allNodesHaveCoords) {
    const vbParts = String(out.viewBox || "0 0 1200 560").split(/\s+/).map(Number);
    const maxRight = Math.max(...nodes.map((n) => n.x + n.w), 600);
    const maxBottom = Math.max(...nodes.map((n) => n.y + n.h), 360);
    const bounds = {
      w: Math.max(vbParts[2] || 1200, Math.ceil((maxRight + 40) / 10) * 10),
      h: Math.max(vbParts[3] || 560, Math.ceil((maxBottom + 48) / 10) * 10),
    };
    const meta = buildMetaFromExistingNodes(nodes);
    if (!allEdgesRouted) {
      routeEdgesOrthogonally(nodes, edges, meta, bounds, true);
    }
    if (!hasZones) {
      const zMinX = Math.max(12, Math.min(...nodes.map((n) => n.x)) - 20);
      const zMinY = Math.max(12, Math.min(...nodes.map((n) => n.y)) - 40);
      const zMaxX = Math.max(...nodes.map((n) => n.x + n.w)) + 20;
      const zMaxY = Math.max(...nodes.map((n) => n.y + n.h)) + 22;
      out.zones = [
        {
          x: Math.round(zMinX),
          y: Math.round(zMinY),
          w: Math.round(zMaxX - zMinX),
          h: Math.round(zMaxY - zMinY),
          label: out.title ? String(out.title).toUpperCase().slice(0, 28) : "SYSTEM TOPOLOGY",
        },
      ];
    }
    out.viewBox = `0 0 ${bounds.w} ${bounds.h}`;
    return out;
  }

  // Full deterministic layered auto-layout
  const nodeW = Math.max(160, Number(opts.nodeWidth ?? DEFAULT_NODE_W));
  const nodeH = Math.max(76, Number(opts.nodeHeight ?? DEFAULT_NODE_H));
  const baseColGap = Math.max(MIN_COL_GAP, Number(opts.colGap ?? DEFAULT_COL_GAP));
  const rowGap = Math.max(MIN_ROW_GAP, Number(opts.rowGap ?? DEFAULT_ROW_GAP));
  const outerPadX = 36;
  const zonePadX = 20;
  const zonePadTop = 44;
  const zonePadBottom = 26;
  const topMargin = 78;

  // 1. Assign columns & minimize crossings via barycenter sweeps
  const { colMap, colZoneMap, numCols, usedExplicitZones } = assignColumns(nodes, edges, out.zones || []);
  const columns = orderColumnRows(nodes, edges, colMap, numCols);

  // 2. Compute adaptive horizontal gaps per adjacent column pair
  const colGaps = [];
  for (let c = 0; c < numCols - 1; c++) {
    let gap = baseColGap;
    let corridorEdgeCount = 0;
    for (const e of edges) {
      const cA = colMap.get(e.from);
      const cB = colMap.get(e.to);
      if (cA === undefined || cB === undefined) continue;
      if ((cA === c && cB === c + 1) || (cA === c + 1 && cB === c)) {
        corridorEdgeCount++;
        if (e.label) {
          const pw = estimatePillW(e.label);
          gap = Math.max(gap, Math.min(224, Math.ceil(pw) + 28));
        }
      } else if (Math.min(cA, cB) <= c && Math.max(cA, cB) > c) {
        corridorEdgeCount++;
      }
    }
    if (corridorEdgeCount > 2) {
      gap = Math.max(gap, 68 + corridorEdgeCount * 16);
    }
    // Add visual separation between distinct zones so zone boxes never touch
    const zLeft = usedExplicitZones && colZoneMap ? colZoneMap.get(c) : (c === 0 ? "left" : c === numCols - 1 ? "right" : "mid");
    const zRight = usedExplicitZones && colZoneMap ? colZoneMap.get(c + 1) : (c + 1 === 0 ? "left" : c + 1 === numCols - 1 ? "right" : "mid");
    if (zLeft !== zRight) {
      gap = Math.max(gap, baseColGap + 24);
    }
    colGaps.push(Math.round(gap));
  }

  // 3. Place every node on the uniform row-pitch grid
  const colRanges = [];
  let cursorX = outerPadX;
  let maxRows = 1;
  for (let c = 0; c < numCols; c++) {
    const colNodes = columns[c];
    if (colNodes.length > maxRows) maxRows = colNodes.length;
    const colW = nodeW;
    colRanges.push({ minX: cursorX, maxX: cursorX + colW });

    colNodes.forEach((n, r) => {
      n.x = Math.round(cursorX);
      n.y = Math.round(topMargin + r * (nodeH + rowGap));
      n.w = Math.round(colW);
      n.h = Math.round(nodeH);
    });

    cursorX += colW + (colGaps[c] || 0);
  }

  // 4. Compute unobstructed horizontal highways (inter-row + top + bottom)
  const rowHighways = [];
  for (let r = 0; r < maxRows - 1; r++) {
    rowHighways.push(Math.round(topMargin + r * (nodeH + rowGap) + nodeH + rowGap / 2));
  }
  const topHighwayY = Math.round(topMargin - 20);
  const maxNodeBottom = topMargin + (maxRows - 1) * (nodeH + rowGap) + nodeH;
  const bottomHighwayBaseY = Math.round(maxNodeBottom + 36);

  // 5. Compute tight enclosing zones
  out.zones = buildAutoZones(
    columns,
    colZoneMap,
    usedExplicitZones,
    out,
    zonePadX,
    zonePadTop,
    zonePadBottom,
  );

  // 6. Compute initial viewBox bounds
  const maxZoneRight = Math.max(
    ...out.zones.map((z) => z.x + z.w),
    ...nodes.map((n) => n.x + n.w + zonePadX),
  );
  const maxZoneBottom = Math.max(
    ...out.zones.map((z) => z.y + z.h),
    maxNodeBottom + zonePadBottom,
  );
  const bounds = {
    w: Math.ceil((maxZoneRight + 24) / 10) * 10,
    h: Math.ceil((maxZoneBottom + 24) / 10) * 10,
  };

  // 7. Route ALL edges orthogonally with Liang-Barsky obstacle avoidance & collision-free labels
  routeEdgesOrthogonally(
    nodes,
    edges,
    { colMap, colRanges, rowHighways, topHighwayY, bottomHighwayBaseY },
    bounds,
    false,
  );

  // Ensure zones stay visually tall enough if bottom bypass tracks expanded the view
  const finalZoneH = Math.max(
    ...out.zones.map((z) => z.h),
    bounds.h - (out.zones[0]?.y ?? 20) - 20,
  );
  for (const z of out.zones) {
    z.h = Math.round(finalZoneH);
  }

  out.viewBox = `0 0 ${bounds.w} ${bounds.h}`;
  return out;
}

/**
 * Runs deterministic auto-layout across an entire infra-spec JSON (all environments & L3/L4 child views),
 * or targets a specific environment (`opts.env`) or view (`opts.view`).
 *
 * Pure function: returns a deep-cloned spec without mutating the input.
 */
export function autoLayoutSpec(spec, opts = {}) {
  const out = JSON.parse(JSON.stringify(spec || {}));
  const targetEnv = opts.env || null;
  const targetView = opts.view || null;
  const viewOpts = {
    force: Boolean(opts.force),
    nodeWidth: opts.nodeWidth,
    nodeHeight: opts.nodeHeight,
    colGap: opts.colGap,
    rowGap: opts.rowGap,
  };

  if (targetView) {
    if (out.environments?.[targetView]) {
      out.environments[targetView] = autoLayoutView(out.environments[targetView], viewOpts);
    } else if (out.views?.[targetView]) {
      out.views[targetView] = autoLayoutView(out.views[targetView], viewOpts);
    } else {
      const available = [
        ...Object.keys(out.environments || {}),
        ...Object.keys(out.views || {}),
      ];
      throw new Error(`Unknown view "${targetView}". Available: ${available.join(", ")}`);
    }
    return out;
  }

  if (targetEnv) {
    if (!out.environments?.[targetEnv]) {
      throw new Error(`Unknown environment "${targetEnv}". Available: ${Object.keys(out.environments || {}).join(", ")}`);
    }
    out.environments[targetEnv] = autoLayoutView(out.environments[targetEnv], viewOpts);
    return out;
  }

  // Layout all environments and all C4 child views
  if (out.environments && typeof out.environments === "object") {
    for (const [k, envObj] of Object.entries(out.environments)) {
      out.environments[k] = autoLayoutView(envObj, viewOpts);
    }
  }
  if (out.views && typeof out.views === "object") {
    for (const [vk, viewObj] of Object.entries(out.views)) {
      out.views[vk] = autoLayoutView(viewObj, viewOpts);
    }
  }

  return out;
}
