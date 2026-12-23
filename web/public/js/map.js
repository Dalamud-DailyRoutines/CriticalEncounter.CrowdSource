import { state, elements, getServerNowSeconds, getEventKey } from "./state.js";
import { t, formatRelativeTime, formatAbsoluteTime, formatTimeOfDay } from "./i18n.js";
import {
  getCopyProfile,
  getEventCooldownStatus,
  getLocalizedEventName,
  getLinkedCopyGroup,
  getLinkedGroupEntries,
  getEventLastSeen
} from "./rules.js";

const MAP_SIZE = 2048;
const MAP_COORDINATE_SCALE = 41;
const RING_CIRCUMFERENCE = 94.2478;

let resizeTimer = 0;
let loadingAreaID = null;
let loadingPromise = null;

function createLeafletMap() {
  const L = YZWF.eorzeaMap.L;
  const map = L.map(elements.mapCanvas, {
    attributionControl: false,
    crs: L.CRS.Simple,
    inertiaMaxSpeed: 5_000,
    maxBounds: [[-MAP_SIZE, -MAP_SIZE], [MAP_SIZE * 2, MAP_SIZE * 2]],
    maxBoundsViscosity: 0.6,
    maxZoom: 3,
    minZoom: -3,
    zoomSnap: 0,
    zoomDelta: 0.5,
    zoomControl: false
  });
  map.fitBounds([[0, 0], [MAP_SIZE, MAP_SIZE]], {
    ...getViewportPadding(),
    animate: false
  });
  return map;
}

function toLatLng(mapX, mapY) {
  const pixel = value => (value - 1) / MAP_COORDINATE_SCALE * MAP_SIZE;
  return YZWF.eorzeaMap.xy(pixel(mapX), pixel(mapY));
}

function getViewportPadding() {
  const topbar = document.querySelector(".hud-topbar");
  const topOffset = topbar ? Math.ceil(topbar.getBoundingClientRect().bottom) + 12 : 128;
  const mobile = window.innerWidth <= 960;
  if (mobile) {
    const drawerHeight = state.drawerCollapsed
      ? 0
      : elements.inspectorDrawer?.getBoundingClientRect().height || Math.round(window.innerHeight * 0.44);
    return {
      paddingTopLeft: [12, topOffset],
      paddingBottomRight: [12, drawerHeight + 68]
    };
  }
  const drawerWidth = state.drawerCollapsed
    ? 0
    : elements.inspectorDrawer?.getBoundingClientRect().width || 440;
  return {
    paddingTopLeft: [20, topOffset],
    paddingBottomRight: [drawerWidth + 32, 64]
  };
}

export function fitMapToViewport(animate = false) {
  if (!state.map)
    return;
  state.map.invalidateSize({ pan: false });
  state.map.fitBounds([[0, 0], [MAP_SIZE, MAP_SIZE]], {
    ...getViewportPadding(),
    animate
  });
}

export function initLiveMap() {
  elements.mapZoomIn?.addEventListener("click", () => state.map?.zoomIn());
  elements.mapZoomOut?.addEventListener("click", () => state.map?.zoomOut());
  elements.mapResetView?.addEventListener("click", () => fitMapToViewport(true));

  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!state.articleID && state.map)
        state.map.invalidateSize({ pan: false });
    }, 120);
  });
}

function clearMapMarkers() {
  for (const entry of state.mapLayers.values())
    entry.marker.remove();
  state.mapLayers.clear();
}

function setMapStatus(text) {
  elements.mapStatus.textContent = text;
  elements.mapStatus.hidden = false;
  elements.mapCanvas.setAttribute("aria-busy", "true");
}

function clearMapStatus() {
  elements.mapStatus.hidden = true;
  elements.mapCanvas.removeAttribute("aria-busy");
}

