export type EventType = "CE" | "FATE";
export type ObservedState = "Register" | "Warmup" | "Battle" | "Preparing" | "Running";

export interface ReportEvent {
  eventType: EventType;
  eventID: number;
  spawnedAt: number;
  observedState: ObservedState;
}

export interface ReportRequest {
  schemaVersion: 2;
  currentWorldID: number;
  dataCenterID: number;
  territoryID: number;
  zoneServerID: number;
  observedAt: number;
  reporterEpochID: string;
  pluginVersion: string;
  events: ReportEvent[];
}

export interface NormalizedReport extends ReportRequest {
  regionID: number;
  receivedAt: number;
}

export interface ReportResult {
  eventType: EventType;
  eventID: number;
  spawnedAt: number;
  status: "accepted" | "duplicate" | "stale" | "invalid" | "retry";
  revision: number;
}

export interface ReportResponse {
  requestID: string;
  serverTime: number;
  samplingRate: number;
  activeReporterCount: number;
  activeInstanceCount: number;
  targetReporterCount: number;
  reportRequestsPerHour: number;
  sqlRowsWrittenPerHour: number;
  results: ReportResult[];
}

export interface DurableEventState {
  territoryID: number;
  eventType: EventType;
  eventID: number;
  lastSpawnedAt: number;
  firstReceivedAt: number;
  observedState: ObservedState;
  sourceCount: 1 | 2;
  sourceIDs: string[];
}

export interface DurableInstanceState {
  zoneServerID: number;
  instanceEpoch: number;
  revision: number;
  lastReceivedAt: number;
  eventLastSeen: Record<string, DurableEventState>;
  areaTracks: Record<string, DurableAreaTrackCollection>;
  updatedAt: number;
}

export interface DurableAreaTrackCollection {
  nextTrackOrdinal: number;
  reporterTrackIDs: Record<string, string>;
  tracks: Record<string, DurableInstanceTrackState>;
}

export interface DurableInstanceTrackState {
  trackID: string;
  ordinal: number;
  firstObservedAt: number;
  lastReceivedAt: number;
  conflictDetectionStartedAt: number;
  conflictingTrackIDs: string[];
  eventLastSeen: Record<string, DurableEventState>;
  sourceIDs: string[];
}

export interface SnapshotInstance extends Omit<DurableInstanceState, "eventLastSeen" | "areaTracks"> {
  expiresAt: number;
  eventLastSeen: Record<string, Omit<DurableEventState, "sourceIDs" | "firstReceivedAt">>;
  areaTracks: Record<string, SnapshotInstanceTrack[]>;
}

export interface SnapshotInstanceTrack {
  trackID: string;
  ordinal: number;
  firstObservedAt: number;
  lastReceivedAt: number;
  expiresAt: number;
  eventLastSeen: Record<string, Omit<DurableEventState, "sourceIDs" | "firstReceivedAt">>;
}

export interface SnapshotResponse {
  type: "snapshot";
  serverTime: number;
  regionID: number;
  revision: number;
  instances: SnapshotInstance[];
}

export interface InstanceUpdatedMessage {
  type: "instance.updated";
  serverTime: number;
  regionID: number;
  revision: number;
  instance: SnapshotInstance;
}

export interface InstanceExpiredMessage {
  type: "instance.expired";
  serverTime: number;
  regionID: number;
  revision: number;
  zoneServerID: number;
}

export type RealtimeMessage = SnapshotResponse | InstanceUpdatedMessage | InstanceExpiredMessage;

export interface EventOccurrence {
  eventType: EventType;
  eventID: number;
  lastSpawnedAt: number | null;
}

export interface EventHistory {
  schemaVersion: 1;
  regionID: number;
  instanceID: number;
  territoryID: number;
  instanceEpoch: number;
  tracks: { trackID: string; events: EventOccurrence[] }[];
}

export interface EventHistorySnapshot extends EventHistory {
  revision: string;
  updatedAt: number;
}

export interface InstanceDirectoryArea {
  territoryID: number;
  areaCode: string;
  gameplay: string;
  lastActiveAt: number;
  activeUntil: number;
}

export interface InstanceDirectoryEntry {
  instanceID: number;
  instanceEpoch: number;
  lastActiveAt: number;
  activeUntil: number;
  expiresAt: number;
  activeReporterCount: number;
  samplingRate: number;
  areas: InstanceDirectoryArea[];
}

export interface InstanceDirectorySnapshot {
  schemaVersion: 1;
  regionID: number;
  updatedAt: number;
  instances: InstanceDirectoryEntry[];
}

export interface SubscriptionTarget {
  instanceID: number;
  territoryID: number;
}

export interface SubscriptionRequest {
  regionID?: number;
  dataCenterID?: number;
  instances: SubscriptionTarget[];
}

export interface NormalizedSubscriptionRequest {
  regionID: number;
  instances: SubscriptionTarget[];
}

export interface EventSubscription extends SubscriptionTarget {
  snapshotURL: string;
  revision: string;
  expiresAt: number;
  renewAfter: number;
}

export interface Env {
  ASSETS: Fetcher;
  DATA_CENTER_STATE: DurableObjectNamespace;
  UPLOAD_API_KEY: string;
  EVENT_SNAPSHOTS: R2Bucket;
  SNAPSHOT_PUBLIC_URL: string;
  SUBSCRIPTION_RATE_LIMITER: RateLimit;
}
