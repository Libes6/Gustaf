import { WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";
import {
  createOutdatedServerDescriptionCommand,
  createOutdatedServerUpdateCommand,
} from "@t3tools/client-runtime/state/outdatedServerUpdate";
import { createEnvironmentServerConfigsAtom } from "@t3tools/client-runtime/state/shell";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSession } from "./session";

export const serverEnvironment = createServerEnvironmentAtoms(connectionAtomRuntime, {
  initialConfigValueAtom: environmentSession.initialConfigValueAtom,
  usageLimitSources: true,
  usageLimitsCommand: true,
  providerCatalogsOnDemand: true,
  providerCatalogDigests: true,
  providerStatusDeltas: true,
  omitRefreshedProviders: true,
});
export const describeOutdatedServer = createOutdatedServerDescriptionCommand(connectionAtomRuntime);
export const updateOutdatedServer = createOutdatedServerUpdateCommand(connectionAtomRuntime);
export const environmentServerConfigsAtom = createEnvironmentServerConfigsAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

export const mobileMcp = {
  mcpServerStatus: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:server:mcp-status",
    tag: WS_METHODS.mcpServersStatus,
  }),
  signInMcpServer: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp:server-sign-in",
    tag: WS_METHODS.mcpServersSignIn,
  }),
  submitMcpServerSignInCallback: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp:server-sign-in-callback",
    tag: WS_METHODS.mcpServersSubmitSignInCallback,
  }),
  signOutMcpServer: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp:server-sign-out",
    tag: WS_METHODS.mcpServersSignOut,
  }),
};
