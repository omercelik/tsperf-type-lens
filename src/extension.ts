import * as vscode from "vscode";
import {
  analyzeTypeScriptFile,
  formatLensTitle,
  TypePerfMetric,
  TypePerfSeverity
} from "./analyzerCore";

let provider: TypePerfCodeLensProvider | undefined;

export function activate(context: vscode.ExtensionContext): void {
  provider = new TypePerfCodeLensProvider();
  const selector: vscode.DocumentSelector = [
    { language: "typescript", scheme: "file" },
    { language: "typescriptreact", scheme: "file" }
  ];

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(selector, provider),
    vscode.commands.registerCommand("tsperfTypeLens.refresh", () => provider?.refresh()),
    vscode.commands.registerCommand("tsperfTypeLens.showDetails", (metric: TypePerfMetric) =>
      showMetricDetails(metric)
    ),
    vscode.commands.registerCommand("tsperfTypeLens.analyzeActiveFile", () => analyzeActiveFile()),
    provider
  );
}

export function deactivate(): void {
  provider?.dispose();
}

class TypePerfCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 96);
  private readonly highDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor("editorWarning.foreground"),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
    borderWidth: "0 0 0 3px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorWarning.foreground")
  });
  private readonly veryHighDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor("editorError.foreground"),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
    borderWidth: "0 0 0 3px",
    borderStyle: "solid",
    borderColor: new vscode.ThemeColor("editorError.foreground")
  });
  private cacheKey = "";
  private cache: TypePerfMetric[] = [];

  readonly onDidChangeCodeLenses = this.changeEmitter.event;

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!isEnabled() || !isTypeScriptDocument(document)) {
      this.clearDecorations(document);
      return [];
    }

    const metrics = this.analyze(document);
    this.updateEditorState(document, metrics);

    return metrics.map((metric) => {
      const range = new vscode.Range(metric.line, 0, metric.line, 0);
      return new vscode.CodeLens(range, {
        title: formatLensTitle(metric),
        command: "tsperfTypeLens.showDetails",
        tooltip: "Show TypeScript type resolution and complexity details",
        arguments: [metric]
      });
    });
  }

  refresh(): void {
    this.cacheKey = "";
    this.cache = [];
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
    this.status.dispose();
    this.highDecoration.dispose();
    this.veryHighDecoration.dispose();
  }

  private analyze(document: vscode.TextDocument): TypePerfMetric[] {
    const config = vscode.workspace.getConfiguration("tsperfTypeLens", document.uri);
    const key = [
      document.uri.toString(),
      document.version,
      config.get<number>("maxDeclarations"),
      config.get<number>("highComplexityThreshold"),
      config.get<number>("veryHighComplexityThreshold")
    ].join(":");

    if (key === this.cacheKey) {
      return this.cache;
    }

    try {
      this.cache = analyzeTypeScriptFile({
        fileName: document.uri.fsPath,
        fileText: document.getText(),
        maxDeclarations: config.get<number>("maxDeclarations", 80),
        thresholds: {
          high: config.get<number>("highComplexityThreshold", 140),
          veryHigh: config.get<number>("veryHighComplexityThreshold", 320)
        }
      });
      this.cacheKey = key;
    } catch (error) {
      this.cache = [];
      this.cacheKey = key;
      this.status.text = "$(warning) TSPerf unavailable";
      this.status.tooltip = error instanceof Error ? error.message : String(error);
      this.status.show();
    }

    return this.cache;
  }

  private updateEditorState(document: vscode.TextDocument, metrics: TypePerfMetric[]): void {
    const editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
    if (!editor) {
      return;
    }

    const highRanges = metrics
      .filter((metric) => metric.severity === "high")
      .map((metric) => new vscode.Range(metric.line, 0, metric.line, 0));
    const veryHighRanges = metrics
      .filter((metric) => metric.severity === "very-high")
      .map((metric) => new vscode.Range(metric.line, 0, metric.line, 0));

    editor.setDecorations(this.highDecoration, highRanges);
    editor.setDecorations(this.veryHighDecoration, veryHighRanges);

    if (metrics.length === 0) {
      this.status.text = "$(pulse) TSPerf: no types";
      this.status.tooltip = "No TypeScript declarations found in the active file.";
      this.status.show();
      return;
    }

    const slowest = [...metrics].sort((a, b) => b.totalMs - a.totalMs)[0];
    const mostComplex = [...metrics].sort((a, b) => b.complexity - a.complexity)[0];
    this.status.text = `$(pulse) TSPerf: ${metrics.length} types · max ${mostComplex.complexity}`;
    this.status.tooltip = [
      `Most complex: ${mostComplex.name} (${mostComplex.complexity})`,
      `Slowest: ${slowest.name} (${slowest.totalMs.toFixed(1)} ms)`
    ].join("\n");
    this.status.command = "tsperfTypeLens.analyzeActiveFile";
    this.status.show();
  }

  private clearDecorations(document: vscode.TextDocument): void {
    const editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
    if (editor) {
      editor.setDecorations(this.highDecoration, []);
      editor.setDecorations(this.veryHighDecoration, []);
    }
  }
}

