import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import ts from "typescript";

export type TypePerfSeverity = "low" | "medium" | "high" | "very-high";

export interface TypePerfThresholds {
  high: number;
  veryHigh: number;
}

export interface AnalyzeOptions {
  fileName: string;
  fileText?: string;
  tsconfigPath?: string;
  maxDeclarations?: number;
  thresholds?: Partial<TypePerfThresholds>;
}

export interface ComplexityDetails {
  score: number;
  nodes: number;
  properties: number;
  unionParts: number;
  intersectionParts: number;
  signatures: number;
  typeArguments: number;
  maxDepth: number;
  truncated: boolean;
}

export interface TypePerfMetric {
  fileName: string;
  name: string;
  kind: string;
  line: number;
  character: number;
  endLine: number;
  endCharacter: number;
  resolveMs: number;
  renderMs: number;
  totalMs: number;
  complexity: number;
  severity: TypePerfSeverity;
  typePreview: string;
  details: ComplexityDetails;
}

const defaultThresholds: TypePerfThresholds = {
  high: 140,
  veryHigh: 320
};

const typeFormatFlags =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope |
  ts.TypeFormatFlags.WriteTypeArgumentsOfSignature;

export function analyzeTypeScriptFile(options: AnalyzeOptions): TypePerfMetric[] {
  const fileName = path.resolve(options.fileName);
  const thresholds = { ...defaultThresholds, ...options.thresholds };
  const maxDeclarations = options.maxDeclarations ?? 80;
  const fileText = options.fileText ?? fs.readFileSync(fileName, "utf8");
  const config = loadCompilerConfig(fileName, options.tsconfigPath);
  const rootNames = config.fileNames.includes(fileName)
    ? config.fileNames
    : [...config.fileNames, fileName];

  const host = createOverlayCompilerHost(config.options, fileName, fileText);
  const program = ts.createProgram({
    rootNames,
    options: config.options,
    host
  });
  const source = program.getSourceFile(fileName);

  if (!source) {
    return [];
  }

  const checker = program.getTypeChecker();
  const declarations = collectAnalyzableDeclarations(source).slice(0, maxDeclarations);

  return declarations.map((entry) => {
    const target = entry.nameNode ?? entry.node;
    const start = source.getLineAndCharacterOfPosition(entry.node.getStart(source));
    const end = source.getLineAndCharacterOfPosition(entry.node.getEnd());

    const resolveStart = performance.now();
    const type = checker.getTypeAtLocation(target);
    const resolveMs = performance.now() - resolveStart;

    const renderStart = performance.now();
    const typePreview = checker.typeToString(type, target, typeFormatFlags);
    const renderMs = performance.now() - renderStart;

    const details = estimateTypeComplexity(checker, type, target);
    const totalMs = resolveMs + renderMs;

    return {
      fileName,
      name: entry.name,
      kind: entry.kind,
      line: start.line,
      character: start.character,
      endLine: end.line,
      endCharacter: end.character,
      resolveMs,
      renderMs,
      totalMs,
      complexity: details.score,
      severity: severityFor(details.score, totalMs, thresholds),
      typePreview: truncate(typePreview, 1200),
      details
    };
  });
}

export function formatLensTitle(metric: TypePerfMetric): string {
  const severity = metric.severity === "very-high" ? "very high" : metric.severity;
  return `$(pulse) ${metric.totalMs.toFixed(1)} ms · complexity ${metric.complexity} · ${severity}`;
}

function loadCompilerConfig(fileName: string, tsconfigPath?: string): {
  options: ts.CompilerOptions;
  fileNames: string[];
} {
  const configPath =
    tsconfigPath ?? ts.findConfigFile(path.dirname(fileName), ts.sys.fileExists, "tsconfig.json");

  if (!configPath) {
    return {
      options: {
        allowJs: false,
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        noEmit: true,
        skipLibCheck: true,
        strict: false,
        target: ts.ScriptTarget.ES2022
      },
      fileNames: [fileName]
    };
  }

  const raw = ts.readConfigFile(configPath, ts.sys.readFile);
  if (raw.error) {
    return {
      options: {
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2022
      },
      fileNames: [fileName]
    };
  }

  const parsed = ts.parseJsonConfigFileContent(
    raw.config,
    ts.sys,
    path.dirname(configPath),
    { noEmit: true, skipLibCheck: true },
    configPath
  );

  return {
    options: { ...parsed.options, noEmit: true, skipLibCheck: true },
    fileNames: parsed.fileNames.map((name) => path.resolve(name))
  };
}

function createOverlayCompilerHost(
  options: ts.CompilerOptions,
  fileName: string,
  fileText: string
): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const target = path.resolve(fileName);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);

  host.readFile = (requestedFile) => {
    if (path.resolve(requestedFile) === target) {
      return fileText;
    }
    return readFile(requestedFile);
  };

  host.getSourceFile = (requestedFile, languageVersion, onError, shouldCreateNewSourceFile) => {
    if (path.resolve(requestedFile) === target) {
      return ts.createSourceFile(requestedFile, fileText, languageVersion, true);
    }
    return getSourceFile(requestedFile, languageVersion, onError, shouldCreateNewSourceFile);
  };

  return host;
}

interface DeclarationEntry {
  node: ts.Node;
  nameNode?: ts.Node;
  name: string;
  kind: string;
}