async function ensureAreaMapLoaded(area) {
  const L = YZWF.eorzeaMap.L;
  const map = state.map ?? createLeafletMap();
  state.map = map;

  if (state.mapAreaID === area.mapID && state.mapImageOverlay && loadingAreaID === null) {
    clearMapStatus();
    map.invalidateSize({ pan: false });
    return map;
  }

  if (loadingAreaID === area.mapID && loadingPromise) {
    return loadingPromise;
  }

  const requestToken = ++state.mapRequestToken;
  loadingAreaID = area.mapID;
  setMapStatus(t("mapLoading"));

  const mapUrl = `/assets/eorzea-map/maps/${area.mapID}.webp`;
  const backdrop = document.querySelector("#mapBackdrop");
  if (backdrop)
    backdrop.style.backgroundImage = `url("${mapUrl}")`;

  const overlay = L.imageOverlay(
    mapUrl,
    [[0, 0], [MAP_SIZE, MAP_SIZE]],
    { interactive: false, className: "ce-map-image" }
  );

  const loaded = new Promise((resolve, reject) => {
    overlay.once("load", resolve);
    overlay.once("error", () => reject(new Error(`Failed to load map ${area.mapID}`)));
  });

  state.mapImageOverlay?.remove();
  state.mapImageOverlay = overlay;
  overlay.addTo(map).bringToBack();

  const img = overlay.getElement();
  const ready = img && img.complete && img.naturalWidth > 0 ? Promise.resolve() : loaded;

  loadingPromise = (async () => {
    try {
      await ready;
    } catch (error) {
      if (requestToken === state.mapRequestToken) {
        state.mapAreaID = null;
        loadingAreaID = null;
        loadingPromise = null;
        elements.mapStatus.textContent = t("mapLoadError");
        elements.mapCanvas.removeAttribute("aria-busy");
      }
      throw error;
    }

    if (requestToken !== state.mapRequestToken)
      return null;

    state.mapAreaID = area.mapID;
    loadingAreaID = null;
    loadingPromise = null;
    clearMapStatus();
    fitMapToViewport(false);
    return map;
  })();

  return loadingPromise;
}

function resolveLinkedPrediction(area, catalogEvent, viewInstance, profile) {
  const group = getLinkedCopyGroup(profile, area, catalogEvent);
  if (!group || !viewInstance)
    return null;

  const entries = getLinkedGroupEntries(area, group);
  const records = entries.map(event => ({ event, lastSeen: getEventLastSeen(area, event, viewInstance) }));
  const latest = records
    .filter(item => item.lastSeen)
    .reduce((current, item) => !current || item.lastSeen.lastSpawnedAt > current.lastSeen.lastSpawnedAt ? item : current, null);
  if (!latest)
    return { kind: "linked", minutes: null, progress: 0, label: t("naturalOccurrence") };

  const now = getServerNowSeconds();
  const tolerance = (group.predictionToleranceMinutes ?? group.intervalMinutes + 5) * 60;
  if (now > latest.lastSeen.lastSpawnedAt + tolerance)
    return { kind: "linked", minutes: null, progress: 0, label: t("naturalOccurrence") };

  const latestIndex = records.indexOf(latest);
  const nextIndex = (latestIndex + 1) % records.length;
  if (entries[nextIndex] !== catalogEvent)
    return { kind: "linked", minutes: null, progress: 0, label: formatRelativeTime(records[entries.indexOf(catalogEvent)]?.lastSeen?.lastSpawnedAt ?? latest.lastSeen.lastSpawnedAt) };

  const refreshAt = latest.lastSeen.lastSpawnedAt + group.intervalMinutes * 60;
  const total = Math.max(1, group.intervalMinutes * 60);
  const elapsed = Math.max(0, now - latest.lastSeen.lastSpawnedAt);
  const minutes = Math.max(1, Math.ceil((refreshAt - now) / 60));
  return {
    kind: "linked-next",
    minutes,
    progress: Math.min(1, elapsed / total),
    label: `${t("statusCooldown", { minutes })} · ${t("futureRefreshAt", { time: formatTimeOfDay(refreshAt) })}`
  };
}

