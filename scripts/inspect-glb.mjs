import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const buf = readFileSync(file);
  const s = buf.toString("latin1");
  const names = [...s.matchAll(/"name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
  const animish = names.filter((n) => /idle|walk|run|attack|slash|combat|death|jump|shoot|spell|cast|hit/i.test(n));
  console.log("\n" + file);
  console.log("  bytes", buf.length, "names", names.length);
  console.log("  anim-like:", animish.slice(0, 30).join(", ") || "(none)");
}