function collectAnalyzableDeclarations(source: ts.SourceFile): DeclarationEntry[] {
  const entries: DeclarationEntry[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) {
      if (node.name) {
        entries.push({
          node,
          nameNode: node.name,
          name: node.name.text,
          kind: ts.SyntaxKind[node.kind]
        });
      }
    } else if (ts.isEnumDeclaration(node)) {
      entries.push({
        node,
        nameNode: node.name,
        name: node.name.text,
        kind: "EnumDeclaration"
      });
    } else if (ts.isFunctionDeclaration(node) && node.name && (node.type || node.typeParameters?.length)) {
      entries.push({
        node,
        nameNode: node.name,
        name: node.name.text,
        kind: "FunctionDeclaration"
      });
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.type) {
      entries.push({
        node,
        nameNode: node.name,
        name: node.name.text,
        kind: "VariableDeclaration"
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return entries.sort((a, b) => a.node.getStart(source) - b.node.getStart(source));
}

function estimateTypeComplexity(
  checker: ts.TypeChecker,
  rootType: ts.Type,
  location: ts.Node
): ComplexityDetails {
  const seen = new Set<string>();
  const details: ComplexityDetails = {
    score: 0,
    nodes: 0,
    properties: 0,
    unionParts: 0,
    intersectionParts: 0,
    signatures: 0,
    typeArguments: 0,
    maxDepth: 0,
    truncated: false
  };

  const visit = (type: ts.Type, depth: number) => {
    if (depth > 7) {
      details.truncated = true;
      return;
    }

    const key = typeIdentity(type);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);

    details.nodes += 1;
    details.maxDepth = Math.max(details.maxDepth, depth);

    if (type.isUnion()) {
      details.unionParts += type.types.length;
      for (const part of type.types.slice(0, 30)) {
        visit(part, depth + 1);
      }
    }

    if (type.isIntersection()) {
      details.intersectionParts += type.types.length;
      for (const part of type.types.slice(0, 30)) {
        visit(part, depth + 1);
      }
    }

    const typeReference = type as ts.TypeReference;
    const typeArguments = checker.getTypeArguments(typeReference);
    if (typeArguments.length > 0) {
      details.typeArguments += typeArguments.length;
      for (const arg of typeArguments.slice(0, 20)) {
        visit(arg, depth + 1);
      }
    }

    const objectType = type as ts.InterfaceType;
    const baseTypes = typeof objectType.getBaseTypes === "function" ? objectType.getBaseTypes() ?? [] : [];
    for (const base of baseTypes.slice(0, 10)) {
      visit(base, depth + 1);
    }

    if (!isPrimitiveLike(type) && !type.isUnion()) {
      const properties = checker.getPropertiesOfType(type);
      details.properties += properties.length;
      for (const prop of properties.slice(0, 35)) {
        const decl = prop.valueDeclaration ?? prop.declarations?.[0];
        if (decl && isProjectDeclaration(decl)) {
          visit(checker.getTypeOfSymbolAtLocation(prop, decl), depth + 1);
        }
      }
    }

    const callSignatures = checker.getSignaturesOfType(type, ts.SignatureKind.Call);
    const constructSignatures = checker.getSignaturesOfType(type, ts.SignatureKind.Construct);
    const signatures = [...callSignatures, ...constructSignatures];
    details.signatures += signatures.length;
    for (const signature of signatures.slice(0, 15)) {
      visit(checker.getReturnTypeOfSignature(signature), depth + 1);
      for (const parameter of signature.getParameters().slice(0, 20)) {
        const decl = parameter.valueDeclaration ?? parameter.declarations?.[0] ?? location;
        visit(checker.getTypeOfSymbolAtLocation(parameter, decl), depth + 1);
      }
    }
  };

  visit(rootType, 0);

  const conditionalWeight = rootType.flags & ts.TypeFlags.Conditional ? 18 : 0;
  const templateWeight = rootType.flags & ts.TypeFlags.TemplateLiteral ? 10 : 0;
  const mappedWeight = (rootType as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped ? 18 : 0;

  details.score = Math.round(
    details.nodes * 3 +
      details.properties * 1.5 +
      details.unionParts * 4 +
      details.intersectionParts * 5 +
      details.signatures * 8 +
      details.typeArguments * 5 +
      details.maxDepth * 4 +
      conditionalWeight +
      templateWeight +
      mappedWeight +
      (details.truncated ? 25 : 0)
  );

  return details;
}

function severityFor(score: number, totalMs: number, thresholds: TypePerfThresholds): TypePerfSeverity {
  if (score >= thresholds.veryHigh || totalMs >= 75) {
    return "very-high";
  }
  if (score >= thresholds.high || totalMs >= 25) {
    return "high";
  }
  if (score >= Math.max(40, thresholds.high / 2) || totalMs >= 5) {
    return "medium";
  }
  return "low";
}

function isPrimitiveLike(type: ts.Type): boolean {
  const primitiveFlags =
    ts.TypeFlags.Any |
    ts.TypeFlags.Unknown |
    ts.TypeFlags.Never |
    ts.TypeFlags.Void |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Null |
    ts.TypeFlags.Boolean |
    ts.TypeFlags.BooleanLiteral |
    ts.TypeFlags.Number |
    ts.TypeFlags.NumberLiteral |
    ts.TypeFlags.BigInt |
    ts.TypeFlags.BigIntLiteral |
    ts.TypeFlags.String |
    ts.TypeFlags.StringLiteral |
    ts.TypeFlags.ESSymbol |
    ts.TypeFlags.UniqueESSymbol;

  return (type.flags & primitiveFlags) !== 0;
}

function isProjectDeclaration(declaration: ts.Declaration): boolean {
  return !declaration.getSourceFile().isDeclarationFile;
}

function typeIdentity(type: ts.Type): string {
  const maybeId = (type as { id?: number }).id;
  if (typeof maybeId === "number") {
    return `id:${maybeId}`;
  }
  const symbolName = type.symbol?.escapedName?.toString() ?? type.aliasSymbol?.escapedName?.toString() ?? "";
  return `${type.flags}:${symbolName}`;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  return `${value.slice(0, max - 1)}…`;
}
