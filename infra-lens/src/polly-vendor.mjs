import { readMarker } from "./native-workspace.mjs";

// Only in an already recognized LLVM workspace and the actual walked
// directory. The build wiring, upstream notice and local marker corroborate
// this boundary even though the external project has no CMakeLists of its own.
export function pollyVendorMarkers(root, path, license) {
  if (path !== "polly/lib/External/isl") return null;
  const parent = "polly/lib/External/";
  const notice = readMarker(root, parent + "README.txt", 4096);
  if (!/^The libraries in this directory are mirrored from external projects\.\r?$/m.test(notice) ||
      !/^# isl\r?\nLicense: MIT-STYLE\r?\nDetails: isl\/LICENSE\r?$/m.test(notice) ||
      license !== "LICENSE" ||
      !/^MIT License \(MIT\)\r?$/m.test(readMarker(root, path + "/LICENSE", 1024))) return null;
  const build = readMarker(root, parent + "CMakeLists.txt", 8192);
  const mapping = /^[ \t]*if \(POLLY_BUNDLED_ISL\)\r?\n[ \t]*set\(ISL_SOURCE_DIR "\$\{CMAKE_CURRENT_SOURCE_DIR\}\/isl"\)[ \t]*\r?$/m.exec(build);
  if (!mapping) return null;
  const prefix = build.slice(0, mapping.index);
  // A declaration hidden inside a CMake bracket or multiline string is not
  // usable evidence. This narrow prefix need only handle simple lines.
  if (/\[=*\[/.test(prefix) || prefix.split(/\r?\n/).some(line =>
    !/^(?:[^"\\#]|\\.|"(?:[^"\\]|\\.)*")*(?:#.*)?$/.test(line))) return null;
  return [parent + "README.txt", parent + "CMakeLists.txt", path + "/LICENSE"];
}
