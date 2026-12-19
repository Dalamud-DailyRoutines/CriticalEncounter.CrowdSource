import dataCenterData from "../web/public/assets/data-centers.json";
import dynamicEventCatalog from "../web/public/assets/dynamic-event-catalog.json";
import type { EventType } from "./models";

interface WorldEntry {
  id: number;
  name: string;
}

interface DataCenterEntry {
  id: number;
  name: string;
  regionID: number;
  serverGroup: string;
  languageCodes: string[];
  worlds: WorldEntry[];
}

interface RegionEntry {
  id: number;
  serverGroup: string;
  localizedNames: Record<string, string>;
}

interface CEEntry {
  ceID: number;
  iconID: number;
  order: number;
  localizedNames: Record<string, string>;
  canCoexist?: boolean;
}

interface FATEEntry {
  fateID: number;
  iconID: number;
  order: number;
  localizedNames: Record<string, string>;
}

interface CatalogEventEntry {
  eventType: EventType;
  eventID: number;
  iconID: number;
  order: number;
  localizedNames: Record<string, string>;
  canCoexist?: boolean;
}

interface RawEventArea {
  code: string;
  gameplay: string;
  name: string;
  localizedNames: Record<string, string>;
  mapNames: Record<string, string>;
  serverGroups: string[];
  territoryID: number;
  ces: CEEntry[];
  fates: FATEEntry[];
}

export interface EventArea extends RawEventArea {
  events: CatalogEventEntry[];
}

interface GameplayEntry {
  code: string;
  iconID: number;
  localizedNames: Record<string, string>;
  trackResetWindowSeconds?: number;
}

export const DATA_CENTERS = dataCenterData.dataCenters as DataCenterEntry[];
export const REGIONS = dataCenterData.regions as RegionEntry[];
export const EVENT_AREAS = (dynamicEventCatalog.areas as RawEventArea[]).map(area => ({
  ...area,
  events: [
    ...area.ces.map(ce => ({
      eventType: "CE" as const,
      eventID: ce.ceID,
      iconID: ce.iconID,
      order: ce.order,
      localizedNames: ce.localizedNames,
      canCoexist: ce.canCoexist
    })),
    ...area.fates.map(fate => ({
      eventType: "FATE" as const,
      eventID: fate.fateID,
      iconID: fate.iconID,
      order: fate.order,
      localizedNames: fate.localizedNames
    }))
  ].sort((left, right) => left.order - right.order)
}));

export const GAMEPLAYS = dynamicEventCatalog.gameplays as GameplayEntry[];

const WORLD_TO_DATA_CENTER = new Map<number, number>();
const REGION_BY_ID = new Map<number, RegionEntry>();
const DATA_CENTER_TO_REGION = new Map<number, number>();
const TERRITORY_TO_AREA = new Map<number, EventArea>();
const AREA_BY_CODE = new Map<string, EventArea>();
const TERRITORY_TO_EVENT_KEYS = new Map<number, Set<string>>();
const GAMEPLAY_TRACK_RESET_WINDOW = new Map<string, number>();
const COEXIST_EVENT_KEYS = new Set<string>();

for (const region of REGIONS)
  REGION_BY_ID.set(region.id, region);

for (const dataCenter of DATA_CENTERS) {
  for (const world of dataCenter.worlds)
    WORLD_TO_DATA_CENTER.set(world.id, dataCenter.id);

  DATA_CENTER_TO_REGION.set(dataCenter.id, dataCenter.regionID);
}

for (const area of EVENT_AREAS) {
  TERRITORY_TO_AREA.set(area.territoryID, area);
  AREA_BY_CODE.set(area.code, area);
  TERRITORY_TO_EVENT_KEYS.set(
    area.territoryID,
    new Set(area.events.map(event => `${event.eventType}:${event.eventID}`))
  );
}

for (const gameplay of GAMEPLAYS)
  GAMEPLAY_TRACK_RESET_WINDOW.set(
    gameplay.code,
    typeof gameplay.trackResetWindowSeconds === "number" && gameplay.trackResetWindowSeconds > 0
      ? gameplay.trackResetWindowSeconds
      : 0
  );

for (const area of EVENT_AREAS) {
  for (const event of area.events) {
    if (event.eventType === "CE" && event.canCoexist) {
      COEXIST_EVENT_KEYS.add(`${area.territoryID}:${event.eventType}:${event.eventID}`);
    }
  }
}

export function getDataCenterForWorld(worldID: number): number | undefined {
  return WORLD_TO_DATA_CENTER.get(worldID);
}

export function hasDataCenter(dataCenterID: number): boolean {
  return DATA_CENTERS.some(dataCenter => dataCenter.id === dataCenterID);
}

export function getServerGroupForDataCenter(dataCenterID: number): string | undefined {
  return DATA_CENTERS.find(dataCenter => dataCenter.id === dataCenterID)?.serverGroup;
}

export function hasRegion(regionID: number): boolean {
  return REGION_BY_ID.has(regionID);
}

export function getRegionForDataCenter(dataCenterID: number): number | undefined {
  return DATA_CENTER_TO_REGION.get(dataCenterID);
}

export function getServerGroupForRegion(regionID: number): string | undefined {
  return REGION_BY_ID.get(regionID)?.serverGroup;
}

export function getAreaForTerritory(territoryID: number): EventArea | undefined {
  return TERRITORY_TO_AREA.get(territoryID);
}

export function getAreaByCode(areaCode: string): EventArea | undefined {
  return AREA_BY_CODE.get(areaCode);
}

export function getTrackResetWindowSeconds(gameplayCode: string): number {
  return GAMEPLAY_TRACK_RESET_WINDOW.get(gameplayCode) ?? 0;
}

export function canEventCoexist(territoryID: number, eventType: EventType, eventID: number): boolean {
  return COEXIST_EVENT_KEYS.has(`${territoryID}:${eventType}:${eventID}`);
}

export function hasEvent(territoryID: number, eventType: EventType, eventID: number): boolean {
  return TERRITORY_TO_EVENT_KEYS.get(territoryID)?.has(`${eventType}:${eventID}`) ?? false;
}

export function getDataCenterName(dataCenterID: number): string {
  return DATA_CENTERS.find(dataCenter => dataCenter.id === dataCenterID)?.name ?? `DC ${dataCenterID}`;
}
