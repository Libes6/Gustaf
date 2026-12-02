import {
  BadRequestException,
  Body,
  type CanActivate,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { CurrentSession, SessionGuard, type UserSession } from "../auth/session.guard.js";
import { FailureLimiter } from "../auth/app-sign-in.js";
import { readDeviceToken } from "./device-token.js";
import {
  DevicesService,
  presentDevice,
  readDeviceInput,
  readHeartbeat,
} from "./devices.service.js";

// Apps send one heartbeat a day and on launch; this only stops a misbehaving client.
export const HEARTBEAT_RATE_LIMIT = { requests: 30, windowMs: 60 * 60 * 1000 };

type AuthenticatedDevice = NonNullable<Awaited<ReturnType<DevicesService["authenticate"]>>>;

interface DeviceRequest {
  headers: { authorization?: string };
  device?: AuthenticatedDevice;
}

// Authenticates a computer or phone by its own device token (`Authorization: Bearer gdt_…`).
@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(private readonly devices: DevicesService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<DeviceRequest>();
    const token = readDeviceToken(request.headers.authorization);
    const device = token ? await this.devices.authenticate(token) : undefined;
    if (!device) throw new UnauthorizedException();
    request.device = device;
    return true;
  }
}

export const CurrentDevice = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<DeviceRequest>().device!,
);

function clientKey(body: unknown) {
  const key = (body as { key?: unknown } | null)?.key;
  if (
    typeof key !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(key) ||
    Buffer.from(key, "base64url").toString("base64url") !== key
  )
    throw new BadRequestException("Invalid device key");
  return key;
}

@Controller("v1/devices")
export class DevicesController {
  private readonly heartbeats = new FailureLimiter(
    HEARTBEAT_RATE_LIMIT.requests,
    HEARTBEAT_RATE_LIMIT.windowMs,
  );

  constructor(private readonly devices: DevicesService) {}

  @Get("trust")
  @UseGuards(DeviceGuard)
  trust(@CurrentDevice() caller: AuthenticatedDevice) {
    return this.devices.trustStatus(caller);
  }

  @Post("self/claim")
  @HttpCode(204)
  @UseGuards(DeviceGuard)
  claim(@CurrentDevice() caller: AuthenticatedDevice) {
    return this.devices.claimFirst(caller);
  }

  @Post("self/key")
  @HttpCode(204)
  @UseGuards(DeviceGuard)
  bind(@CurrentDevice() caller: AuthenticatedDevice, @Body() body: unknown) {
    return this.devices.bindClientKey(caller, clientKey(body));
  }

  @Get(":id/host-grant")
  @UseGuards(DeviceGuard)
  grant(@CurrentDevice() caller: AuthenticatedDevice, @Param("id") id: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      throw new BadRequestException("Invalid device id");
    return this.devices.hostGrant(caller, id);
  }

  @Post(":id/approve")
  @HttpCode(204)
  @UseGuards(DeviceGuard)
  approve(
    @CurrentDevice() caller: AuthenticatedDevice,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      throw new BadRequestException("Invalid device id");
    const grants = (body as { grants?: unknown } | null)?.grants;
    if (
      !grants ||
      typeof grants !== "object" ||
      Array.isArray(grants) ||
      Object.keys(grants).length > 128
    )
      throw new BadRequestException("Invalid host grants");
    const checked: Record<
      string,
      { hostKey: string; issuer: string; issuerId: string; proof: string }
    > = {};
    for (const [host, grant] of Object.entries(grants)) {
      if (!/^[0-9a-f-]{36}$/i.test(host) || !grant)
        throw new BadRequestException("Invalid host grant");
      checked[host] = {
        issuerId: caller.id,
        hostKey: clientKey({ key: grant.hostKey }),
        issuer: clientKey({ key: grant.issuer }),
        proof: clientKey({ key: grant.proof }),
      };
    }
    return this.devices.approve(caller, id, clientKey(body), checked);
  }

  @Get("self")
  @UseGuards(DeviceGuard)
  self(@CurrentDevice() device: AuthenticatedDevice) {
    return { device: presentDevice(device) };
  }

  // Version and platform for the admin overview; last_seen_at is refreshed by the guard.
  @Post("heartbeat")
  @HttpCode(204)
  @UseGuards(DeviceGuard)
  async heartbeat(@CurrentDevice() device: AuthenticatedDevice, @Body() body: unknown) {
    if (this.heartbeats.blocked(device.id)) {
      throw new HttpException({ error: "rate_limited" }, 429);
    }
    this.heartbeats.fail(device.id);
    await this.devices.heartbeat(device.id, readHeartbeat(device.kind, body));
  }

  @Get()
  @UseGuards(SessionGuard)
  async list(@CurrentSession() { user }: UserSession) {
    return { devices: await this.devices.list(user.id) };
  }

  @Post()
  @UseGuards(SessionGuard)
  register(@CurrentSession() { user }: UserSession, @Body() body: unknown) {
    return this.devices.register(user.id, readDeviceInput(body));
  }

  @Post(":id/token")
  @HttpCode(200)
  @UseGuards(SessionGuard)
  rotateToken(@CurrentSession() { user }: UserSession, @Param("id") id: string) {
    return this.devices.rotateToken(user.id, id);
  }

  @Delete(":id")
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async revoke(@CurrentSession() { user }: UserSession, @Param("id") id: string) {
    await this.devices.revoke(user.id, id);
  }
}