async function analyzeActiveFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isTypeScriptDocument(editor.document)) {
    void vscode.window.showInformationMessage("Open a TypeScript file to run TSPerf Type Lens.");
    return;
  }

  const config = vscode.workspace.getConfiguration("tsperfTypeLens", editor.document.uri);
  const metrics = analyzeTypeScriptFile({
    fileName: editor.document.uri.fsPath,
    fileText: editor.document.getText(),
    maxDeclarations: config.get<number>("maxDeclarations", 80),
    thresholds: {
      high: config.get<number>("highComplexityThreshold", 140),
      veryHigh: config.get<number>("veryHighComplexityThreshold", 320)
    }
  });

  showFileReport(editor.document.fileName, metrics);
}

function showMetricDetails(metric: TypePerfMetric): void {
  const panel = vscode.window.createWebviewPanel(
    "tsperfTypeLens.details",
    `TSPerf: ${metric.name}`,
    vscode.ViewColumn.Beside,
    { enableScripts: false }
  );
  panel.webview.html = metricDetailsHtml(metric);
}

function showFileReport(fileName: string, metrics: TypePerfMetric[]): void {
  const panel = vscode.window.createWebviewPanel(
    "tsperfTypeLens.report",
    "TSPerf File Report",
    vscode.ViewColumn.Beside,
    { enableScripts: false }
  );
  panel.webview.html = fileReportHtml(fileName, metrics);
}

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration("tsperfTypeLens").get<boolean>("enabled", true);
}

function isTypeScriptDocument(document: vscode.TextDocument): boolean {
  return document.languageId === "typescript" || document.languageId === "typescriptreact";
}

function metricDetailsHtml(metric: TypePerfMetric): string {
  return htmlShell(
    `TSPerf: ${escapeHtml(metric.name)}`,
    `
      <section class="hero ${metric.severity}">
        <div>
          <h1>${escapeHtml(metric.name)}</h1>
          <p>${escapeHtml(metric.kind)} · line ${metric.line + 1}</p>
        </div>
        <strong>${metric.complexity}</strong>
      </section>
      ${metricTable(metric)}
      <h2>Type Preview</h2>
      <pre>${escapeHtml(metric.typePreview)}</pre>
      <h2>Breakdown</h2>
      <table>
        <tbody>
          ${row("Graph nodes", metric.details.nodes)}
          ${row("Properties", metric.details.properties)}
          ${row("Union parts", metric.details.unionParts)}
          ${row("Intersection parts", metric.details.intersectionParts)}
          ${row("Call/construct signatures", metric.details.signatures)}
          ${row("Type arguments", metric.details.typeArguments)}
          ${row("Max traversal depth", metric.details.maxDepth)}
          ${row("Traversal truncated", metric.details.truncated ? "yes" : "no")}
        </tbody>
      </table>
    `
  );
}

