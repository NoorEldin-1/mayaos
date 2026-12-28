import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Cache } from "../common/redis";

export const QUEUE = "maya";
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

  constructor(cache: Cache) {
    this.queue = new Queue(QUEUE, { connection: cache.redis, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 500 } });
  }

  async verify(job: VerifyJob): Promise<void> {
    await this.queue.add("verify-post", job, { delay: VERIFY_EVERY });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
