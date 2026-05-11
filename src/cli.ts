import path from "node:path";
import { analyzeTypeScriptFile } from "./analyzerCore";

const fileName = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve("sample/complex.ts");
const metrics = analyzeTypeScriptFile({ fileName });

console.log(`TSPerf Type Lens analysis for ${fileName}`);
console.log("name\tkind\tline\ttotal_ms\tcomplexity\tseverity");

for (const metric of metrics.sort((a, b) => b.complexity - a.complexity)) {
  console.log(
    [
      metric.name,
      metric.kind,
      metric.line + 1,
      metric.totalMs.toFixed(2),
      metric.complexity,
      metric.severity
    ].join("\t")
  );
}
