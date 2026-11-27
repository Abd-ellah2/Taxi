// ============================================================================
// Monitored 3-Way Chat Service: Guest↔Platform, Guest↔Driver, Driver↔Platform
// Real-time Socket.io, Content Auto-Moderation & Language Auto-Translation
// ============================================================================

import { PrismaClient, UserRole } from '@prisma/client';
import { Server as SocketIoServer } from 'socket.io';
import { ChatChannelType, SpokenLanguage } from '../types/domain';
import { ChatTranslationService } from './chat-translation.service';

// Suspicious patterns (phone sharing, external cash bypass, scam attempts)
const SUSPICIOUS_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /(?:\+?20|0020)?01[0125]\d{8}/,
    reason: 'EGYPTIAN_MOBILE_NUMBER_SHARED',
  },
  {
    regex: /\+?[1-9]\d{1,14}(?:[\s-]?\d{3,}){2,}/,
    reason: 'INTERNATIONAL_PHONE_NUMBER_SHARED',
  },
  {
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/,
    reason: 'DIRECT_EMAIL_SHARED',
  },
  {
    regex: /(?:outside|cancel\s+the\s+app|pay\s+me\s+direct|cash\s+only\s+outside|private\s+number|whatsapp\s+me|call\s+my\s+cell)/i,
    reason: 'PLATFORM_PAYMENT_BYPASS_ATTEMPT_EN',
  },
  {
    regex: /(?:ادفع\s*بره|كنسل\s*الابلكيشن|نتعامل\s*بره|رقمي\s*الخاص|كلمني\s*واتس|كاش\s*مباشر)/i,
    reason: 'PLATFORM_PAYMENT_BYPASS_ATTEMPT_AR',
  },
];

export interface SendChatMessageInput {
  channelId: string;
  senderId: string;
  senderRole: UserRole;
  messageText: string;
  attachmentUrl?: string;
  targetLanguage?: SpokenLanguage;
}

