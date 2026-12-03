import { assert, it } from "@effect/vitest";
import { SecretProviderId, ServerSettings as ServerSettingsSchema } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { mapSettingsSecrets, SECRET_REDACTED } from "./settingsSecrets.ts";

const decodeSettings = Schema.decodeUnknownSync(ServerSettingsSchema);

const withOAuth = (clientSecret: unknown) =>
  decodeSettings({
    mcpServers: {
      jam: {
        enabled: true,
        transport: {
          type: "http",
          url: "https://mcp.jam.test/mcp",
          oauth: { clientId: "mine", clientSecret },
        },
      },
    },
  });

const clientSecretOf = (settings: ReturnType<typeof withOAuth>) => {
  const transport = settings.mcpServers["jam" as keyof typeof settings.mcpServers]?.transport;
  return transport?.type === "http" ? transport.oauth?.clientSecret : undefined;
};

it("keeps a typed OAuth client secret in the secret store and shows clients the redacted marker", () => {
  const stored: Array<{ secretName: string; value: string }> = [];
  const shown = mapSettingsSecrets(withOAuth("typed"), ({ secretName, value }) => {
    if (secretName.startsWith("mcp-server-")) stored.push({ secretName, value });
    return { value, redacted: true };
  });
  assert.strictEqual(clientSecretOf(shown), SECRET_REDACTED);
  assert.strictEqual(stored.length, 1);
  assert.strictEqual(stored[0]?.value, "typed");
  assert.match(stored[0]?.secretName ?? "", /^mcp-server-.*-oauth-/);
});

it("leaves an OAuth client secret reference as written and never stores it", () => {
  const reference = { provider: SecretProviderId.make("vault"), reference: "jam-client" };
  const stored: Array<string> = [];
  const shown = mapSettingsSecrets(withOAuth(reference), ({ secretName, value }) => {
    if (secretName.startsWith("mcp-server-")) stored.push(value);
    return { value, redacted: true };
  });
  assert.deepEqual(clientSecretOf(shown), reference);
  assert.deepEqual(stored, []);
});
