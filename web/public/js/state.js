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
  map: null,
  mapImageOverlay: null,
  mapLayers: [],
  mapRequestToken: 0,
  copyToastTimer: 0,
  theme: "light"
};

export const elements = {
  articleContent: document.querySelector("#articleContent"),
  articleView: document.querySelector("#articleView"),
  activeCount: document.querySelector("#activeCount"),
  totalCount: document.querySelector("#totalCount"),
  areaList: document.querySelector("#areaList"),
  backToTrackerBtn: document.querySelector("#backToTrackerBtn"),
  connectionStatus: document.querySelector("#connectionStatus"),
  copyInstanceIdBtn: document.querySelector("#copyInstanceIdBtn"),
  copyShareLinkBtn: document.querySelector("#copyShareLinkBtn"),
  copyToast: document.querySelector("#copyToast"),
  regionSelect: document.querySelector("#regionSelect"),
  detailHeading: document.querySelector("#detailHeading"),
  emptyState: document.querySelector("#emptyState"),
  emptyStateText: document.querySelector("#emptyStateText"),
  instanceConflict: document.querySelector("#instanceConflict"),
  instanceConflictWarning: document.querySelector("#instanceConflictWarning"),
  instanceList: document.querySelector("#instanceList"),
  instanceMeta: document.querySelector("#instanceMeta"),
  instanceSearch: document.querySelector("#instanceSearch"),
  instanceSearchClear: document.querySelector("#instanceSearchClear"),
  instanceTrackSelector: document.querySelector("#instanceTrackSelector"),
  mapCanvas: document.querySelector("#mapCanvas"),
  mapDialog: document.querySelector("#mapDialog"),
  mapDialogClose: document.querySelector("#mapDialogClose"),
  mapDialogSubtitle: document.querySelector("#mapDialogSubtitle"),
  mapDialogTitle: document.querySelector("#mapDialogTitle"),
  mapStatus: document.querySelector("#mapStatus"),
  sortControl: document.querySelector("#sortControl"),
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

export function initTheme() {
  const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  state.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#0f1412" : "#f2f4f2";
}

export function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  localStorage.setItem("ce-crowdsource-theme", state.theme);
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content = state.theme === "dark" ? "#0f1412" : "#f2f4f2";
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
