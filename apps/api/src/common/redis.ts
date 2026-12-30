import { Injectable, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { randomString } from "./crypto";

@Injectable()
export class Cache implements OnModuleDestroy {
  readonly redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redis.get(`maya:${key}`);
    return raw === null ? null : (JSON.parse(raw) as T);
  }

  async put(key: string, value: unknown, seconds: number): Promise<void> {
    await this.redis.set(`maya:${key}`, JSON.stringify(value ?? null), "EX", Math.max(1, Math.floor(seconds)));
  }

  /** Stores the value only when the key is free; answers whether it did. */
  async add(key: string, value: unknown, seconds: number): Promise<boolean> {
    return (await this.redis.set(`maya:${key}`, JSON.stringify(value), "EX", seconds, "NX")) === "OK";
  }

  async forget(key: string): Promise<void> {
    await this.redis.del(`maya:${key}`);
  }

  /** Reads a value and removes it in one step, so only one caller ever gets it. */
  async take<T>(key: string): Promise<T | null> {
    const raw = (await this.redis.multi().get(`maya:${key}`).del(`maya:${key}`).exec())?.[0]?.[1];
    return typeof raw === "string" ? (JSON.parse(raw) as T) : null;
  }

  async remember<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;
    const value = await load();
    await this.put(key, value, seconds);
    return value;
  }

  /** Counts a hit inside a fixed window and returns the running total. */
  async hit(key: string, seconds: number): Promise<number> {
    const count = await this.redis.incr(`maya:hit:${key}`);
    if (count === 1) await this.redis.expire(`maya:hit:${key}`, seconds);
    return count;
  }

  /** The running total, without counting. */
  async hits(key: string): Promise<number> {
    return Number((await this.redis.get(`maya:hit:${key}`)) ?? 0);
  }

  /** Runs `work` only if nobody else holds the lock; returns null when somebody does. */
  async withLock<T>(key: string, seconds: number, work: () => Promise<T>): Promise<T | null> {
    const name = `maya:lock:${key}`;
    const owner = randomString(20);
    if ((await this.redis.set(name, owner, "EX", seconds, "NX")) !== "OK") return null;
    try {
      return await work();
    } finally {
      await this.redis.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0", 1, name, owner);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
