import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { and, asc, eq, inArray, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service.js";
import { device, deviceTrustBootstrap, user } from "../database/tables.schema.js";
import { OwnershipService } from "../ownership.js";
import { createDeviceToken, hashDeviceToken } from "./device-token.js";

type Device = typeof device.$inferSelect;
const KINDS = new Set<string>(device.kind.enumValues);
const LAST_SEEN_RESOLUTION = sql`interval '1 minute'`;

// Credentials of devices revoked by an admin or owned by a banned user do not authenticate.
const usable = (tokenHash: string) =>
  and(
    eq(device.tokenHash, tokenHash),
    isNull(device.revokedAt),
    notExists(sql`(select 1 from ${user} where ${user.id} = ${device.userId} and ${user.banned})`),
  );

export function presentDevice(row: Device) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    createdAt: row.createdAt,
    tokenRotatedAt: row.tokenRotatedAt,
    lastSeenAt: row.lastSeenAt,
  };
}

const DESKTOP_PLATFORM = /^(macos|windows|linux)-(arm64|x64)$/;
const PHONE_PLATFORMS = new Set(["android", "ios"]);
const APP_VERSION = /^[0-9][0-9A-Za-z.+-]{0,31}$/;
const OS_VERSION = /^[\x20-\x7e]{1,64}$/;

// The app reports only its build and platform: never names, paths or anything the user typed.
export function readHeartbeat(kind: Device["kind"], body: unknown) {
  const { appVersion, platform, osVersion } = (body ?? {}) as Record<string, unknown>;
  if (typeof appVersion !== "string" || !APP_VERSION.test(appVersion)) {
    throw new BadRequestException("appVersion must be a version of at most 32 characters");
  }
  const validPlatform =
    typeof platform === "string" &&
    (kind === "computer" ? DESKTOP_PLATFORM.test(platform) : PHONE_PLATFORMS.has(platform));
  if (!validPlatform) {
    throw new BadRequestException(
      kind === "computer"
        ? "platform must be macos, windows or linux with arm64 or x64, like macos-arm64"
        : "platform must be android or ios",
    );
  }
  const trimmedOs = typeof osVersion === "string" ? osVersion.trim() : "";
  if (osVersion !== undefined && osVersion !== null && !OS_VERSION.test(trimmedOs)) {
    throw new BadRequestException("osVersion must be at most 64 printable characters");
  }
  return { appVersion, platform: platform as string, osVersion: trimmedOs || null };
}

