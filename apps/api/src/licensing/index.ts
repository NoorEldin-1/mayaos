import { ActivationController } from "./activation.controller";
import { LicenseKeys } from "./keys.service";
import { Licenses } from "./licenses.service";
import { LicensingAdminController } from "./licensing-admin.controller";
import { SectionMeters } from "./meters.service";
import { MyUsageController } from "./my-usage.controller";
import { PlanChange } from "./plan-change.service";
import { LicenseSweeps } from "./sweeps.service";
import { UsageActions } from "./usage.actions";

export const licensingControllers = [ActivationController, LicensingAdminController, MyUsageController];
export const licensingProviders = [Licenses, LicenseKeys, SectionMeters, PlanChange, UsageActions, LicenseSweeps];
