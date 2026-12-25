export interface RouteSectionMeta {
  sectionId: string;
  name: string;
  filename: string;
  estimatedSizeBytes: number;
  url: string;
}

export interface StoredPmtilesRecord {
  key: string;
  routeId: string;
  sectionId?: string;
  blob: Blob;
  sizeBytes: number;
  updatedAt: number;
  sourceUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface DownloadProgress {
  routeId: string;
  sectionId?: string;
  loadedBytes: number;
  totalBytes: number;
  percentage: number;
  status: 'idle' | 'downloading' | 'completed' | 'error';
  errorMessage?: string;
}
