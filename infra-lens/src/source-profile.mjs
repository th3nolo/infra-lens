import { posix } from "node:path";
import { isScriptSource, sourceLanguage } from "./scan-inputs.mjs";

// Keep source counts separate from configuration and build files, which
// also contribute to coverage. Examples and tests never activate rules.
export function sourceProfile({ analyzed, scriptExclusions = [] }, sources, hasManifest, usesCgo) {
  const all = {}, product = {}, scripts = {};
  const assets = new Set(scriptExclusions.map(x => x.path));
  function count(stats, language) {
    stats[language] = (stats[language] || 0) + 1;
  }
  for (const path of analyzed) {
    const language = sourceLanguage(path);
    if (!language) continue;
    count(all, language);
    if (isScriptSource(path) && !assets.has(path)) count(scripts, language);
  }
  for (const path of sources) count(product, sourceLanguage(path));
  const total = (stats) => Object.values(stats).reduce((sum, n) => sum + n, 0);
  // A scripts-only application can name its stack without turning its
  // imports into evidence of a deployed service.
  const useScripts = !sources.length && total(scripts) > 0 && (hasManifest || total(scripts) === total(all));
  const stats = useScripts ? scripts : product;
  const ranked = Object.entries(stats).sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
  const threshold = total(stats) * 0.01;
  const excluded = Object.fromEntries(Object.entries(all).map(([lang, count]) =>
    [lang, count - (stats[lang] || 0)]).filter(([, count]) => count > 0));
  // An explicit cgo import plus local C inputs is evidence even when
  // removing a large upstream library drops C below the usual 1% cutoff.
  const stack = ranked.filter(([lang, n]) => n >= threshold || (lang === "C" && usesCgo)).map(([language]) => language).join(" + ") || "Unknown";
  const dominant = !useScripts && ranked[0]?.[1] > (ranked[1]?.[1] || 0) ? ranked[0][0] : null;
  const summary = Object.keys(all).sort((a, b) => all[b] - all[a] || a.localeCompare(b))
    .map(language => `${language}: ${all[language]} analyzed (${product[language] || 0} product)` + (excluded[language] ? `, ${excluded[language]} excluded` : "")).join(" · ");
  return {
    fields: { languageStats: stats, languageStatsAll: all, languageStatsExcluded: excluded, languageStatsScope: useScripts ? "scripts" : "product", stack },
    summary, dominant, sample: dominant && representativeFile(sources, dominant),
    scriptCount: useScripts ? total(scripts) : 0,
  };
}

// Use an example from the largest directory for this language. The
// representative file illustrates the count and never decides the kind.
function representativeFile(sources, language) {
  const groups = new Map();
  let largest;
  for (const path of sources) {
    if (sourceLanguage(path) !== language) continue;
    const dir = posix.dirname(path);
    const group = groups.get(dir) || { count: 0, path };
    if (path < group.path) group.path = path;
    groups.set(dir, group);
    group.count++;
    if (!largest || group.count > largest.count ||
        (group.count === largest.count && group.path < largest.path)) largest = group;
  }
  return largest?.path;
}

export function kernelProfile(builds, sources, versionedMakefile) {
  const roots = builds.filter(b => b.dir === ".").map(b => b.path);
  const config = ["Kbuild", "Kconfig"].filter(name => roots.includes(name));
  const dirs = ["arch/", "kernel/", "include/linux/"];
  const layout = dirs.every(dir => sources.some(path => path.startsWith(dir)));
  if (layout || (versionedMakefile && config.length)) {
    const evidence = [...config, versionedMakefile && "Makefile (VERSION, PATCHLEVEL, SUBLEVEL)", layout && dirs.join(", ")];
    return { kind: "os-kernel", signal: evidence.filter(Boolean).join(" + ") };
  }
  // Kconfig alone also occurs in individual subsystems and firmware.
  if (config.includes("Kconfig") && (roots.includes("Makefile") || config.includes("Kbuild"))) {
    return { kind: "unknown", signal: "Kconfig build tree without a complete kernel layout" };
  }
  return null;
}
