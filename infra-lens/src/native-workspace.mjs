import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

export const LICENSE_MARKER = /^(?:COPYING|LICEN[CS]E)(?:\.txt|\.md)?$/i;

// Inspect only bounded text from regular files. These are format markers,
// never instructions to execute CMake or accept a new path.
function readMarker(root, path, limit) {
  let fd;
  try {
    fd = openSync(join(root, path), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return "";
    const buffer = Buffer.alloc(limit);
    let size = 0;
    while (size < limit) {
      const read = readSync(fd, buffer, size, limit - size);
      if (!read) break;
      size += read;
    }
    return buffer.toString("utf8", 0, size);
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function cmakeMarkers(root, path) {
  // Keep single-line quoted arguments, but never match markers embedded in
  // comments, bracket arguments, or multiline literals.
  return readMarker(root, path, 128 * 1024).replace(
    /#?\[(=*)\[[\s\S]*?(?:\]\1\]|$)|#[^\r\n]*|"(?:[^"\\]|\\[\s\S])*(?:"|$)|\\[\s\S]/g,
    token => token.startsWith('"') && token.endsWith('"') && !/[\r\n]/.test(token)
      ? token : token.replace(/[^\r\n]/g, " "),
  );
}

function literalProjects(build, variable) {
  const assignment = new RegExp(`^set[ \\t]*\\([ \\t]*${variable}(?:[ \\t]|$|\\))`, "i");
  const assignments = build.split(/\r?\n/).map(line => line.trim())
    .filter(line => assignment.test(line));
  if (assignments.length !== 1) return null;
  const value = assignments[0].replace(/^set\([ \t]*\w+[ \t]+/i, "");
  if (!/^"[a-z][a-z0-9-]*(?:[; ][a-z][a-z0-9-]*)*"(?: +"[a-z][a-z0-9-]*")*\)$/.test(value)) return null;
  return value.match(/[a-z][a-z0-9-]*/g);
}

function llvmRuntimes(root, entries, build) {
  if (!entries.some(e => e.isDirectory() && e.name === "runtimes")) return [];
  const core = literalProjects(build, "LLVM_SUPPORTED_RUNTIMES");
  if (!core) return [];
  const runtimes = cmakeMarkers(root, "runtimes/CMakeLists.txt");
  // Membership in two agreeing lists and the literal adjacent-directory
  // convention establish source attribution, not a configured or built target.
  if (!/^[ \t]*project\(Runtimes C CXX ASM\)[ \t]*$/m.test(runtimes) ||
      !/^[ \t]*set\(LLVM_EXTERNAL_\$\{canon_name\}_SOURCE_DIR "\$\{CMAKE_CURRENT_SOURCE_DIR\}\/\.\.\/\$\{proj\}"\)[ \t]*$/m.test(runtimes)) return [];
  const declared = literalProjects(runtimes, "LLVM_SUPPORTED_RUNTIMES");
  return declared ? core.filter(name => declared.includes(name)) : [];
}

function llvmGrant(root, path) {
  return /^The LLVM Project is under the Apache License v2\.0 with LLVM Exceptions:\s*$/m
    .test(readMarker(root, path, 1024));
}

// Support the explicit LLVM sibling-project convention without using the
// repository's URL, directory name, or a hardcoded component list. Other
// CMake workspaces retain existing attribution. A shared license alone does
// not make a copy first-party, and membership says nothing about build state.
export function detectNativeWorkspace(root, entries) {
  const license = entries.find(e => e.isFile() && LICENSE_MARKER.test(e.name));
  if (!license || !entries.some(e => e.isDirectory() && e.name === "llvm") ||
      !llvmGrant(root, license.name)) return null;
  const build = cmakeMarkers(root, "llvm/CMakeLists.txt");
  if (!/^[ \t]*project\([ \t]*LLVM\b/m.test(build) ||
      !/^[ \t]*set\(LLVM_KNOWN_PROJECTS "\$\{LLVM_ALL_PROJECTS\};\$\{LLVM_EXTRA_PROJECTS\}"\)[ \t]*$/m.test(build) ||
      !/^[ \t]*set\(LLVM_EXTERNAL_\$\{upper_proj\}_SOURCE_DIR "\$\{CMAKE_CURRENT_SOURCE_DIR\}\/\.\.\/\$\{proj\}" CACHE PATH\b/m.test(build)) return null;

  const declared = literalProjects(build, "LLVM_ALL_PROJECTS");
  const extra = literalProjects(build, "LLVM_EXTRA_PROJECTS");
  if (!declared || !extra) return null;
  const siblings = new Set(["llvm", ...declared, ...extra, ...llvmRuntimes(root, entries, build)]);
  return (path, childLicense) => siblings.has(path) && llvmGrant(root, join(path, childLicense));
}
