import { describe, it, expect, beforeAll } from 'vitest';

interface DirentLike {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface FsLike {
  existsSync(p: string): boolean;
  readdirSync(p: string, opts: { withFileTypes: true }): DirentLike[];
  readFileSync(p: string, encoding: 'utf8'): string;
  statSync(p: string): { isFile(): boolean };
}

interface PathLike {
  sep: string;
  resolve(...parts: string[]): string;
  dirname(p: string): string;
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
  normalize(p: string): string;
}

let fs: FsLike;
let path: PathLike;
let APP_ROOT: string;

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule<T>(id: string): T;
}

const nodeProcess = (globalThis as unknown as { process: NodeProcessLike }).process;

beforeAll(() => {
  fs = nodeProcess.getBuiltinModule<FsLike>('node:fs');
  path = nodeProcess.getBuiltinModule<PathLike>('node:path');
  APP_ROOT = path.resolve(nodeProcess.cwd(), 'src/app');
});

function walkTsFiles(dir: string, includeSpecs = false): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(fullPath, includeSpecs));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      if (!includeSpecs && entry.name.endsWith('.spec.ts')) continue;
      results.push(fullPath);
    }
  }
  return results;
}

function stripCommentsAndStrings(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
}

function extractImports(code: string): string[] {
  const specs: string[] = [];
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(code)) !== null) {
    specs.push(match[1]);
  }
  return specs;
}

function resolveRelativeImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    path.join(base, 'index.ts')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.normalize(candidate);
    }
  }
  return null;
}

function toRel(filePath: string): string {
  return path.relative(APP_ROOT, filePath).split(path.sep).join('/');
}

function layerOf(filePath: string): string | null {
  const rel = toRel(filePath);
  const top = rel.split('/')[0];
  if (['data', 'system', 'framework', 'features', 'presentation'].includes(top)) {
    return top;
  }
  return null;
}

describe('architecture boundaries', () => {
  it('removes all legacy directories and duplicate resupply-recipes file', () => {
    const legacyPaths = [
      'components',
      'services',
      'models',
      'utils',
      'interceptors',
      'data/resupply-recipes.data.ts'
    ];
    for (const rel of legacyPaths) {
      expect(fs.existsSync(path.join(APP_ROOT, rel)), `Legacy path still exists: src/app/${rel}`).toBe(false);
    }
  });

  it('keeps src/app/data/ pure (no Angular DI, browser globals, or upward imports)', () => {
    const files = walkTsFiles(path.join(APP_ROOT, 'data'));
    expect(files.length).toBeGreaterThan(0);

    const forbiddenGlobalRe = /\b(window|document|localStorage|indexedDB|navigator)\b/;
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = toRel(file);

      for (const spec of extractImports(content)) {
        if (spec.startsWith('@angular/')) {
          violations.push(`${rel}: forbidden Angular import "${spec}"`);
        }
        const resolved = resolveRelativeImport(file, spec);
        const targetLayer = resolved ? layerOf(resolved) : null;
        if (targetLayer && targetLayer !== 'data') {
          violations.push(`${rel}: forbidden cross-layer import "${spec}" -> ${targetLayer}/`);
        }
      }

      const stripped = stripCommentsAndStrings(content);
      const globalHit = stripped.match(forbiddenGlobalRe);
      if (globalHit) {
        violations.push(`${rel}: forbidden browser global "${globalHit[1]}"`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces strict top-down layer dependencies across system, framework, features, and presentation', () => {
    const violations: string[] = [];

    const allowedTargets: Record<string, string[]> = {
      system: ['data', 'system'],
      framework: ['data', 'system', 'framework'],
      features: ['data', 'system', 'framework', 'features'],
      presentation: ['data', 'features', 'presentation']
    };

    const allowedPresentationSystemExceptions = new Set([
      'system/map/maplibre-instance.controller.ts'
    ]);

    for (const layer of Object.keys(allowedTargets)) {
      const files = walkTsFiles(path.join(APP_ROOT, layer));
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        const rel = toRel(file);

        for (const spec of extractImports(content)) {
          const resolved = resolveRelativeImport(file, spec);
          if (!resolved) continue;

          const targetRel = toRel(resolved);
          const targetLayer = layerOf(resolved);
          if (!targetLayer) continue;

          if (
            layer === 'presentation' &&
            targetLayer === 'system' &&
            allowedPresentationSystemExceptions.has(targetRel)
          ) {
            continue;
          }

          if (!allowedTargets[layer].includes(targetLayer)) {
            violations.push(`${rel}: forbidden import "${spec}" (${layer} -> ${targetLayer})`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('blocks direct browser/SDK APIs inside features/ and presentation/', () => {
    const violations: string[] = [];
    const forbiddenImports = new Set(['maplibre-gl', 'pmtiles']);
    const forbiddenApiRe = /\b(localStorage|indexedDB|fetch\s*\(|navigator\.clipboard|navigator\.vibrate|navigator\.geolocation)\b/;

    for (const layer of ['features', 'presentation']) {
      for (const file of walkTsFiles(path.join(APP_ROOT, layer))) {
        const content = fs.readFileSync(file, 'utf8');
        const rel = toRel(file);

        for (const spec of extractImports(content)) {
          if (forbiddenImports.has(spec)) {
            violations.push(`${rel}: forbidden SDK import "${spec}"`);
          }
        }

        const stripped = stripCommentsAndStrings(content);
        const hit = stripped.match(forbiddenApiRe);
        if (hit) {
          violations.push(`${rel}: forbidden direct API "${hit[1]}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('contains zero circular imports across non-spec TypeScript files in src/app/', () => {
    const files = walkTsFiles(APP_ROOT);
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const deps: string[] = [];
      for (const spec of extractImports(content)) {
        const resolved = resolveRelativeImport(file, spec);
        if (resolved && resolved.startsWith(APP_ROOT)) {
          deps.push(resolved);
        }
      }
      graph.set(file, deps);
    }

    const visited = new Set<string>();
    const stack = new Set<string>();
    const cycles: string[] = [];

    const dfs = (node: string, trail: string[]) => {
      visited.add(node);
      stack.add(node);

      for (const next of graph.get(node) ?? []) {
        if (!visited.has(next)) {
          dfs(next, [...trail, next]);
        } else if (stack.has(next)) {
          const cycleStart = trail.indexOf(next);
          const cycleNodes = [...trail.slice(cycleStart), next].map(toRel);
          cycles.push(cycleNodes.join(' -> '));
        }
      }

      stack.delete(node);
    };

    for (const file of files) {
      if (!visited.has(file)) {
        dfs(file, [file]);
      }
    }

    expect(cycles).toEqual([]);
  });

  it('enforces ChangeDetectionStrategy.OnPush on every presentation component', () => {
    const files = walkTsFiles(path.join(APP_ROOT, 'presentation'))
      .filter((f) => f.endsWith('.component.ts'));
    expect(files.length).toBeGreaterThan(0);

    const missingOnPush = files
      .filter((file) => !fs.readFileSync(file, 'utf8').includes('ChangeDetectionStrategy.OnPush'))
      .map(toRel);

    expect(missingOnPush).toEqual([]);
  });
});