function getMarkerState(area, catalogEvent, viewInstance, profile) {
  if (!viewInstance) {
    return {
      kind: "idle",
      minutes: null,
      progress: 0,
      label: `${catalogEvent.mapPosition.x.toFixed(1)}, ${catalogEvent.mapPosition.y.toFixed(1)}`
    };
  }

  const linked = resolveLinkedPrediction(area, catalogEvent, viewInstance, profile);
  if (linked)
    return linked;

  const status = getEventCooldownStatus(area, catalogEvent, viewInstance, profile);
  if (status.kind === "ready") {
    return {
      kind: "ready",
      minutes: null,
      progress: 1,
      label: status.event
        ? `${t("statusReady")} · ${formatRelativeTime(status.event.lastSpawnedAt)}`
        : t("statusReady")
    };
  }
  if (status.kind === "cooldown") {
    const minutes = Math.max(1, Math.ceil((status.readyAt - getServerNowSeconds()) / 60));
    return {
      kind: "cooldown",
      minutes,
      progress: Math.min(1, Math.max(0.04, status.progress ?? 0)),
      label: t("statusCooldown", { minutes })
    };
  }
  if (status.event) {
    return {
      kind: "last-seen",
      minutes: null,
      progress: 0,
      label: `${formatRelativeTime(status.event.lastSpawnedAt)} · ${formatAbsoluteTime(status.event.lastSpawnedAt)}`
    };
  }
  return {
    kind: "unknown",
    minutes: null,
    progress: 0,
    label: t("statusNoRecord")
  };
}

function buildMarkerHtml(catalogEvent, markerState, eventName, focused) {
  const iconHtml = catalogEvent.iconID
    ? `<img src="/assets/icons/${catalogEvent.iconID}.png" alt="" width="18" height="18" class="hud-pin-icon">`
    : "";

  if (markerState.kind === "ready") {
    return `
      <div class="hud-pin hud-pin--ready${focused ? " is-focused" : ""}">
        <span class="hud-pin-pulse" aria-hidden="true"></span>
        <span class="hud-pin-core">${iconHtml}</span>
        <span class="hud-pin-tag">${escapeHtml(eventName)}</span>
      </div>`;
  }

  if (markerState.kind === "cooldown" || markerState.kind === "linked-next") {
    const offset = (RING_CIRCUMFERENCE * (1 - markerState.progress)).toFixed(2);
    const mod = markerState.kind === "linked-next" ? "hud-pin--linked" : "hud-pin--cooldown";
    return `
      <div class="hud-pin ${mod}${focused ? " is-focused" : ""}">
        <span class="hud-pin-ring">
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <circle class="hud-ring-track" cx="18" cy="18" r="15"></circle>
            <circle class="hud-ring-fill" cx="18" cy="18" r="15" stroke-dasharray="${RING_CIRCUMFERENCE}" stroke-dashoffset="${offset}"></circle>
          </svg>
          <span class="hud-pin-mins">${markerState.minutes}m</span>
        </span>
      </div>`;
  }

  const mod = markerState.kind === "linked"
    ? "hud-pin--linked-idle"
    : markerState.kind === "last-seen"
      ? "hud-pin--seen"
      : "hud-pin--unknown";

  return `
    <div class="hud-pin ${mod}${focused ? " is-focused" : ""}">
      <span class="hud-pin-core">${iconHtml}</span>
    </div>`;
}

