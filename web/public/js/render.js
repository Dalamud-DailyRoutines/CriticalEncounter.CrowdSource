import {
  state,
  elements,
  getServerNowSeconds,
  getSelectedRegion,
  getAreaStorageKey,
  getAreasForServerGroup,
  getEventKey,
  updateURL,
  TRACK_ACTIVE_WINDOW_SECONDS
} from "./state.js";
import { t, getSelectedLanguage, formatAbsoluteTime, formatRelativeTime, formatCooldownMinutes, formatTimeOfDay } from "./i18n.js";
import {
  getCopyProfile,
  getLinkedCopyGroup,
  getLinkedGroupEntries,
  getEventLastSeen,
  getLocalizedEventName,
  getEventCooldownStatus,
  getCopyText,
  formatAreaSummaryCopyText,
  copyTextToClipboard,
  showToast
} from "./rules.js";
import { syncLiveMap, focusMapEvent } from "./map.js";

const QUICK_INSTANCE_LIMIT = 5;

export function setInstancePopoverOpen(open) {
  state.instancePopoverOpen = open;
  elements.instancePopover.hidden = !open;
  elements.instancePickerTrigger.setAttribute("aria-expanded", String(open));
  if (open)
    elements.instanceSearch.focus();
}

export function render() {
  renderSummary();
  renderInstances();
  renderDetails();
}

export function renderSummary() {
  const now = getServerNowSeconds();
  const activeCount = [...state.instances.values()]
    .filter(instance => now - instance.lastReceivedAt < TRACK_ACTIVE_WINDOW_SECONDS).length;
  elements.activeCount.textContent = String(activeCount);
  elements.totalCount.textContent = String(state.instances.size);
  renderSortControl();
}

export function renderSortControl() {
  for (const button of elements.sortControl.querySelectorAll("[data-sort]"))
    button.setAttribute("aria-checked", String(button.dataset.sort === state.sort));
  elements.instanceSearchClear.hidden = state.instanceSearch === "";
}

function getSortedInstances() {
  const instances = [...state.instances.values()];
  instances.sort(state.sort === "server"
    ? (left, right) => left.zoneServerID - right.zoneServerID
    : (left, right) => right.lastReceivedAt - left.lastReceivedAt);
  return instances;
}

