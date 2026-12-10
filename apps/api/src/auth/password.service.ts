import { Injectable } from '@nestjs/common';
import { argon2id, hash, verify } from 'argon2';

/**
 * argon2id: memory-hard, so attackers can't cheaply brute-force leaked hashes on GPUs.
 * The salt and parameters are stored inside the hash string itself.
 */
@Injectable()
export class PasswordService {
  /** A real hash of a random value, verified against when the email doesn't exist. */
  private readonly dummyHash = hash('timing-equaliser-not-a-real-password', { type: argon2id });

  hash(password: string): Promise<string> {
    return hash(password, { type: argon2id });
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    return verify(passwordHash, password);
  }

  /**
   * Spend the same time as a real check when the account doesn't exist, so response
   * times don't reveal which emails are registered.
   */
  async verifyAgainstDummy(password: string): Promise<false> {
    await verify(await this.dummyHash, password);
    return false;
  }
}