export function readDeviceInput(body: unknown) {
  const { name, kind } = (body ?? {}) as Record<string, unknown>;
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed.length < 1 || trimmed.length > 100) {
    throw new BadRequestException("name must be 1-100 characters");
  }
  if (typeof kind !== "string" || !KINDS.has(kind)) {
    throw new BadRequestException("kind must be computer or phone");
  }
  return { name: trimmed, kind: kind as Device["kind"] };
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ownership: OwnershipService,
  ) {}

  async list(userId: string) {
    const rows = await this.database.db
      .select()
      .from(device)
      .where(and(eq(device.userId, userId), isNull(device.revokedAt)))
      .orderBy(asc(device.createdAt));
    return rows.map(presentDevice);
  }

  async register(userId: string, input: ReturnType<typeof readDeviceInput>) {
    const { token, hash } = createDeviceToken();
    return this.database.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(device)
        .values({ userId, ...input, tokenHash: hash })
        .returning();
      const [first] = await tx
        .insert(deviceTrustBootstrap)
        .values({ userId, firstDeviceId: row!.id })
        .onConflictDoNothing()
        .returning({ id: deviceTrustBootstrap.firstDeviceId });
      if (first)
        await tx.update(device).set({ approvedAt: new Date() }).where(eq(device.id, row!.id));
      return { device: presentDevice(row!), firstDevice: first !== undefined, token };
    });
  }

  async bindClientKey(caller: Device, key: string) {
    if (caller.relayClientKey === key) return;
    const [bound] = await this.database.db
      .update(device)
      .set({ relayClientKey: key })
      .where(
        and(
          usable(caller.tokenHash),
          or(isNull(device.relayClientKey), eq(device.relayClientKey, key)),
        ),
      )
      .returning({ key: device.relayClientKey });
    if (!bound) throw new ConflictException("Device key changed");
  }

  async trustStatus(caller: Device) {
    const rows = await this.database.db
      .select({
        id: device.id,
        name: device.name,
        key: device.relayClientKey,
        approvedAt: device.approvedAt,
      })
      .from(device)
      .where(and(eq(device.userId, caller.userId), isNull(device.revokedAt)));
    const [bootstrap] = await this.database.db
      .select({ id: deviceTrustBootstrap.firstDeviceId })
      .from(deviceTrustBootstrap)
      .where(eq(deviceTrustBootstrap.userId, caller.userId));
    return {
      self: caller.id,
      canClaim:
        bootstrap?.id === caller.id &&
        caller.createdAt.getTime() === caller.tokenRotatedAt.getTime(),
      devices: rows,
      grants: caller.relayGrants ?? {},
    };
  }

  async claimFirst(caller: Device) {
    const [row] = await this.database.db
      .update(device)
      .set({ approvedAt: sql`coalesce(${device.approvedAt}, now())` })
      .where(
        and(
          usable(caller.tokenHash),
          sql`${device.tokenRotatedAt} = ${device.createdAt}`,
          sql`exists(select 1 from ${deviceTrustBootstrap} where ${deviceTrustBootstrap.userId} = ${device.userId} and ${deviceTrustBootstrap.firstDeviceId} = ${device.id})`,
        ),
      )
      .returning({ id: device.id });
    if (!row) throw new ForbiddenException();
  }

  async hostGrant(caller: Device, id: string) {
    const chain = [];
    const visited = new Set<string>();
    let currentId = id;
    let expectedKey: string | undefined;
    while (!visited.has(currentId) && visited.size < 32) {
      visited.add(currentId);
      const [current] = await this.database.db
        .select({
          key: device.relayClientKey,
          approved: device.approvedAt,
          grants: device.relayGrants,
        })
        .from(device)
        .where(
          and(eq(device.userId, caller.userId), eq(device.id, currentId), isNull(device.revokedAt)),
        );
      if (
        !current?.approved ||
        !current.key ||
        (expectedKey !== undefined && current.key !== expectedKey)
      )
        throw new ForbiddenException();
      const grant = current.grants?.[caller.id];
      if (!grant) {
        if (!chain.length) throw new ForbiddenException();
        return { ...chain[0], chain };
      }
      chain.push({ ...grant, key: current.key, deviceId: currentId });
      currentId = grant.issuerId;
      expectedKey = grant.issuer;
    }
    throw new ForbiddenException();
  }

  async approve(
    caller: Device,
    deviceId: string,
    key: string,
    grants: NonNullable<Device["relayGrants"]>,
  ) {
    await this.database.db.transaction(async (tx) => {
      const [authority] = await tx
        .select({ approvedAt: device.approvedAt })
        .from(device)
        .where(usable(caller.tokenHash))
        .for("update");
      if (
        !authority?.approvedAt ||
        !caller.relayClientKey ||
        Object.values(grants).some((grant) => grant.issuer !== caller.relayClientKey) ||
        caller.id === deviceId
      )
        throw new ForbiddenException();
      const [target] = await tx
        .update(device)
        .set({ relayGrants: grants, approvedAt: sql`coalesce(${device.approvedAt}, now())` })
        .where(
          and(
            eq(device.userId, caller.userId),
            eq(device.id, deviceId),
            eq(device.relayClientKey, key),
            isNull(device.approvedAt),
            isNull(device.revokedAt),
          ),
        )
        .returning({ id: device.id });
      if (!target) throw new ConflictException("Device request changed");
    });
  }

  async rotateToken(userId: string, deviceId: string) {
    await this.ownership.device(userId, deviceId);
    const { token, hash } = createDeviceToken();
    const [row] = await this.database.db
      .update(device)
      .set({
        tokenHash: hash,
        tokenRotatedAt: new Date(),
        approvedAt: null,
        relayClientKey: null,
        relayGrants: null,
      })
      .where(and(eq(device.id, deviceId), eq(device.userId, userId)))
      .returning();
    return { device: presentDevice(row!), token };
  }

  async revoke(userId: string, deviceId: string) {
    await this.ownership.device(userId, deviceId);
    await this.database.db
      .delete(device)
      .where(and(eq(device.id, deviceId), eq(device.userId, userId)));
  }

  async heartbeat(deviceId: string, input: ReturnType<typeof readHeartbeat>) {
    await this.database.db.update(device).set(input).where(eq(device.id, deviceId));
  }

  async stillUsable(deviceIds: ReadonlyArray<string>) {
    if (deviceIds.length === 0) return new Set<string>();
    const rows = await this.database.db
      .select({ id: device.id })
      .from(device)
      .where(
        and(
          inArray(device.id, [...deviceIds]),
          isNull(device.revokedAt),
          notExists(
            sql`(select 1 from ${user} where ${user.id} = ${device.userId} and ${user.banned})`,
          ),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  // Resolves a device credential; last_seen_at is written at most once a minute per device.
  async authenticate(token: string) {
    const tokenHash = hashDeviceToken(token);
    const [touched] = await this.database.db
      .update(device)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          usable(tokenHash),
          or(
            isNull(device.lastSeenAt),
            lt(device.lastSeenAt, sql`now() - ${LAST_SEEN_RESOLUTION}`),
          ),
        ),
      )
      .returning();
    if (touched) return touched;
    const [row] = await this.database.db.select().from(device).where(usable(tokenHash));
    return row;
  }
}
