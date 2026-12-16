<script lang="ts">
  import { app } from "../lib/store.svelte";
  import type { Datum, PinItem } from "../lib/api";
  import {
    DATUM_SHORT,
    formatCoord,
    fromWgs84,
    isValidLatLng,
    parseCoordText,
    toWgs84,
  } from "../lib/geo";
  import Segmented from "./Segmented.svelte";

  const st = $derived(app.settings);
  const isPinActive = $derived(app.active && app.snapshot.mode === "pin");
  const activeWgs = $derived(
    isPinActive && app.snapshot.position ? app.snapshot.position : st.pinPosition,
  );
  const displayPos = $derived(fromWgs84(activeWgs, st.pinDatum));

  let quickInput = $state("");
  let lngText = $state("");
  let latText = $state("");
  let saveName = $state("");
  let editingField = $state(false);
  let saving = $state(false);

  let renamingId = $state<string | null>(null);
  let renameText = $state("");

  // Sync lat/lng text boxes whenever the active target or datum changes (unless typing).
  $effect(() => {
    const p = displayPos;
    if (!editingField) {
      lngText = p.lng.toFixed(6);
      latText = p.lat.toFixed(6);
    }
  });

  function applyQuickInput() {
    const raw = parseCoordText(quickInput);
    if (!raw) {
      app.toast("error", "无法识别坐标，请输入如 116.3576, 39.9608");
      return;
    }
    const wgs = toWgs84(raw, st.pinDatum);
    quickInput = "";
    void app.setPinTarget(wgs, null, null);
  }

  function applyLngLat() {
    editingField = false;
    const lng = Number(lngText.trim());
    const lat = Number(latText.trim());
    const p = { lat, lng };
    if (!isValidLatLng(p)) {
      lngText = displayPos.lng.toFixed(6);
      latText = displayPos.lat.toFixed(6);
      app.toast("error", "坐标超出有效范围（纬度 -90..90，经度 -180..180）");
      return;
    }
    const prev = displayPos;
    if (Math.abs(prev.lat - lat) < 1e-7 && Math.abs(prev.lng - lng) < 1e-7) return;
    const wgs = toWgs84(p, st.pinDatum);
    void app.setPinTarget(wgs, null, null);
  }

  async function saveCurrentPin() {
    if (saving) return;
    const name = saveName.trim() || `点位 ${app.pins.length + 1}`;
    saving = true;
    try {
      await app.createPin(name, displayPos, st.pinDatum);
      saveName = "";
    } catch (e) {
      app.toast("error", (e as Error).message ?? String(e));
    } finally {
      saving = false;
    }
  }

  function pickSaved(item: PinItem) {
    void app.setPinTarget(item.position, item.name, item.id);
  }

  function startRename(item: PinItem) {
    renamingId = item.id;
    renameText = item.name;
  }

  async function commitRename(id: string) {
    const next = renameText.trim();
    renamingId = null;
    if (!next) return;
    try {
      await app.renamePin(id, next);
    } catch (e) {
      app.toast("error", (e as Error).message ?? String(e));
    }
  }

  async function removePin(item: PinItem) {
    try {
      await app.deletePin(item.id);
      app.toast("info", `已删除「${item.name}」`);
    } catch (e) {
      app.toast("error", (e as Error).message ?? String(e));
    }
  }
</script>

<section class="card panel" aria-labelledby="pin-input-title">
  <div class="head-row">
    <h2 class="card-title" id="pin-input-title">坐标录入</h2>
    <span class="hint">{isPinActive ? "修改后实时生效" : "支持地图点选或手动录入"}</span>
  </div>

  <div class="row">
    <span class="label">坐标系</span>
    <Segmented
      size="sm"
      label="坐标系"
      value={st.pinDatum}
      options={[
        { value: "gcj02" as Datum, label: "高德/腾讯", title: "GCJ-02（国内高德/腾讯/苹果地图）" },
        { value: "bd09" as Datum, label: "百度", title: "BD-09（百度地图坐标拾取器）" },
        { value: "wgs84" as Datum, label: "GPS", title: "WGS-84（原始 GPS 坐标）" },
      ]}
      onchange={(v) => app.update({ pinDatum: v })}
    />
  </div>

  <div class="paste-row">
    <input
      class="input mono"
      type="text"
      bind:value={quickInput}
      placeholder="粘贴 经度,纬度（如 116.3576, 39.9608）"
      onkeydown={(e) => {
        if (e.key === "Enter") applyQuickInput();
      }}
    />
    <button class="btn sm" onclick={applyQuickInput} disabled={!quickInput.trim()}>定位</button>
  </div>

  <div class="coord-grid">
    <label class="field">
      <span>经度 (Lng)</span>
      <input
        class="input mono"
        type="text"
        inputmode="decimal"
        bind:value={lngText}
        onfocus={() => (editingField = true)}
        onblur={applyLngLat}
        onkeydown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        }}
      />
    </label>
    <label class="field">
      <span>纬度 (Lat)</span>
      <input
        class="input mono"
        type="text"
        inputmode="decimal"
        bind:value={latText}
        onfocus={() => (editingField = true)}
        onblur={applyLngLat}
        onkeydown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        }}
      />
    </label>
  </div>

  <div class="save-row">
    <input
      class="input"
      type="text"
      bind:value={saveName}
      maxlength={40}
      placeholder="给当前坐标起个名字（如：图书馆）"
      onkeydown={(e) => {
        if (e.key === "Enter") void saveCurrentPin();
      }}
    />
    <button class="btn primary sm" onclick={() => void saveCurrentPin()} disabled={saving}>
      收藏
    </button>
  </div>
