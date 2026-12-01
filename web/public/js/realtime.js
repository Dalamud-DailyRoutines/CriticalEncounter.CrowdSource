import { state, elements, getServerNowSeconds } from "./state.js";
import { t, getSelectedLanguage } from "./i18n.js";

let handlers = { onInstancesChanged: () => {} };

export function setRealtimeHandlers(nextHandlers) {
  handlers = nextHandlers;
}

export function connect() {
  if (state.articleID || document.visibilityState !== "visible") return;

  window.clearTimeout(state.reconnectTimer);
  if (state.socket) {
    state.socket.onclose = null;
    state.socket.close(1000, "selection_changed");
    state.socket = null;
  }

  setConnectionState("connecting", "statusConnecting");
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}/v1/realtime/${state.selectedDataCenterID}`);
  state.socket = socket;

  socket.addEventListener("open", () => {
    state.reconnectAttempt = 0;
    setConnectionState("online", "statusLive");
  });

  socket.addEventListener("message", event => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch (error) {
      console.debug("Ignored malformed realtime message.", error);
      return;
    }

    if (typeof message.serverTime === "number")
      state.serverOffsetMS = message.serverTime * 1000 - Date.now();

    let shouldRenderDetails = false;
    if (message.type === "snapshot") {
      state.instances = new Map(message.instances.map(instance => [instance.zoneServerID, instance]));
      state.hasSnapshot = true;
      shouldRenderDetails = true;
    } else if (message.type === "instance.updated") {
      state.instances.set(message.instance.zoneServerID, message.instance);
      shouldRenderDetails = state.selectedZoneServerID === null
        || message.instance.zoneServerID === state.selectedZoneServerID;
    } else if (message.type === "instance.expired") {
      state.instances.delete(message.zoneServerID);
      shouldRenderDetails = state.selectedZoneServerID === null
        || message.zoneServerID === state.selectedZoneServerID;
    }

    state.lastUpdateAt = Date.now();
    pruneExpiredInstances();
    updateConnectionTime();
    handlers.onInstancesChanged(shouldRenderDetails);
  });

  socket.addEventListener("close", () => {
    if (state.socket !== socket) return;
    state.socket = null;
    scheduleReconnect();
  });

  socket.addEventListener("error", () => setConnectionState("offline", "statusDisconnected"));
}

export function disconnect() {
  window.clearTimeout(state.reconnectTimer);
  const socket = state.socket;
  state.socket = null;
  if (!socket) return;
  socket.onclose = null;
  socket.close(1000, "page_hidden");
}

export function reconnectNow() {
  window.clearTimeout(state.reconnectTimer);
  state.reconnectAttempt = 0;
  connect();
}

function scheduleReconnect() {
  if (document.visibilityState !== "visible" || state.articleID) return;
  setConnectionState("reconnecting", "statusReconnecting");
  const delays = [1, 2, 5, 10, 30];
  const seconds = delays[Math.min(state.reconnectAttempt, delays.length - 1)];
  state.reconnectAttempt++;
  state.reconnectTimer = window.setTimeout(connect, (seconds + Math.random()) * 1000);
}

export function updateConnectionTime() {
  const timeElement = elements.connectionStatus.querySelector(".status-time");
  if (state.lastUpdateAt === 0) {
    timeElement.textContent = "";
    timeElement.removeAttribute("dateTime");
    return;
  }

  timeElement.textContent = new Date(state.lastUpdateAt).toLocaleTimeString(getSelectedLanguage()?.locale, { hour12: false });
  timeElement.dateTime = new Date(state.lastUpdateAt).toISOString();
}

export function setConnectionState(connectionState, labelKey) {
  state.connectionLabelKey = labelKey;
  elements.connectionStatus.dataset.state = connectionState;
  elements.connectionStatus.querySelector(".status-label").textContent = t(labelKey);
  elements.connectionStatus.setAttribute("aria-label", t(labelKey));
  const retryable = connectionState === "offline"
    || connectionState === "error"
    || connectionState === "reconnecting";
  elements.connectionStatus.title = retryable ? t("reconnectHint") : "";
  updateConnectionTime();
}

export function pruneExpiredInstances() {
  const now = getServerNowSeconds();
  for (const [zoneServerID, instance] of state.instances) {
    if (instance.lastReceivedAt < now - 86_400)
      state.instances.delete(zoneServerID);
  }

  if (state.hasSnapshot
    && state.selectedZoneServerID !== null
    && !state.instances.has(state.selectedZoneServerID))
    state.selectedZoneServerID = null;
}
