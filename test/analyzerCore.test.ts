import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { analyzeTypeScriptFile } from "../src/analyzerCore";

let tempDir = "";

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsperf-type-lens-"));
  fs.writeFileSync(
    path.join(tempDir, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          target: "ES2022",
          module: "CommonJS",
          skipLibCheck: true
        },
        include: ["fixture.ts"]
      },
      null,
      2
    )
  );
});

afterEach(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

it("finds named TypeScript declarations and returns timing metrics", () => {
  const fileName = writeFixture(`
    export type User = { id: string; name: string };
    export interface ApiResult<T> { data: T; requestId: string }
  `);

  const metrics = analyzeTypeScriptFile({ fileName });

  expect(metrics.map((metric) => metric.name)).toEqual(["User", "ApiResult"]);
  expect(metrics[0].totalMs).toBeGreaterThanOrEqual(0);
  expect(metrics[0].complexity).toBeGreaterThan(0);
});

it("scores nested mapped and conditional types higher than simple aliases", () => {
  const fileName = writeFixture(`
    type Simple = string;

    type DeepReadonly<T> = {
      readonly [K in keyof T]: T[K] extends string
        ? T[K]
        : T[K] extends Array<infer Item>
          ? ReadonlyArray<DeepReadonly<Item>>
          : DeepReadonly<T[K]>;
    };

    type Heavy = DeepReadonly<{
      users: Array<{ id: string; roles: Array<"admin" | "editor" | "viewer"> }>;
      settings: Record<\`feature_\${number}\`, { enabled: boolean; tags: string[] }>;
    }>;
  `);

  const metrics = analyzeTypeScriptFile({ fileName });
  const simple = requiredMetric(metrics, "Simple");
  const heavy = requiredMetric(metrics, "Heavy");

  expect(heavy.complexity).toBeGreaterThan(simple.complexity);
  expect(["medium", "high", "very-high"]).toContain(heavy.severity);
});

it("respects maxDeclarations", () => {
  const fileName = writeFixture(`
    type A = string;
    type B = number;
    type C = boolean;
  `);

  const metrics = analyzeTypeScriptFile({ fileName, maxDeclarations: 2 });

  expect(metrics.map((metric) => metric.name)).toEqual(["A", "B"]);
});

function writeFixture(contents: string): string {
  const fileName = path.join(tempDir, "fixture.ts");
  fs.writeFileSync(fileName, contents);
  return fileName;
}

function requiredMetric(metrics: Array<{ name: string; complexity: number; severity: string }>, name: string) {
  const metric = metrics.find((candidate) => candidate.name === name);
  if (!metric) {
    throw new Error(`Missing metric ${name}`);
  }
  return metric;
}
