import {
  state,
  elements,
  getServerNowSeconds,
  getSelectedDataCenter,
  getAreaStorageKey,
  getAreasForServerGroup,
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
import { openEventMap, openAreaMap } from "./map.js";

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

export function renderInstances() {
  const visibleAreas = getAreasForServerGroup(getSelectedDataCenter()?.serverGroup);
  const gameplayEventKeys = new Map(state.catalog.gameplays.map(gameplay => [gameplay.code, new Set()]));
  for (const area of visibleAreas) {
    const eventKeys = gameplayEventKeys.get(area.gameplay);
    if (!eventKeys) continue;
    for (const event of area.events)
      eventKeys.add(`${area.territoryID}:${event.eventType}:${event.eventID}`);
  }

  const query = state.instanceSearch.trim();
  const instances = [...state.instances.values()]
    .filter(instance => query === "" || String(instance.zoneServerID).includes(query));
  instances.sort(state.sort === "server"
    ? (left, right) => left.zoneServerID - right.zoneServerID
    : (left, right) => right.lastReceivedAt - left.lastReceivedAt);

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

  const areas = getAreasForServerGroup(getSelectedDataCenter()?.serverGroup);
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

export function renderDetails() {
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  elements.emptyState.hidden = Boolean(instance);
  elements.areaList.hidden = !instance;
  elements.instanceConflict.hidden = true;
  elements.instanceTrackSelector.replaceChildren();
  elements.copyInstanceIdBtn.hidden = !instance;
  elements.copyShareLinkBtn.hidden = !instance;

  if (!instance) {
    elements.detailHeading.textContent = t("selectInstance");
    elements.instanceMeta.textContent = "";
    elements.emptyStateText.textContent = state.instances.size > 0
      ? t("noValidInstanceSelected")
      : t("noValidInstances");
    elements.areaList.replaceChildren();
    return;
  }

  elements.detailHeading.textContent = t("instanceId", { id: instance.zoneServerID });
  elements.instanceMeta.textContent = t("instanceMeta", { epoch: instance.instanceEpoch, revision: instance.revision });

  const areas = getAreasForServerGroup(getSelectedDataCenter()?.serverGroup);
  if (areas.length === 0) {
    elements.areaList.replaceChildren();
    return;
  }

  const storedAreaCode = localStorage.getItem(getAreaStorageKey(getSelectedDataCenter().serverGroup));
  if (!areas.some(area => area.code === state.selectedAreaCode))
    state.selectedAreaCode = areas.some(area => area.code === storedAreaCode)
      ? storedAreaCode
      : areas[0].code;

  const area = areas.find(item => item.code === state.selectedAreaCode);
  const languageCode = getSelectedLanguage().code;
  const track = getSelectedAreaTrack(instance, area.code);
  const viewInstance = { ...instance, eventLastSeen: track.eventLastSeen };
  renderInstanceTrackSelector(instance, area.code, track.trackID);

  const fragment = document.createDocumentFragment();
  fragment.append(createAreaSwitcher(areas, instance, languageCode));
  const section = document.createElement("section");
  section.className = "area-section";
  section.append(createEventToolbar(area, viewInstance, languageCode));
  const tableHost = document.createElement("div");
  tableHost.id = "eventTableHost";
  tableHost.append(createEventTable(area, viewInstance, languageCode));
  section.append(tableHost);
  fragment.append(section);
  elements.areaList.replaceChildren(fragment);
  trackNextDetailExpiry();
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
    gameplayTab.innerHTML = `<img src="/assets/icons/${gameplay.iconID}.png" alt="" width="16" height="16"><span class="gameplay-name"></span>`;
    gameplayTab.querySelector(".gameplay-name").textContent = gameplay.localizedNames[languageCode] ?? gameplay.localizedNames.CHS;
    if (gameplayAreas.some(area => observedByArea.get(area.code) > 0)) {
      const dot = document.createElement("span");
      dot.className = "gameplay-dot";
      gameplayTab.append(dot);
    }
    gameplayTab.addEventListener("click", () => {
      const target = findLatestArea(instance, areas, gameplay.code);
      if (!target || target.code === state.selectedAreaCode)
        return;
      state.selectedAreaCode = target.code;
      state.eventSearch = "";
      localStorage.setItem(getAreaStorageKey(getSelectedDataCenter().serverGroup), target.code);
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
      tab.innerHTML = `<span class="area-tab-name"></span><span class="area-tab-count">${observedByArea.get(area.code)} / ${area.events.length}</span>`;
      tab.querySelector(".area-tab-name").textContent = area.localizedNames[languageCode] ?? area.name;
      tab.addEventListener("click", () => {
        state.selectedAreaCode = area.code;
        state.eventSearch = "";
        localStorage.setItem(getAreaStorageKey(getSelectedDataCenter().serverGroup), area.code);
        renderDetails();
        elements.areaList.querySelector(`.area-tab[aria-pressed="true"]`)?.focus();
      });
      areaTabs.append(tab);
    }
  }

  const separator = document.createElement("span");
  separator.className = "area-switcher-sep";
  separator.setAttribute("aria-hidden", "true");
  bar.append(gameplayTabs, separator, areaTabs);
  return bar;
}

function createEventToolbar(area, viewInstance, languageCode) {
  const bar = document.createElement("div");
  bar.className = "event-toolbar";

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
    renderEventTable();
  });
  bar.append(search);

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
        renderEventTable();
      });
      pills.append(button);
    }
    bar.append(pills);
  }

  const actions = document.createElement("div");
  actions.className = "toolbar-actions";

  const mapButton = document.createElement("button");
  mapButton.type = "button";
  mapButton.className = "ghost-button";
  mapButton.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m9 4-6 3v13l6-3 6 3 6-3V4l-6 3-6-3Z"></path><path d="M9 4v13M15 7v13"></path>
    </svg>
    <span></span>`;
  mapButton.querySelector("span").textContent = t("viewAreaMap");
  mapButton.addEventListener("click", () => openAreaMap(area, viewInstance, languageCode));
  actions.append(mapButton);

  if (profile.enabled !== false) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "ghost-button";
    copyButton.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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
    actions.append(copyButton);
  }

  bar.append(actions);
  return bar;
}

function renderEventTable() {
  const host = document.querySelector("#eventTableHost");
  const instance = state.selectedZoneServerID === null
    ? null
    : state.instances.get(state.selectedZoneServerID);
  const area = state.catalog?.areas.find(item => item.code === state.selectedAreaCode);
  if (!host || !instance || !area)
    return;

  const track = getSelectedAreaTrack(instance, area.code);
  const viewInstance = { ...instance, eventLastSeen: track.eventLastSeen };
  host.replaceChildren(createEventTable(area, viewInstance, getSelectedLanguage().code));
  trackNextDetailExpiry();
}

function createEventTable(area, viewInstance, contentLanguageCode) {
  const profile = getCopyProfile(area.gameplay);
  const copyEnabled = profile.enabled !== false;
  const actionsEnabled = copyEnabled || area.events.some(event => event.mapPosition);
  const wrapper = document.createElement("div");
  wrapper.className = "ce-table-wrap";
  const table = document.createElement("table");
  table.className = "ce-table";
  const sortState = state.eventSort === "desc"
    ? { ariaSort: "descending", indicator: "↓" }
    : state.eventSort === "asc"
      ? { ariaSort: "ascending", indicator: "↑" }
      : { ariaSort: "none", indicator: "↕" };
  table.innerHTML = `
    <colgroup><col style="width:${actionsEnabled ? "58%" : "64%"}"><col style="width:${actionsEnabled ? "29%" : "36%"}">${actionsEnabled ? "<col style=\"width:13%\">" : ""}</colgroup>
    <thead><tr><th scope="col">${t("eventName")}</th><th scope="col" class="ce-sortable" aria-sort="${sortState.ariaSort}"><button type="button" class="ce-sort-button">${t("lastSeen")}<span class="ce-sort-indicator" aria-hidden="true">${sortState.indicator}</span></button></th>${actionsEnabled ? `<th scope="col" class="ce-actions-heading">${t("copyColumn")}</th>` : ""}</tr></thead>`;
  table.querySelector(".ce-sort-button").addEventListener("click", () => {
    state.eventSort = state.eventSort === "default"
      ? "desc"
      : state.eventSort === "desc"
        ? "asc"
        : "default";
    localStorage.setItem("ce-crowdsource-event-sort", state.eventSort);
    renderEventTable();
  });

  const body = document.createElement("tbody");
  const groups = [];
  const renderedLinkedGroups = new Set();

  for (const catalogEvent of area.events) {
    const linkedGroup = getLinkedCopyGroup(profile, area, catalogEvent);
    if (linkedGroup) {
      if (renderedLinkedGroups.has(linkedGroup))
        continue;
      renderedLinkedGroups.add(linkedGroup);
      groups.push(createLinkedGroup(area, linkedGroup, viewInstance, contentLanguageCode, copyEnabled, actionsEnabled));
      continue;
    }
    groups.push(createSingleGroup(area, catalogEvent, viewInstance, contentLanguageCode, copyEnabled, actionsEnabled, profile));
  }

  const visibleGroups = groups.filter(group => matchesFilter(group));
  if (state.eventSort !== "default") {
    visibleGroups.sort(state.eventSort === "desc"
      ? (left, right) => (right.event?.lastSpawnedAt ?? -Infinity) - (left.event?.lastSpawnedAt ?? -Infinity)
      : (left, right) => (left.event?.lastSpawnedAt ?? Infinity) - (right.event?.lastSpawnedAt ?? Infinity));
  }

  for (const group of visibleGroups)
    body.append(...group.rows);

  if (visibleGroups.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "ce-empty";
    cell.colSpan = actionsEnabled ? 3 : 2;
    cell.textContent = t("eventSearchEmpty");
    row.append(cell);
    body.append(row);
  }

  table.append(body);
  wrapper.append(table);
  return wrapper;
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

function createSingleGroup(area, catalogEvent, viewInstance, contentLanguageCode, copyEnabled, actionsEnabled, profile) {
  const event = getEventLastSeen(area, catalogEvent, viewInstance);
  const status = getEventCooldownStatus(area, catalogEvent, viewInstance, profile);
  const name = getLocalizedEventName(catalogEvent, contentLanguageCode);
  const triggerDescription = catalogEvent.triggerDescriptions
    ? catalogEvent.triggerDescriptions[contentLanguageCode] ?? catalogEvent.triggerDescriptions.CHS ?? ""
    : t("naturalOccurrence");
  const row = document.createElement("tr");
  row.innerHTML = `
    <td class="ce-name"><span class="ce-name-inner">${renderEventIcon(catalogEvent)}<span class="ce-name-content"><span class="ce-name-text"></span>${triggerDescription ? `<span class="ce-trigger"></span>` : ""}</span></span></td>
    <td class="ce-last-seen"></td>${actionsEnabled ? `<td class="ce-actions"><span class="ce-actions-group"></span></td>` : ""}`;
  row.querySelector(".ce-name-text").textContent = name;
  if (triggerDescription)
    row.querySelector(".ce-trigger").innerHTML = marked.parseInline(triggerDescription);
  row.querySelector(".ce-last-seen").append(createStatusCell(status));
  if (actionsEnabled) {
    const group = row.querySelector(".ce-actions-group");
    group.insertAdjacentHTML("beforeend", renderMapButton(catalogEvent));
    bindMapButton(row, area, catalogEvent, name, viewInstance, contentLanguageCode);
    if (copyEnabled)
      group.append(createCopyButton(getCopyText(area, catalogEvent, viewInstance, contentLanguageCode), catalogEvent));
  }

  return {
    event,
    rows: [row],
    searchText: `${name} ${stripMarkdown(triggerDescription)}`,
    eventTypes: new Set([catalogEvent.eventType]),
    statusKinds: new Set([status.kind])
  };
}

function createLinkedGroup(area, group, viewInstance, contentLanguageCode, copyEnabled, actionsEnabled) {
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

  const rows = [];
  const searchParts = [];
  for (const [index, catalogEvent] of entries.entries()) {
    const name = getLocalizedEventName(catalogEvent, contentLanguageCode);
    const triggerDescription = catalogEvent.triggerDescriptions
      ? catalogEvent.triggerDescriptions[contentLanguageCode] ?? catalogEvent.triggerDescriptions.CHS ?? ""
      : t("naturalOccurrence");
    const row = document.createElement("tr");
    row.className = "ce-linked-row";
    row.innerHTML = `
      <td class="ce-name"><span class="ce-name-inner">${renderEventIcon(catalogEvent)}<span class="ce-name-content"><span class="ce-name-text"></span>${triggerDescription ? `<span class="ce-trigger"></span>` : ""}</span></span></td>
      <td class="ce-last-seen"></td>${actionsEnabled ? `<td class="ce-actions"><span class="ce-actions-group"></span></td>` : ""}`;
    row.querySelector(".ce-name-text").textContent = name;
    if (triggerDescription)
      row.querySelector(".ce-trigger").innerHTML = marked.parseInline(triggerDescription);

    const statusCell = row.querySelector(".ce-last-seen");
    if (index === nextIndex) {
      statusCell.append(createPredictionCell(refreshAt, records[latestIndex].lastSeen.lastSpawnedAt));
    } else if (records[index].lastSeen) {
      statusCell.append(createStatusCell({ kind: "last-seen", event: records[index].lastSeen }));
    } else {
      statusCell.append(createStatusCell({ kind: "unknown", event: null }));
    }

    if (actionsEnabled) {
      const actions = row.querySelector(".ce-actions-group");
      actions.insertAdjacentHTML("beforeend", renderMapButton(catalogEvent));
      bindMapButton(row, area, catalogEvent, name, viewInstance, contentLanguageCode);
      if (copyEnabled)
        actions.append(createCopyButton(getCopyText(area, catalogEvent, viewInstance, contentLanguageCode), catalogEvent));
    }
    rows.push(row);
    searchParts.push(`${name} ${stripMarkdown(triggerDescription)}`);
  }

  const statusKinds = new Set([predictionActive ? "cooldown" : "last-seen"]);
  return {
    event: latest?.lastSeen ?? null,
    rows,
    searchText: searchParts.join(" "),
    eventTypes: new Set([group.eventType]),
    statusKinds
  };
}

function renderEventIcon(catalogEvent) {
  return catalogEvent.iconID
    ? `<img src="/assets/icons/${catalogEvent.iconID}.png" alt="" width="20" height="20" class="ce-icon">`
    : "";
}

function renderMapButton(catalogEvent) {
  return catalogEvent.mapPosition
    ? `<button class="ce-map-link" type="button"><img src="/assets/icons/60561.png" alt="" width="18" height="18"></button>`
    : "";
}

function bindMapButton(row, area, catalogEvent, name, viewInstance, contentLanguageCode) {
  const button = row.querySelector(".ce-map-link");
  if (!button) return;
  button.setAttribute("aria-label", t("openMap"));
  button.title = t("openMap");
  button.addEventListener("click", () => openEventMap(area, catalogEvent, name, viewInstance, contentLanguageCode));
}

function createStatusCell(status) {
  const cell = document.createElement("div");
  cell.className = "ce-status-cell";
  const lastSeenMeta = () => {
    if (!status.event)
      return null;
    const meta = document.createElement("span");
    meta.className = "ce-status-meta";
    meta.dataset.relativeTime = String(status.event.lastSpawnedAt);
    meta.textContent = formatRelativeTime(status.event.lastSpawnedAt);
    meta.title = formatAbsoluteTime(status.event.lastSpawnedAt);
    return meta;
  };

  if (status.kind === "ready") {
    const label = document.createElement("span");
    label.className = "ce-status ce-status--ready";
    label.textContent = t("statusReady");
    cell.append(label);
  } else if (status.kind === "cooldown") {
    cell.append(createCooldownLabel(status.readyAt));
    cell.append(createProgressBar(status.event.lastSpawnedAt, status.readyAt));
  } else if (status.kind === "last-seen" && status.event) {
    const label = document.createElement("span");
    label.className = "ce-status ce-status--unknown";
    label.dataset.relativeTime = String(status.event.lastSpawnedAt);
    label.textContent = formatRelativeTime(status.event.lastSpawnedAt);
    cell.append(label);
    const absolute = document.createElement("span");
    absolute.className = "ce-status-meta";
    absolute.textContent = formatAbsoluteTime(status.event.lastSpawnedAt);
    cell.append(absolute);
    return cell;
  } else {
    const label = document.createElement("span");
    label.className = "ce-status ce-status--unknown";
    label.textContent = t("statusNoRecord");
    cell.append(label);
    return cell;
  }

  const meta = lastSeenMeta();
  if (meta)
    cell.append(meta);
  return cell;
}

function createPredictionCell(refreshAt, startAt) {
  const cell = document.createElement("div");
  cell.className = "ce-status-cell";
  cell.append(createCooldownLabel(refreshAt), createProgressBar(startAt, refreshAt));
  const meta = document.createElement("span");
  meta.className = "ce-status-meta";
  meta.textContent = t("futureRefreshAt", { time: formatTimeOfDay(refreshAt) });
  cell.append(meta);
  return cell;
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
  button.innerHTML = `
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>`;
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
