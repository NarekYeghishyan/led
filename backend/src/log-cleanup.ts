/**
 * Journal cleanup: Access sync records in change_log (entities products / categories / currencies / t:*) older than
 * 7 days are deleted once a day. Changes made on the site / in the admin (orders, customers, product_web, photos,
 * settings…) are kept forever.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cleanupLoginLog } from './login-record';

const KEEP_DAYS = 7;
const BATCH = 20_000;

@Injectable()
export class LogCleanupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('LogCleanup');
  private tick: NodeJS.Timeout | null = null;
  private stopping = false;
  constructor(@InjectDataSource() private ds: DataSource) {}

  onApplicationBootstrap() {
    setTimeout(() => this.run().catch((e) => this.log.error((e as Error).message)), 5 * 60_000);
    this.tick = setInterval(() => this.run().catch((e) => this.log.error((e as Error).message)), 24 * 3600_000);
  }
  onApplicationShutdown() { this.stopping = true; if (this.tick) clearInterval(this.tick); }

  /** Deletes in batches so a big first run doesn't lock the table for long. */
  async run() {
    let total = 0;
    while (!this.stopping) {
      const r = await this.ds.query(
        `DELETE FROM change_log WHERE id IN (
           SELECT id FROM change_log
           WHERE at < now() - interval '${KEEP_DAYS} days'
             AND (entity IN ('products','categories','currencies') OR entity LIKE 't:%')
           LIMIT ${BATCH})`);
      const n = Array.isArray(r) ? Number(r[1] ?? 0) : 0;
      total += n;
      if (n < BATCH) break;
    }
    const ll = await cleanupLoginLog(this.ds);
    if (ll) this.log.log(`deleted ${ll} login journal rows (only the last 10 of each person are kept)`);
    if (total) this.log.log(`deleted ${total} Access sync journal records older than ${KEEP_DAYS} days`);
  }
}
