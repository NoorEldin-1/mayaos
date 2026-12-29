import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Cache } from "../common/redis";

export const QUEUE = "maya";
/** Long calls to the AI wait here, so that they never hold up a post that is due. */
export const SLOW_QUEUE = "maya-slow";
export const VERIFY_MAX_CHECKS = 15;
const VERIFY_EVERY = 2 * 60_000;

export interface VerifyJob {
  postId: string;
  publishIds: string[];
  check: number;
}

@Injectable()
export class PublishQueue implements OnModuleDestroy {
  readonly queue: Queue;
  readonly slow: Queue;

  constructor(cache: Cache) {
    const options = { connection: cache.redis, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 500 } };
    this.queue = new Queue(QUEUE, options);
    this.slow = new Queue(SLOW_QUEUE, options);
  }

  async verify(job: VerifyJob): Promise<void> {
    await this.queue.add("verify-post", job, { delay: VERIFY_EVERY });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.queue.close(), this.slow.close()]);
  }
}