function fileReportHtml(fileName: string, metrics: TypePerfMetric[]): string {
  const sorted = [...metrics].sort((a, b) => b.complexity - a.complexity);
  const totalMs = metrics.reduce((sum, metric) => sum + metric.totalMs, 0);
  const highCount = metrics.filter((metric) => metric.severity === "high" || metric.severity === "very-high").length;

  return htmlShell(
    "TSPerf File Report",
    `
      <section class="hero">
        <div>
          <h1>TSPerf File Report</h1>
          <p>${escapeHtml(fileName)}</p>
        </div>
        <strong>${metrics.length}</strong>
      </section>
      <div class="cards">
        <article><span>Declarations</span><strong>${metrics.length}</strong></article>
        <article><span>Total checker time</span><strong>${totalMs.toFixed(1)} ms</strong></article>
        <article><span>High pressure</span><strong>${highCount}</strong></article>
      </div>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>Line</th>
            <th>Time</th>
            <th>Complexity</th>
            <th>Severity</th>
          </tr>
        </thead>
        <tbody>
          ${sorted
            .map(
              (metric) => `
                <tr>
                  <td>${escapeHtml(metric.name)}</td>
                  <td>${escapeHtml(metric.kind)}</td>
                  <td>${metric.line + 1}</td>
                  <td>${metric.totalMs.toFixed(1)} ms</td>
                  <td>${metric.complexity}</td>
                  <td><span class="pill ${metric.severity}">${severityLabel(metric.severity)}</span></td>
                </tr>
              `
            )
            .join("")}
        </tbody>
      </table>
    `
  );
}

function metricTable(metric: TypePerfMetric): string {
  return `
    <table>
      <tbody>
        ${row("Severity", `<span class="pill ${metric.severity}">${severityLabel(metric.severity)}</span>`)}
        ${row("Resolution time", `${metric.resolveMs.toFixed(2)} ms`)}
        ${row("Render time", `${metric.renderMs.toFixed(2)} ms`)}
        ${row("Total time", `${metric.totalMs.toFixed(2)} ms`)}
        ${row("Complexity score", metric.complexity)}
      </tbody>
    </table>
  `;
}

function htmlShell(title: string, body: string): string {
  return `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(title)}</title>
        <style>
          body {
            color: var(--vscode-foreground);
            background: var(--vscode-editor-background);
            font-family: var(--vscode-font-family);
            margin: 0;
            padding: 24px;
          }
          h1, h2 { margin: 0; }
          h2 { margin-top: 24px; font-size: 15px; }
          .hero {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 24px;
            border-bottom: 1px solid var(--vscode-panel-border);
            padding-bottom: 18px;
            margin-bottom: 18px;
          }
          .hero h1 { font-size: 22px; }
          .hero p { color: var(--vscode-descriptionForeground); margin: 6px 0 0; }
          .hero strong { font-size: 40px; color: var(--vscode-charts-orange); }
          .cards {
            display: grid;
            gap: 12px;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            margin: 18px 0;
          }
          article {
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            padding: 14px;
          }
          article span { color: var(--vscode-descriptionForeground); display: block; margin-bottom: 6px; }
          article strong { font-size: 20px; }
          table { border-collapse: collapse; width: 100%; margin-top: 12px; }
          th, td { border-bottom: 1px solid var(--vscode-panel-border); padding: 8px 6px; text-align: left; vertical-align: top; }
          th { color: var(--vscode-descriptionForeground); font-weight: 600; }
          pre {
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            overflow: auto;
            padding: 14px;
            white-space: pre-wrap;
          }
          .pill {
            border-radius: 999px;
            color: var(--vscode-editor-background);
            display: inline-block;
            font-size: 12px;
            font-weight: 700;
            padding: 2px 8px;
          }
          .low { background: var(--vscode-charts-blue); }
          .medium { background: var(--vscode-charts-yellow); }
          .high { background: var(--vscode-charts-orange); }
          .very-high { background: var(--vscode-charts-red); }
        </style>
      </head>
      <body>${body}</body>
    </html>`;
}

function row(label: string, value: string | number): string {
  return `<tr><th>${escapeHtml(label)}</th><td>${typeof value === "number" ? value : value}</td></tr>`;
}

function severityLabel(severity: TypePerfSeverity): string {
  return severity === "very-high" ? "very high" : severity;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
