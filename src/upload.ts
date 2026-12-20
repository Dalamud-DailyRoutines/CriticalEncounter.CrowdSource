import type { Env, NormalizedReport, ReportResponse } from "./models";
import { jsonError, validateReport } from "./validation";

const EDGE_REPORTER_TTL_SECONDS = 600;
const MAX_TRACKED_INSTANCES = 512;
const MAX_REPORTERS_PER_INSTANCE = 256;

const inFlightReports = new Map<string, Promise<Response>>();
const edgeReportersByInstance = new Map<string, Map<string, number>>();

export async function handleUpload(request: Request, env: Env): Promise<Response> {
  const receivedAt = Math.floor(Date.now() / 1000);
  const validation = await validateReport(request, env, receivedAt);
  if ("response" in validation) return validation.response;

  const requestID = crypto.randomUUID();
  const report = validation.report;
  const edgeReporterCount = recordEdgeReporter(report.regionID, report.zoneServerID, report.reporterEpochID, receivedAt);
  const cacheKey = createCacheKey(report);
  const cachedResponse = await caches.default.match(cacheKey);
  if (cachedResponse)
    return createCachedResponse(cachedResponse, requestID, receivedAt, edgeReporterCount);

  const reportKey = cacheKey.url;
  const activeRequest = inFlightReports.get(reportKey);
  if (activeRequest) {
    let sharedResponse: Response;
    try {
      sharedResponse = await activeRequest;
    } catch (error) {
      console.error(JSON.stringify({
        requestID,
        regionID: report.regionID,
        dataCenterID: report.dataCenterID,
        zoneServerID: report.zoneServerID,
        error: String(error)
      }));
      return jsonError("state_service_unavailable", 503);
    }
    const coalescedResponse = await caches.default.match(cacheKey);
    if (coalescedResponse)
      return createCachedResponse(coalescedResponse, requestID, receivedAt, edgeReporterCount);
    if (sharedResponse.ok)
      return createCachedResponse(sharedResponse.clone(), requestID, receivedAt, edgeReporterCount);
    return sharedResponse.clone();
  }

  const durableRequest = forwardReport(report, env, requestID, cacheKey, edgeReporterCount);
  inFlightReports.set(reportKey, durableRequest);

  try {
    return (await durableRequest).clone();
  } catch (error) {
    console.error(JSON.stringify({
      requestID,
      regionID: report.regionID,
      dataCenterID: report.dataCenterID,
      zoneServerID: report.zoneServerID,
      error: String(error)
    }));
    return jsonError("state_service_unavailable", 503);
  } finally {
    if (inFlightReports.get(reportKey) === durableRequest)
      inFlightReports.delete(reportKey);
  }
}

async function forwardReport(
  report: NormalizedReport,
  env: Env,
  requestID: string,
  cacheKey: Request,
  edgeReporterCount: number
): Promise<Response> {
  const id = env.DATA_CENTER_STATE.idFromName(`region:${report.regionID}`);
  const durableObject = env.DATA_CENTER_STATE.get(id);
  const response = await durableObject.fetch("https://internal/internal/reports", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-request-id": requestID,
      "x-edge-reporter-count": String(edgeReporterCount)
    },
    body: JSON.stringify(report)
  });

  if (response.ok) {
    const cacheHeaders = new Headers(response.headers);
    cacheHeaders.set("cache-control", "public, max-age=90");
    try {
      await caches.default.put(cacheKey, new Response(response.clone().body, {
        status: response.status,
        headers: cacheHeaders
      }));
    } catch (error) {
      console.warn(JSON.stringify({ event: "report_cache.put_failed", error: String(error) }));
    }
  }

  return response;
}

async function createCachedResponse(
  response: Response,
  requestID: string,
  receivedAt: number,
  edgeReporterCount: number
): Promise<Response> {
  const payload = await response.json<ReportResponse>();
  const activeReporterCount = Math.max(1, payload.activeReporterCount, edgeReporterCount);
  const samplingRate = Math.min(
    payload.samplingRate,
    Math.min(1, payload.targetReporterCount / activeReporterCount)
  );
  return Response.json({
    ...payload,
    requestID,
    serverTime: receivedAt,
    activeReporterCount,
    samplingRate
  } satisfies ReportResponse, {
    headers: {
      "cache-control": "no-store",
      "x-ce-report-cache": "hit"
    }
  });
}

function recordEdgeReporter(regionID: number, zoneServerID: number, reporterEpochID: string, now: number): number {
  const instanceKey = `${regionID}:${zoneServerID}`;
  let reporters = edgeReportersByInstance.get(instanceKey);
  if (!reporters) {
    if (edgeReportersByInstance.size >= MAX_TRACKED_INSTANCES) {
      const oldestKey = edgeReportersByInstance.keys().next().value;
      if (oldestKey !== undefined)
        edgeReportersByInstance.delete(oldestKey);
    }
    reporters = new Map<string, number>();
  } else {
    edgeReportersByInstance.delete(instanceKey);
  }
  edgeReportersByInstance.set(instanceKey, reporters);

  const cutoff = now - EDGE_REPORTER_TTL_SECONDS;
  for (const [id, lastSeenAt] of reporters) {
    if (lastSeenAt < cutoff)
      reporters.delete(id);
  }

  reporters.delete(reporterEpochID);
  reporters.set(reporterEpochID, now);
  while (reporters.size > MAX_REPORTERS_PER_INSTANCE) {
    const oldestReporter = reporters.keys().next().value;
    if (oldestReporter === undefined) break;
    reporters.delete(oldestReporter);
  }

  return Math.max(1, reporters.size);
}

function createCacheKey(report: NormalizedReport): Request {
  const events = report.events
    .map(event => `${event.eventType}-${event.eventID}-${event.spawnedAt}`)
    .sort()
    .join("_");
  return new Request(
    `https://report-cache.internal/${report.regionID}/${report.zoneServerID}/${report.territoryID}/${events}`
  );
}
