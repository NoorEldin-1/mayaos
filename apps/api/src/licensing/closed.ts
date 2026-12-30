import { ApiError } from "../common/http";
import { SECTION_NAMES, type Verdict } from "./licenses.service";

const said = (section: string, verdict: Verdict): string => {
  const name = SECTION_NAMES[section] ?? section;
  if (verdict === "not_in_plan") return `The ${name} module is not included in your plan.`;
  if (verdict === "overflow_read_only") return `The ${name} module is read-only: it is not included in your current plan.`;
  return "This section is not enabled for your workspace.";
};

/** The same answer from every door of a closed section. */
export const closed = (section: string, verdict: Verdict): ApiError => new ApiError(403, said(section, verdict), { status: "error", reason_code: "module_disabled", reason: verdict, module: section });
