import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import {
  githubRedirects,
  githubUser,
  registerDevice,
  signIn,
  withApi,
} from "./support/github-sign-in.mjs";

NodeTest.test(
  "GitHub callback signs in by cookie and bearer, and sign-out ends the session",
  async () => {
    await withApi(async ({ base, api, pool }) => {
      const alice = githubUser("alice");
      const first = await signIn(base, alice);
      NodeAssert.equal(githubRedirects.at(-1), `${base}/v1/auth/callback/github`);
      const stored = await pool.query(
        "select account_id, access_token from account where provider_id = 'github' and account_id = $1",
        [String(alice.id)],
      );
      NodeAssert.equal(stored.rows.length, 1);
      NodeAssert.notEqual(stored.rows[0].access_token, `at-${alice.login}`);
      const byCookie = await api("/v1/me", { auth: { cookie: first.cookie } });
      NodeAssert.equal(byCookie.status, 200);
      NodeAssert.equal(byCookie.body.user.email, alice.email);
      const byBearer = await api("/v1/me", { auth: { bearer: first.bearer } });
      NodeAssert.equal(byBearer.body.user.id, byCookie.body.user.id);

      const again = await signIn(base, alice, "gustaf://auth/done");
      const second = await api("/v1/me", { auth: { bearer: again.bearer } });
      NodeAssert.equal(second.body.user.id, byCookie.body.user.id);

      const signOut = await api("/v1/auth/sign-out", {
        auth: { bearer: first.bearer },
        method: "POST",
      });
      NodeAssert.equal(signOut.status, 200);
      NodeAssert.equal((await api("/v1/me", { auth: { bearer: first.bearer } })).status, 401);
      NodeAssert.equal((await api("/v1/me", { auth: { cookie: first.cookie } })).status, 401);
      NodeAssert.equal((await api("/v1/me", { auth: { bearer: again.bearer } })).status, 200);
    });
  },
);

NodeTest.test("two users cannot see or revoke each other's devices or sessions", async () => {
  await withApi(async ({ base, api }) => {
    const alice = await signIn(base, githubUser("alice"));
    const bob = await signIn(base, githubUser("bob"));
    const laptop = await registerDevice(api, { bearer: alice.bearer }, "Laptop", "computer");
    await registerDevice(api, { bearer: alice.bearer }, "Pixel", "phone");
    await registerDevice(api, { bearer: bob.bearer }, "Desktop", "computer");

    const aliceDevices = await api("/v1/devices", { auth: { bearer: alice.bearer } });
    NodeAssert.deepEqual(
      aliceDevices.body.devices.map((device) => [device.name, device.kind]),
      [
        ["Laptop", "computer"],
        ["Pixel", "phone"],
      ],
    );
    NodeAssert.ok(aliceDevices.body.devices.every((device) => !("tokenHash" in device)));
    const bobDevices = await api("/v1/devices", { auth: { bearer: bob.bearer } });
    NodeAssert.deepEqual(
      bobDevices.body.devices.map((device) => device.name),
      ["Desktop"],
    );

    const bobAuth = { bearer: bob.bearer };
    const foreign = laptop.device.id;
    NodeAssert.equal(
      (await api(`/v1/devices/${foreign}`, { auth: bobAuth, method: "DELETE" })).status,
      404,
    );
    NodeAssert.equal(
      (await api(`/v1/devices/${foreign}/token`, { auth: bobAuth, method: "POST" })).status,
      404,
    );
    NodeAssert.equal(
      (await api(`/v1/devices/not-a-uuid`, { auth: bobAuth, method: "DELETE" })).status,
      404,
    );
    NodeAssert.equal(
      (await api(`/v1/devices/${NodeCrypto.randomUUID()}`, { auth: bobAuth, method: "DELETE" }))
        .status,
      404,
    );
    NodeAssert.equal(
      (await api("/v1/devices/self", { auth: { bearer: laptop.token } })).status,
      200,
    );

    const aliceSession = (await api("/v1/me", { auth: { bearer: alice.bearer } })).body.session;
    const bobSessions = await api("/v1/sessions", { auth: bobAuth });
    NodeAssert.ok(bobSessions.body.sessions.every((session) => session.id !== aliceSession.id));
    NodeAssert.equal(
      (await api(`/v1/sessions/${aliceSession.id}`, { auth: bobAuth, method: "DELETE" })).status,
      404,
    );
    NodeAssert.equal((await api("/v1/me", { auth: { bearer: alice.bearer } })).status, 200);
  });
});

