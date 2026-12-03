import { readFileSync } from "node:fs";
const s = readFileSync(process.argv[2]).toString("latin1");
const names = [...s.matchAll(/"name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
const interesting = names.filter((n) => /Walk|Run|Idle|Spell|Attack|Shoot|Cast|Melee|Ranged/i.test(n));
console.log(interesting.join("\n"));