export class ChatService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly io?: SocketIoServer,
    private readonly translationService?: ChatTranslationService
  ) {}

  /**
   * Scans text for auto-moderation violations.
   */
  public moderateText(text: string): { flagged: boolean; reason: string | null } {
    for (const pattern of SUSPICIOUS_PATTERNS) {
      if (pattern.regex.test(text)) {
        return { flagged: true, reason: pattern.reason };
      }
    }
    return { flagged: false, reason: null };
  }

  /**
   * Gets or initializes a specific channel for a ride.
   */
  async getOrCreateChannel(params: {
    rideId: string;
    channelType: ChatChannelType;
    guestId: string;
    driverId?: string;
  }) {
    const existing = await this.prisma.chatChannel.findUnique({
      where: {
        rideId_channelType: {
          rideId: params.rideId,
          channelType: params.channelType,
        },
      },
      include: {
        messages: {
          take: 20,
          orderBy: { sentAt: 'desc' },
        },
      },
    });

    if (existing) return existing;

    return this.prisma.chatChannel.create({
      data: {
        rideId: params.rideId,
        channelType: params.channelType,
        guestId: params.guestId,
        driverId: params.driverId ?? null,
      },
      include: { messages: true },
    });
  }

  /**
   * Sends a message into a monitored channel.
   * Checks auto-moderation, optionally translates, stores in DB, and emits over Socket.io.
   */
  async sendMessage(input: SendChatMessageInput) {
    const channel = await this.prisma.chatChannel.findUnique({
      where: { id: input.channelId },
      include: {
        ride: {
          select: { id: true, bookingRef: true, status: true },
        },
      },
    });

    if (!channel) throw new Error('Chat channel not found.');

    const moderation = this.moderateText(input.messageText);

    let translatedText: string | null = null;
    if (this.translationService && input.targetLanguage) {
      try {
        const tr = await this.translationService.translateMessage({
          id: 'temp',
          rideId: channel.rideId,
          senderRole: input.senderRole as 'GUEST' | 'DRIVER' | 'CONCIERGE',
          sourceLanguage: 'EN',
          targetLanguage: input.targetLanguage,
          textOrPhraseKey: input.messageText,
        });
        translatedText = tr.translatedText;
      } catch {
        translatedText = null;
      }
    }

    const message = await this.prisma.chatMessage.create({
      data: {
        channelId: input.channelId,
        senderId: input.senderId,
        senderRole: input.senderRole,
        messageText: input.messageText.trim(),
        attachmentUrl: input.attachmentUrl ?? null,
        translatedText,
        targetLanguage: input.targetLanguage ?? null,
        flaggedByModeration: moderation.flagged,
        flagReason: moderation.reason,
      },
    });

    // Real-time broadcast
    if (this.io) {
      const payload = {
        ...message,
        channelType: channel.channelType,
        rideId: channel.rideId,
        bookingRef: channel.ride.bookingRef,
      };

      // 1. Channel room
      this.io.to(`chat:${input.channelId}`).emit('chat:new_message', payload);

      // 2. Ride room
      this.io.to(`ride:${channel.rideId}`).emit('chat:new_message', payload);

      // 3. Admin monitored stream
      this.io.to('admin:chat_monitor').emit('admin:chat_activity', payload);

      if (moderation.flagged) {
        this.io.to('admin:chat_monitor').emit('admin:chat_flagged', payload);
      }
    }

    return message;
  }

  /**
   * Lists messages in a channel with pagination.
   */
  async listMessages(channelId: string, limit = 50) {
    return this.prisma.chatMessage.findMany({
      where: { channelId },
      orderBy: { sentAt: 'asc' },
      take: Math.min(limit, 100),
    });
  }

  /**
   * Marks unread messages in a channel as read.
   */
  async markRead(channelId: string, readerUserId: string) {
    return this.prisma.chatMessage.updateMany({
      where: {
        channelId,
        senderId: { not: readerUserId },
        readAt: null,
      },
      data: { readAt: new Date() },
    });
  }

  /**
   * Lists all chat channels for a specific ride.
   */
  async listRideChannels(rideId: string) {
    return this.prisma.chatChannel.findMany({
      where: { rideId },
      include: {
        messages: {
          take: 1,
          orderBy: { sentAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  // --------------------------------------------------------------------------
  // Admin Monitored Chat Capabilities
  // --------------------------------------------------------------------------

  /**
   * Lists all active chat channels across the entire platform for admin monitoring.
   */
  async listAllChannelsForAdmin(params: { limit?: number; offset?: number }) {
    const limit = params.limit ?? 50;
    const offset = params.offset ?? 0;

    const [total, channels] = await Promise.all([
      this.prisma.chatChannel.count(),
      this.prisma.chatChannel.findMany({
        skip: offset,
        take: limit,
        include: {
          ride: {
            select: {
              id: true,
              bookingRef: true,
              status: true,
              currency: true,
              pickupAddress: true,
              dropoffAddress: true,
              scheduledPickupAt: true,
              guest: { select: { id: true, fullName: true, email: true } },
              driver: {
                select: {
                  id: true,
                  user: { select: { fullName: true } },
                },
              },
            },
          },
          messages: {
            take: 1,
            orderBy: { sentAt: 'desc' },
          },
          _count: {
            select: {
              messages: {
                where: { flaggedByModeration: true },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    return { total, channels, limit, offset };
  }

  /**
   * Lists all messages flagged by moderation across all rides.
   */
  async listFlaggedMessages(params: { limit?: number }) {
    const limit = params.limit ?? 50;
    return this.prisma.chatMessage.findMany({
      where: { flaggedByModeration: true },
      include: {
        channel: {
          include: {
            ride: {
              select: {
                id: true,
                bookingRef: true,
                status: true,
                guest: { select: { id: true, fullName: true } },
              },
            },
          },
        },
      },
      orderBy: { sentAt: 'desc' },
      take: limit,
    });
  }

  /**
   * Dismisses or confirms a moderation flag on a message.
   */
  async dismissFlag(messageId: string) {
    return this.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        flaggedByModeration: false,
        flagReason: null,
      },
    });
  }
}
