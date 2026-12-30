/** Words the server and the screens use for the team. It may import nothing from outside this folder. */

export const EMPLOYEE_ROLES = ["agent", "lead", "manager", "admin"] as const;
/** "left" is the only one that is no longer on the team: everybody else is paid and planned for. */
export const EMPLOYEE_STATUSES = ["active", "on_leave", "remote", "left"] as const;
export const ON_THE_TEAM = ["active", "on_leave", "remote"];
export const LEAVE_KINDS = ["annual", "sick", "unpaid", "remote", "personal", "other"] as const;
/** What a job can do in the workspace when it gets a login. A lead has no more rights than an agent. */
export const ACCESS_ROLES = { agent: "USER", manager: "MANAGER", admin: "ADMIN" } as const;
export type AccessRole = keyof typeof ACCESS_ROLES;
export const accessFor = (job: string): AccessRole => (job === "manager" || job === "admin" ? job : "agent");

export const TASK_STATUSES = ["todo", "doing", "done", "cancelled"] as const;
export const OPEN_TASK = ["todo", "doing"];

export const REFERRAL_TYPES = ["customer", "partner", "vendor", "talent"] as const;
export const REFERRAL_STATUSES = ["new", "contacted", "in_review", "won", "lost"] as const;
export const ROSTER_MAX = 1000;
