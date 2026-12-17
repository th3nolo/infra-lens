// Block external network APIs and children even on Node versions without --allow-net.
const forbidden = () => { throw Error("This benchmark is offline"); };
for (const [mod, keys] of [
  ["net", ["connect","createConnection","createServer"]], ["tls", ["connect"]],
  ["http", ["request","get"]], ["https", ["request","get"]], ["http2",["connect"]],
  ["dns", ["lookup","resolve"]], ["dgram", ["createSocket"]],
  ["child_process",["exec","execFileSync","spawnSync","spawn"]]
]) for (const k of keys) require("node:"+mod)[k]=forbidden;
require("node:net").Socket.prototype.connect=forbidden;
globalThis.fetch=forbidden;
require("node:module").syncBuiltinESMExports();
