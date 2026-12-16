<script lang="ts">
  import {
    api,
    DEFAULT_ROUTE_ADJUST,
    isRouteAdjusted,
    type RouteAdjust,
    type RouteView,
  } from "../lib/api";
  import { app } from "../lib/store.svelte";
  import { lengthText } from "../lib/format";
  import RouteMap from "./RouteMap.svelte";

  let dialog: HTMLDialogElement | undefined = $state();
  let draft = $state<RouteAdjust>({ ...DEFAULT_ROUTE_ADJUST });
  let preview = $state<RouteView | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const baseRoute = $derived(app.selectedRoute);
  const adjusted = $derived(isRouteAdjusted(draft));

  export function open() {
    draft = { ...(app.settings.routeAdjust ?? DEFAULT_ROUTE_ADJUST) };
    preview = baseRoute ?? null;
    dialog?.showModal();
    refresh(0);
  }

  function refresh(delay = 80) {
    clearTimeout(timer);
    const id = baseRoute?.id;
    if (!id) return;
    timer = setTimeout(async () => {
      try {
        preview = await api.previewAdjustedRoute(id, { ...draft });
      } catch {
        // Keep last preview on transient errors
      }
    }, delay);
  }

  function patch(p: Partial<RouteAdjust>) {
    draft = { ...draft, ...p };
    refresh();
  }

  function reset() {
    draft = { ...DEFAULT_ROUTE_ADJUST };
    refresh(0);
  }

  function save() {
    app.update({ routeAdjust: { ...draft } });
    dialog?.close();
  }

  const baseLap = $derived(
    baseRoute ? (baseRoute.autoClosed ? baseRoute.lapClosedM : baseRoute.lapOutAndBackM) : 0,
  );
  const nextLap = $derived(
    preview ? (preview.autoClosed ? preview.lapClosedM : preview.lapOutAndBackM) : baseLap,
  );
</script>

<dialog class="modal" bind:this={dialog} aria-labelledby="adjust-title" closedby="any">
  <div class="modal-head">
    <h2 id="adjust-title">路线位置微调</h2>
    <button class="btn icon ghost" aria-label="关闭" onclick={() => dialog?.close()}>✕</button>
  </div>
  <div class="modal-body layout">
    <div class="left">
      <p class="hint">
        用于修正路线整体偏移或贴边跑出操场的问题（单位：米）。虚线为原始路线，实线为调整后路线。
      </p>

      <div class="group">
        <h3>整体平移</h3>
        <label class="ctrl">
          <span>南北平移 <small>正北 / 负南</small></span>
          <div class="slider">
            <input
              type="range"
              min="-30"
              max="30"
              step="0.5"
              value={draft.latOffsetM}
              oninput={(e) => patch({ latOffsetM: Number(e.currentTarget.value) })}
            />
            <span class="val num">{draft.latOffsetM > 0 ? `+${draft.latOffsetM}` : draft.latOffsetM} m</span>
          </div>
        </label>
        <label class="ctrl">
          <span>东西平移 <small>正东 / 负西</small></span>
          <div class="slider">
            <input
              type="range"
              min="-30"
              max="30"
              step="0.5"
              value={draft.lngOffsetM}
              oninput={(e) => patch({ lngOffsetM: Number(e.currentTarget.value) })}
            />
            <span class="val num">{draft.lngOffsetM > 0 ? `+${draft.lngOffsetM}` : draft.lngOffsetM} m</span>
          </div>
        </label>
      </div>

      <div class="group">
        <h3>整体内缩</h3>
        <label class="ctrl">
          <span>向中心收缩</span>
          <div class="slider">
            <input
              type="range"
              min="0"
              max="20"
              step="0.5"
              value={draft.insetM}
              oninput={(e) => patch({ insetM: Number(e.currentTarget.value) })}
            />
            <span class="val num">{draft.insetM} m</span>
          </div>
        </label>
      </div>

      <div class="group">
        <h3>单边内缩</h3>
        <div class="grid2">
          <label class="ctrl">
            <span>北侧（上）</span>
            <div class="slider">
              <input
                type="range"
                min="0"
                max="20"
                step="0.5"
                value={draft.topInsetM}
                oninput={(e) => patch({ topInsetM: Number(e.currentTarget.value) })}
              />
              <span class="val num">{draft.topInsetM} m</span>
            </div>
          </label>
          <label class="ctrl">
            <span>南侧（下）</span>
            <div class="slider">
              <input
                type="range"
                min="0"
                max="20"
                step="0.5"
                value={draft.bottomInsetM}
                oninput={(e) => patch({ bottomInsetM: Number(e.currentTarget.value) })}
              />
              <span class="val num">{draft.bottomInsetM} m</span>
            </div>
          </label>
          <label class="ctrl">
            <span>西侧（左）</span>
            <div class="slider">
              <input
                type="range"
                min="0"
                max="20"
                step="0.5"
                value={draft.leftInsetM}
                oninput={(e) => patch({ leftInsetM: Number(e.currentTarget.value) })}
              />
              <span class="val num">{draft.leftInsetM} m</span>
            </div>
          </label>
          <label class="ctrl">
            <span>东侧（右）</span>
            <div class="slider">
              <input
                type="range"
                min="0"
                max="20"
                step="0.5"
                value={draft.rightInsetM}
                oninput={(e) => patch({ rightInsetM: Number(e.currentTarget.value) })}
              />
              <span class="val num">{draft.rightInsetM} m</span>
            </div>
          </label>
        </div>
      </div>
    </div>

    <div class="right">
      <div class="pv">
        {#if preview}
          <RouteMap
            points={preview.preview}
            reference={adjusted && baseRoute ? baseRoute.preview : null}
            closed={preview.autoClosed}
          />
        {:else}
          <div class="pv-empty">无可用路线</div>
        {/if}
      </div>
      {#if baseRoute}
        <div class="pvfacts">
          <span>路线：<b>{baseRoute.name}</b></span>
          <span>
            每圈：
            {#if adjusted && Math.abs(nextLap - baseLap) >= 1}
              <span class="num muted">{lengthText(baseLap)}</span> → <b class="num">{lengthText(nextLap)}</b>
            {:else}
              <b class="num">{lengthText(nextLap)}</b>
            {/if}
          </span>
        </div>
      {/if}
    </div>
  </div>
  <div class="modal-foot">
    <button class="btn ghost reset" disabled={!adjusted} onclick={reset}>恢复默认</button>
    <button class="btn" onclick={() => dialog?.close()}>取消</button>
    <button class="btn primary" onclick={save}>保存</button>
  </div>
</dialog>

<style>
  dialog {
    width: 820px;
  }
  .layout {
    display: grid;
    grid-template-columns: 340px 1fr;
    gap: 18px;
  }
  .left {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
    line-height: 1.45;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--panel-2);
    border: 1px solid var(--line);
  }
  h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
  }
  .ctrl {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .ctrl small {
    color: var(--muted);
    font-size: 11px;
    margin-left: 4px;
  }
  .slider {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .slider input[type="range"] {
    flex: 1;
    min-width: 0;
    accent-color: var(--accent);
  }
  .val {
    width: 48px;
    text-align: right;
    font-size: 12px;
    color: var(--fg);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 12px;
  }
  .grid2 .val {
    width: 38px;
  }
  .right {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pv {
    height: 360px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--line);
  }
  .pv-empty {
    display: grid;
    place-items: center;
    height: 100%;
    color: var(--muted);
    background: var(--map-bg);
  }
  .pvfacts {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .muted {
    color: var(--muted);
    text-decoration: line-through;
  }
  .reset {
    margin-right: auto;
  }
</style>
