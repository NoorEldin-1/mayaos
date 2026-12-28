import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../common/http";
import { Provider } from "./provider";

export const PROVIDERS = Symbol("providers");

@Injectable()
export class Registry {
  private readonly providers: Map<string, Provider>;

  constructor(@Inject(PROVIDERS) providers: Provider[]) {
    this.providers = new Map(providers.map((p) => [p.identifier, p]));
  }

  has(identifier: string): boolean {
    return this.providers.has(identifier);
  }

  get(identifier: string): Provider {
    const provider = this.providers.get(identifier);
    if (!provider) throw new ApiError(404, `Integration provider [${identifier}] is not registered.`);
    return provider;
  }

  all(): Provider[] {
    return [...this.providers.values()];
  }
}
