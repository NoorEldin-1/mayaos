import { RequestMethod } from "@nestjs/common";
import { ModulesContainer } from "@nestjs/core";
import type { Harness } from "./harness";

export interface Door {
  method: "get" | "post" | "put" | "patch" | "del";
  path: string;
  role?: string;
  /** Works without an account, or for another server. */
  open: boolean;
  platform: boolean;
}

/** Every address of the API, read from the controllers themselves, so a new one is tested from its first day. */
export function doorsOf(h: Harness): Door[] {
  const all: Door[] = [];
  const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v ?? ""]) as string[];
  for (const module of h.app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (typeof metatype !== "function") continue;
      // The managers of the ad networks share their doors through a parent class.
      const handlers = new Map<string, unknown>();
      for (let p = metatype.prototype as object; p && p !== Object.prototype; p = Object.getPrototypeOf(p) as object) {
        for (const [name, own] of Object.entries(Object.getOwnPropertyDescriptors(p))) if (!handlers.has(name)) handlers.set(name, own.value);
      }
      for (const [name, handler] of handlers) {
        if (name === "constructor" || typeof handler !== "function" || !Reflect.hasMetadata("method", handler)) continue;
        const meta = <T>(key: string): T | undefined => (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, metatype)) as T | undefined;
        const method = ({ [RequestMethod.GET]: "get", [RequestMethod.POST]: "post", [RequestMethod.PUT]: "put", [RequestMethod.PATCH]: "patch", [RequestMethod.DELETE]: "del" } as Record<number, Door["method"]>)[Reflect.getMetadata("method", handler) as number];
        if (!method) throw new Error(`Unknown method of ${metatype.name}.${name}`);
        for (const base of list(Reflect.getMetadata("path", metatype))) for (const rest of list(Reflect.getMetadata("path", handler))) {
          all.push({ method, path: `/${[base, rest].join("/")}`.replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1"), role: meta<string>("role"), open: Boolean(meta("public") || meta("machine")), platform: Boolean(meta("platformAdmin")) });
        }
      }
    }
  }
  if (all.length < 300) throw new Error(`Only ${all.length} doors were found.`);
  return all;
}
