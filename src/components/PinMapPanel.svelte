<script lang="ts">
  import { onMount } from "svelte";
  import L from "leaflet";
  import "leaflet/dist/leaflet.css";
  import { app } from "../lib/store.svelte";
  import { durationText } from "../lib/format";
  import {
    DATUM_SHORT,
    formatCoord,
    fromWgs84,
    toWgs84,
  } from "../lib/geo";
  import type { Datum, LatLng } from "../lib/api";
  import Segmented from "./Segmented.svelte";
  import Readiness from "./Readiness.svelte";

  type BaseLayerId = "amap" | "amapSat" | "osm";

  const s = $derived(app.snapshot);
  const st = $derived(app.settings);
  const phase = $derived(s.phase);
  const isPinActive = $derived(app.active && s.mode === "pin");
  const isRunning = $derived(isPinActive && phase === "running");

  const activePos = $derived<LatLng>(
    isPinActive && s.position ? s.position : st.pinPosition,
  );
  const displayCoord = $derived(fromWgs84(activePos, st.pinDatum));
  const activeName = $derived(
    (isPinActive ? s.routeName : st.pinName) || "自定义坐标",
  );

  let baseLayer = $state<BaseLayerId>("amap");
  let tileErrorCount = $state(0);
  let mapEl: HTMLDivElement | undefined = $state();

  const mapDatum = $derived<Datum>(baseLayer === "osm" ? "wgs84" : "gcj02");

  const PHASE: Record<string, { label: string; tone: string }> = {
    idle: { label: "准备就绪", tone: "idle" },
    connecting: { label: "正在连接", tone: "busy" },
    running: { label: "定点定位中", tone: "run" },
    reconnecting: { label: "连接中断，重连中", tone: "busy" },
    stopping: { label: "正在恢复定位", tone: "busy" },
  };
  const needsSetup = $derived(!!app.devices.error || !app.device);
  const head = $derived(
    phase === "idle" && needsSetup
      ? { label: "等待连接手机", tone: "idle" }
      : (PHASE[phase] ?? PHASE.idle),
  );

  const blockers = $derived.by(() => {
    const out: string[] = [];
    if (app.devices.error) out.push("缺少苹果设备服务");
    else if (app.devices.scanned && app.devices.devices.length === 0) {
      out.push("请先用数据线连接手机");
    }
    return out;
  });
  const canStart = $derived(phase === "idle" && !app.busy && blockers.length === 0);

  let map: L.Map | null = null;
  let tileGroup: L.LayerGroup | null = null;
  let mainMarker: L.Marker | null = null;
  let savedLayer: L.LayerGroup | null = null;
  let lastPickedWgs: LatLng | null = null;

  function toMapLatLng(wgs: LatLng, datum: Datum): L.LatLngExpression {
    const p = fromWgs84(wgs, datum);
    return [p.lat, p.lng];
  }

  function makeMainIcon(running: boolean): L.DivIcon {
    return L.divIcon({
      className: `cr-pin-icon${running ? " is-running" : ""}`,
      html: `<div class="cr-pin-halo"></div><div class="cr-pin-dot"></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }

  function makeSavedIcon(selected: boolean): L.DivIcon {
    return L.divIcon({
      className: `cr-saved-icon${selected ? " is-selected" : ""}`,
      html: `<div class="cr-saved-dot"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
  }

  function applyBaseLayer(id: BaseLayerId) {
    if (!map || !tileGroup) return;
    tileGroup.clearLayers();
    tileErrorCount = 0;

    const onErr = () => {
      tileErrorCount += 1;
    };

    if (id === "amap") {
      const layer = L.tileLayer(
        "https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
        { subdomains: ["1", "2", "3", "4"], maxZoom: 18, minZoom: 3 },
      );
      layer.on("tileerror", onErr);
      layer.addTo(tileGroup);
    } else if (id === "amapSat") {
      const sat = L.tileLayer(
        "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
        { subdomains: ["1", "2", "3", "4"], maxZoom: 18, minZoom: 3 },
      );
      const road = L.tileLayer(
        "https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}",
        { subdomains: ["1", "2", "3", "4"], maxZoom: 18, minZoom: 3 },
      );
      sat.on("tileerror", onErr);
      sat.addTo(tileGroup);
      road.addTo(tileGroup);
    } else {
      const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        subdomains: ["a", "b", "c"],
        maxZoom: 19,
        minZoom: 3,
      });
      osm.on("tileerror", onErr);
      osm.addTo(tileGroup);
    }
  }

  function handleMapPick(lat: number, lng: number) {
    const wgs = toWgs84({ lat, lng }, mapDatum);
    lastPickedWgs = wgs;
    void app.setPinTarget(wgs, null, null);
  }

  onMount(() => {
    if (!mapEl) return;
    const initCenter = toMapLatLng(activePos, mapDatum);
    map = L.map(mapEl, {
      center: initCenter,
      zoom: 16,
      zoomControl: false,
      attributionControl: false,
    });
    tileGroup = L.layerGroup().addTo(map);
    savedLayer = L.layerGroup().addTo(map);
    applyBaseLayer(baseLayer);

    mainMarker = L.marker(initCenter, {
      draggable: true,
      icon: makeMainIcon(isRunning),
      zIndexOffset: 500,
    }).addTo(map);

    mainMarker.on("dragend", () => {
      if (!mainMarker) return;
      const ll = mainMarker.getLatLng();
      handleMapPick(ll.lat, ll.lng);
    });

    map.on("click", (e: L.LeafletMouseEvent) => {
      handleMapPick(e.latlng.lat, e.latlng.lng);
    });

    const ro = new ResizeObserver(() => {
      map?.invalidateSize();
    });
    ro.observe(mapEl);

    return () => {
      ro.disconnect();
      map?.remove();
      map = null;
      tileGroup = null;
      mainMarker = null;
      savedLayer = null;
    };
  });

  // React to base layer switches (re-project center & markers seamlessly).
  let prevLayer: BaseLayerId = "amap";
  $effect(() => {
    const next = baseLayer;
    if (!map) return;
    if (next !== prevLayer) {
      const oldDatum: Datum = prevLayer === "osm" ? "wgs84" : "gcj02";
      const newDatum: Datum = next === "osm" ? "wgs84" : "gcj02";
      const c = map.getCenter();
      const centerWgs = toWgs84({ lat: c.lat, lng: c.lng }, oldDatum);
      applyBaseLayer(next);
      map.setView(toMapLatLng(centerWgs, newDatum), map.getZoom(), { animate: false });
      prevLayer = next;
    }
  });

  // Keep main marker synced with target position, running animation and datum.
  $effect(() => {
    const pos = activePos;
    const datum = mapDatum;
    const running = isRunning;
    if (!map || !mainMarker) return;
    const ll = toMapLatLng(pos, datum);
    mainMarker.setLatLng(ll);
    mainMarker.setIcon(makeMainIcon(running));

    const fromSelf =
      lastPickedWgs &&
      Math.abs(lastPickedWgs.lat - pos.lat) < 1e-7 &&
      Math.abs(lastPickedWgs.lng - pos.lng) < 1e-7;
    if (fromSelf) {
      lastPickedWgs = null;
    } else {
      map.panTo(ll, { animate: true, duration: 0.35 });
    }
  });

  // Render saved pins as clickable secondary markers on the map.
  $effect(() => {
    const pins = app.pins;
    const selectedId = st.pinId;
    const datum = mapDatum;
    if (!savedLayer) return;
    savedLayer.clearLayers();
    for (const item of pins) {
      const ll = toMapLatLng(item.position, datum);
      const m = L.marker(ll, {
        icon: makeSavedIcon(item.id === selectedId),
        zIndexOffset: item.id === selectedId ? 200 : 100,
      });
      m.bindTooltip(item.name, { direction: "top", offset: [0, -8] });
      m.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        void app.setPinTarget(item.position, item.name, item.id);
      });
      m.addTo(savedLayer);
    }
  });

  function centerToPin() {
    if (!map) return;
    map.setView(toMapLatLng(activePos, mapDatum), Math.max(map.getZoom(), 16), { animate: true });
  }

  function zoomIn() {
    map?.zoomIn();
  }
  function zoomOut() {
    map?.zoomOut();
  }

  async function copyCoord() {
    const text = formatCoord(displayCoord);
    try {
      await navigator.clipboard.writeText(text);
      app.toast("success", `已复制坐标（${DATUM_SHORT[st.pinDatum]}）：${text}`);
    } catch {
      app.toast("error", "复制失败");
    }
  }
