import { getRegionForDataCenter, hasRegion } from "./catalog";
import type { Env } from "./models";
import { jsonError } from "./validation";

export async function handleRealtime(request: Request, env: Env, regionOrDataCenterID: number): Promise<Response> {
  if (!Number.isSafeInteger(regionOrDataCenterID)) return jsonError("unsupported_region", 404);
  const regionID = hasRegion(regionOrDataCenterID)
    ? regionOrDataCenterID
    : getRegionForDataCenter(regionOrDataCenterID);
  if (!regionID) return jsonError("unsupported_region", 404);
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket")
    return jsonError("websocket_required", 426);

  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== url.origin)
    return jsonError("invalid_origin", 403);

  const id = env.DATA_CENTER_STATE.idFromName(`region:${regionID}`);
  const durableObject = env.DATA_CENTER_STATE.get(id);
  const headers = new Headers(request.headers);

  return durableObject.fetch(`https://internal/internal/realtime/${regionID}`, { headers });
}