NodeTest.test(
  "device tokens are separate credentials that stop working on rotation and revocation",
  async () => {
    await withApi(async ({ base, api }) => {
      const owner = await signIn(base, githubUser("carol"));
      const auth = { bearer: owner.bearer };
      const { device, token } = await registerDevice(api, auth, "Workstation", "computer");
      NodeAssert.equal(device.lastSeenAt, null);
      NodeAssert.equal((await api("/v1/me", { auth: { bearer: token } })).status, 401);
      NodeAssert.equal((await api("/v1/devices/self", { auth })).status, 401);

      const self = await api("/v1/devices/self", { auth: { bearer: token } });
      NodeAssert.equal(self.status, 200);
      NodeAssert.equal(self.body.device.id, device.id);
      const listed = await api("/v1/devices", { auth });
      NodeAssert.ok(listed.body.devices[0].lastSeenAt);

      const rotated = await api(`/v1/devices/${device.id}/token`, { auth, method: "POST" });
      NodeAssert.equal(rotated.status, 200);
      NodeAssert.notEqual(rotated.body.token, token);
      NodeAssert.equal((await api("/v1/devices/self", { auth: { bearer: token } })).status, 401);
      NodeAssert.equal(
        (await api("/v1/devices/self", { auth: { bearer: rotated.body.token } })).status,
        200,
      );

      NodeAssert.equal(
        (await api(`/v1/devices/${device.id}`, { auth, method: "DELETE" })).status,
        204,
      );
      NodeAssert.equal(
        (await api("/v1/devices/self", { auth: { bearer: rotated.body.token } })).status,
        401,
      );
      NodeAssert.deepEqual((await api("/v1/devices", { auth })).body.devices, []);
      NodeAssert.equal(
        (await api(`/v1/devices/${device.id}`, { auth, method: "DELETE" })).status,
        404,
      );
    });
  },
);

NodeTest.test("a revoked session stops working at once", async () => {
  await withApi(async ({ base, api }) => {
    const profile = githubUser("dave");
    const phone = await signIn(base, profile);
    const laptop = await signIn(base, profile);
    const sessions = await api("/v1/sessions", { auth: { bearer: laptop.bearer } });
    NodeAssert.equal(sessions.body.sessions.length, 2);
    NodeAssert.equal(sessions.body.sessions.filter((session) => session.current).length, 1);
    NodeAssert.ok(sessions.body.sessions.every((session) => !("token" in session)));
    const other = sessions.body.sessions.find((session) => !session.current);

    const revoke = await api(`/v1/sessions/${other.id}`, {
      auth: { bearer: laptop.bearer },
      method: "DELETE",
    });
    NodeAssert.equal(revoke.status, 204);
    NodeAssert.equal((await api("/v1/me", { auth: { bearer: phone.bearer } })).status, 401);
    NodeAssert.equal((await api("/v1/me", { auth: { cookie: phone.cookie } })).status, 401);
    NodeAssert.equal((await api("/v1/me", { auth: { bearer: laptop.bearer } })).status, 200);
  });
});

NodeTest.test(
  "account deletion removes the user, sessions, OAuth accounts and devices",
  async () => {
    await withApi(async ({ base, api, pool }) => {
      const profile = githubUser("erin");
      const first = await signIn(base, profile);
      const second = await signIn(base, profile);
      const auth = { bearer: first.bearer };
      const { token } = await registerDevice(api, auth, "Phone", "phone");
      const userId = (await api("/v1/me", { auth })).body.user.id;
      const bystander = await signIn(base, githubUser("frank"));
      const bystanderDevice = await registerDevice(
        api,
        { bearer: bystander.bearer },
        "PC",
        "computer",
      );

      NodeAssert.equal((await api("/v1/me", { auth, method: "DELETE" })).status, 204);
      NodeAssert.equal((await api("/v1/me", { auth })).status, 401);
      NodeAssert.equal((await api("/v1/me", { auth: { bearer: second.bearer } })).status, 401);
      NodeAssert.equal((await api("/v1/devices/self", { auth: { bearer: token } })).status, 401);
      const { rows } = await pool.query(
        `select (select count(*) from "user" where id = $1)::int as users,
              (select count(*) from session where user_id = $1)::int as sessions,
              (select count(*) from account where user_id = $1)::int as accounts,
              (select count(*) from device where user_id = $1)::int as devices`,
        [userId],
      );
      NodeAssert.deepEqual(rows[0], { users: 0, sessions: 0, accounts: 0, devices: 0 });
      NodeAssert.equal(
        (await api("/v1/devices/self", { auth: { bearer: bystanderDevice.token } })).status,
        200,
      );

      const returning = await signIn(base, profile);
      const me = await api("/v1/me", { auth: { bearer: returning.bearer } });
      NodeAssert.equal(me.status, 200);
      NodeAssert.notEqual(me.body.user.id, userId);
    });
  },
);

