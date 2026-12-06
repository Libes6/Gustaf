import { managedCapabilityDenial, type ServerConfig } from "@t3tools/contracts";

export function canShareWithGuest(
  permitted: boolean,
  config:
    | {
        readonly settings: Pick<ServerConfig["settings"], "guestSharingEnabled">;
        readonly environment: {
          readonly capabilities: Pick<ServerConfig["environment"]["capabilities"], "guestLinks">;
        };
        readonly managedPolicy?: ServerConfig["managedPolicy"];
      }
    | undefined,
) {
  return (
    permitted &&
    config?.settings.guestSharingEnabled === true &&
    config.environment.capabilities.guestLinks === true &&
    managedCapabilityDenial(config.managedPolicy, "connect") === undefined
  );
}
