// This pure index is also embedded in the offline Studio. Directory entries
// exist only in the navigator. The original nodes, edges and citations stay
// authoritative for the inspector, history, exports and blast radius.
export function createBuildOverview(env, projectName, locale = "en") {
  const es = locale === "es";
  if (!env.nodes?.some(n => Array.isArray(n.buildFiles) || n.go) ||
      (env.nodes.length <= 16 && env.edges.length <= 40 &&
       env.edges.filter(e => e.from === e.to).length <= 8)) return null;

  const directories = new Map();
  const byKey = new Map();
  const byNode = new Map();
  function folder(path, parent) {
    const entry = { path, parent, children: [], count: 0, sources: 0, links: [] };
    directories.set(path, entry);
    if (parent) parent.children.push(entry);
    return entry;
  }

  const root = folder(".", null);
  const describe = e => e.path || e.node.label;
  for (const node of env.nodes) {
    let entry = root;
    if (node.location && node.location !== ".") {
      let path = "";
      for (const part of node.location.split("/")) {
        path = path ? path + "/" + part : part;
        entry = directories.get(path) || folder(path, entry);
      }
    }
    // CI, proxies and data nodes have no source path. Keep them individually
    // reachable, even when a root module is present.
    if (!node.location || entry.node) {
      const parent = node.location ? entry : root;
      entry = { parent, path: null, children: [], count: 0, sources: 0, links: [] };
      parent.children.push(entry);
    }
    entry.node = node;
    byNode.set(node.id, entry);
    for (let p = entry; p; p = p.parent) {
      p.count++;
      p.sources += node.go ? (node.files || []).filter(f => f.endsWith(".go")).length : node.sourceCount || 0;
    }
  }
  for (const entry of new Set([...directories.values(), ...byNode.values()])) {
    entry.key = entry.node?.id || "@folder:" + entry.path;
    entry.name = entry.path === "." ? projectName || env.name || "." : entry.path?.split("/").pop() || entry.node.label;
    entry.children.sort((a, b) => b.count - a.count || b.sources - a.sources ||
      (a.path || a.node.id).localeCompare(b.path || b.node.id));
    byKey.set(entry.key, entry);
  }
  const links = [];
  for (const edge of env.edges) {
    const from = byNode.get(edge.from);
    const to = byNode.get(edge.to);
    if (!from || !to) continue;
    const link = { edge, from, to };
    from.links.push(link);
    if (to !== from) to.links.push(link);
    links.push(link);
  }

  function paginate(items, index, size) {
    const pages = Math.max(1, Math.ceil(items.length / size));
    const page = Math.max(0, Math.min(index || 0, pages - 1));
    return { page, pages, total: items.length, items: items.slice(page * size, (page + 1) * size) };
  }

  function page(options = {}) {
    const focus = byKey.get(options.focus) || root;
    const query = (options.query || "").trim().toLowerCase();
    const trail = [];
    for (let p = focus; p; p = p.parent) trail.unshift(p);
    const sections = { outgoing: [], local: [], incoming: [], declarations: focus.node?.declarations || [] };
    // Impact is computed on real endpoints. Never substitute their parent
    // directories when highlighting a specific node and its neighbors.
    const connected = options.connected || !focus.children.length;
    const neighbors = new Map();
    const grouped = new Map();
    const contains = item => item === focus || item.path?.startsWith(focus.path + "/") || focus === root;
    // A directory without its own module summarizes the subtree. A real
    // module shows its own references, including every local object file.
    for (const link of focus.node ? focus.links : links) {
      const { from, to } = link;
      const src = focus.node ? from === focus : contains(from);
      const dst = focus.node ? to === focus : contains(to);
      if (!src && !dst) continue;
      if (src && dst) {
        sections.local.push(link);
        continue;
      }
      const direction = src ? "outgoing" : "incoming";
      sections[direction].push(link);
      const other = src ? to : from;
      neighbors.set(other.key, other);
      let target = other;
      if (!query && !connected && contains(other)) {
        while (target.parent && target.parent !== focus) target = target.parent;
      }
      if (!grouped.has(target.key)) grouped.set(target.key, { outgoing: [], incoming: [] });
      const counts = grouped.get(target.key);
      counts[direction].push(link.edge);
    }
    const choices = query
      ? [...byKey.values()].filter(e => e !== focus && describe(e).toLowerCase().includes(query))
        .sort((a, b) => describe(a).length - describe(b).length || describe(a).localeCompare(describe(b)))
      : connected ? [...neighbors.values()] : focus.children;
    const children = paginate(choices, options.page, 8);
    const section = sections[options.section]?.length ? options.section
      : Object.keys(sections).find(k => sections[k].length) || "local";
    const references = paginate(sections[section], options.referencePage, 8);
    const diagram = project(focus, children.items, grouped, query);
    return { focus, trail, children, sections, section, references, query, connected, diagram };
  }

  // Draw only relationships backed by edges in this slice. Folder membership
  // alone is not a dependency. Loops remain available in the reference list.
  function project(focus, entries, grouped, query) {
    const rows = Math.max(2, Math.ceil(entries.length / 2));
    const height = rows * 104 + 20;
    const nodes = [];
    const edges = [];
    const short = (s, n) => s.length > n ? "…" + s.slice(1 - n) : s;
    const card = (item, x, y) => {
      const label = query && item !== focus && item.path && item.path !== "." ? item.path : item.name;
      const expandable = item.children.length > 0;
      const plural = (n, label) => n + " " + label + (n === 1 ? "" : "s");
      const sub = !expandable && (item.node?.go || item.node?.sourceCount == null) ? item.node?.sub :
        plural(item.sources, es ? "fuente" : "source") + " · " + plural(item.count, es ? "nodo" : "node");
      const badge = expandable ? (es ? "Explorar " : "Explore ") + item.children.length + " ›"
        : plural(item.links.length, es ? "referencia" : "reference");
      const node = {
        id: item.key, x, y, w: 220, h: 88, label: short(label, 22), sub: short(sub || "", 31),
        status: item.node?.status || "ok", badge, childViewId: item.node?.childViewId,
        fullPath: item.path === "." ? item.name : item.path || item.name,
      };
      nodes.push(node);
      return node;
    };
    const center = card(focus, 340, height / 2 - 44);
    entries.forEach((entry, i) => {
      const left = i % 2 === 0;
      const sign = left ? -1 : 1;
      const row = Math.floor(i / 2);
      const other = card(entry, left ? 16 : 664, 18 + row * 104);
      const counts = grouped.get(entry.key);
      if (!counts) return;
      for (const direction of ["outgoing", "incoming"]) {
        const count = counts[direction].length;
        if (!count) continue;
        const incoming = direction === "incoming";
        const offset = counts.incoming.length && counts.outgoing.length ? (incoming ? -14 : 14) : 0;
        const x = left ? center.x : center.x + center.w;
        const end = left ? other.x + other.w : other.x;
        const mid = x + sign * (12 + row * 6);
        const y = center.y + 16 + row * 17 + offset;
        const dy = other.y + 44 + offset;
        const pts = [[x, y], [mid, y], [mid, dy], [end, dy]];
        edges.push({
          from: incoming ? other.id : center.id, to: incoming ? center.id : other.id,
          flows: [...new Set(counts[direction].flatMap(e => e.flows || []))],
          label: "×" + count, pts: incoming ? pts.reverse() : pts,
          lx: end - sign * 36, ly: dy, count,
        });
      }
    });
    return { nodes, edges, viewBox: "0 0 900 " + height };
  }

  return { root, byKey, byNode, page };
}
