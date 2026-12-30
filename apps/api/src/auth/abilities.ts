/** What a key can be allowed to do. "read" and "write" are for the actions of the sections; the others each open one part. */
export const ABILITIES = ["read", "write", "posts:read", "posts:write", "integrations:read", "media:read", "media:write", "analytics:read", "notifications:read", "*"];

/** Requests in a minute for all keys of a workspace together. */
export const API_PER_MINUTE = 120;
