import { state, elements, getServerNowSeconds } from "./state.js";
import { t, formatRelativeTime, formatAbsoluteTime } from "./i18n.js";
import { getCopyProfile, getEventCooldownStatus, getLocalizedEventName, getLinkedCopyGroup } from "./rules.js";

const MAP_SIZE = 2048;
const MAP_COORDINATE_SCALE = 41;

function createLeafletMap() {
  const L = YZWF.eorzeaMap.L;
  const map = L.map(elements.mapCanvas, {
    attributionControl: false,
    crs: L.CRS.Simple,
    inertiaMaxSpeed: 5_000,
    maxBounds: [[0, 0], [MAP_SIZE, MAP_SIZE]],
    maxBoundsViscosity: 1,
    maxZoom: 4,
    minZoom: -3,
    zoomSnap: 0,
    zoomControl: false
  });
  map.fitBounds([[0, 0], [MAP_SIZE, MAP_SIZE]]);
  return map;
}

function toLatLng(mapX, mapY) {
  const pixel = value => (value - 1) / MAP_COORDINATE_SCALE * MAP_SIZE;
  return YZWF.eorzeaMap.xy(pixel(mapX), pixel(mapY));
}

function tokenColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function initMapDialog() {
  elements.mapDialogClose.addEventListener("click", () => elements.mapDialog.close());
  elements.mapDialog.addEventListener("click", event => {
    if (event.target === elements.mapDialog)
      elements.mapDialog.close();
  });
  elements.mapDialog.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      elements.mapDialog.close();
    }
  });
  elements.mapDialog.addEventListener("close", () => {
    state.mapRequestToken += 1;
    clearMapSelection();
  });
}

