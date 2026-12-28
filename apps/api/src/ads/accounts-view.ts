import type { integrations } from "@prisma/client";
import type { AdAccount } from "./ads-network";

export interface AccountsView extends AdAccount {
  integration_id: string;
  connection_name: string;
  connection_type: string;
  disabled: boolean;
}

/** An ad account together with the connection it came from. */
export const viewOf = (account: AdAccount, card: integrations): AccountsView => ({
  ...account, integration_id: card.id, connection_name: card.name, connection_type: card.identifier, disabled: card.disabled,
});
