import {
  state,
  elements,
  initTheme,
  toggleTheme,
  restorePreferences,
  restoreSelectionFromURL,
  updateURL
} from "./state.js";
import {
  t,
  restoreUILanguage,
  populateUILanguages,
  applyUILanguage,
  syncUILanguageSelects,
  getSelectedLanguage,
  getUILanguage
} from "./i18n.js";
import {
  connect,
  disconnect,
  reconnectNow,
  pruneExpiredInstances,
  setConnectionState,
  setRealtimeHandlers
} from "./realtime.js";
import {
  render,
  renderInstances,
  renderSummary,
  renderDetails,
  renderArticle,
  updateRelativeTimes,
  updateTrackConflictVisibility
} from "./render.js";
import { initMapDialog } from "./map.js";
import { copyTextToClipboard, showToast } from "./rules.js";

async function initialize() {
  marked.use(markedAlert());
  state.articleID = syncView();

  const [dataCenters, catalog] = await Promise.all([
    fetch("/assets/data-centers.json").then(response => response.json()),
    fetch("/assets/dynamic-event-catalog.json").then(response => response.json())
  ]);

  state.dataCenters = dataCenters.dataCenters;
  state.languages = dataCenters.languages;
  state.catalog = {
    ...catalog,
    areas: catalog.areas.map(area => ({
      ...area,
      events: [
        ...area.ces.map(ce => ({
          eventType: "CE",
          eventID: ce.ceID,
          iconID: ce.iconID,
          mapPosition: ce.mapPosition,
          order: ce.order,
          localizedNames: ce.localizedNames,
          triggerDescriptions: ce.triggerDescriptions
        })),
        ...area.fates.map(fate => ({
          eventType: "FATE",
          eventID: fate.fateID,
          iconID: fate.iconID,
          mapPosition: fate.mapPosition,
          order: fate.order,
          localizedNames: fate.localizedNames,
          triggerDescriptions: fate.triggerDescriptions
        }))
      ].sort((left, right) => left.order - right.order)
    }))
  };

  initTheme();
  restoreUILanguage();
  restoreSelectionFromURL();
  restorePreferences();
  populateUILanguages();
  applyUILanguage();
  populateDataCenters();
  setRealtimeHandlers({
    onInstancesChanged(shouldRenderDetails) {
      renderSummary();
      renderInstances();
      if (shouldRenderDetails)
        renderDetails();
    }
  });
  bindEvents();

  if (state.articleID) {
    renderArticle();
  } else {
    render();
    connect();
  }

  window.setInterval(tick, 10_000);
}

function syncView() {
  const match = location.pathname.match(/^\/articles\/(\d+)\/?$/);
  const articleID = match ? match[1] : null;
  elements.workspace.hidden = articleID !== null;
  elements.articleView.hidden = articleID === null;
  elements.connectionStatus.hidden = articleID !== null;
  return articleID;
}

function navigateTo(path) {
  disconnect();
  history.pushState(null, "", path);
  state.articleID = syncView();
  if (state.articleID) {
    window.scrollTo({ top: 0 });
    renderArticle();
  } else {
    render();
    connect();
  }
}

function tick() {
  pruneExpiredInstances();
  if (state.articleID) return;
  updateRelativeTimes();
  updateTrackConflictVisibility();
  renderInstances();
}

