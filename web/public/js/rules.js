import { state, elements, getServerNowSeconds, TRACK_ACTIVE_WINDOW_SECONDS } from "./state.js";
import { t, formatAbsoluteTime, formatTimeOfDay } from "./i18n.js";

export const copyConfiguration = {
  default: {
    enabled: true,
    cooldownMinutesByEventType: {},
    rules: []
  },
  gameplays: {
    SaveTheQueen: {
      enabled: true,
      cooldownMinutesByEventType: { CE: 80 },
      rules: [
        { eventType: "CE", eventIDs: [16, 32], format: "lastSeen" }
      ]
    },
    OccultCrescent: {
      enabled: true,
      cooldownMinutesByEventType: { CE: 60, FATE: 60 },
      rules: [
        { eventType: "CE", eventIDs: [48, 64], format: "lastSeen" }
      ],
      linkedGroups: [
        { areaCodes: ["SouthHorn"], eventType: "FATE", eventIDs: [1976, 1977], intervalMinutes: 30, predictionToleranceMinutes: 35 },
        { areaCodes: ["NorthHorn"], eventType: "FATE", eventIDs: [2073, 2072], intervalMinutes: 30, predictionToleranceMinutes: 35 }
      ]
    },
    Eureka: {
      enabled: false,
      cooldownMinutesByEventType: {},
      rules: []
    }
  }
};

export function getCopyProfile(gameplayCode) {
  return copyConfiguration.gameplays[gameplayCode] ?? copyConfiguration.default;
}

export function getCopyRule(profile, area, catalogEvent) {
  return profile.rules?.find(rule =>
    (!rule.eventType || rule.eventType === catalogEvent.eventType)
    && (!rule.eventIDs || rule.eventIDs.includes(catalogEvent.eventID))
    && (!rule.areaCodes || rule.areaCodes.includes(area.code)));
}

export function getLinkedCopyGroup(profile, area, catalogEvent) {
  return profile.linkedGroups?.find(group =>
    group.eventType === catalogEvent.eventType
    && group.areaCodes.includes(area.code)
    && group.eventIDs.includes(catalogEvent.eventID));
}

export function getLinkedGroupEntries(area, group) {
  return group.eventIDs
    .map(eventID => area.events.find(event => event.eventType === group.eventType && event.eventID === eventID))
    .filter(Boolean);
}

export function getEventLastSeen(area, catalogEvent, instance) {
  return instance.eventLastSeen[`${area.territoryID}:${catalogEvent.eventType}:${catalogEvent.eventID}`];
}

export function getLocalizedEventName(catalogEvent, contentLanguageCode) {
  return catalogEvent.localizedNames[contentLanguageCode]
    ?? catalogEvent.localizedNames.CHS
    ?? `${catalogEvent.eventType} ${catalogEvent.eventID}`;
}

export function getCopyFormat(profile, area, catalogEvent) {
  const rule = getCopyRule(profile, area, catalogEvent);
  const cooldownMinutes = rule?.cooldownMinutes
    ?? profile.cooldownMinutesByEventType?.[catalogEvent.eventType]
    ?? null;
  return {
    cooldownMinutes,
    format: rule?.format ?? (cooldownMinutes === null ? "lastSeen" : "cooldown")
  };
}

export function getEventCooldownStatus(area, catalogEvent, instance, profile = getCopyProfile(area.gameplay)) {
  const { cooldownMinutes, format } = getCopyFormat(profile, area, catalogEvent);
  const event = getEventLastSeen(area, catalogEvent, instance);
  if (format === "lastSeen" || cooldownMinutes === null)
    return { kind: "last-seen", cooldownMinutes: null, event };
  if (!event)
    return { kind: "unknown", cooldownMinutes, event: null };

  const totalSeconds = cooldownMinutes * 60;
  const elapsedSeconds = Math.max(0, getServerNowSeconds() - event.lastSpawnedAt);
  if (elapsedSeconds >= totalSeconds)
    return { kind: "ready", cooldownMinutes, event };

  return {
    kind: "cooldown",
    cooldownMinutes,
    event,
    readyAt: event.lastSpawnedAt + totalSeconds,
    progress: elapsedSeconds / totalSeconds
  };
}

export function getCopyText(area, catalogEvent, instance, contentLanguageCode) {
  const profile = getCopyProfile(area.gameplay);
  const linkedGroup = getLinkedCopyGroup(profile, area, catalogEvent);
  if (linkedGroup)
    return formatLinkedCopyText(area, linkedGroup, instance, contentLanguageCode);

  const name = getLocalizedEventName(catalogEvent, contentLanguageCode);
  const event = getEventLastSeen(area, catalogEvent, instance);
  const { cooldownMinutes, format } = getCopyFormat(profile, area, catalogEvent);
  return format === "lastSeen"
    ? formatLastSeenCopyText(name, event)
    : formatCooldownCopyText(name, event, cooldownMinutes);
}

