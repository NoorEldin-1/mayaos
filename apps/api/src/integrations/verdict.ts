import type { Json } from "./meta/graph";

/** Why another company refused us. Signing in again only helps when it is `fatal`; what is `transient` goes away by itself. */
export interface Verdict {
  code: string;
  fatal: boolean;
  transient: boolean;
  message: string;
}
const dead = (code: string, message: string): Verdict => ({ code, fatal: true, transient: false, message });
const soon = (code: string, message: string): Verdict => ({ code, fatal: false, transient: true, message });
const blocked = (code: string, message: string): Verdict => ({ code, fatal: false, transient: false, message });

const RECONNECT = "Connect the account again.";
const EXPIRED = dead("token_expired", `The sign-in has expired. ${RECONNECT}`);
const REJECTED = dead("token_invalid", `The sign-in is no longer accepted. ${RECONNECT}`);
const BUSY = soon("rate_limited", "Too many requests for the moment. It will be tried again.");
const DOWN = soon("provider_unavailable", "The other side does not answer right now. It will be tried again.");
const PERMISSION = blocked("missing_permission", "The account is connected, but a permission is missing. Connect it again and allow everything it asks for.");
export const UNREACHABLE = DOWN;
export const SIGNED_OUT = EXPIRED;

/** Meta says the exact reason in a second number. */
const META_REASONS: Record<number, Verdict> = {
  463: EXPIRED,
  460: dead("password_changed", `The password of the account was changed. ${RECONNECT}`),
  458: dead("app_removed", `The app was removed from the account. ${RECONNECT}`),
  459: dead("user_checkpointed", "Meta wants the owner of the account to confirm who they are. Open Facebook first, then connect again."),
  464: dead("user_checkpointed", "Meta wants the owner of the account to confirm who they are. Open Facebook first, then connect again."),
  467: dead("session_invalid", `The sign-in was ended. ${RECONNECT}`),
  492: dead("page_access_lost", `The person who connected this no longer manages the Page. ${RECONNECT}`),
};
const META_BUSY = [4, 17, 32, 341, 368, 613];
const META_DOWN = [1, 2];
const META_PERMISSION = [3, 10, 200, 294, 299];

/** The words of OAuth for a grant that is over. */
const OVER = ["invalid_token", "invalid_grant", "unauthorized_client", "access_denied", "invalid_code", "token_revoked", "account_inactive", "invalid_auth", "token_expired"];
const OUR_APP = ["invalid_client", "invalid_client_id", "bad_client_secret", "incorrect_client_credentials", "invalid_client_secret"];

export function judge({ status, json }: { status: number; json: Json }): Verdict {
  const error = json?.error as unknown;
  if (error && typeof error === "object" && typeof (error as Json).code === "number" && ((error as Json).type || (error as Json).fbtrace_id)) return ofMeta(error as Json, status);
  if (typeof error === "string") {
    if (OVER.includes(error)) return dead("access_refused", `The permission to use this account is over. ${RECONNECT}`);
    if (OUR_APP.includes(error)) return blocked("invalid_client", "The keys of the app are not accepted. The administrator of the platform has to check them.");
  }
  if (status === 401) return REJECTED;
  if (status === 403) return PERMISSION;
  if (status === 429) return BUSY;
  if (status >= 500 || status < 400) return DOWN;
  return REJECTED;
}

function ofMeta({ code, error_subcode, message }: Json, status: number): Verdict {
  if (code === 190 || code === 102) return META_REASONS[Number(error_subcode)] ?? REJECTED;
  if (code === 100 && /appsecret_proof/i.test(String(message ?? ""))) return blocked("app_configuration", "The app is set up in a way that refuses our requests. The administrator of the platform has to check it.");
  if (META_BUSY.includes(code as number)) return BUSY;
  if (META_DOWN.includes(code as number)) return DOWN;
  if (META_PERMISSION.includes(code as number)) return PERMISSION;
  return judge({ status, json: {} });
}

/** Carries the reason along, so that whoever catches it knows whether the account has to be connected again. */
export class Refused extends Error {
  constructor(readonly verdict: Verdict) {
    super(verdict.message);
  }
}