function bindEvents() {
  bindUILanguageSelect(elements.uiLanguageSelect);
  initMapDialog();

  for (const link of document.querySelectorAll(".brand, .nav-link"))
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      navigateTo(link.getAttribute("href"));
    });

  elements.backToTrackerBtn.addEventListener("click", () => navigateTo("/"));

  elements.dataCenterSelect.addEventListener("change", () => {
    state.selectedDataCenterID = Number(elements.dataCenterSelect.value);
    state.selectedZoneServerID = null;
    state.selectedTrackIDs.clear();
    state.instances.clear();
    state.hasSnapshot = false;
    localStorage.setItem("ce-crowdsource-data-center", String(state.selectedDataCenterID));
    updateURL();
    render();
    connect();
  });

  elements.sortControl.addEventListener("click", event => {
    const button = event.target.closest("[data-sort]");
    if (!button || button.dataset.sort === state.sort)
      return;
    state.sort = button.dataset.sort;
    localStorage.setItem("ce-crowdsource-instance-sort", state.sort);
    renderSummary();
    renderInstances();
  });

  elements.instanceSearch.addEventListener("input", () => {
    state.instanceSearch = elements.instanceSearch.value;
    elements.instanceSearchClear.hidden = state.instanceSearch === "";
    renderInstances();
  });

  elements.instanceSearchClear.addEventListener("click", () => {
    state.instanceSearch = "";
    elements.instanceSearch.value = "";
    elements.instanceSearchClear.hidden = true;
    renderInstances();
    elements.instanceSearch.focus();
  });

  elements.themeToggle.addEventListener("click", toggleTheme);

  elements.connectionStatus.addEventListener("click", () => {
    const connectionState = elements.connectionStatus.dataset.state;
    if (connectionState === "offline" || connectionState === "error" || connectionState === "reconnecting")
      reconnectNow();
  });

  elements.copyInstanceIdBtn.addEventListener("click", () => copyInstanceValue(String(state.selectedZoneServerID), "copyInstanceIdSuccess"));
  elements.copyShareLinkBtn.addEventListener("click", () => {
    const link = `${location.origin}/dc/${state.selectedDataCenterID}/instance/${state.selectedZoneServerID}`;
    copyInstanceValue(link, "copyShareLinkSuccess");
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
      return;
    const target = event.target;
    if (target instanceof HTMLElement
      && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)))
      return;
    if (state.articleID)
      return;
    event.preventDefault();
    elements.instanceSearch.focus();
  });

  window.addEventListener("popstate", () => {
    restoreSelectionFromURL();
    state.articleID = syncView();
    populateDataCenters();
    if (state.articleID) {
      renderArticle();
    } else {
      render();
      connect();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible")
      connect();
    else
      disconnect();
  });
}

async function copyInstanceValue(text, successKey) {
  try {
    await copyTextToClipboard(text);
    showToast(t(successKey));
  } catch (error) {
    console.error(error);
  }
}

function bindUILanguageSelect(select) {
  select.addEventListener("change", () => {
    state.uiLanguageCode = select.value;
    localStorage.setItem("ce-crowdsource-ui-language", state.uiLanguageCode);
    syncUILanguageSelects();
    applyUILanguage();
    setConnectionState(elements.connectionStatus.dataset.state, state.connectionLabelKey ?? "statusConnecting");
    populateDataCenters();
    if (state.articleID)
      renderArticle();
    else
      render();
  });
}

function populateDataCenters() {
  const fragment = document.createDocumentFragment();
  const regions = new Map();
  if (!state.dataCenters.some(dataCenter => dataCenter.id === state.selectedDataCenterID))
    state.selectedDataCenterID = getSelectedLanguage().defaultDataCenterID;

  for (const dataCenter of state.dataCenters) {
    if (!regions.has(dataCenter.region))
      regions.set(dataCenter.region, []);
    regions.get(dataCenter.region).push(dataCenter);
  }

  const orderedRegions = [];
  for (const region of getUILanguage().regionPriority) {
    if (regions.has(region))
      orderedRegions.push(region);
  }
  for (const region of regions.keys()) {
    if (!orderedRegions.includes(region))
      orderedRegions.push(region);
  }

  for (const region of orderedRegions) {
    const group = document.createElement("optgroup");
    group.label = region;
    for (const dataCenter of regions.get(region)) {
      const option = document.createElement("option");
      option.value = String(dataCenter.id);
      option.textContent = dataCenter.name;
      group.append(option);
    }
    fragment.append(group);
  }

  elements.dataCenterSelect.replaceChildren(fragment);
  elements.dataCenterSelect.value = String(state.selectedDataCenterID);
}

initialize().catch(error => {
  console.error(error);
  setConnectionState("error", "statusLoadError");
});
