export const TRACK_ACTIVE_WINDOW_SECONDS = 20 * 60;

export const state = {
  regions: [],
  dataCenters: [],
  languages: [],
  catalog: null,
  instances: new Map(),
  uiLanguageCode: "zh",
  selectedRegionID: null,
  selectedZoneServerID: null,
  selectedTrackIDs: new Map(),
  socket: null,
  reconnectAttempt: 0,
  reconnectTimer: 0,
  serverOffsetMS: 0,
  lastUpdateAt: 0,
  hasSnapshot: false,
  nextDetailExpiryAt: 0,
  sort: "recent",
  eventSort: "desc",
  eventSearch: "",
  eventFilter: "all",
  instanceSearch: "",
  articleID: null,
  selectedAreaCode: null,
  selectionFromURL: false,
  focusedEventKey: null,
  drawerCollapsed: false,
  instancePopoverOpen: false,
  map: null,
  mapImageOverlay: null,
  mapAreaID: null,
  mapLayers: new Map(),
  mapRequestToken: 0,
  copyToastTimer: 0,
  theme: "dark"
};

export const elements = {
  articleContent: document.querySelector("#articleContent"),
  articleView: document.querySelector("#articleView"),
  activeCount: document.querySelector("#activeCount"),
  totalCount: document.querySelector("#totalCount"),
  areaList: document.querySelector("#areaList"),
  areaSwitcherHost: document.querySelector("#areaSwitcherHost"),
  backToTrackerBtn: document.querySelector("#backToTrackerBtn"),
  connectionStatus: document.querySelector("#connectionStatus"),
  copyInstanceIdBtn: document.querySelector("#copyInstanceIdBtn"),
  copyShareLinkBtn: document.querySelector("#copyShareLinkBtn"),
  copyToast: document.querySelector("#copyToast"),
  detailActions: document.querySelector("#detailActions"),
  detailHeading: document.querySelector("#detailHeading"),
  drawerToggle: document.querySelector("#drawerToggle"),
  emptyPickInstanceBtn: document.querySelector("#emptyPickInstanceBtn"),
  emptyState: document.querySelector("#emptyState"),
  emptyStateText: document.querySelector("#emptyStateText"),
  inspectorDrawer: document.querySelector("#inspectorDrawer"),
  instanceConflict: document.querySelector("#instanceConflict"),
  instanceConflictWarning: document.querySelector("#instanceConflictWarning"),
  instanceList: document.querySelector("#instanceList"),
  instanceMeta: document.querySelector("#instanceMeta"),
  instancePickerTrigger: document.querySelector("#instancePickerTrigger"),
  instancePopover: document.querySelector("#instancePopover"),
  instanceSearch: document.querySelector("#instanceSearch"),
  instanceSearchClear: document.querySelector("#instanceSearchClear"),
  instanceStatusBadge: document.querySelector("#instanceStatusBadge"),
  instanceTrackSelector: document.querySelector("#instanceTrackSelector"),
  mapCanvas: document.querySelector("#mapCanvas"),
  mapLegendArea: document.querySelector("#mapLegendArea"),
  mapLegendCounts: document.querySelector("#mapLegendCounts"),
  mapResetView: document.querySelector("#mapResetView"),
  mapStage: document.querySelector("#mapStage"),
  mapStatus: document.querySelector("#mapStatus"),
  mapZoomIn: document.querySelector("#mapZoomIn"),
  mapZoomOut: document.querySelector("#mapZoomOut"),
  quickInstanceList: document.querySelector("#quickInstanceList"),
  regionSelect: document.querySelector("#regionSelect"),
  sortControl: document.querySelector("#sortControl"),
  tacticalBar: document.querySelector("#tacticalBar"),
  themeToggle: document.querySelector("#themeToggle"),
  uiLanguageSelect: document.querySelector("#uiLanguageSelect"),
  workspace: document.querySelector(".workspace")
};

export function getServerNowSeconds() {
  return Math.floor((Date.now() + state.serverOffsetMS) / 1000);
}

export function getSelectedRegion() {
  return state.regions.find(region => region.id === state.selectedRegionID);
}

export function getRegionIDForDataCenter(dataCenterID) {
  return state.dataCenters.find(entry => entry.id === dataCenterID)?.regionID;
}

export function getAreaStorageKey(serverGroup) {
  return `ce-crowdsource-area-${serverGroup}`;
}

export function getEventKey(area, catalogEvent) {
  return `${area.territoryID}:${catalogEvent.eventType}:${catalogEvent.eventID}`;
}

export function initTheme() {
  const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  state.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#081018" : "#eef2f6";
}

export function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  localStorage.setItem("ce-crowdsource-theme", state.theme);
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content = state.theme === "dark" ? "#081018" : "#eef2f6";
}

export function restorePreferences() {
  if (!state.selectionFromURL) {
    const storedRegionID = Number(localStorage.getItem("ce-crowdsource-region"));
    const legacyRegionID = getRegionIDForDataCenter(Number(localStorage.getItem("ce-crowdsource-data-center")));
    const candidate = state.regions.some(region => region.id === storedRegionID)
      ? storedRegionID
      : legacyRegionID;
    if (candidate)
      state.selectedRegionID = candidate;
  }

  const storedSort = localStorage.getItem("ce-crowdsource-instance-sort");
  if (storedSort === "recent" || storedSort === "server")
    state.sort = storedSort;

  const storedEventSort = localStorage.getItem("ce-crowdsource-event-sort");
  if (storedEventSort === "default" || storedEventSort === "desc" || storedEventSort === "asc")
    state.eventSort = storedEventSort;
}

export function restoreSelectionFromURL() {
  const regionMatch = location.pathname.match(/^\/region\/(\d+)(?:\/instance\/(\d+))?\/?$/);
  const legacyMatch = location.pathname.match(/^\/dc\/(\d+)(?:\/instance\/(\d+))?\/?$/);
  state.selectionFromURL = regionMatch !== null || legacyMatch !== null;
  if (regionMatch) {
    const regionID = Number(regionMatch[1]);
    if (state.regions.some(region => region.id === regionID))
      state.selectedRegionID = regionID;
    state.selectedZoneServerID = regionMatch[2] ? Number(regionMatch[2]) : null;
    return;
  }

  if (!legacyMatch) return;

  const regionID = getRegionIDForDataCenter(Number(legacyMatch[1]));
  if (regionID)
    state.selectedRegionID = regionID;
  state.selectedZoneServerID = legacyMatch[2] ? Number(legacyMatch[2]) : null;
}

export function updateURL() {
  const path = state.selectedZoneServerID === null
    ? `/region/${state.selectedRegionID}`
    : `/region/${state.selectedRegionID}/instance/${state.selectedZoneServerID}`;
  history.pushState(null, "", path);
}

export function getAreasForServerGroup(serverGroup) {
  return (state.catalog?.areas ?? []).filter(area => area.serverGroups.includes(serverGroup));
}
