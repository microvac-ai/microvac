/** Budget rules. The queries and transactions still live in `services/budgets.ts` and move here gradually. */
export {
  budgetStatusFromObserved,
  budgetWindow,
  hardStopReached,
  scopePauseBlock,
  shouldResolveSoftIncident,
  softIncidentDue,
  unpricedUsageBlocks,
  warningReached,
} from "./domain/policy.js";