function buildTooltipHtml(catalogEvent, eventName, markerState) {
  const coords = `X:${catalogEvent.mapPosition.x.toFixed(1)} Y:${catalogEvent.mapPosition.y.toFixed(1)}`;
  return `
    <div class="ce-tip">
      <div class="ce-tip-top">
        <span class="ce-tip-name">${escapeHtml(eventName)}</span>
        <span class="ce-tip-coords">${coords}</span>
      </div>
      <div class="ce-tip-status ce-tip-status--${markerState.kind}">${escapeHtml(markerState.label)}</div>
    </div>`;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderMapLegend(area, contentLanguageCode, counts) {
  if (!elements.mapLegendArea || !elements.mapLegendCounts)
    return;
  const areaName = area.localizedNames[contentLanguageCode] ?? area.name;
  elements.mapLegendArea.textContent = areaName;

  const items = [
    ["ready", t("statusReady"), counts.ready],
    ["cooldown", t("statusColumn"), counts.cooldown],
    ["unknown", t("statusNoRecord"), counts.unknown]
  ];
  const fragment = document.createDocumentFragment();
  for (const [kind, label, count] of items) {
    const item = document.createElement("span");
    item.className = `legend-chip legend-chip--${kind}`;
    const dot = document.createElement("i");
    dot.className = "legend-dot";
    item.append(dot, document.createTextNode(`${label} ${count}`));
    fragment.append(item);
  }
  elements.mapLegendCounts.replaceChildren(fragment);
}

export async function syncLiveMap(area, viewInstance, contentLanguageCode, onMarkerSelect) {
  if (!area || state.articleID)
    return;

  let map;
  try {
    map = await ensureAreaMapLoaded(area);
  } catch (error) {
    console.error(error);
    return;
  }
  if (!map)
    return;

  clearMapMarkers();

  const L = YZWF.eorzeaMap.L;
  const profile = getCopyProfile(area.gameplay);
  const counts = { ready: 0, cooldown: 0, unknown: 0 };

  for (const catalogEvent of area.events) {
    if (!catalogEvent.mapPosition)
      continue;

    const eventKey = getEventKey(area, catalogEvent);
    const eventName = getLocalizedEventName(catalogEvent, contentLanguageCode);
    const markerState = getMarkerState(area, catalogEvent, viewInstance, profile);

    if (markerState.kind === "ready")
      counts.ready += 1;
    else if (markerState.kind === "cooldown" || markerState.kind === "linked-next")
      counts.cooldown += 1;
    else
      counts.unknown += 1;

    const focused = state.focusedEventKey === eventKey;
    const icon = L.divIcon({
      className: "hud-pin-wrapper",
      html: buildMarkerHtml(catalogEvent, markerState, eventName, focused),
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });

    const marker = L.marker(toLatLng(catalogEvent.mapPosition.x, catalogEvent.mapPosition.y), {
      icon,
      zIndexOffset: focused ? 900 : markerState.kind === "ready" ? 500 : markerState.kind === "cooldown" || markerState.kind === "linked-next" ? 300 : 100
    });

    marker.bindTooltip(buildTooltipHtml(catalogEvent, eventName, markerState), {
      className: "ce-map-tooltip",
      direction: "top",
      offset: [0, -22]
    });

    marker.on("click", () => onMarkerSelect?.(eventKey, catalogEvent));
    marker.addTo(map);
    state.mapLayers.set(eventKey, { marker, catalogEvent, area });
  }

  renderMapLegend(area, contentLanguageCode, counts);
}

export function focusMapEvent(area, catalogEvent) {
  if (!state.map || !catalogEvent?.mapPosition)
    return;

  const eventKey = getEventKey(area, catalogEvent);
  state.focusedEventKey = eventKey;

  for (const [key, entry] of state.mapLayers) {
    const el = entry.marker.getElement()?.querySelector(".hud-pin");
    if (el)
      el.classList.toggle("is-focused", key === eventKey);
    entry.marker.setZIndexOffset(key === eventKey ? 900 : 200);
  }

  const target = state.mapLayers.get(eventKey);
  if (!target)
    return;

  const latLng = toLatLng(catalogEvent.mapPosition.x, catalogEvent.mapPosition.y);
  const nextZoom = Math.max(state.map.getZoom(), -0.5);

  const mobile = window.innerWidth <= 960;
  const point = state.map.project(latLng, nextZoom);
  const drawerWidth = state.drawerCollapsed
    ? 0
    : elements.inspectorDrawer?.getBoundingClientRect().width || 440;
  const offsetX = mobile || state.drawerCollapsed ? 0 : Math.round(drawerWidth / 2);
  const offsetY = mobile && !state.drawerCollapsed ? 120 : -24;
  const adjustedLatLng = state.map.unproject(point.add([offsetX, offsetY]), nextZoom);

  state.map.flyTo(adjustedLatLng, nextZoom, { duration: 0.45, easeLinearity: 0.25 });
  target.marker.openTooltip();
}