export function renderInstances() {
  const visibleAreas = getAreasForServerGroup(getSelectedRegion()?.serverGroup);
  const gameplayEventKeys = new Map(state.catalog.gameplays.map(gameplay => [gameplay.code, new Set()]));
  for (const area of visibleAreas) {
    const eventKeys = gameplayEventKeys.get(area.gameplay);
    if (!eventKeys) continue;
    for (const event of area.events)
      eventKeys.add(`${area.territoryID}:${event.eventType}:${event.eventID}`);
  }

  const allSorted = getSortedInstances();
  renderQuickInstances(allSorted);

  const query = state.instanceSearch.trim();
  const instances = allSorted
    .filter(instance => query === "" || String(instance.zoneServerID).includes(query));

  if (instances.length === 0) {
    const empty = document.createElement("p");
    empty.className = "instance-empty";
    empty.textContent = query === "" ? t("noValidInstances") : t("instanceSearchEmpty");
    elements.instanceList.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  const now = getServerNowSeconds();
  const activeInstances = instances.filter(instance => now - instance.lastReceivedAt < TRACK_ACTIVE_WINDOW_SECONDS);
  const idleInstances = instances.filter(instance => now - instance.lastReceivedAt >= TRACK_ACTIVE_WINDOW_SECONDS);
  for (const instance of activeInstances)
    fragment.append(createInstanceButton(instance, gameplayEventKeys));
  if (activeInstances.length > 0 && idleInstances.length > 0) {
    const divider = document.createElement("div");
    divider.className = "instance-divider";
    divider.setAttribute("role", "separator");
    fragment.append(divider);
  }
  for (const instance of idleInstances)
    fragment.append(createInstanceButton(instance, gameplayEventKeys));

  elements.instanceList.replaceChildren(fragment);
}

function renderQuickInstances(sortedInstances) {
  const now = getServerNowSeconds();
  const selected = state.selectedZoneServerID === null
    ? null
    : sortedInstances.find(item => item.zoneServerID === state.selectedZoneServerID);

  const picked = [];
  if (selected)
    picked.push(selected);
  for (const item of sortedInstances) {
    if (picked.length >= QUICK_INSTANCE_LIMIT)
      break;
    if (item !== selected)
      picked.push(item);
  }

  const fragment = document.createDocumentFragment();
  for (const instance of picked) {
    const active = now - instance.lastReceivedAt < TRACK_ACTIVE_WINDOW_SECONDS;
    const isCurrent = instance.zoneServerID === state.selectedZoneServerID;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quick-instance-pill";
    button.ariaCurrent = String(isCurrent);
    button.title = `${t("instanceId", { id: instance.zoneServerID })} · ${formatRelativeTime(instance.lastReceivedAt)}`;
    button.innerHTML = `<span class="instance-dot ${active ? "active" : "idle"}" aria-hidden="true"></span><span class="quick-instance-id">${instance.zoneServerID}</span>`;
    button.addEventListener("click", () => selectInstance(instance));
    fragment.append(button);
  }
  elements.quickInstanceList.replaceChildren(fragment);
}

function createInstanceButton(instance, gameplayEventKeys) {
  const active = getServerNowSeconds() - instance.lastReceivedAt < TRACK_ACTIVE_WINDOW_SECONDS;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "instance-button";
  button.ariaCurrent = String(instance.zoneServerID === state.selectedZoneServerID);
  const languageCode = getSelectedLanguage().code;
  const statusLabel = active ? t("instanceActive") : t("instanceIdle");
  const gameplayIcons = state.catalog.gameplays
    .filter(gameplay => hasInstanceGameplayData(instance, gameplay.code, gameplayEventKeys.get(gameplay.code) ?? []))
    .map(gameplay => {
      const gameplayName = gameplay.localizedNames[languageCode] ?? gameplay.localizedNames.CHS;
      return `<span class="instance-gameplay" data-gameplay="${gameplay.code}" title="${gameplayName}">
      <img class="instance-gameplay-icon" src="/assets/icons/${gameplay.iconID}.png" alt="${gameplayName}">
    </span>`;
    })
    .join("");
  button.innerHTML = `
    <span class="instance-content">
      <span class="instance-top">
        <span class="instance-dot ${active ? "active" : "idle"}" title="${statusLabel}" aria-label="${statusLabel}"></span>
        <span class="instance-id">${instance.zoneServerID}</span>
        <time class="instance-time" data-relative-time="${instance.lastReceivedAt}">${formatRelativeTime(instance.lastReceivedAt)}</time>
      </span>
      ${gameplayIcons ? `<span class="instance-gameplays">${gameplayIcons}</span>` : ""}
    </span>`;
  button.addEventListener("click", event => {
    const gameplay = event.target.closest(".instance-gameplay");
    selectInstance(instance, gameplay ? gameplay.dataset.gameplay : null);
    setInstancePopoverOpen(false);
  });
  return button;
}

function hasInstanceGameplayData(instance, gameplayCode, eventKeys) {
  const areaTracks = Object.entries(instance.areaTracks ?? {})
    .filter(([areaCode]) => state.catalog.areas.find(area => area.code === areaCode)?.gameplay === gameplayCode)
    .flatMap(([, tracks]) => tracks);
  if (areaTracks.length > 0)
    return areaTracks.some(track => [...eventKeys].some(key => track.eventLastSeen[key]));
  return [...eventKeys].some(key => instance.eventLastSeen[key]);
}

export function selectInstance(instance, gameplayCode = null) {
  state.selectedZoneServerID = instance.zoneServerID;
  state.selectedTrackIDs.clear();
  state.focusedEventKey = null;

  const areas = getAreasForServerGroup(getSelectedRegion()?.serverGroup);
  if (gameplayCode !== null) {
    const area = findLatestArea(instance, areas, gameplayCode);
    if (area)
      state.selectedAreaCode = area.code;
  } else {
    const currentArea = areas.find(area => area.code === state.selectedAreaCode);
    if (!currentArea || getAreaLatestActivity(instance, currentArea.code) === 0) {
      const area = findLatestArea(instance, areas);
      if (area)
        state.selectedAreaCode = area.code;
    }
  }

  updateURL();
  renderInstances();
  renderDetails();
}

function getAreaLatestActivity(instance, areaCode) {
  let latest = 0;
  for (const track of instance.areaTracks?.[areaCode] ?? []) {
    if (track.lastReceivedAt > latest)
      latest = track.lastReceivedAt;
    for (const event of Object.values(track.eventLastSeen ?? {})) {
      if (event.lastSpawnedAt > latest)
        latest = event.lastSpawnedAt;
    }
  }
  return latest;
}

function findLatestArea(instance, areas, gameplayCode = null) {
  let best = null;
  let bestTime = -Infinity;
  for (const area of areas) {
    if (gameplayCode !== null && area.gameplay !== gameplayCode)
      continue;
    const time = getAreaLatestActivity(instance, area.code);
    if (time > bestTime) {
      bestTime = time;
      best = area;
    }
  }
  return best;
}

function getSelectedAreaTrack(instance, areaCode) {
  const tracks = instance.areaTracks?.[areaCode] ?? [];
  const now = getServerNowSeconds();
  const activeTracks = tracks
    .filter(track => track.expiresAt > now)
    .sort((left, right) => right.lastReceivedAt - left.lastReceivedAt || left.ordinal - right.ordinal);
  const selectedTrackID = state.selectedTrackIDs.get(areaCode);
  const selectedTrack = activeTracks.find(track => track.trackID === selectedTrackID)
    ?? activeTracks[0]
    ?? tracks.slice().sort((left, right) => right.lastReceivedAt - left.lastReceivedAt)[0];
  if (selectedTrack) {
    state.selectedTrackIDs.set(areaCode, selectedTrack.trackID);
    return selectedTrack;
  }
  return {
    trackID: "legacy",
    ordinal: 1,
    firstObservedAt: instance.lastReceivedAt,
    lastReceivedAt: instance.lastReceivedAt,
    expiresAt: instance.lastReceivedAt + TRACK_ACTIVE_WINDOW_SECONDS,
    eventLastSeen: instance.eventLastSeen
  };
}

function resolveCurrentArea(areas) {
  if (areas.length === 0)
    return null;
  const serverGroup = getSelectedRegion()?.serverGroup;
  const storedAreaCode = serverGroup ? localStorage.getItem(getAreaStorageKey(serverGroup)) : null;
  if (!areas.some(area => area.code === state.selectedAreaCode)) {
    state.selectedAreaCode = areas.some(area => area.code === storedAreaCode)
      ? storedAreaCode
      : areas[0].code;
  }
  return areas.find(item => item.code === state.selectedAreaCode) ?? areas[0];
}

function handleMapMarkerSelect(eventKey) {
  state.focusedEventKey = eventKey;
  const cards = elements.areaList.querySelectorAll(".event-card");
  let matchedCard = null;
  for (const card of cards) {
    const isMatch = card.dataset.eventKey === eventKey;
    card.classList.toggle("is-focused", isMatch);
    if (isMatch)
      matchedCard = card;
  }

  if (state.drawerCollapsed) {
    state.drawerCollapsed = false;
    document.body.classList.remove("drawer-collapsed");
    elements.drawerToggle.setAttribute("aria-expanded", "true");
  }

  matchedCard?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

export function renderDetails() {
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const areas = getAreasForServerGroup(getSelectedRegion()?.serverGroup);
  const area = resolveCurrentArea(areas);
  const languageCode = getSelectedLanguage().code;

  if (area)
    elements.areaSwitcherHost.replaceChildren(createAreaSwitcher(areas, instance, languageCode));
  else
    elements.areaSwitcherHost.replaceChildren();

  elements.emptyState.hidden = Boolean(instance);
  elements.areaList.hidden = !instance;
  elements.instanceConflict.hidden = true;
  elements.instanceTrackSelector.replaceChildren();
  elements.detailActions.hidden = !instance;

  if (!instance) {
    elements.detailHeading.textContent = t("selectInstance");
    elements.instanceMeta.textContent = "";
    elements.instanceStatusBadge.hidden = true;
    elements.emptyStateText.textContent = state.instances.size > 0
      ? t("noValidInstanceSelected")
      : t("noValidInstances");
    elements.emptyPickInstanceBtn.hidden = state.instances.size === 0;
    elements.areaList.replaceChildren();
    if (area)
      syncLiveMap(area, null, languageCode, handleMapMarkerSelect);
    return;
  }

  const active = getServerNowSeconds() - instance.lastReceivedAt < TRACK_ACTIVE_WINDOW_SECONDS;
  elements.detailHeading.textContent = t("instanceId", { id: instance.zoneServerID });
  elements.instanceMeta.textContent = t("instanceMeta", { epoch: instance.instanceEpoch, revision: instance.revision });
  elements.instanceStatusBadge.hidden = false;
  elements.instanceStatusBadge.dataset.state = active ? "active" : "idle";
  elements.instanceStatusBadge.textContent = active ? t("instanceActive") : t("instanceIdle");

  if (!area) {
    elements.areaList.replaceChildren();
    return;
  }

  const track = getSelectedAreaTrack(instance, area.code);
  const viewInstance = { ...instance, eventLastSeen: track.eventLastSeen };
  renderInstanceTrackSelector(instance, area.code, track.trackID);

  const profile = getCopyProfile(area.gameplay);
  const fragment = document.createDocumentFragment();
  fragment.append(createEventToolbar(area, languageCode));

  const listHost = document.createElement("div");
  listHost.id = "eventListHost";
  listHost.className = "event-list-host";
  listHost.append(createEventCards(area, viewInstance, languageCode));
  fragment.append(listHost);

  if (profile.enabled !== false)
    fragment.append(createDrawerFooter(area, viewInstance, languageCode));

  elements.areaList.replaceChildren(fragment);
  trackNextDetailExpiry();
  syncLiveMap(area, viewInstance, languageCode, handleMapMarkerSelect);
}

function renderInstanceTrackSelector(instance, areaCode, selectedTrackID) {
  const now = getServerNowSeconds();
  const activeTracks = (instance.areaTracks?.[areaCode] ?? [])
    .filter(track => track.expiresAt > now)
    .sort((left, right) => right.lastReceivedAt - left.lastReceivedAt || left.ordinal - right.ordinal);
  if (activeTracks.length < 2)
    return;

  elements.instanceConflict.hidden = false;
  elements.instanceConflictWarning.textContent = t("instanceConflictWarning");
  const legend = document.createElement("legend");
  legend.textContent = t("instanceTrackSelection");
  elements.instanceTrackSelector.append(legend);
  const name = `instance-track-${areaCode}`;
  for (const track of activeTracks) {
    const label = document.createElement("label");
    label.className = "instance-track-option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = name;
    input.value = track.trackID;
    input.checked = track.trackID === selectedTrackID;
    input.addEventListener("change", () => {
      if (!input.checked) return;
      state.selectedTrackIDs.set(areaCode, track.trackID);
      renderDetails();
    });
    const text = document.createElement("span");
    text.textContent = t("instanceTrackLabel", {
      ordinal: track.ordinal,
      time: formatAbsoluteTime(track.firstObservedAt)
    });
    label.append(input, text);
    elements.instanceTrackSelector.append(label);
  }
}

function createAreaSwitcher(areas, instance, languageCode) {
  const bar = document.createElement("div");
  bar.className = "area-switcher";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", t("areaSelectorAriaLabel"));

  const activeArea = areas.find(area => area.code === state.selectedAreaCode) ?? areas[0];
  const observedByArea = new Map(areas.map(area => {
    if (!instance)
      return [area.code, 0];
    const track = getSelectedAreaTrack(instance, area.code);
    const observed = area.events
      .filter(event => track.eventLastSeen[`${area.territoryID}:${event.eventType}:${event.eventID}`])
      .length;
    return [area.code, observed];
  }));

  const gameplayTabs = document.createElement("div");
  gameplayTabs.className = "gameplay-tabs";
  const areaTabs = document.createElement("div");
  areaTabs.className = "area-tabs";
  areaTabs.addEventListener("keydown", event => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft")
      return;
    const tabs = [...areaTabs.querySelectorAll(".area-tab")];
    const index = tabs.indexOf(document.activeElement);
    if (index === -1)
      return;
    event.preventDefault();
    const nextIndex = (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    tabs[nextIndex].click();
  });

  for (const gameplay of state.catalog.gameplays) {
    const gameplayAreas = areas.filter(area => area.gameplay === gameplay.code);
    if (gameplayAreas.length === 0)
      continue;

    const selected = gameplay.code === activeArea.gameplay;
    const gameplayTab = document.createElement("button");
    gameplayTab.type = "button";
    gameplayTab.className = "gameplay-tab";
    gameplayTab.ariaPressed = String(selected);
    gameplayTab.tabIndex = selected ? 0 : -1;
    gameplayTab.innerHTML = `<img src="/assets/icons/${gameplay.iconID}.png" alt="" width="15" height="15"><span class="gameplay-name"></span>`;
    gameplayTab.querySelector(".gameplay-name").textContent = gameplay.localizedNames[languageCode] ?? gameplay.localizedNames.CHS;
    if (gameplayAreas.some(area => observedByArea.get(area.code) > 0)) {
      const dot = document.createElement("span");
      dot.className = "gameplay-dot";
      gameplayTab.append(dot);
    }
    gameplayTab.addEventListener("click", () => {
      const target = instance
        ? findLatestArea(instance, areas, gameplay.code)
        : gameplayAreas[0];
      if (!target || target.code === state.selectedAreaCode)
        return;
      state.selectedAreaCode = target.code;
      state.eventSearch = "";
      state.focusedEventKey = null;
      localStorage.setItem(getAreaStorageKey(getSelectedRegion().serverGroup), target.code);
      renderDetails();
    });
    gameplayTabs.append(gameplayTab);

    if (!selected)
      continue;
    for (const area of gameplayAreas) {
      const isSelected = area.code === state.selectedAreaCode;
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "area-tab";
      tab.ariaPressed = String(isSelected);
      tab.tabIndex = isSelected ? 0 : -1;
      const countText = instance ? `${observedByArea.get(area.code)}/${area.events.length}` : `${area.events.length}`;
      tab.innerHTML = `<span class="area-tab-name"></span><span class="area-tab-count">${countText}</span>`;
      tab.querySelector(".area-tab-name").textContent = area.localizedNames[languageCode] ?? area.name;
      tab.addEventListener("click", () => {
        state.selectedAreaCode = area.code;
        state.eventSearch = "";
        state.focusedEventKey = null;
        localStorage.setItem(getAreaStorageKey(getSelectedRegion().serverGroup), area.code);
        renderDetails();
      });
      areaTabs.append(tab);
    }
  }

  bar.append(gameplayTabs, areaTabs);
  return bar;
}

function createEventToolbar(area, languageCode) {
  const bar = document.createElement("div");
  bar.className = "event-toolbar";

  const topRow = document.createElement("div");
  topRow.className = "event-toolbar-row";

  const search = document.createElement("div");
  search.className = "event-search";
  search.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path>
    </svg>
    <input id="eventSearchInput" type="search" autocomplete="off" data-i18n-placeholder="eventSearchPlaceholder" aria-label="${t("eventSearchPlaceholder")}" placeholder="${t("eventSearchPlaceholder")}">`;
  const input = search.querySelector("input");
  input.value = state.eventSearch;
  input.addEventListener("input", () => {
    state.eventSearch = input.value;
    renderEventList();
  });

  const sortButton = document.createElement("button");
  sortButton.type = "button";
  sortButton.className = "event-sort-btn";
  const updateSortLabel = () => {
    const indicator = state.eventSort === "desc" ? "↓" : state.eventSort === "asc" ? "↑" : "↕";
    sortButton.textContent = `${t("lastSeen")} ${indicator}`;
    sortButton.setAttribute("aria-label", `${t("lastSeen")} ${indicator}`);
  };
  updateSortLabel();
  sortButton.addEventListener("click", () => {
    state.eventSort = state.eventSort === "default"
      ? "desc"
      : state.eventSort === "desc"
        ? "asc"
        : "default";
    localStorage.setItem("ce-crowdsource-event-sort", state.eventSort);
    updateSortLabel();
    renderEventList();
  });

  topRow.append(search, sortButton);
  bar.append(topRow);

  const profile = getCopyProfile(area.gameplay);
  const filters = [["all", t("filterAll")]];
  if (area.events.some(event => event.eventType === "CE"))
    filters.push(["CE", t("filterCE")]);
  if (area.events.some(event => event.eventType === "FATE"))
    filters.push(["FATE", t("filterFATE")]);
  if (Object.keys(profile.cooldownMinutesByEventType ?? {}).length > 0)
    filters.push(["ready", t("filterReady")]);
  if (!filters.some(([value]) => value === state.eventFilter))
    state.eventFilter = "all";

  if (filters.length > 1) {
    const pills = document.createElement("div");
    pills.className = "segmented-control filter-pills";
    pills.setAttribute("role", "group");
    for (const [value, label] of filters) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.filter = value;
      button.ariaPressed = String(state.eventFilter === value);
      button.textContent = label;
      button.addEventListener("click", () => {
        state.eventFilter = value;
        for (const pill of pills.querySelectorAll("button"))
          pill.setAttribute("aria-pressed", String(pill.dataset.filter === value));
        renderEventList();
      });
      pills.append(button);
    }
    bar.append(pills);
  }

  return bar;
}

function createDrawerFooter(area, viewInstance, languageCode) {
  const footer = document.createElement("div");
  footer.className = "drawer-footer";

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "primary-cta drawer-summary-cta";
  copyButton.innerHTML = `
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
    <span></span>`;
  copyButton.querySelector("span").textContent = t("copyAreaSummary");
  copyButton.addEventListener("click", async () => {
    try {
      await copyTextToClipboard(formatAreaSummaryCopyText(area, viewInstance, languageCode));
      copyButton.classList.add("is-copied");
      window.setTimeout(() => copyButton.classList.remove("is-copied"), 1_200);
      showToast(t("copyAreaSummarySuccess"));
    } catch (error) {
      console.error(error);
    }
  });
  footer.append(copyButton);
  return footer;
}

function renderEventList() {
  const host = document.querySelector("#eventListHost");
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const area = state.catalog?.areas.find(item => item.code === state.selectedAreaCode);
  if (!host || !instance || !area)
    return;

  const track = getSelectedAreaTrack(instance, area.code);
  const viewInstance = { ...instance, eventLastSeen: track.eventLastSeen };
  host.replaceChildren(createEventCards(area, viewInstance, getSelectedLanguage().code));
  trackNextDetailExpiry();
}

function createEventCards(area, viewInstance, contentLanguageCode) {
  const profile = getCopyProfile(area.gameplay);
  const copyEnabled = profile.enabled !== false;
  const list = document.createElement("div");
  list.className = "event-card-list";

  const groups = [];
  const renderedLinkedGroups = new Set();

  for (const catalogEvent of area.events) {
    const linkedGroup = getLinkedCopyGroup(profile, area, catalogEvent);
    if (linkedGroup) {
      if (renderedLinkedGroups.has(linkedGroup))
        continue;
      renderedLinkedGroups.add(linkedGroup);
      groups.push(createLinkedGroup(area, linkedGroup, viewInstance, contentLanguageCode, copyEnabled));
      continue;
    }
    groups.push(createSingleGroup(area, catalogEvent, viewInstance, contentLanguageCode, copyEnabled, profile));
  }

  const visibleGroups = groups.filter(group => matchesFilter(group));
  if (state.eventSort !== "default") {
    visibleGroups.sort(state.eventSort === "desc"
      ? (left, right) => (right.event?.lastSpawnedAt ?? -Infinity) - (left.event?.lastSpawnedAt ?? -Infinity)
      : (left, right) => (left.event?.lastSpawnedAt ?? Infinity) - (right.event?.lastSpawnedAt ?? Infinity));
  }

  for (const group of visibleGroups)
    list.append(...group.nodes);

  if (visibleGroups.length === 0) {
    const empty = document.createElement("p");
    empty.className = "ce-empty";
    empty.textContent = t("eventSearchEmpty");
    list.append(empty);
  }

  return list;
}

function matchesFilter(group) {
  if (state.eventFilter === "CE" && !group.eventTypes.has("CE"))
    return false;
  if (state.eventFilter === "FATE" && !group.eventTypes.has("FATE"))
    return false;
  if (state.eventFilter === "ready" && !group.statusKinds.has("ready"))
    return false;

  const query = state.eventSearch.trim().toLowerCase();
  return query === "" || group.searchText.toLowerCase().includes(query);
}

function createSingleGroup(area, catalogEvent, viewInstance, contentLanguageCode, copyEnabled, profile) {
  const event = getEventLastSeen(area, catalogEvent, viewInstance);
  const status = getEventCooldownStatus(area, catalogEvent, viewInstance, profile);
  const name = getLocalizedEventName(catalogEvent, contentLanguageCode);
  const triggerDescription = catalogEvent.triggerDescriptions
    ? catalogEvent.triggerDescriptions[contentLanguageCode] ?? catalogEvent.triggerDescriptions.CHS ?? ""
    : t("naturalOccurrence");

  const card = buildEncounterCard({
    area,
    catalogEvent,
    name,
    triggerDescription,
    statusNode: createStatusBadge(status),
    progressNode: status.kind === "cooldown" ? createProgressBar(status.event.lastSpawnedAt, status.readyAt) : null,
    metaNode: createLastSeenMeta(status),
    kind: status.kind,
    viewInstance,
    contentLanguageCode,
    copyEnabled
  });

  return {
    event,
    nodes: [card],
    searchText: `${name} ${stripMarkdown(triggerDescription)}`,
    eventTypes: new Set([catalogEvent.eventType]),
    statusKinds: new Set([status.kind])
  };
}

function createLinkedGroup(area, group, viewInstance, contentLanguageCode, copyEnabled) {
  const entries = getLinkedGroupEntries(area, group);
  const records = entries.map(event => ({ event, lastSeen: getEventLastSeen(area, event, viewInstance) }));
  const latest = records
    .filter(item => item.lastSeen)
    .reduce((current, item) => !current || item.lastSeen.lastSpawnedAt > current.lastSeen.lastSpawnedAt ? item : current, null);
  const now = getServerNowSeconds();
  const predictionToleranceMinutes = group.predictionToleranceMinutes ?? group.intervalMinutes + 5;
  const predictionExpiresAt = latest ? latest.lastSeen.lastSpawnedAt + predictionToleranceMinutes * 60 : 0;
  const predictionActive = Boolean(latest) && now <= predictionExpiresAt;
  const latestIndex = predictionActive ? records.indexOf(latest) : -1;
  const nextIndex = predictionActive ? (latestIndex + 1) % records.length : -1;
  const refreshAt = predictionActive ? latest.lastSeen.lastSpawnedAt + group.intervalMinutes * 60 : 0;

  const container = document.createElement("div");
  container.className = "event-linked-group";
  const searchParts = [];

  for (const [index, catalogEvent] of entries.entries()) {
    const name = getLocalizedEventName(catalogEvent, contentLanguageCode);
    const triggerDescription = catalogEvent.triggerDescriptions
      ? catalogEvent.triggerDescriptions[contentLanguageCode] ?? catalogEvent.triggerDescriptions.CHS ?? ""
      : t("naturalOccurrence");

    let statusNode;
    let progressNode = null;
    let metaNode = null;
    let kind = "unknown";

    if (index === nextIndex) {
      kind = "cooldown";
      statusNode = createCooldownLabel(refreshAt);
      progressNode = createProgressBar(records[latestIndex].lastSeen.lastSpawnedAt, refreshAt);
      metaNode = document.createElement("span");
      metaNode.className = "event-card-time";
      metaNode.textContent = t("futureRefreshAt", { time: formatTimeOfDay(refreshAt) });
    } else if (records[index].lastSeen) {
      kind = "last-seen";
      statusNode = createStatusBadge({ kind: "last-seen", event: records[index].lastSeen });
      metaNode = document.createElement("span");
      metaNode.className = "event-card-time";
      metaNode.textContent = formatAbsoluteTime(records[index].lastSeen.lastSpawnedAt);
    } else {
      statusNode = createStatusBadge({ kind: "unknown", event: null });
    }

    const card = buildEncounterCard({
      area,
      catalogEvent,
      name,
      triggerDescription,
      statusNode,
      progressNode,
      metaNode,
      kind,
      viewInstance,
      contentLanguageCode,
      copyEnabled
    });
    container.append(card);
    searchParts.push(`${name} ${stripMarkdown(triggerDescription)}`);
  }

  return {
    event: latest?.lastSeen ?? null,
    nodes: [container],
    searchText: searchParts.join(" "),
    eventTypes: new Set([group.eventType]),
    statusKinds: new Set([predictionActive ? "cooldown" : "last-seen"])
  };
}

function buildEncounterCard({
  area,
  catalogEvent,
  name,
  triggerDescription,
  statusNode,
  progressNode,
  metaNode,
  kind,
  viewInstance,
  contentLanguageCode,
  copyEnabled
}) {
  const eventKey = getEventKey(area, catalogEvent);
  const card = document.createElement("article");
  card.className = `event-card event-card--${kind}${state.focusedEventKey === eventKey ? " is-focused" : ""}`;
  card.dataset.eventKey = eventKey;

  const top = document.createElement("div");
  top.className = "event-card-top";
  top.append(statusNode);
  if (metaNode)
    top.append(metaNode);

  const titleRow = document.createElement("div");
  titleRow.className = "event-card-title-row";
  if (catalogEvent.iconID) {
    const img = document.createElement("img");
    img.src = `/assets/icons/${catalogEvent.iconID}.png`;
    img.alt = "";
    img.width = 20;
    img.height = 20;
    img.className = "ce-icon";
    titleRow.append(img);
  }
  const title = document.createElement("h3");
  title.className = "event-card-name";
  title.textContent = name;
  titleRow.append(title);

  const bottom = document.createElement("div");
  bottom.className = "event-card-bottom";

  const triggerWrap = document.createElement("div");
  triggerWrap.className = "event-card-sub";
  if (triggerDescription) {
    const trigger = document.createElement("span");
    trigger.className = "ce-trigger";
    trigger.innerHTML = marked.parseInline(triggerDescription);
    triggerWrap.append(trigger);
  }
  if (catalogEvent.mapPosition) {
    const coords = document.createElement("span");
    coords.className = "event-card-coords";
    coords.textContent = `X:${catalogEvent.mapPosition.x.toFixed(1)} Y:${catalogEvent.mapPosition.y.toFixed(1)}`;
    triggerWrap.append(coords);
  }
  bottom.append(triggerWrap);

  const actions = document.createElement("div");
  actions.className = "event-card-actions";
  if (copyEnabled)
    actions.append(createCopyButton(getCopyText(area, catalogEvent, viewInstance, contentLanguageCode), catalogEvent));
  bottom.append(actions);

  card.append(top, titleRow);
  if (progressNode)
    card.append(progressNode);
  card.append(bottom);

  if (catalogEvent.mapPosition) {
    card.classList.add("is-locatable");
    card.addEventListener("click", event => {
      if (event.target.closest("button"))
        return;
      for (const el of elements.areaList.querySelectorAll(".event-card.is-focused"))
        el.classList.remove("is-focused");
      card.classList.add("is-focused");
      focusMapEvent(area, catalogEvent);
    });
  }

  return card;
}

function createStatusBadge(status) {
  if (status.kind === "ready") {
    const label = document.createElement("span");
    label.className = "ce-status ce-status--ready";
    label.textContent = t("statusReady");
    return label;
  }
  if (status.kind === "cooldown")
    return createCooldownLabel(status.readyAt);
  if (status.kind === "last-seen" && status.event) {
    const label = document.createElement("span");
    label.className = "ce-status ce-status--seen";
    label.dataset.relativeTime = String(status.event.lastSpawnedAt);
    label.textContent = formatRelativeTime(status.event.lastSpawnedAt);
    return label;
  }
  const label = document.createElement("span");
  label.className = "ce-status ce-status--unknown";
  label.textContent = t("statusNoRecord");
  return label;
}

function createLastSeenMeta(status) {
  if (!status.event)
    return null;
  const meta = document.createElement("span");
  meta.className = "event-card-time";
  if (status.kind === "last-seen") {
    meta.textContent = formatAbsoluteTime(status.event.lastSpawnedAt);
  } else {
    meta.dataset.relativeTime = String(status.event.lastSpawnedAt);
    meta.textContent = formatRelativeTime(status.event.lastSpawnedAt);
    meta.title = formatAbsoluteTime(status.event.lastSpawnedAt);
  }
  return meta;
}

function createCooldownLabel(readyAt) {
  const label = document.createElement("span");
  label.className = "ce-status ce-status--cooldown";
  label.dataset.cooldownReadyAt = String(readyAt);
  label.textContent = formatCooldownMinutes(readyAt);
  return label;
}

function createProgressBar(startAt, endAt) {
  const track = document.createElement("span");
  track.className = "ce-progress";
  const fill = document.createElement("span");
  fill.className = "ce-progress-fill";
  fill.dataset.progressStart = String(startAt);
  fill.dataset.progressEnd = String(endAt);
  fill.style.width = `${progressPercent(startAt, endAt)}%`;
  track.append(fill);
  return track;
}

function progressPercent(startAt, endAt) {
  if (endAt <= startAt)
    return 100;
  const ratio = (getServerNowSeconds() - startAt) / (endAt - startAt);
  return Math.min(100, Math.max(2, ratio * 100));
}

function createCopyButton(copyText, catalogEvent) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ce-copy-button";
  button.setAttribute("aria-label", t("copy"));
  button.title = copyText;
  button.dataset.eventType = catalogEvent.eventType;
  button.dataset.eventId = String(catalogEvent.eventID);
  button.textContent = t("copy");
  button.addEventListener("click", async () => {
    try {
      await copyTextToClipboard(button.title);
      button.classList.add("is-copied");
      window.setTimeout(() => button.classList.remove("is-copied"), 1_200);
      showToast(t("copySuccess"));
    } catch (error) {
      console.error(error);
    }
  });
  return button;
}

function stripMarkdown(text) {
  return text.replaceAll("**", "");
}

function trackNextDetailExpiry() {
  let next = 0;
  for (const element of elements.areaList.querySelectorAll("[data-cooldown-ready-at]")) {
    const value = Number(element.dataset.cooldownReadyAt);
    if (next === 0 || value < next)
      next = value;
  }
  state.nextDetailExpiryAt = next;
}

export function updateRelativeTimes() {
  const now = getServerNowSeconds();
  if (state.nextDetailExpiryAt > 0 && now >= state.nextDetailExpiryAt && !state.articleID) {
    renderDetails();
    renderSummary();
    return;
  }

  for (const element of document.querySelectorAll("[data-relative-time]"))
    element.textContent = formatRelativeTime(Number(element.dataset.relativeTime));
  for (const element of document.querySelectorAll("[data-cooldown-ready-at]")) {
    if (!element.classList.contains("ce-status"))
      continue;
    element.textContent = formatCooldownMinutes(Number(element.dataset.cooldownReadyAt));
  }
  for (const element of document.querySelectorAll("[data-progress-start]")) {
    const startAt = Number(element.dataset.progressStart);
    const endAt = Number(element.dataset.progressEnd);
    element.style.width = `${progressPercent(startAt, endAt)}%`;
  }
  updateCopyButtonTexts();
  renderSummary();

  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const area = state.catalog?.areas.find(item => item.code === state.selectedAreaCode);
  if (instance && area && !state.articleID) {
    const track = getSelectedAreaTrack(instance, area.code);
    syncLiveMap(area, { ...instance, eventLastSeen: track.eventLastSeen }, getSelectedLanguage().code, handleMapMarkerSelect);
  }
}

export function updateTrackConflictVisibility() {
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const area = state.catalog?.areas.find(item => item.code === state.selectedAreaCode);
  if (!instance || !area)
    return;
  const activeTrackCount = (instance.areaTracks?.[area.code] ?? [])
    .filter(track => track.expiresAt > getServerNowSeconds()).length;
  if (elements.instanceConflict.hidden === (activeTrackCount < 2))
    return;
  renderDetails();
}

function updateCopyButtonTexts() {
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const area = state.catalog?.areas.find(item => item.code === state.selectedAreaCode);
  if (!instance || !area)
    return;
  const track = getSelectedAreaTrack(instance, area.code);
  const viewInstance = { ...instance, eventLastSeen: track.eventLastSeen };
  const languageCode = getSelectedLanguage().code;
  for (const button of elements.areaList.querySelectorAll(".ce-copy-button")) {
    const catalogEvent = area.events.find(event =>
      event.eventType === button.dataset.eventType
      && String(event.eventID) === button.dataset.eventId);
    if (catalogEvent)
      button.title = getCopyText(area, catalogEvent, viewInstance, languageCode);
  }
}

export async function renderArticle() {
  const articleID = state.articleID;
  const languageCode = getSelectedLanguage().code.toLowerCase();
  elements.articleContent.replaceChildren();
  try {
    const response = await fetch(`/assets/articles/${articleID}_${languageCode}.md`);
    if (!response.ok)
      throw new Error(`Article ${articleID}_${languageCode} not found`);
    const markdown = await response.text();
    if (state.articleID !== articleID || getSelectedLanguage().code.toLowerCase() !== languageCode)
      return;
    elements.articleContent.innerHTML = marked.parse(markdown, { gfm: true });
    decorateCodeBlocks();
  } catch {
    if (state.articleID !== articleID || getSelectedLanguage().code.toLowerCase() !== languageCode)
      return;
    const error = document.createElement("p");
    error.className = "article-error";
    error.textContent = t("articleLoadError");
    elements.articleContent.replaceChildren(error);
  }
}

function decorateCodeBlocks() {
  for (const pre of elements.articleContent.querySelectorAll("pre")) {
    const wrapper = document.createElement("div");
    wrapper.className = "code-block";
    pre.replaceWith(wrapper);
    wrapper.append(pre);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = t("copyCode");
    button.addEventListener("click", async () => {
      try {
        await copyTextToClipboard(pre.textContent);
        button.classList.add("is-copied");
        button.textContent = t("copyCodeSuccess");
        window.setTimeout(() => {
          button.classList.remove("is-copied");
          button.textContent = t("copyCode");
        }, 1_400);
      } catch (error) {
        console.error(error);
      }
    });
    wrapper.append(button);
  }
}
