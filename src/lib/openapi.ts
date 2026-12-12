/**
 * OpenAPI 3.0 spec for the identifier-first auth API.
 * Served at GET /api/openapi.json; rendered by Swagger UI at /docs.
 */

const phoneSchema = {
  type: 'string',
  pattern: '^09[0-9]{9}$',
  example: '09121234567',
  description:
    'شماره موبایل ایرانی، فقط فرمت محلی (بدون +98 و بدون کد کشور). ارقام فارسی/عربی سمت سرور نرمالایز می‌شوند.',
};

const errorSchema = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', enum: [false] },
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        retryAfterSeconds: { type: 'integer', minimum: 1 },
      },
      required: ['code', 'message'],
    },
  },
  required: ['ok', 'error'],
};

function errorResponse(description: string, codeExample = 'BAD_REQUEST') {
  return {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  };
}

const requestBodyJson = (schema: object) => ({
  required: true,
  content: { 'application/json': { schema } },
});

export const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'API احراز هویت با شماره موبایل (OTP + رمز عبور اختیاری)',
    version: '1.0.0',
    description: [
      'API فقط-بک‌اند (Route Handler های Next.js App Router) برای احراز هویت مبتنی بر شماره موبایل با OTP و رمز عبور اختیاری.',
      '',
      '**فلوها:** identify → (ورود با رمز اگر ثبت شده، در غیر این صورت تأیید OTP) — و OTP با `purpose=RESET_PASSWORD` برای فلِو ریست رمز. سشن‌ها روی Redis با کوکی HttpOnly ذخیره می‌شوند.',
      '',
      '*این فقط مستندات API است — هیچ فرانت‌اندی در این پروژه وجود ندارد.*',
    ].join('\n'),
  },
  servers: [{ url: 'http://localhost:3000' }],
  paths: {
    '/api/auth/identify': {
      post: {
        tags: ['Discovery'],
        operationId: 'identifyPhone',
        summary: 'بررسی روش‌های ورود موجود برای یک شماره موبایل',
        description:
          'برمی‌گرداند که کاربر وجود دارد یا نه و آیا رمز عبور تنظیم شده است. Rate limit per IP (۳۰ در ۱۰ دقیقه) و per phone (۱۰ در ۱۰ دقیقه).',
        requestBody: requestBodyJson({ type: 'object', properties: { phone: phoneSchema }, required: ['phone'] }),
        responses: {
          200: { description: 'شناسایی شد.', content: { 'application/json': { schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              exists: { type: 'boolean' },
              hasPassword: { type: 'boolean' },
              phoneMasked: { type: 'string', example: '0912***4567' },
            },
          } } } },
          400: errorResponse('شماره یا بدنه نامعتبر.'),
          429: errorResponse('محدودیت نرخ (Rate limited).', 'RATE_LIMITED'),
        },
      },
    },
    '/api/auth/otp/request': {
      post: {
        tags: ['OTP'],
        operationId: 'requestOtp',
        summary: 'ارسال کد OTP پنج‌رقمی با پیامک',
        description:
          'Rate limit per phone (۵ در ساعت، ۱۰ در روز) و per IP (۲۰ در ساعت). Cooldown مجدد ۱۲۰ ثانیه. کد به مدت ۱۸۰ ثانیه در Redis نگهداری می‌شود (استفاده‌یکبار، حداکثر ۳ تلاش).',
        requestBody: requestBodyJson({ type: 'object', properties: { phone: phoneSchema }, required: ['phone'] }),
        responses: {
          200: { description: 'OTP ارسال شد.', content: { 'application/json': { schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' }, cooldownSeconds: { type: 'integer', example: 180 } },
          } } } },
          400: errorResponse('شماره نامعتبر.'),
          429: errorResponse('Cooldown یا محدودیت نرخ (Retry-After دارد).', 'RATE_LIMITED'),
          503: errorResponse('ارسال پیامک ناموفق — بعداً دوباره تلاش کنید.', 'SEND_FAILED'),
        },
      },
    },
    '/api/auth/otp/verify': {
      post: {
        tags: ['OTP'],
        operationId: 'verifyOtp',
        summary: 'تأیید کد OTP و ساخت سشن',
        description:
          'تأیید اتمیک با Lua: درسته + منقضی نشده → حذف یکبارمصرف و صدور سشن (کوکی). با `purpose: "RESET_PASSWORD"` به‌جای ورود، فلِگ اجازه ریست رمز یکبارمصرف روی سشن جدید داده می‌شود. کد اشتباه شمارنده تلاش را بالا می‌برد (حداکثر ۳، بعد کد نابود می‌شود). کد منقضی/ناموجود با خطای عمومی شکست می‌خورد.',
        requestBody: requestBodyJson({
          type: 'object',
          properties: {
            phone: phoneSchema,
            code: { type: 'string', pattern: '^\\d{5}$', example: '42117' },
            purpose: { type: 'string', enum: ['LOGIN', 'RESET_PASSWORD'], default: 'LOGIN' },
          },
          required: ['phone', 'code'],
        }),
        responses: {
          200: { description: 'تأیید شد — کوکی سشن تنظیم شد.', content: { 'application/json': { schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              authenticated: { type: 'boolean' },
              canResetPassword: { type: 'boolean' },
              phoneMasked: { type: 'string' },
              hasPassword: { type: 'boolean' },
            },
          } } } },
          400: errorResponse('فرمت کد نامعتبر یا شماره ناشناخته.'),
          410: errorResponse('کد منقضی، استفاده‌شده یا تلاش‌ها تمام شد — کد جدید درخواست کنید.', 'OTP_EXPIRED'),
        },
      },
    },
    '/api/auth/password/login': {
      post: {
        tags: ['Password'],
        operationId: 'passwordLogin',
        summary: 'ورود با شماره موبایل + رمز عبور',
        description:
          'تأیید Argon2id با dummy-hash برای هم‌سازی زمانی (timing equalization) کاربران ناشناخته. ۵ خطا per phone در ۱۵ دقیقه → قفل؛ ۳۰ تلاش per IP در ۱۵ دقیقه.',
        requestBody: requestBodyJson({ type: 'object', properties: { phone: phoneSchema, password: { type: 'string', minLength: 8, maxLength: 128 } }, required: ['phone', 'password'] }),
        responses: {
          200: { description: 'وارد شدی — کوکی سشن تنظیم شد (سشن قبلی چرخش داده شد).', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
          400: errorResponse('بدنه نامعتبر.'),
          401: errorResponse('اطلاعات اشتباه.', 'INVALID_CREDENTIALS'),
          429: errorResponse('قفل یا محدودیت نرخ (Retry-After دارد).', 'RATE_LIMITED'),
        },
      },
    },
    '/api/auth/password/set': {
      post: {
        tags: ['Password'],
        operationId: 'setPassword',
        summary: 'تنظیم یا تغییر رمز عبور کاربر واردشده',
        description:
          'نیاز به سشن فعال دارد. تنظیم اولیه (بدون رمز قبلی) نیازی به currentPassword ندارد؛ تغییر، `currentPassword` می‌خواهد. در موفقیت، تمام سشن‌های دیگر باطل می‌شوند (چرخش + امنیت).',
        requestBody: requestBodyJson({ type: 'object', properties: { newPassword: { type: 'string', minLength: 8, maxLength: 128 }, currentPassword: { type: 'string' } }, required: ['newPassword'] }),
        responses: {
          200: { description: 'رمز تنظیم شد.', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' }, otherSessionsInvalidated: { type: 'integer' } } } } } },
          400: errorResponse('خلاف policy (۸–۱۲۸ کاراکتر، در denylist نباشد) یا currentPassword مفقود.'),
          401: errorResponse('رمز فعلی اشتباه.', 'INVALID_CREDENTIALS'),
          403: errorResponse('سشن فعال نیست.', 'NO_SESSION'),
        },
      },
    },
    '/api/auth/password/reset': {
      post: {
        tags: ['Password'],
        operationId: 'resetPassword',
        summary: 'ریست رمز با سشن دارای فلِگ RESET_PASSWORD',
        description:
          'سشن باید فلِگ اجازه یکبارمصرف را از `otp/verify` با `purpose=RESET_PASSWORD` داشته باشد (مصرف اتمیک GETDEL، TTL ۱۰ دقیقه). در موفقیت رمز جدید ذخیره و همه سشن‌های دیگر باطل می‌شوند.',
        requestBody: requestBodyJson({ type: 'object', properties: { newPassword: { type: 'string', minLength: 8, maxLength: 128 } }, required: ['newPassword'] }),
        responses: {
          200: { description: 'رمز ریست شد؛ سشن‌های دیگر باطل.', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' }, otherSessionsInvalidated: { type: 'integer' } } } } } },
          400: errorResponse('خلاف policy.'),
          403: errorResponse('فلِگ اجازه روی این سشن نیست — اول تأیید OTP با purpose=RESET_PASSWORD را انجام بده.', 'NO_RESET_PERMISSION'),
        },
      },
    },
    '/api/auth/session': {
      get: {
        tags: ['Session'],
        operationId: 'getSession',
        summary: 'وضعیت سشن فعلی (با refresh لغزنده)',
        responses: {
          200: { description: 'وضعیت سشن.', content: { 'application/json': { schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' }, authenticated: { type: 'boolean' }, userId: { type: 'integer', nullable: true }, hasPassword: { type: 'boolean' } },
          } } } },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Session'],
        operationId: 'logout',
        summary: 'حذف سشن فعلی و پاک‌کردن کوکی',
        responses: { 200: { description: 'خارج شدی.', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } } },
      },
    },
    '/api/openapi.json': {
      get: { tags: ['Docs'], operationId: 'getOpenApi', summary: 'همین سند OpenAPI', responses: { 200: { description: 'OpenAPI 3.0 JSON.' } } },
    },
  },
  components: { schemas: { Error: errorSchema, Phone: phoneSchema } },
} as const;

export type OpenApiSpec = typeof openapiSpec;