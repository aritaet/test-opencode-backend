import { config } from '../lib/config';

/** Contract every SMS vendor implementation must satisfy. */
export interface SmsService {
  sendOtp(phoneNumber: string, code: string): Promise<void>;
}

/** Dev/test stub — logs the OTP only when allowed (never in production). */
export class ConsoleSmsService implements SmsService {
  async sendOtp(phoneNumber: string, code: string): Promise<void> {
    // Simulate network latency of a real gateway so timing equalization stays realistic.
    await new Promise((resolve) => setTimeout(resolve, 150));

    const masked = phoneNumber.replace(/(\d{4})\d+(\d{4})$/, '$1***$2');
    if (config.smsDevLog && process.env.NODE_ENV !== 'production') {
      console.info(`[sms:console] OTP for ${masked}: ${code}`);
    } else {
      console.info(`[sms:console] OTP sent to ${masked}`);
    }
  }
}

/** Placeholder — wire a real vendor (Kavenegar, SMS.ir, etc.) here. Selected via SMS_PROVIDER env. */
export class VendorSmsService implements SmsService {
  constructor(private readonly providerName: string) {}

  async sendOtp(phoneNumber: string, code: string): Promise<void> {
    throw new Error(
      `SMS_PROVIDER="${this.providerName}" is not implemented yet. ` +
        'Implement VendorSmsService.sendOtp with your vendor SDK.',
    );
  }
}

let cached: SmsService | null = null;

/** Factory: console for dev, vendor stub otherwise. Cached per process. */
export function getSmsService(): SmsService {
  if (!cached) {
    cached = config.smsProvider === 'console' ? new ConsoleSmsService() : new VendorSmsService(config.smsProvider);
  }
  return cached;
}

/** Test hook — inject a mock SmsService. */
export function setSmsServiceForTests(service: SmsService | null): void {
  cached = service;
}