function cookieJar() {
  const cookies = new Map();
  return {
    store(response) {
      for (const header of response.headers.getSetCookie()) {
        const [pair] = header.split(";");
        const separator = pair.indexOf("=");
        const name = pair.slice(0, separator);
        if (/max-age=0/i.test(header)) cookies.delete(name);
        else cookies.set(name, pair.slice(separator + 1));
      }
    },
    has: (name) => [...cookies.keys()].some((key) => key.endsWith(name)),
    header: () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
  };
}

function pkcePair() {
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
  };
}

function appStartPath({ redirectUri, challenge, state }) {
  const query = new URLSearchParams({
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return `/v1/auth/app/start?${query}`;
}

// Drives the system-browser half of the app handoff and returns the app redirect it ends on.
async function appBrowserSignIn(base, profile, { redirectUri, challenge, state }, githubError) {
  const jar = cookieJar();
  const start = await fetch(`${base}${appStartPath({ redirectUri, challenge, state })}`, {
    redirect: "manual",
  });
  NodeAssert.equal(start.status, 302);
  const authorize = new URL(start.headers.get("location"));
  NodeAssert.equal(
    authorize.origin + authorize.pathname,
    "https://github.com/login/oauth/authorize",
  );
  jar.store(start);
  const callbackQuery = githubError
    ? `error=${githubError}&state=${authorize.searchParams.get("state")}`
    : `code=${profile.login}&state=${authorize.searchParams.get("state")}`;
  const callback = await fetch(`${base}/v1/auth/callback/github?${callbackQuery}`, {
    headers: { cookie: jar.header() },
    redirect: "manual",
  });
  NodeAssert.equal(callback.status, 302);
  NodeAssert.equal(
    new URL(callback.headers.get("location"), base).href.split("?")[0],
    `${base}/v1/auth/app/done`,
  );
  jar.store(callback);
  const done = await fetch(new URL(callback.headers.get("location"), base), {
    headers: { cookie: jar.header() },
    redirect: "manual",
  });
  NodeAssert.equal(done.status, 302);
  jar.store(done);
  NodeAssert.equal(jar.has("session_token"), false, "the browser keeps no session cookie");
  NodeAssert.equal(jar.has("app_sign_in"), false);
  return new URL(done.headers.get("location"));
}

NodeTest.test(
  "the app handoff trades a one-time code and PKCE verifier for a bearer token",
  async () => {
    await withApi(async ({ base, api, pool }) => {
      const profile = githubUser("grace");
      const pkce = pkcePair();
      const redirectUri = "gustaf://auth";
      const landed = await appBrowserSignIn(base, profile, {
        redirectUri,
        challenge: pkce.challenge,
        state: "state-1",
      });
      NodeAssert.equal(`${landed.protocol}//${landed.host}`, redirectUri);
      NodeAssert.equal(landed.searchParams.get("state"), "state-1");
      const code = landed.searchParams.get("code");
      NodeAssert.match(code, /^[A-Za-z0-9_-]{43}$/);
      const stored = await pool.query("select code_hash from app_auth_code where user_id = $1", [
        (await pool.query('select id from "user" where email = $1', [profile.email])).rows[0].id,
      ]);
      NodeAssert.deepEqual(
        stored.rows.map((row) => row.code_hash),
        [NodeCrypto.createHash("sha256").update(code).digest("hex")],
      );

      const exchange = (body) => api("/v1/auth/app/token", { method: "POST", body });
      const valid = { code, code_verifier: pkce.verifier, redirect_uri: redirectUri };
      NodeAssert.deepEqual(await exchange({ ...valid, code_verifier: pkcePair().verifier }), {
        status: 400,
        body: { error: "invalid_grant" },
      });
      NodeAssert.equal(
        (await exchange({ ...valid, redirect_uri: "gustaf-dev://auth" })).status,
        400,
      );
      NodeAssert.deepEqual(await exchange({ code }), {
        status: 400,
        body: { error: "invalid_request" },
      });

      const granted = await exchange(valid);
      NodeAssert.equal(granted.status, 200);
      NodeAssert.deepEqual(Object.keys(granted.body).sort(), ["expiresAt", "token", "user"]);
      NodeAssert.ok(new Date(granted.body.expiresAt).getTime() > Date.now());
      NodeAssert.equal(granted.body.user.email, profile.email);
      NodeAssert.deepEqual(Object.keys(granted.body.user).sort(), ["email", "id", "image", "name"]);
      const me = await api("/v1/me", { auth: { bearer: granted.body.token } });
      NodeAssert.equal(me.status, 200);
      NodeAssert.equal(me.body.user.id, granted.body.user.id);

      NodeAssert.deepEqual(await exchange(valid), {
        status: 400,
        body: { error: "invalid_grant" },
      });
      NodeAssert.equal((await api("/v1/me", { auth: { bearer: granted.body.token } })).status, 401);

      const loopback = "http://127.0.0.1:49152/callback";
      const second = pkcePair();
      const again = await appBrowserSignIn(base, profile, {
        redirectUri: loopback,
        challenge: second.challenge,
        state: "state-2",
      });
      NodeAssert.equal(again.href.split("?")[0], loopback);
      const relogin = await exchange({
        code: again.searchParams.get("code"),
        code_verifier: second.verifier,
        redirect_uri: loopback,
      });
      NodeAssert.equal(relogin.status, 200);
      NodeAssert.equal(relogin.body.user.id, granted.body.user.id);
    });
  },
);

NodeTest.test(
  "the app handoff rejects foreign redirects and reports GitHub errors to the app",
  async () => {
    await withApi(async ({ base }) => {
      const { challenge } = pkcePair();
      for (const redirectUri of [
        "https://evil.test/callback",
        "gustaf://auth/../evil",
        "http://127.0.0.1:80/callback",
      ]) {
        const start = await fetch(
          `${base}${appStartPath({ redirectUri, challenge, state: "s" })}`,
          {
            redirect: "manual",
          },
        );
        NodeAssert.equal(start.status, 400);
        NodeAssert.deepEqual(await start.json(), { error: "invalid_redirect_uri" });
        NodeAssert.deepEqual(start.headers.getSetCookie(), []);
      }

      const denied = await appBrowserSignIn(
        base,
        githubUser("heidi"),
        { redirectUri: "gustaf-preview://auth", challenge, state: "s-3" },
        "access_denied",
      );
      NodeAssert.equal(denied.href, "gustaf-preview://auth?error=access_denied&state=s-3");

      const stray = await fetch(`${base}/v1/auth/app/done`, { redirect: "manual" });
      NodeAssert.equal(stray.status, 400);
      NodeAssert.match(stray.headers.get("content-type"), /^text\/plain/);
    });
  },
);

NodeTest.test(
  "only one simultaneous first registration wins, even after it is revoked",
  async () => {
    await withApi(async ({ base, api }) => {
      const session = await signIn(base, githubUser("bootstrap"));
      const auth = { bearer: session.bearer };
      const registrations = await Promise.all([
        registerDevice(api, auth, "Phone", "phone"),
        registerDevice(api, auth, "Laptop", "computer"),
      ]);
      const first = registrations.filter((result) => result.firstDevice);
      NodeAssert.equal(first.length, 1);
      NodeAssert.equal(
        (await api(`/v1/devices/${first[0].device.id}`, { auth, method: "DELETE" })).status,
        204,
      );
      NodeAssert.equal((await registerDevice(api, auth, "Next", "computer")).firstDevice, false);
    });
  },
);

NodeTest.test(
  "one approval supplies separate proofs to two hosts and rotating the laptop token revokes both",
  async () => {
    await withApi(async ({ base, api }) => {
      const owner = await signIn(base, githubUser("trust"));
      const register = (name, kind) => registerDevice(api, { bearer: owner.bearer }, name, kind);
      const phone = await register("Phone", "phone");
      const laptop = await register("Laptop", "computer");
      const hosts = await Promise.all([
        register("Mac", "computer"),
        register("Windows", "computer"),
      ]);
      const key = () => NodeCrypto.randomBytes(32).toString("base64url");
      const issuer = key(),
        recipient = key();
      const post = (actor, path, body) =>
        api(path, { auth: { bearer: actor.token }, method: "POST", body });
      for (const [actor, value] of [
        [phone, issuer],
        [laptop, recipient],
      ]) {
        NodeAssert.equal((await post(actor, "/v1/devices/self/key", { key: value })).status, 204);
      }
      const grants = Object.fromEntries(
        hosts.map((host) => [host.device.id, { hostKey: key(), issuer, proof: key() }]),
      );
      const approve = "/v1/devices/" + laptop.device.id + "/approve";
      NodeAssert.equal((await post(laptop, approve, { key: recipient, grants })).status, 403);
      NodeAssert.equal((await post(phone, approve, { key: recipient, grants })).status, 204);
      const read = (host) =>
        api("/v1/devices/" + laptop.device.id + "/host-grant", { auth: { bearer: host.token } });
      for (const host of hosts) {
        const result = await read(host);
        NodeAssert.equal(result.status, 200);
        NodeAssert.equal(result.body.key, recipient);
        NodeAssert.equal(result.body.proof, grants[host.device.id].proof);
      }
      await api("/v1/devices/" + laptop.device.id + "/token", {
        auth: { bearer: owner.bearer },
        method: "POST",
      });
      for (const host of hosts) NodeAssert.equal((await read(host)).status, 403);
    });
  },
);