</script>

<section class="card panel" aria-labelledby="pin-title">
  <div class="topbar">
    <div class="status {head.tone}">
      <span class="pulse" aria-hidden="true"></span>
      <h2 id="pin-title">{head.label}</h2>
      {#if s.step}
        <span class="step">{s.step}</span>
      {:else if isRunning}
        <span class="step num">已持续 {durationText(s.movingS)}</span>
      {:else}
        <span class="step">点击地图或拖动图钉选点{isPinActive ? "，切换实时生效" : ""}</span>
      {/if}
    </div>
    <Segmented
      size="sm"
      label="底图"
      value={baseLayer}
      options={[
        { value: "amap" as BaseLayerId, label: "高德街道" },
        { value: "amapSat" as BaseLayerId, label: "卫星图" },
        { value: "osm" as BaseLayerId, label: "OSM" },
      ]}
      onchange={(v) => (baseLayer = v)}
    />
  </div>

  {#if phase === "idle" && s.error}
    <div class="error" role="alert">
      <div class="etext">
        <strong>{s.error.message}</strong>
        <span>{s.error.hint}</span>
      </div>
      <button class="btn sm" onclick={() => app.startPin()} disabled={!canStart}>重试</button>
    </div>
  {:else if phase === "idle" && needsSetup}
    <Readiness />
  {/if}

  <div class="map-wrap">
    <div class="map" bind:this={mapEl} aria-label="在线选点地图"></div>

    {#if tileErrorCount >= 4}
      <div class="tile-warn" role="status">
        地图瓦片加载受限，可切换右上角底图，或直接在右侧录入坐标。
      </div>
    {/if}

    <div class="map-tools">
      <button class="mbtn" onclick={centerToPin} title="居中到当前定位点" aria-label="居中到当前定位点">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        </svg>
      </button>
      <div class="zoom-group">
        <button class="mbtn" onclick={zoomIn} title="放大" aria-label="放大">+</button>
        <button class="mbtn" onclick={zoomOut} title="缩小" aria-label="缩小">−</button>
      </div>
    </div>
  </div>

  <div class="footer">
    <div class="target-info">
      <div class="target-head">
        <span class="target-name">{activeName}</span>
        {#if isRunning}
          <span class="live-badge">点击地图可实时瞬移</span>
        {/if}
      </div>
      <div class="coord-row">
        <button class="coord-copy num" onclick={copyCoord} title="点击复制坐标（经度, 纬度）">
          <span class="tag">{DATUM_SHORT[st.pinDatum]}</span>
          <span>{formatCoord(displayCoord)}</span>
        </button>
        {#if st.pinDatum !== "wgs84"}
          <span class="wgs-sub num">GPS: {formatCoord(activePos)}</span>
        {/if}
      </div>
    </div>

    <div class="controls">
      {#if phase === "idle"}
        <button class="btn primary go" disabled={!canStart} onclick={() => app.startPin()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
            <path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10Z" />
            <circle cx="12" cy="11" r="2.2" fill="currentColor" stroke="none" />
          </svg>
          开始定点定位
        </button>
      {:else if phase === "connecting"}
        <button class="btn go" onclick={() => app.stop()} disabled={app.busy}>取消</button>
      {:else if phase === "stopping"}
        <button class="btn go" disabled>正在恢复真实定位…</button>
      {:else}
        <button class="btn stop go" onclick={() => app.stop()} disabled={app.busy}>
          停止并恢复真实定位
        </button>
      {/if}
    </div>
  </div>
</section>

<style>
  .panel {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .status h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
    white-space: nowrap;
  }
  .step {
    font-size: 12.5px;
    color: var(--fg-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pulse {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--muted);
    flex: none;
  }
  .run .pulse {
    background: var(--accent);
    animation: beat 1.2s ease-in-out infinite;
  }
  .busy .pulse {
    background: var(--warn);
    animation: beat 0.8s ease-in-out infinite;
  }
  @keyframes beat {
    50% {
      transform: scale(0.6);
      opacity: 0.6;
    }
  }

  .error {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--danger-soft);
    border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
  }
  .etext {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
    color: var(--fg-2);
  }
  .etext strong {
    color: var(--danger);
    font-size: 14px;
  }

  .map-wrap {
    position: relative;
    flex: 1;
    min-height: 260px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--map-bg);
  }
  .map {
    width: 100%;
    height: 100%;
    z-index: 1;
  }

  .tile-warn {
    position: absolute;
    top: 10px;
    left: 10px;
    right: 60px;
    z-index: 400;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow);
    font-size: 12px;
    color: var(--warn);
  }

  .map-tools {
    position: absolute;
    right: 12px;
    bottom: 12px;
    z-index: 400;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .zoom-group {
    display: flex;
    flex-direction: column;
    border-radius: 9px;
    overflow: hidden;
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow);
  }
  .zoom-group .mbtn {
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .zoom-group .mbtn + .mbtn {
    border-top: 1px solid var(--line);
  }
  .mbtn {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--fg);
    font-size: 18px;
    line-height: 1;
    display: grid;
    place-items: center;
    box-shadow: var(--shadow);
  }
  .mbtn:hover {
    background: var(--panel-2);
    color: var(--accent);
  }

  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding-top: 2px;
  }
  .target-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .target-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .target-name {
    font-weight: 650;
    font-size: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .live-badge {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
    white-space: nowrap;
  }
  .coord-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .coord-copy {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 7px 2px 4px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: var(--panel-2);
    font-size: 12px;
    color: var(--fg);
  }
  .coord-copy:hover {
    border-color: var(--accent);
  }
  .tag {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg-2);
    border: 1px solid var(--line);
  }
  .wgs-sub {
    font-size: 11.5px;
    color: var(--muted);
  }

  .controls {
    flex: none;
  }
  .go {
    height: 44px;
    min-width: 170px;
    padding: 0 18px;
    font-size: 15px;
    border-radius: 11px;
  }
  .stop {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
    background: var(--danger-soft);
  }
  .stop:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 18%, transparent);
  }

  /* Custom Leaflet markers */
  :global(.cr-pin-icon) {
    position: relative;
    background: transparent;
    border: 0;
  }
  :global(.cr-pin-dot) {
    position: absolute;
    inset: 6px;
    border-radius: 50%;
    background: var(--runner);
    border: 3px solid #ffffff;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.35);
  }
  :global(.cr-pin-halo) {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: var(--runner-soft);
    opacity: 0;
  }
  :global(.cr-pin-icon.is-running .cr-pin-halo) {
    animation: cr-pin-pulse 1.6s ease-out infinite;
  }
  @keyframes cr-pin-pulse {
    0% {
      opacity: 0.9;
      transform: scale(0.5);
    }
    100% {
      opacity: 0;
      transform: scale(1.7);
    }
  }
  :global(.cr-saved-icon) {
    background: transparent;
    border: 0;
  }
  :global(.cr-saved-dot) {
    width: 12px;
    height: 12px;
    margin: 1px;
    border-radius: 50%;
    background: var(--accent);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.3);
  }
  :global(.cr-saved-icon.is-selected .cr-saved-dot) {
    background: var(--runner);
  }
</style>