export function clearMapSelection() {
  for (const layer of state.mapLayers)
    layer.remove();
  state.mapLayers = [];
  state.mapImageOverlay?.remove();
  state.mapImageOverlay = null;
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

async function loadMapImage(area) {
  const L = YZWF.eorzeaMap.L;
  const map = state.map ?? createLeafletMap();
  state.map = map;
  map.invalidateSize();
  clearMapSelection();

  const overlay = L.imageOverlay(
    `/assets/eorzea-map/maps/${area.mapID}.webp`,
    [[0, 0], [MAP_SIZE, MAP_SIZE]],
    { interactive: false }
  );
  const loaded = new Promise((resolve, reject) => {
    overlay.once("load", resolve);
    overlay.once("error", () => reject(new Error(`Failed to load map ${area.mapID}`)));
  });
  state.mapImageOverlay = overlay;
  overlay.addTo(map).bringToBack();
  await loaded;
  map.fitBounds([[0, 0], [MAP_SIZE, MAP_SIZE]], { animate: false });
  return map;
}

function getStatusKind(area, catalogEvent, instance, profile) {
  if (getLinkedCopyGroup(profile, area, catalogEvent))
    return "linked";
  return getEventCooldownStatus(area, catalogEvent, instance, profile).kind;
}

function statusColor(kind) {
  if (kind === "ready") return tokenColor("--teal");
  if (kind === "cooldown") return tokenColor("--amber");
  if (kind === "linked") return tokenColor("--accent");
  return tokenColor("--ink-muted");
}

function statusLabel(area, catalogEvent, instance, profile) {
  const status = getEventCooldownStatus(area, catalogEvent, instance, profile);
  if (status.kind === "ready")
    return t("statusReady");
  if (status.kind === "cooldown") {
    const minutes = Math.max(1, Math.ceil((status.readyAt - getServerNowSeconds()) / 60));
    return t("statusCooldown", { minutes });
  }
  if (status.event)
    return `${formatRelativeTime(status.event.lastSpawnedAt)} · ${formatAbsoluteTime(status.event.lastSpawnedAt)}`;
  return t("statusNoRecord");
}

function createStatusMarker(catalogEvent, kind, focused) {
  const L = YZWF.eorzeaMap.L;
  const marker = L.circleMarker(toLatLng(catalogEvent.mapPosition.x, catalogEvent.mapPosition.y), {
    radius: focused ? 8 : 6,
    weight: focused ? 3 : 2,
    color: tokenColor("--surface"),
    fillColor: statusColor(kind),
    fillOpacity: 1
  });
  state.mapLayers.push(marker);
  return marker;
}

export async function openEventMap(area, catalogEvent, eventName, instance, contentLanguageCode) {
  const requestToken = ++state.mapRequestToken;
  elements.mapDialogTitle.textContent = eventName;
  elements.mapDialogSubtitle.textContent = `${area.localizedNames[contentLanguageCode] ?? area.name} · ${catalogEvent.mapPosition.x.toFixed(1)}, ${catalogEvent.mapPosition.y.toFixed(1)}`;
  setMapStatus(t("mapLoading"));
  if (!elements.mapDialog.open)
    elements.mapDialog.showModal();

  try {
    const map = await loadMapImage(area);
    if (requestToken !== state.mapRequestToken)
      return;

    const profile = getCopyProfile(area.gameplay);
    for (const event of area.events) {
      if (!event.mapPosition)
        continue;

      const focused = event === catalogEvent;
      const kind = getStatusKind(area, event, instance, profile);
      const marker = createStatusMarker(event, kind, focused);
      marker.bindTooltip(
        `${getLocalizedEventName(event, contentLanguageCode)}<br>${statusLabel(area, event, instance, profile)}`,
        { className: "ce-map-tooltip", direction: "top", offset: [0, -8] }
      );
      marker.addTo(map);
      if (focused) {
        marker.bringToFront();
        marker.openTooltip();
      }
    }

    clearMapStatus();
  } catch (error) {
    console.error(error);
    if (requestToken !== state.mapRequestToken)
      return;
    clearMapSelection();
    elements.mapStatus.textContent = t("mapLoadError");
    elements.mapCanvas.removeAttribute("aria-busy");
  }
}

export async function openAreaMap(area, instance, contentLanguageCode) {
  const requestToken = ++state.mapRequestToken;
  const areaName = area.localizedNames[contentLanguageCode] ?? area.name;
  elements.mapDialogTitle.textContent = t("areaMapTitle", { area: areaName });
  renderLegend();
  setMapStatus(t("mapLoading"));
  if (!elements.mapDialog.open)
    elements.mapDialog.showModal();

  try {
    const map = await loadMapImage(area);
    if (requestToken !== state.mapRequestToken)
      return;

    const profile = getCopyProfile(area.gameplay);
    for (const event of area.events) {
      if (!event.mapPosition)
        continue;

      const eventName = getLocalizedEventName(event, contentLanguageCode);
      const kind = getStatusKind(area, event, instance, profile);
      const marker = createStatusMarker(event, kind, false);
      marker.bindTooltip(`${eventName}<br>${statusLabel(area, event, instance, profile)}`, {
        className: "ce-map-tooltip",
        direction: "top",
        offset: [0, -8]
      });
      marker.addTo(map);
      marker.on("click", () => openEventMap(area, event, eventName, instance, contentLanguageCode));
    }

    clearMapStatus();
  } catch (error) {
    console.error(error);
    if (requestToken !== state.mapRequestToken)
      return;
    clearMapSelection();
    elements.mapStatus.textContent = t("mapLoadError");
    elements.mapCanvas.removeAttribute("aria-busy");
  }
}

function renderLegend() {
  const fragment = document.createDocumentFragment();
  const items = [
    ["ready", t("statusReady")],
    ["cooldown", t("statusColumn")],
    ["linked", t("naturalOccurrence")],
    ["unknown", t("statusNoRecord")]
  ];
  for (const [kind, label] of items) {
    const item = document.createElement("span");
    item.className = "map-legend-item";
    const dot = document.createElement("i");
    dot.className = `map-legend-dot map-legend-dot--${kind}`;
    item.append(dot, document.createTextNode(label));
    fragment.append(item);
  }
  elements.mapDialogSubtitle.replaceChildren(fragment);
}
