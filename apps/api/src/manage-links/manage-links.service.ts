import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The customer's manage/cancel link, /booking/<token>.
 *
 * The token is an HMAC of the booking id, so every email (a reminder sent days later included)
 * can rebuild the same link, while the database still stores only its SHA-256 hash and a
 * database leak reveals no working links. The key is derived from JWT_ACCESS_SECRET with its own
 * label, so the two uses never share a key; rotating that secret invalidates old links.
 */
@Injectable()
export class ManageLinks {
  private readonly key: Buffer;
  private readonly webOrigin: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {
    this.key = createHmac('sha256', config.get('JWT_ACCESS_SECRET', { infer: true }))
      .update('bookeasy:manage-link:v1')
      .digest();
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
  }

  tokenFor(bookingId: string): string {
    return createHmac('sha256', this.key).update(bookingId).digest('base64url');
  }

  /**
   * The link for an existing booking. Bookings made before links were derived this way hold
   * the hash of a random token nobody has; they're switched over on first use.
   */
  async urlFor(booking: { id: string; manageTokenHash: string }): Promise<string> {
    const token = this.tokenFor(booking.id);
    const hash = hashToken(token);
    if (booking.manageTokenHash !== hash) {
      await this.prisma.booking.update({
        where: { id: booking.id },
        data: { manageTokenHash: hash },
      });
    }
    return `${this.webOrigin}/booking/${token}`;
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A UUIDv7 (time-ordered, like the ids Prisma generates), for ids needed before the insert. */
export function uuidv7(): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
