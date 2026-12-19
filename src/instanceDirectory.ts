import type { Env, InstanceDirectoryEntry, InstanceDirectorySnapshot } from "./models";

interface RegionMetaRow extends Record<string, SqlStorageValue> {
  region_id: number;
}

const PUBLISH_MIN_INTERVAL_SECONDS = 30;

export class InstanceDirectory {
  private storedRegionID = 0;
  private latestEntries: InstanceDirectoryEntry[] = [];
  private latestContent: string | null = null;
  private latestUpdatedAt = 0;
  private publishedContent: string | null = null;
  private publishedAt = 0;
  private retryAt = 0;
  private failures = 0;
  private publishing: Promise<void> | null = null;

  constructor(private readonly ctx: DurableObjectState, private readonly env: Env) {
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS instance_directory_meta
      (
        id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
        region_id INTEGER NOT NULL
      ) WITHOUT ROWID
    `);
    const rows = Array.from(ctx.storage.sql.exec<RegionMetaRow>(
      "SELECT region_id FROM instance_directory_meta WHERE id = 1"
    ));
    this.storedRegionID = rows[0]?.region_id ?? 0;
  }

  get regionID(): number {
    return this.storedRegionID;
  }

  get nextPublishAt(): number | undefined {
    if (!this.hasPendingChanges() || this.publishing)
      return undefined;
    const now = Math.floor(Date.now() / 1000);
    const readyAt = Math.max(now + 1, this.publishedAt + PUBLISH_MIN_INTERVAL_SECONDS, this.retryAt);
    return readyAt * 1000;
  }

  stage(regionID: number, instances: InstanceDirectoryEntry[], now: number): void {
    if (regionID > 0 && regionID !== this.storedRegionID) {
      this.ctx.storage.sql.exec(
        `INSERT INTO instance_directory_meta (id, region_id) VALUES (1, ?)
         ON CONFLICT(id) DO UPDATE SET region_id = excluded.region_id`,
        regionID
      );
      this.storedRegionID = regionID;
    }

    const content = JSON.stringify(instances);
    if (content === this.latestContent && this.publishedContent !== null)
      return;

    this.latestEntries = instances;
    this.latestContent = content;
    this.latestUpdatedAt = now;
  }

  async flush(): Promise<void> {
    try {
      if (!this.hasPendingChanges())
        return;

      if (this.publishing) {
        await this.publishing;
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      const readyAt = Math.max(this.publishedAt + PUBLISH_MIN_INTERVAL_SECONDS, this.retryAt);
      if (now < readyAt)
        return;

      this.publishing = this.publish().finally(() => {
        this.publishing = null;
      });
      await this.publishing;
    } finally {
      const nextPublishAt = this.nextPublishAt;
      if (nextPublishAt !== undefined) {
        const alarm = await this.ctx.storage.getAlarm();
        if (alarm === null || alarm > nextPublishAt)
          await this.ctx.storage.setAlarm(nextPublishAt);
      }
    }
  }

  private hasPendingChanges(): boolean {
    return this.storedRegionID > 0
      && this.latestContent !== null
      && this.latestContent !== this.publishedContent;
  }

  private async publish(): Promise<void> {
    while (this.hasPendingChanges()) {
      const now = Math.floor(Date.now() / 1000);
      const readyAt = Math.max(this.publishedAt + PUBLISH_MIN_INTERVAL_SECONDS, this.retryAt);
      if (now < readyAt)
        return;

      const content = this.latestContent!;
      const snapshot: InstanceDirectorySnapshot = {
        schemaVersion: 1,
        regionID: this.storedRegionID,
        updatedAt: this.latestUpdatedAt,
        instances: this.latestEntries
      };

      try {
        await this.env.EVENT_SNAPSHOTS.put(
          `v1/instances/${this.storedRegionID}.json.js`,
          JSON.stringify(snapshot),
          {
            httpMetadata: {
              contentType: "application/json; charset=utf-8",
              cacheControl: "public, max-age=0, s-maxage=30, must-revalidate"
            }
          }
        );
      } catch (error) {
        this.failures++;
        this.retryAt = Math.floor(Date.now() / 1000) + Math.min(300, 5 * 2 ** Math.min(this.failures - 1, 6));
        console.error(JSON.stringify({
          event: "instance_directory.publish_failed",
          regionID: this.storedRegionID,
          error: String(error)
        }));
        return;
      }

      this.publishedContent = content;
      this.publishedAt = Math.floor(Date.now() / 1000);
      this.retryAt = 0;
      this.failures = 0;
    }
  }
}