</section>

<section class="card panel list-card" aria-labelledby="pin-list-title">
  <div class="head-row">
    <h2 class="card-title" id="pin-list-title">常用点位（{app.pins.length}）</h2>
    <span class="hint">点击即可{isPinActive ? "实时切换" : "选中"}</span>
  </div>

  {#if app.pins.length === 0}
    <p class="empty">还没有收藏的点位。在左侧地图点选或上方录入坐标后点「收藏」，方便下次一键定位（CLI 也可通过名称调用）。</p>
  {:else}
    <ul class="pin-list">
      {#each app.pins as item (item.id)}
        {@const selected = st.pinId === item.id}
        <li class="pin-item" class:selected>
          {#if renamingId === item.id}
            <input
              class="input rename-input"
              type="text"
              bind:value={renameText}
              maxlength={40}
              onblur={() => void commitRename(item.id)}
              onkeydown={(e) => {
                if (e.key === "Enter") void commitRename(item.id);
                else if (e.key === "Escape") renamingId = null;
              }}
            />
          {:else}
            <button class="pin-pick" onclick={() => pickSaved(item)}>
              <span class="pin-top">
                <span class="pin-name">{item.name}</span>
                <span class="pin-datum">{DATUM_SHORT[item.sourceDatum]}</span>
              </span>
              <span class="pin-coord num">{formatCoord(item.sourcePosition, 5)}</span>
            </button>
            <div class="pin-actions">
              <button class="icon-act" onclick={() => startRename(item)} title="重命名" aria-label="重命名">
                改名
              </button>
              <button class="icon-act danger" onclick={() => void removePin(item)} title="删除" aria-label="删除">
                删除
              </button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .panel {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .list-card {
    flex: 1;
    min-height: 180px;
  }
  .head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .hint {
    font-size: 11.5px;
    color: var(--muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .row :global(.seg) {
    flex: 1;
  }
  .label {
    font-size: 12.5px;
    color: var(--fg-2);
    width: 46px;
    flex-shrink: 0;
  }
  .paste-row,
  .save-row {
    display: flex;
    gap: 6px;
  }
  .paste-row .input,
  .save-row .input {
    flex: 1;
    min-width: 0;
  }
  .paste-row .btn,
  .save-row .btn {
    height: 32px;
    padding: 0 12px;
  }
  .coord-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .coord-grid .input {
    width: 100%;
    min-width: 0;
  }
  .mono {
    font-family: var(--mono);
    font-size: 12px;
  }
  .empty {
    margin: 8px 0;
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--muted);
  }
  .pin-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow: auto;
    min-height: 0;
    scrollbar-width: thin;
  }
  .pin-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--panel-2);
    transition: border-color 0.12s, background 0.12s;
  }
  .pin-item:hover {
    border-color: var(--line-strong);
  }
  .pin-item.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .pin-pick {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: 2px 2px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pin-top {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pin-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pin-datum {
    font-size: 10px;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--panel);
    border: 1px solid var(--line);
    color: var(--muted);
    flex: none;
  }
  .pin-coord {
    font-size: 11.5px;
    color: var(--fg-2);
  }
  .pin-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }
  .icon-act {
    border: 0;
    background: transparent;
    padding: 3px 6px;
    border-radius: 6px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .icon-act:hover {
    background: var(--panel);
    color: var(--fg);
  }
  .icon-act.danger:hover {
    color: var(--danger);
  }
  .rename-input {
    flex: 1;
    height: 28px;
    font-size: 13px;
  }
</style>