export function formatAreaSummaryCopyText(area, instance, contentLanguageCode) {
  const profile = getCopyProfile(area.gameplay);
  const lines = [];
  for (const catalogEvent of area.events) {
    if (getLinkedCopyGroup(profile, area, catalogEvent))
      continue;

    const status = getEventCooldownStatus(area, catalogEvent, instance, profile);
    const recentlySeen = status.event
      && getServerNowSeconds() - status.event.lastSpawnedAt < TRACK_ACTIVE_WINDOW_SECONDS;
    if (status.kind === "ready" || (status.kind === "last-seen" && recentlySeen))
      lines.push(getCopyText(area, catalogEvent, instance, contentLanguageCode));
  }

  const name = area.localizedNames[contentLanguageCode] ?? area.name;
  return lines.length === 0
    ? `${name}【${t("copyNaturalRefresh")}】`
    : `${name}\n${lines.join("\n")}`;
}

function formatLastSeenCopyText(name, event) {
  return `${name}【${t("copyLastSeen", { time: formatCopyLastSeenTime(event) })}】`;
}

function formatCooldownCopyText(name, event, cooldownMinutes) {
  const now = getServerNowSeconds();
  const difference = event ? Math.max(0, now - event.lastSpawnedAt) : Number.POSITIVE_INFINITY;
  const status = difference >= cooldownMinutes * 60
    ? t("copyAvailable")
    : t("copyWaitingMinutes", { minutes: Math.max(1, Math.ceil((cooldownMinutes * 60 - difference) / 60)) });
  return `${name}（${status}）【${t("copyLastSeen", { time: formatCopyLastSeenTime(event) })}】`;
}

function formatCopyLastSeenTime(event) {
  if (!event)
    return t("copyNoRecord");
  if (getServerNowSeconds() - event.lastSpawnedAt >= 21_600)
    return t("copyLongAgo");
  return `${formatAbsoluteTime(event.lastSpawnedAt)}（${formatCopyRelativeTime(event.lastSpawnedAt)}）`;
}

function formatCopyRelativeTime(unixSeconds) {
  const difference = Math.max(0, getServerNowSeconds() - unixSeconds);
  if (difference < 60)
    return t("copySecondsAgo", { value: difference });
  if (difference < 3600)
    return t("copyMinutesAgo", { value: Math.floor(difference / 60) });
  return t("copyHoursAgo", { value: Math.floor(difference / 3600) });
}

function formatLinkedCopyText(area, group, instance, contentLanguageCode) {
  const entries = getLinkedGroupEntries(area, group);
  const records = entries.map(event => ({ event, lastSeen: getEventLastSeen(area, event, instance) }));
  if (records.every(item => !item.lastSeen))
    return `${entries.map(event => getLocalizedEventName(event, contentLanguageCode)).join("/")}【${t("copyNaturalRefresh")}】`;

  const latest = records
    .filter(item => item.lastSeen)
    .reduce((current, item) => item.lastSeen.lastSpawnedAt > current.lastSeen.lastSpawnedAt ? item : current);
  const now = getServerNowSeconds();
  const predictionToleranceMinutes = group.predictionToleranceMinutes ?? group.intervalMinutes + 5;
  if (now - latest.lastSeen.lastSpawnedAt > predictionToleranceMinutes * 60)
    return `${entries.map(event => getLocalizedEventName(event, contentLanguageCode)).join("/")}【${t("copyNaturalRefresh")}】`;

  const intervalSeconds = group.intervalMinutes * 60;
  const latestIndex = records.indexOf(latest);
  const nextIndex = (latestIndex + 1) % records.length;
  const nextEvent = entries[nextIndex];
  const refreshAt = latest.lastSeen.lastSpawnedAt + intervalSeconds;
  const nextName = getLocalizedEventName(nextEvent, contentLanguageCode);
  if (refreshAt <= now)
    return `${nextName}【${t("copyNaturalRefresh")}】`;
  const minutes = Math.ceil((refreshAt - now) / 60);
  return `${formatTimeOfDay(refreshAt)}（${t("copyWaitingMinutes", { minutes })}）${t("copyRefreshSuffix")}【${nextName}】`;
}

export function showToast(message) {
  window.clearTimeout(state.copyToastTimer);
  elements.copyToast.textContent = message;
  elements.copyToast.setAttribute("aria-hidden", "false");
  elements.copyToast.classList.add("is-visible");
  state.copyToastTimer = window.setTimeout(() => {
    elements.copyToast.classList.remove("is-visible");
    elements.copyToast.setAttribute("aria-hidden", "true");
  }, 2_200);
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      console.debug("Clipboard API unavailable, using fallback.", error);
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied)
    throw new Error("Clipboard access is unavailable");
}
