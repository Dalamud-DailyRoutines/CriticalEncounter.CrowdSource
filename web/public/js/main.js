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
  setInstancePopoverOpen,
  updateRelativeTimes,
  updateTrackConflictVisibility
} from "./render.js";
import { initLiveMap, fitMapToViewport } from "./map.js";
import { copyTextToClipboard, showToast } from "./rules.js";

async function initialize() {
  marked.use(markedAlert());
  state.articleID = syncView();

  const [dataCenters, catalog] = await Promise.all([
    fetch("/assets/data-centers.json").then(response => response.json()),
    fetch("/assets/dynamic-event-catalog.json").then(response => response.json())
  ]);

  state.regions = dataCenters.regions;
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
  populateRegions();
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
  const isArticle = articleID !== null;
  document.body.classList.toggle("is-article", isArticle);
  elements.workspace.hidden = isArticle;
  elements.articleView.hidden = !isArticle;
  elements.tacticalBar.hidden = isArticle;
  elements.connectionStatus.hidden = isArticle;
  elements.drawerToggle.hidden = isArticle;
  for (const link of document.querySelectorAll(".nav-link")) {
    const active = isArticle && link.getAttribute("href") === `/articles/${articleID}`;
    if (active)
      link.setAttribute("aria-current", "page");
    else
      link.removeAttribute("aria-current");
  }
  if (isArticle)
    setInstancePopoverOpen(false);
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
    window.setTimeout(() => fitMapToViewport(false), 60);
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
  initLiveMap();

  for (const link of document.querySelectorAll(".brand, .nav-link"))
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      navigateTo(link.getAttribute("href"));
    });

  elements.backToTrackerBtn.addEventListener("click", () => navigateTo("/"));

  elements.drawerToggle.addEventListener("click", () => {
    state.drawerCollapsed = !state.drawerCollapsed;
    document.body.classList.toggle("drawer-collapsed", state.drawerCollapsed);
    elements.drawerToggle.setAttribute("aria-expanded", String(!state.drawerCollapsed));
    window.setTimeout(() => fitMapToViewport(true), 220);
  });

  elements.instancePickerTrigger.addEventListener("click", () => {
    setInstancePopoverOpen(!state.instancePopoverOpen);
  });

  elements.emptyPickInstanceBtn.addEventListener("click", () => {
    setInstancePopoverOpen(true);
  });

  document.addEventListener("click", event => {
    if (!state.instancePopoverOpen)
      return;
    const target = event.target;
    if (target instanceof Node
      && !elements.instancePopover.contains(target)
      && !elements.instancePickerTrigger.contains(target)
      && !elements.emptyPickInstanceBtn.contains(target))
      setInstancePopoverOpen(false);
  });

  elements.regionSelect.addEventListener("change", () => {
    state.selectedRegionID = Number(elements.regionSelect.value);
    state.selectedZoneServerID = null;
    state.selectedTrackIDs.clear();
    state.instances.clear();
    state.hasSnapshot = false;
    state.focusedEventKey = null;
    localStorage.setItem("ce-crowdsource-region", String(state.selectedRegionID));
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
    const link = `${location.origin}/region/${state.selectedRegionID}/instance/${state.selectedZoneServerID}`;
    copyInstanceValue(link, "copyShareLinkSuccess");
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && state.instancePopoverOpen) {
      event.preventDefault();
      setInstancePopoverOpen(false);
      return;
    }
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
      return;
    const target = event.target;
    if (target instanceof HTMLElement
      && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)))
      return;
    if (state.articleID)
      return;
    event.preventDefault();
    setInstancePopoverOpen(true);
  });

  window.addEventListener("popstate", () => {
    restoreSelectionFromURL();
    state.articleID = syncView();
    populateRegions();
    if (state.articleID) {
      renderArticle();
    } else {
      render();
      connect();
      window.setTimeout(() => fitMapToViewport(false), 60);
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
    populateRegions();
    if (state.articleID)
      renderArticle();
    else
      render();
  });
}

function populateRegions() {
  const fragment = document.createDocumentFragment();
  if (!state.regions.some(region => region.id === state.selectedRegionID))
    state.selectedRegionID = getSelectedLanguage().defaultRegionID;

  const orderedRegions = [];
  for (const regionID of getUILanguage().regionPriority) {
    const region = state.regions.find(entry => entry.id === regionID);
    if (region)
      orderedRegions.push(region);
  }
  for (const region of state.regions) {
    if (!orderedRegions.includes(region))
      orderedRegions.push(region);
  }

  const languageCode = getSelectedLanguage().code;
  for (const region of orderedRegions) {
    const option = document.createElement("option");
    option.value = String(region.id);
    option.textContent = region.localizedNames[languageCode] ?? region.localizedNames.EN;
    fragment.append(option);
  }

  elements.regionSelect.replaceChildren(fragment);
  elements.regionSelect.value = String(state.selectedRegionID);
}

initialize().catch(error => {
  console.error(error);
  setConnectionState("error", "statusLoadError");
});
