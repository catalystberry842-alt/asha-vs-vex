import * as THREE from 'three';

// Enable Three.js built-in in-memory cache for static asset loads
THREE.Cache.enabled = true;

// Version tag for browser HTTP caching of static optimized assets
export const ASSET_VERSION = 'v2';

export function versionedUrl(url) {
  if (!url || url.includes('?')) return url;
  return `${url}?${ASSET_VERSION}`;
}

/**
 * Tracks real bytes loaded across all concurrent asset downloads (models, clips, props, map, HDRI)
 * so the existing loading bar shows an accurate byte-based percentage and MB readout.
 */
export class ByteProgressTracker {
  constructor(onProgress) {
    this.onProgress = onProgress;
    this.entries = new Map();
    this.lastLabel = 'Loading assets...';
  }

  register(id, estimatedBytes = 0, label = '') {
    if (!this.entries.has(id)) {
      this.entries.set(id, {
        loaded: 0,
        total: Math.max(0, estimatedBytes),
        done: false,
      });
    }
    if (label) this.lastLabel = label;
    this._emit();
  }

  update(id, loaded, total = 0, label = '') {
    let e = this.entries.get(id);
    if (!e) {
      e = { loaded: 0, total: 0, done: false };
      this.entries.set(id, e);
    }
    e.loaded = Math.max(e.loaded, loaded || 0);
    if (total > 0) {
      e.total = Math.max(total, e.loaded);
    } else if (e.loaded > e.total) {
      e.total = e.loaded;
    }
    if (label) this.lastLabel = label;
    this._emit();
  }

  complete(id, finalBytes = 0, label = '') {
    let e = this.entries.get(id);
    if (!e) {
      e = { loaded: 0, total: 0, done: false };
      this.entries.set(id, e);
    }
    if (finalBytes > 0) {
      e.loaded = finalBytes;
      e.total = finalBytes;
    } else if (e.total > 0) {
      e.loaded = e.total;
    }
    e.done = true;
    if (label) this.lastLabel = label;
    this._emit();
  }

  getSummary() {
    let loaded = 0;
    let total = 0;
    for (const e of this.entries.values()) {
      loaded += e.loaded;
      total += Math.max(e.total, e.loaded);
    }
    const pct = total > 0 ? Math.min(99, (loaded / total) * 100) : 0;
    return { loaded, total, pct };
  }

  _emit() {
    if (!this.onProgress) return;
    const { loaded, total, pct } = this.getSummary();
    const loadedMB = (loaded / (1024 * 1024)).toFixed(1);
    const totalMB = (total / (1024 * 1024)).toFixed(1);
    const label = total > 0
      ? `${this.lastLabel} (${Math.round(pct)}% · ${loadedMB} / ${totalMB} MB)`
      : this.lastLabel;
    this.onProgress(pct, label, { loaded, total });
  }
}

/**
 * Fetch a static JSON file with streaming byte progress tracking and browser HTTP caching.
 */
export async function fetchJsonWithProgress(url, tracker, id, label) {
  const fullUrl = versionedUrl(url);
  const res = await fetch(fullUrl, { cache: 'force-cache' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${fullUrl}`);
  }
  const contentLength = Number(res.headers.get('content-length')) || 0;
  if (tracker) tracker.update(id, 0, contentLength, label);

  if (!res.body || !res.body.getReader) {
    const text = await res.text();
    if (tracker) tracker.complete(id, text.length, label);
    return JSON.parse(text);
  }

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (tracker) tracker.update(id, received, contentLength, label);
  }
  if (tracker) tracker.complete(id, received, label);

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder('utf-8').decode(merged);
  return JSON.parse(text);
}

/**
 * Load a binary asset via any Three.js loader (GLTFLoader, RGBELoader, FBXLoader) with
 * byte-accurate XHR progress tracking and cache-friendly versioned URLs.
 */
export function loadWithProgress(loader, url, tracker, id, label) {
  const fullUrl = versionedUrl(url);
  return new Promise((resolve, reject) => {
    loader.load(
      fullUrl,
      (result) => {
        if (tracker) tracker.complete(id, 0, label);
        resolve(result);
      },
      (xhr) => {
        if (tracker && xhr) {
          tracker.update(id, xhr.loaded || 0, xhr.total || 0, label);
        }
      },
      (err) => reject(err)
    );
  });
}
