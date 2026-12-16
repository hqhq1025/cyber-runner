// Single app store (Svelte 5 runes). The backend pushes snapshots, device
// lists and log lines; settings are edited locally and saved debounced.

import {
  api,
  type AppMode,
  type Datum,
  type DeviceList,
  type LatLng,
  type LogLine,
  type PinItem,
  type RouteView,
  type Settings,
  type Snapshot,
} from "./api";
import { chime, ensureNotificationPermission } from "./alert";

export type Toast = { id: number; kind: "info" | "error" | "success"; text: string };

const LOG_LIMIT = 400;

class AppStore {
  ready = $state(false);
  version = $state("");
  settings = $state<Settings>(null as unknown as Settings);
  routes = $state<RouteView[]>([]);
  pins = $state<PinItem[]>([]);
  snapshot = $state<Snapshot>(null as unknown as Snapshot);
  devices = $state<DeviceList>({ scanned: false, devices: [], error: null });
  logs = $state<LogLine[]>([]);
  toasts = $state<Toast[]>([]);
  /** A command is in flight (start / stop / restore). */
  busy = $state(false);
  dropHover = $state(false);
  /** Set by drag & drop; the import dialog picks it up. */
  pendingImportPath = $state<string | null>(null);

  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #toastId = 0;

  get phase() {
    return this.snapshot?.phase ?? "idle";
  }
  get active() {
    return this.phase !== "idle";
  }
  get mode(): AppMode {
    if (this.active && this.snapshot?.mode) return this.snapshot.mode;
    return this.settings?.mode ?? "run";
  }
  get selectedRoute(): RouteView | undefined {
    return this.routes.find((r) => r.id === this.settings?.routeId) ?? this.routes[0];
  }
  get device() {
    const list = this.devices.devices;
    return list.find((d) => d.udid === this.settings?.udid) ?? list[0] ?? null;
  }

  async init() {
    const b = await api.bootstrap();
    this.version = b.version;
    this.settings = b.settings;
    this.routes = b.routes;
    this.pins = b.pins;
    this.snapshot = b.snapshot;
    this.devices = b.devices;
    this.logs = b.logs;
    if (!this.routes.some((r) => r.id === this.settings.routeId) && this.routes[0]) {
      this.settings.routeId = this.routes[0].id;
    }
    await api.onSnapshot((s) => {
      const prev = this.snapshot?.phase;
      this.snapshot = s;
      if (prev && prev !== "idle" && s.phase === "idle" && s.error) {
        this.toast("error", s.error.message);
      }
      if (prev && prev !== "finished" && s.phase === "finished") {
        chime();
        this.toast("success", `跑完了：${(s.distanceM / 1000).toFixed(2)} km`);
      }
    });
    await api.onDevices((d) => (this.devices = d));
    await api.onLog((l) => {
      this.logs.push(l);
      if (this.logs.length > LOG_LIMIT) this.logs.splice(0, this.logs.length - LOG_LIMIT);
    });
    await api.onFileDrop(
      (paths) => {
        if (this.mode === "run" && paths[0]) this.pendingImportPath = paths[0];
      },
      (over) => (this.dropHover = over),
    );
    this.ready = true;
    void ensureNotificationPermission();
  }

  /** Apply a settings change; persisted (and pushed live) after 250 ms. */
  update(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => void this.flush(), 250);
  }

  async flush() {
    clearTimeout(this.#saveTimer);
    try {
      await api.saveSettings($state.snapshot(this.settings));
    } catch (e) {
      this.toast("error", String((e as Error).message ?? e));
    }
  }

  async #run(fn: () => Promise<void>, ok?: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      await fn();
      if (ok) this.toast("success", ok);
    } catch (e) {
      this.toast("error", (e as Error).message ?? String(e));
    } finally {
      this.busy = false;
    }
  }

  start() {
    return this.#run(async () => {
      await this.flush();
      await api.start();
    });
  }
  startPin(position?: LatLng, name?: string | null) {
    return this.#run(async () => {
      const pos = position ?? this.settings.pinPosition;
      const label = name !== undefined ? name : this.settings.pinName;
      this.settings.pinPosition = { ...pos };
      this.settings.pinName = label;
      await this.flush();
      await api.startPin($state.snapshot(pos), label);
    });
  }
  async setPinTarget(position: LatLng, name: string | null, pinId: string | null = null) {
    this.settings.pinPosition = { ...position };
    this.settings.pinName = name;
    this.settings.pinId = pinId;
    if (this.active && this.snapshot.mode === "pin") {
      try {
        await api.updatePin($state.snapshot(position), name);
      } catch (e) {
        this.toast("error", (e as Error).message ?? String(e));
      }
    } else {
      this.update({ pinPosition: { ...position }, pinName: name, pinId });
    }
  }
  async reloadPins() {
    this.pins = await api.listPins();
  }
  async createPin(name: string, sourcePosition: LatLng, datum: Datum) {
    const item = await api.createPin(name, sourcePosition, datum);
    this.pins = [...this.pins, item];
    this.settings.pinId = item.id;
    this.settings.pinName = item.name;
    this.settings.pinPosition = { ...item.position };
    this.update({ pinId: item.id, pinName: item.name, pinPosition: { ...item.position } });
    this.toast("success", `已收藏「${item.name}」`);
    return item;
  }
  async renamePin(id: string, name: string) {
    await api.renamePin(id, name);
    await this.reloadPins();
    if (this.settings.pinId === id) {
      this.settings.pinName = name.trim();
      this.update({ pinName: name.trim() });
    }
  }
  async deletePin(id: string) {
    await api.deletePin(id);
    this.pins = this.pins.filter((p) => p.id !== id);
    if (this.settings.pinId === id) {
      this.update({ pinId: null, pinName: null });
    }
  }
  pause() {
    return api.pause();
  }
  resume() {
    return api.resume();
  }
  stop() {
    return this.#run(() => api.stop());
  }
  restore() {
    return this.#run(() => api.restoreLocation(), "已恢复真实定位");
  }

  async reloadRoutes() {
    this.routes = await api.listRoutes();
  }

  toast(kind: Toast["kind"], text: string) {
    const id = ++this.#toastId;
    this.toasts.push({ id, kind, text });
    setTimeout(() => this.dismiss(id), kind === "error" ? 8000 : 4000);
  }
  dismiss(id: number) {
    const i = this.toasts.findIndex((t) => t.id === id);
    if (i >= 0) this.toasts.splice(i, 1);
  }
}

export const app = new AppStore();
