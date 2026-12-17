// ============================================================================
// Authentication Service: Hotel QR Room Sessions, Email/WhatsApp OTP & JWT
// ============================================================================

import { createHash, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import { SupportedCurrency, assertSupportedCurrency } from '../types/domain';

import {
  OtpDeliveryService,
  type OtpDeliveryProvider,
} from './otp-delivery.service';

export type JwtRole =
  | 'GUEST'
  | 'DRIVER'
  | 'HOTEL_CONCIERGE'
  | 'HOTEL_FINANCE'
  | 'PLATFORM_ADMIN'
  | 'DISPATCHER';

export interface AuthTokenClaims {
  sub: string; // userId
  role: JwtRole;
  hotelId?: string;
  roomNumber?: string;
  driverId?: string;
  currency: SupportedCurrency;
}

export interface AuthUserProfile {
  id: string;
  role: JwtRole;
  fullName: string;
  email: string | null;
  whatsappPhone: string | null;
  preferredCurrency: SupportedCurrency;
  hotelId?: string;
  roomNumber?: string;
  driverId?: string;
}

export class AuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class AuthService {
  private static readonly OTP_TTL_SEC = 600; // 10 minutes
  private static readonly OTP_RATE_LIMIT_SEC = 45;
  private static readonly JWT_EXPIRY = '7d';

  private readonly otpDelivery: OtpDeliveryProvider;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    private readonly jwtSecret: string,
    otpDelivery?: OtpDeliveryProvider
  ) {
    if (!jwtSecret || jwtSecret.length < 16) {
      throw new Error('JWT_SECRET must be at least 16 characters.');
    }
    this.otpDelivery = otpDelivery ?? new OtpDeliveryService();
  }

  /**
   * Frictionless Guest Onboarding via Room/Lobby QR scan (?hotel_token=...&room=...).
   * Bypasses local SMS verification, binds guest to hotel + room, and issues a JWT.
   */
  async createQrGuestSession(params: {
    hotelToken: string;
    roomNumber: string;
    preferredCurrency?: SupportedCurrency;
    guestName?: string;
    email?: string;
    whatsappPhone?: string;
  }): Promise<{
    accessToken: string;
    userId: string;
    hotel: {
      id: string;
      name: string;
      corridor: string;
      billingCurrency: SupportedCurrency;
      allowRoomFolioCharge: boolean;
    };
    roomNumber: string;
    currency: SupportedCurrency;
  }> {
    const hotel = await this.prisma.hotel.findUnique({
      where: { qrAccessToken: params.hotelToken },
      select: {
        id: true,
        name: true,
        corridor: true,
        billingCurrency: true,
        allowRoomFolioCharge: true,
        isActive: true,
      },
    });

    if (!hotel || !hotel.isActive) {
      throw new AuthenticationError('Invalid or inactive hotel QR token.');
    }

    const currency: SupportedCurrency =
      params.preferredCurrency ?? (hotel.billingCurrency as SupportedCurrency);
    assertSupportedCurrency(currency);

    const guestSessionToken = `qr_${randomUUID()}`;
    const user = await this.prisma.user.create({
      data: {
        role: 'GUEST',
        fullName: params.guestName?.trim() || `Hotel Guest (Room ${params.roomNumber})`,
        email: params.email ?? null,
        whatsappPhone: params.whatsappPhone ?? null,
        guestSessionToken,
        authMethod: 'QR_GUEST_TOKEN',
        preferredCurrency: currency,
        boundHotelId: hotel.id,
        boundRoomNumber: params.roomNumber,
        isVerified: true,
        lastActiveAt: new Date(),
      },
      select: { id: true },
    });

    const accessToken = this.signToken({
      sub: user.id,
      role: 'GUEST',
      hotelId: hotel.id,
      roomNumber: params.roomNumber,
      currency,
    });

    return {
      accessToken,
      userId: user.id,
      hotel: {
        id: hotel.id,
        name: hotel.name,
        corridor: hotel.corridor,
        billingCurrency: hotel.billingCurrency as SupportedCurrency,
        allowRoomFolioCharge: hotel.allowRoomFolioCharge,
      },
      roomNumber: params.roomNumber,
      currency,
    };
  }

  /**
   * Generates a 6-digit Email or WhatsApp OTP stored hashed in Redis with rate limiting.
   */
  async issueOtp(params: {
    channel: 'EMAIL' | 'WHATSAPP';
    destination: string;
  }): Promise<{ expiresInSec: number; devPreviewCode?: string }> {
    const normalizedDest = params.destination.trim().toLowerCase();
    const rateKey = `otp:rate:${params.channel}:${normalizedDest}`;
    const allowed = await this.redis.set(
      rateKey,
      '1',
      'EX',
      AuthService.OTP_RATE_LIMIT_SEC,
      'NX'
    );

    if (!allowed) {
      throw new AuthenticationError(
        `Please wait ${AuthService.OTP_RATE_LIMIT_SEC} seconds before requesting another OTP.`
      );
    }

    const code = String(randomInt(100000, 1000000));
    const codeHash = this.hashOtp(normalizedDest, code);
    const otpKey = `otp:code:${params.channel}:${normalizedDest}`;

    await this.redis.set(otpKey, codeHash, 'EX', AuthService.OTP_TTL_SEC);

    await this.otpDelivery.deliver({
      channel: params.channel,
      destination: normalizedDest,
      code,
      ttlMinutes: Math.round(AuthService.OTP_TTL_SEC / 60),
    });

    return {
      expiresInSec: AuthService.OTP_TTL_SEC,
      ...(process.env.NODE_ENV !== 'production' ? { devPreviewCode: code } : {}),
    };
  }

  /**
   * Verifies OTP with constant-time hash comparison and returns a signed JWT.
   */
  async verifyOtp(params: {
    channel: 'EMAIL' | 'WHATSAPP';
    destination: string;
    code: string;
  }): Promise<{ accessToken: string; userId: string; user: AuthUserProfile }> {
    const normalizedDest = params.destination.trim().toLowerCase();
    const otpKey = `otp:code:${params.channel}:${normalizedDest}`;
    const storedHash = await this.redis.get(otpKey);

    if (!storedHash) {
      throw new AuthenticationError('OTP expired or not found.');
    }

    const expectedHash = this.hashOtp(normalizedDest, params.code);
    const valid =
      storedHash.length === expectedHash.length &&
      timingSafeEqual(Buffer.from(storedHash), Buffer.from(expectedHash));

    if (!valid) {
      throw new AuthenticationError('Invalid verification code.');
    }

    await this.redis.del(otpKey);

    const existingUser =
      params.channel === 'EMAIL'
        ? await this.prisma.user.findUnique({
            where: { email: normalizedDest },
            include: {
              driverProfile: { select: { id: true } },
              hotelStaffProfile: { select: { hotelId: true } },
            },
          })
        : await this.prisma.user.findFirst({
            where: { whatsappPhone: normalizedDest },
            include: {
              driverProfile: { select: { id: true } },
              hotelStaffProfile: { select: { hotelId: true } },
            },
          });

    const user =
      existingUser ??
      (await this.prisma.user.create({
        data: {
          role: 'GUEST',
          fullName: normalizedDest,
          email: params.channel === 'EMAIL' ? normalizedDest : null,
          whatsappPhone: params.channel === 'WHATSAPP' ? normalizedDest : null,
          authMethod: params.channel === 'EMAIL' ? 'EMAIL_OTP' : 'WHATSAPP_OTP',
          preferredCurrency: 'USD',
          isVerified: true,
        },
        include: {
          driverProfile: { select: { id: true } },
          hotelStaffProfile: { select: { hotelId: true } },
        },
      }));

    const hotelId = user.hotelStaffProfile?.hotelId ?? user.boundHotelId ?? undefined;
    const driverId = user.driverProfile?.id;
    const currency = (user.preferredCurrency ?? 'USD') as SupportedCurrency;

    const accessToken = this.signToken({
      sub: user.id,
      role: user.role as JwtRole,
      hotelId,
      roomNumber: user.boundRoomNumber ?? undefined,
      driverId,
      currency,
    });

    return {
      accessToken,
      userId: user.id,
      user: {
        id: user.id,
        role: user.role as JwtRole,
        fullName: user.fullName ?? normalizedDest,
        email: user.email ?? (params.channel === 'EMAIL' ? normalizedDest : null),
        whatsappPhone:
          user.whatsappPhone ?? (params.channel === 'WHATSAPP' ? normalizedDest : null),
        preferredCurrency: currency,
        hotelId,
        roomNumber: user.boundRoomNumber ?? undefined,
        driverId,
      },
    };
  }

  async getUserProfile(claims: AuthTokenClaims): Promise<AuthUserProfile> {
    const user = await this.prisma.user.findUnique({
      where: { id: claims.sub },
      include: {
        driverProfile: { select: { id: true } },
        hotelStaffProfile: { select: { hotelId: true } },
      },
    });

    if (!user) {
      throw new AuthenticationError('User account not found.');
    }

    return {
      id: user.id,
      role: user.role as JwtRole,
      fullName: user.fullName,
      email: user.email,
      whatsappPhone: user.whatsappPhone,
      preferredCurrency: user.preferredCurrency as SupportedCurrency,
      hotelId: user.hotelStaffProfile?.hotelId ?? user.boundHotelId ?? undefined,
      roomNumber: user.boundRoomNumber ?? undefined,
      driverId: user.driverProfile?.id,
    };
  }

  signToken(claims: AuthTokenClaims): string {
    return jwt.sign(claims, this.jwtSecret, {
      expiresIn: AuthService.JWT_EXPIRY,
      issuer: 'redsea-mobility-api',
    });
  }

  verifyToken(token: string): AuthTokenClaims {
    try {
      const decoded = jwt.verify(token, this.jwtSecret, {
        issuer: 'redsea-mobility-api',
      }) as AuthTokenClaims;
      assertSupportedCurrency(decoded.currency);
      return decoded;
    } catch {
      throw new AuthenticationError('Invalid or expired authentication token.');
    }
  }

  private hashOtp(destination: string, code: string): string {
    return createHash('sha256')
      .update(`${destination}:${code}:${this.jwtSecret}`)
      .digest('hex');
  }
}
