# TSPerf Type Lens

TSPerf Type Lens is a VS Code extension for the TSPerf challenge. It adds inline CodeLens metrics above TypeScript declarations so you can see which types are expensive to resolve or structurally complex without leaving the editor.

## Features

- Inline CodeLens above type aliases, interfaces, classes, enums, typed variables, and functions.
- Resolution timing based on TypeScript checker calls for each declaration.
- Complexity scoring based on type graph size, properties, signatures, unions, intersections, type arguments, and depth.
- Heat decorations for high and very high pressure declarations.
- A details panel with type preview and metric breakdown.
- `TSPerf: Analyze Active TypeScript File` command for a file-level report.

## Why It Is Useful

TypeScript projects often slow down because a few declarations create very large inferred or expanded types. TSPerf Type Lens makes those declarations visible. It is designed as a practical lens, not a replacement for `tsc --extendedDiagnostics`: use it to find candidate types, then confirm with project-level diagnostics.

## Commands

- `TSPerf: Analyze Active TypeScript File`
- `TSPerf: Refresh Type Metrics`
- `TSPerf: Show Type Details`

## Settings

```json
{
  "tsperfTypeLens.enabled": true,
  "tsperfTypeLens.maxDeclarations": 80,
  "tsperfTypeLens.highComplexityThreshold": 140,
  "tsperfTypeLens.veryHighComplexityThreshold": 320
}
```

## Development

```bash
npm install
npm test
npm run compile
npm run package
```

The packaged VSIX is written to `tsperf-type-lens-0.1.0.vsix`.

## Notes

Per-declaration timings are measured inside the extension host using the TypeScript compiler API. TypeScript's checker caches aggressively, so timings are best read as "interactive editor pressure" rather than exact cold-build cost. The complexity score is deterministic and is usually the better first filter for pathological types.
