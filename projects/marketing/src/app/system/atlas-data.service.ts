import { DOCUMENT, isPlatformBrowser, isPlatformServer } from '@angular/common';
import {
  Injectable,
  PLATFORM_ID,
  TransferState,
  inject,
  makeStateKey,
} from '@angular/core';
import {
  AtlasClimbDetail,
  AtlasIndexData,
  AtlasRouteDetail,
  AtlasTownDetail,
} from '../data';

type NodeFsLike = {
  readFileSync(path: string, encoding: 'utf8'): string;
  existsSync(path: string): boolean;
};

type NodePathLike = {
  resolve(...segments: string[]): string;
  join(...segments: string[]): string;
};

interface ProcessLike {
  cwd(): string;
  getBuiltinModule?(name: string): unknown;
}

@Injectable({
  providedIn: 'root',
})
export class AtlasDataService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly transferState = inject(TransferState);
  private readonly document = inject(DOCUMENT);
  private readonly cache = new Map<string, unknown>();

  async getIndex(): Promise<AtlasIndexData | null> {
    return this.loadJson<AtlasIndexData>('assets/atlas/index.json');
  }

  async getRoute(routeSlug: string): Promise<AtlasRouteDetail | null> {
    return this.loadJson<AtlasRouteDetail>(`assets/atlas/routes/${routeSlug}.json`);
  }

  async getClimb(routeSlug: string, climbSlug: string): Promise<AtlasClimbDetail | null> {
    return this.loadJson<AtlasClimbDetail>(
      `assets/atlas/climbs/${routeSlug}/${climbSlug}.json`,
    );
  }

  async getTown(routeSlug: string, townSlug: string): Promise<AtlasTownDetail | null> {
    return this.loadJson<AtlasTownDetail>(`assets/atlas/towns/${routeSlug}/${townSlug}.json`);
  }

  private async loadJson<T>(relativePath: string): Promise<T | null> {
    if (this.cache.has(relativePath)) {
      return this.cache.get(relativePath) as T;
    }

    const stateKey = makeStateKey<T>(`atlas:${relativePath}`);
    if (this.transferState.hasKey(stateKey)) {
      const value = this.transferState.get(stateKey, null as unknown as T);
      this.cache.set(relativePath, value);
      return value;
    }

    if (isPlatformServer(this.platformId)) {
      const serverData = this.readServerJson<T>(relativePath);
      if (serverData !== null) {
        this.transferState.set(stateKey, serverData);
        this.cache.set(relativePath, serverData);
      }
      return serverData;
    }

    if (isPlatformBrowser(this.platformId)) {
      try {
        const base = this.document?.baseURI || '/';
        const url = new URL(relativePath, base).toString();
        const res = await fetch(url);
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as T;
        this.cache.set(relativePath, data);
        return data;
      } catch {
        return null;
      }
    }

    return null;
  }

  private readServerJson<T>(relativePath: string): T | null {
    const proc = (globalThis as { process?: ProcessLike }).process;
    if (!proc?.getBuiltinModule) {
      return null;
    }
    const fs = proc.getBuiltinModule('node:fs') as NodeFsLike | undefined;
    const path = proc.getBuiltinModule('node:path') as NodePathLike | undefined;
    if (!fs || !path) {
      return null;
    }
    const cleanRel = relativePath.replace(/^\/+/, '');
    const candidates = [
      path.resolve(proc.cwd(), 'projects/marketing/public', cleanRel),
      path.resolve(proc.cwd(), 'dist/bike-packing-navigator/browser/welcome', cleanRel),
    ];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        try {
          return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}
