import { emailService } from '../../services/email.service.js';
import crypto from 'crypto';
import { authRepository } from './auth.repository.js';
import {
  RegisterDtoType,
  RegisterShopDtoType,
  LoginDtoType,
  VerifyResetOtpDtoType,
  ResetPasswordDtoType,
  GoogleAuthDtoType,
} from './auth.dto.js';
import { AppError } from '@fitvision3d/service-kit';
import { ErrorCode } from '@fitvision3d/service-kit';
import {
  isDisposableEmail,
  validateEmailDomainAndGmailPolicy,
} from '../../constants/disposableEmails.js';
import {
  generateAccessToken,
  generateRefreshTokenString,
  hashPassword,
  hashToken,
  isGoogleOAuthHash,
  resolveAuthProvider,
  verifyPassword,
} from '@fitvision3d/service-kit';

export const authService = {
  /**
   * Đăng ký Khách Hàng (USER)
   */
  async registerUser(dto: RegisterDtoType) {
    // 1. Kiểm tra Bẫy Bot Honeypot (Lớp 1 chống spam)
    if (dto.extraNotes && dto.extraNotes.trim() !== '') {
      // Silent Drop: Trả về thành công giả lập để đánh lừa bot
      return {
        userId: 'usr_mock_bot_detected',
        email: dto.email,
        status: 'PENDING_VERIFY' as const,
        message: 'Đăng ký thành công. Vui lòng kiểm tra email để kích hoạt tài khoản.',
      };
    }

    // 2. Kiểm tra Disposable Email & Chuẩn Tên Miền / Gmail Policy
    if (isDisposableEmail(dto.email)) {
      throw new AppError(
        400,
        ErrorCode.AUTH_DISPOSABLE_EMAIL,
        'Hệ thống không chấp nhận email tạm thời/email rác. Vui lòng dùng email chính thức.'
      );
    }

    const emailPolicy = validateEmailDomainAndGmailPolicy(dto.email);
    if (!emailPolicy.valid) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_FAILED,
        emailPolicy.message || 'Email không đúng định dạng hợp lệ.'
      );
    }

    // 3. Kiểm tra Trùng lặp Email (bao gồm biến thể dấu chấm / +alias của Gmail)
    // Chỉ cho phép đăng ký lại PENDING_VERIFY khi khớp chính xác email gốc (chặn ghi đè qua Gmail alias)
    const normalizedInputEmail = dto.email.toLowerCase().trim();
    const existing = await authRepository.findUserByEmailOrCanonical(normalizedInputEmail);
    const isExactPendingUser = Boolean(
      existing &&
        existing.email.toLowerCase() === normalizedInputEmail &&
        existing.status === 'PENDING_VERIFY' &&
        existing.role === 'USER'
    );
    if (existing && !isExactPendingUser) {
      const isGoogleAccount = isGoogleOAuthHash(existing.password_hash);
      throw new AppError(
        409,
        ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
        isGoogleAccount
          ? 'Email này đã được kích hoạt trong hệ thống qua Google. Vui lòng chuyển sang tab Đăng nhập và bấm "Tiếp tục với Google".'
          : 'Email này đã được sử dụng. Vui lòng đăng nhập hoặc sử dụng Quên mật khẩu.'
      );
    }

    // 4. Hash mật khẩu (Bcrypt cost >= 12) & sinh mã OTP 6 chữ số (CSPRNG)
    const passwordHash = await hashPassword(dto.password);
    const otpCode = crypto.randomInt(100000, 1000000).toString();

    // 5. Gửi email OTP TRƯỚC KHI lưu bất kỳ dữ liệu nào — nếu SMTP lỗi thì KHÔNG tạo tài khoản rác trong auth.users
    // Ngoại lệ: trên Render Free (process.env.RENDER === 'true') bị chặn cổng SMTP 587/465 nếu chưa gắn BREVO_API_KEY
    const emailSent = await emailService.sendActivationEmail(normalizedInputEmail, dto.fullName.trim(), otpCode);
    const allowRenderFallback = process.env.RENDER === 'true' && !emailSent;
    if (!emailSent && !allowRenderFallback) {
      throw new AppError(
        503,
        ErrorCode.INTERNAL_SERVER_ERROR,
        'Không thể gửi mã OTP tới email của bạn do cấu hình máy chủ gửi thư (SMTP) đang gặp sự cố. Vui lòng thử lại sau hoặc liên hệ Quản trị viên.'
      );
    }

    // 6. Lưu bản nháp đăng ký vào pending_registrations với TTL nghiêm ngặt 15 phút (CHƯA lưu vào auth.users cho đến khi xác thực OTP)
    const REGISTRATION_TTL_MS = 15 * 60 * 1000;
    await emailService.saveOtp(normalizedInputEmail, otpCode, 'VERIFY', REGISTRATION_TTL_MS);
    await authRepository.savePendingRegistration({
      email: normalizedInputEmail,
      fullName: dto.fullName.trim(),
      passwordHash,
      ttlMs: REGISTRATION_TTL_MS,
    });

    const showFallbackOtp = allowRenderFallback || (!emailService.isSmtpConfigured() && process.env.NODE_ENV !== 'production');
    return {
      userId: `pending-${crypto.randomUUID()}`,
      email: normalizedInputEmail,
      status: 'PENDING_VERIFY' as const,
      expiresInSeconds: Math.floor(REGISTRATION_TTL_MS / 1000),
      message: allowRenderFallback
        ? `Render Free đang chặn cổng SMTP gửi Gmail. Dùng mã OTP này để kích hoạt tài khoản ngay: ${otpCode}`
        : 'Mã OTP 6 số (hiệu lực 15 phút) đã được gửi tới hộp thư Gmail của bạn. Tài khoản chỉ được tạo sau khi xác thực OTP.',
      ...(showFallbackOtp ? { devOtp: otpCode } : {}),
    };
  },

  /**
   * Đăng ký Chủ Shop (SHOP_OWNER)
   */
  async registerShop(dto: RegisterShopDtoType) {
    // 1. Honeypot check
    if (dto.extraNotes && dto.extraNotes.trim() !== '') {
      return {
        userId: 'usr_mock_bot_detected',
        email: dto.email,
        role: 'SHOP_OWNER' as const,
        status: 'PENDING_APPROVAL' as const,
        message: 'Đăng ký thành công! Hồ sơ cửa hàng đang chờ quản trị viên xét duyệt.',
      };
    }

    // 2. Disposable Email & Domain Policy check
    if (isDisposableEmail(dto.email)) {
      throw new AppError(
        400,
        ErrorCode.AUTH_DISPOSABLE_EMAIL,
        'Hệ thống không chấp nhận email tạm thời. Vui lòng dùng email chính thức.'
      );
    }

    const emailPolicy = validateEmailDomainAndGmailPolicy(dto.email);
    if (!emailPolicy.valid) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_FAILED,
        emailPolicy.message || 'Email không đúng định dạng hợp lệ.'
      );
    }

    // 3. Email duplication check (bao gồm biến thể dấu chấm / +alias của Gmail)
    const existing = await authRepository.findUserByEmailOrCanonical(dto.email);
    if (existing) {
      const isGoogleAccount = isGoogleOAuthHash(existing.password_hash);
      throw new AppError(
        409,
        ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
        isGoogleAccount
          ? 'Email này đã được sử dụng cho tài khoản Google. Vui lòng dùng một email khác để đăng ký Chủ gian hàng.'
          : 'Email này đã được sử dụng. Vui lòng đăng nhập hoặc liên hệ hỗ trợ.'
      );
    }

    // 3b. Kiểm tra trùng lặp tên thương hiệu / SĐT cửa hàng
    const dupShop = await authRepository.findShopDuplicate({
      shopName: dto.shopName,
      phoneNumber: dto.phoneNumber,
    });
    if (dupShop) {
      const dupLabels: Record<string, string> = {
        shopName: 'Tên thương hiệu cửa hàng đã tồn tại. Vui lòng chọn tên khác.',
        phoneNumber: 'Số điện thoại kinh doanh này đã được sử dụng cho cửa hàng khác.',
      };
      throw new AppError(
        409,
        ErrorCode.VALIDATION_FAILED,
        dupLabels[dupShop.field] || 'Thông tin cửa hàng bị trùng lặp trên hệ thống.'
      );
    }

    // 4. Hash password
    const passwordHash = await hashPassword(dto.password);

    // 5. Tạo tài khoản SHOP_OWNER độc lập (status = 'PENDING_APPROVAL')
    const user = await authRepository.createUser({
      email: dto.email,
      passwordHash,
      fullName: dto.fullName,
      role: 'SHOP_OWNER',
      status: 'PENDING_APPROVAL',
    });

    // 6. Tạo hồ sơ cửa hàng gọn nhẹ (kèm Email PayPal nhận giải ngân nếu có)
    const shop = await authRepository.createShop({
      ownerId: user.id,
      shopName: dto.shopName,
      phoneNumber: dto.phoneNumber,
      shopAddress: dto.shopAddress,
      paypalPayoutEmail: dto.paypalPayoutEmail || undefined,
      tagline: dto.tagline || undefined,
    });

    return {
      userId: user.id,
      shopId: shop.id,
      brandSlug: shop.brand_slug,
      email: user.email,
      role: user.role,
      status: user.status,
      shopStatus: shop.status || 'PENDING',
      message: 'Đăng ký tài khoản Chủ Shop thành công! Hồ sơ gian hàng đang chờ Quản trị viên xét duyệt.',
    };
  },

  /**
   * Đăng nhập (Login)
   */
  async login(dto: LoginDtoType) {
    const user = await authRepository.findUserByEmail(dto.email);

    // Chống Account Enumeration + Timing Attack: luôn chạy verifyPassword giả định khi không tìm thấy user
    if (!user) {
      try {
        await verifyPassword(
          dto.password,
          '$2b$12$C6UzMDM.H6dfI/f/IKxGhu3pP6u6Q2x6nC9s2mK8q4wZ6x9Y5rW6K'
        );
      } catch {
        // Ignore hash check error; uniform delay goal
      }
      throw new AppError(
        401,
        ErrorCode.AUTH_INVALID_CREDENTIALS,
        'Email hoặc mật khẩu không chính xác.'
      );
    }

    // Đọc cấu hình bảo mật động (số lần thử sai tối đa, thời gian khóa, 2FA Admin)
    const securitySettings = await authRepository.getSecuritySettings();
    const maxAttempts = securitySettings.maxFailedLoginAttempts;
    const lockoutMinutes = securitySettings.lockoutDurationMinutes;

    // Kiểm tra trạng thái khóa tạm thời do brute-force
    const now = new Date();
    if (user.lockout_until && new Date(user.lockout_until) > now) {
      throw new AppError(
        423,
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        `Bạn đã thử sai quá nhiều lần. Tài khoản bị tạm khóa ${lockoutMinutes} phút để bảo vệ.`
      );
    }

    // So khớp mật khẩu tuyệt đối (không thay thế ký tự $ <-> S)
    const isMatch = await verifyPassword(dto.password, user.password_hash);
    if (!isMatch) {
      const attempts = await authRepository.incrementFailedLogin(user.id);

      if (attempts >= maxAttempts) {
        await authRepository.lockUser(user.id, lockoutMinutes);
        throw new AppError(
          423,
          ErrorCode.AUTH_ACCOUNT_LOCKED,
          `Bạn đã thử sai ${maxAttempts} lần liên tiếp. Tài khoản đã bị khóa tạm thời trong ${lockoutMinutes} phút.`
        );
      }

      if (maxAttempts > 5 && attempts >= Math.ceil(maxAttempts / 2)) {
        throw new AppError(
          400,
          ErrorCode.AUTH_CAPTCHA_REQUIRED,
          'Bạn đã nhập sai nhiều lần. Vui lòng xác thực CAPTCHA để tiếp tục.'
        );
      }

      throw new AppError(
        401,
        ErrorCode.AUTH_INVALID_CREDENTIALS,
        'Email hoặc mật khẩu không chính xác.'
      );
    }

    // Kiểm tra trạng thái tài khoản trước khi ghi nhận đăng nhập thành công
    if (user.status === 'PENDING_VERIFY') {
      throw new AppError(
        403,
        ErrorCode.AUTH_EMAIL_NOT_VERIFIED,
        'Tài khoản chưa được kích hoạt. Vui lòng kiểm tra email của bạn để xác thực.'
      );
    }

    const shopRecord =
      user.role === 'SHOP_OWNER' ? await authRepository.findShopByOwnerId(user.id) : null;

    if (user.status === 'PENDING_APPROVAL' && user.role !== 'SHOP_OWNER') {
      throw new AppError(
        403,
        ErrorCode.AUTH_SHOP_PENDING_APPROVAL,
        'Hồ sơ cửa hàng của bạn đang được xét duyệt. Chúng tôi sẽ thông báo khi hoàn tất.'
      );
    }

    if (user.status === 'BANNED') {
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_BANNED,
        'Tài khoản đã bị đình chỉ do vi phạm quy định. Vui lòng liên hệ bộ phận hỗ trợ.'
      );
    }

    if (user.status === 'LOCKED') {
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên để mở khóa.'
      );
    }

    // Nếu bật 2FA Email OTP cho tài khoản ADMIN
    if (user.role === 'ADMIN' && securitySettings.admin2faEnabled) {
      const cleanAdminOtp = (dto.adminOtp || '').trim();
      if (!cleanAdminOtp) {
        const otpCode = String(crypto.randomInt(100000, 1000000));
        await emailService.saveOtp(user.email, otpCode, 'ADMIN_2FA', 15 * 60 * 1000);
        await emailService.sendAdminTwoFactorEmail(user.email, user.full_name, otpCode);
        const isDevMock = process.env.NODE_ENV !== 'production' && !emailService.isSmtpConfigured();
        return {
          requiresAdmin2fa: true as const,
          email: user.email,
          message: 'Mã xác thực 2 lớp Admin (6 chữ số) đã được gửi về email quản trị của bạn.',
          ...(isDevMock ? { devOtp: otpCode } : {}),
        };
      }
      const otpValid = await emailService.verifyOtp(user.email, cleanAdminOtp, 'ADMIN_2FA');
      if (!otpValid) {
        throw new AppError(
          400,
          ErrorCode.AUTH_OTP_INVALID,
          'Mã xác thực 2 lớp Admin (OTP) không chính xác hoặc đã hết hạn.'
        );
      }
    }

    // Đăng nhập thành công: Reset số lần thử sai và cập nhật last_login_at
    await authRepository.resetLoginAttempts(user.id);

    // Cấp phát JWT Access Token (15 phút)
    const accessToken = generateAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    });

    // Cấp phát Refresh Token (Chuỗi ngẫu nhiên 64 ký tự)
    const rawRefreshToken = generateRefreshTokenString();
    const tokenHash = hashToken(rawRefreshToken);
    const tokenFamily = crypto.randomUUID();

    const refreshDays = dto.rememberMe ? 30 : 7;
    const expiresAt = new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000);

    await authRepository.saveRefreshToken({
      userId: user.id,
      tokenHash,
      tokenFamily,
      expiresAt,
    });

    return {
      requiresAdmin2fa: false as const,
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: 900, // 15 phút
      maxAgeMs: refreshDays * 24 * 60 * 60 * 1000,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        status: user.status,
        authProvider: resolveAuthProvider(user.password_hash),
        shopStatus: shopRecord?.status || (user.role === 'SHOP_OWNER' ? 'PENDING' : undefined),
        rejectionReason: shopRecord?.rejection_reason || null,
      },
    };
  },

  /**
   * Cấp mới Access Token (Refresh Token Rotation)
   */
  async refreshToken(rawRefreshToken: string) {
    if (!rawRefreshToken) {
      throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Không tìm thấy refresh token.');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const storedToken = await authRepository.findRefreshToken(tokenHash);

    if (!storedToken || new Date(storedToken.expires_at) < new Date()) {
      throw new AppError(
        401,
        ErrorCode.AUTH_REFRESH_TOKEN_EXPIRED,
        'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
      );
    }

    // Phát hiện Tái Sử Dụng Token (Replay Attack Detection)
    if (storedToken.is_revoked) {
      // Kẻ gian có thể đã đánh cắp token này! Thu hồi toàn bộ family token ngay lập tức!
      await authRepository.revokeTokenFamily(storedToken.token_family);
      throw new AppError(
        401,
        ErrorCode.AUTH_REFRESH_TOKEN_EXPIRED,
        'Phát hiện dấu hiệu phiên bị chiếm đoạt. Toàn bộ phiên đăng nhập đã bị thu hồi.'
      );
    }

    // Thu hồi token hiện tại
    await authRepository.revokeToken(tokenHash);

    // Kiểm tra User
    const user = await authRepository.findUserById(storedToken.user_id);
    if (!user || user.status === 'BANNED' || user.status === 'LOCKED') {
      throw new AppError(
        403,
        user?.status === 'LOCKED' ? ErrorCode.AUTH_ACCOUNT_LOCKED : ErrorCode.AUTH_ACCOUNT_BANNED,
        'Tài khoản không hợp lệ hoặc đã bị khóa.'
      );
    }

    // Tạo Access Token mới
    const newAccessToken = generateAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    });

    // Tạo Refresh Token mới (cùng token_family)
    const newRawRefreshToken = generateRefreshTokenString();
    const newTokenHash = hashToken(newRawRefreshToken);
    const expiresAt = storedToken.expires_at; // giữ nguyên thời hạn tổng của phiên

    await authRepository.saveRefreshToken({
      userId: user.id,
      tokenHash: newTokenHash,
      tokenFamily: storedToken.token_family,
      expiresAt: new Date(expiresAt),
    });

    return {
      newAccessToken,
      newRefreshToken: newRawRefreshToken,
      expiresIn: 900,
      maxAgeMs: new Date(expiresAt).getTime() - Date.now(),
    };
  },

  /**
   * Đăng xuất (Logout)
   */
  async logout(rawRefreshToken?: string) {
    if (rawRefreshToken) {
      const tokenHash = hashToken(rawRefreshToken);
      await authRepository.revokeToken(tokenHash);
    }
    return { message: 'Đăng xuất thành công.' };
  },

  /**
   * Đăng xuất khỏi tất cả thiết bị (Thu hồi toàn bộ Refresh Token của user)
   */
  async logoutAll(userId: string) {
    const revokedCount = await authRepository.revokeAllUserTokens(userId);
    return {
      revokedSessions: revokedCount,
      message: 'Đã đăng xuất khỏi tất cả thiết bị và thu hồi toàn bộ phiên đăng nhập.',
    };
  },

  /**
   * Đổi mật khẩu hoặc tạo mật khẩu lần đầu cho tài khoản Google (chỉ thu hồi phiên trên thiết bị khác, giữ nguyên phiên thiết bị hiện tại)
   */
  async changePassword(
    userId: string,
    dto: { currentPassword?: string; newPassword: string; confirmNewPassword: string },
    currentRefreshToken?: string
  ) {
    const user = await authRepository.findUserById(userId);
    if (!user) {
      throw new AppError(404, ErrorCode.AUTH_UNAUTHORIZED, 'Không tìm thấy tài khoản.');
    }

    const isFirstTimeGooglePassword = isGoogleOAuthHash(user.password_hash);

    if (!isFirstTimeGooglePassword) {
      if (!dto.currentPassword || !dto.currentPassword.trim()) {
        throw new AppError(400, ErrorCode.AUTH_INVALID_CREDENTIALS, 'Vui lòng nhập mật khẩu hiện tại.');
      }
      const isMatch = await verifyPassword(dto.currentPassword, user.password_hash);
      if (!isMatch) {
        throw new AppError(400, ErrorCode.AUTH_INVALID_CREDENTIALS, 'Mật khẩu hiện tại không chính xác.');
      }
      if (dto.currentPassword === dto.newPassword) {
        throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Mật khẩu mới phải khác mật khẩu hiện tại.');
      }
    }

    const newHash = await hashPassword(dto.newPassword);
    await authRepository.updatePassword(user.email, newHash);
    // Chỉ thu hồi các Refresh Token trên thiết bị khác, giữ nguyên phiên của thiết bị hiện tại
    const currentTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : undefined;
    const revokedSessions = await authRepository.revokeAllUserTokensExcept(user.id, currentTokenHash);
    return {
      revokedSessions,
      createdFirstPassword: isFirstTimeGooglePassword,
      authProvider: 'password' as const,
      message: isFirstTimeGooglePassword
        ? 'Thiết lập mật khẩu đăng nhập thành công! Bạn có thể dùng mật khẩu này cho các lần đăng nhập và xác thực bảo mật tiếp theo.'
        : 'Đổi mật khẩu thành công! Các phiên đăng nhập trên thiết bị khác đã được thu hồi, thiết bị hiện tại vẫn duy trì đăng nhập.',
    };
  },

  /**
   * Xác thực Email / Kích hoạt tài khoản qua OTP / Link (Mục 3.3 Contract)
   */
  async verifyEmail(dto: { email: string; otp?: string; verificationToken?: string }) {
    const cleanEmail = dto.email.toLowerCase().trim();

    // 1. Luồng chuẩn mới: xác thực từ pending_registrations (TTL 15 phút) rồi MỚI ghi tài khoản ACTIVE vào auth.users
    const pending = await authRepository.findPendingRegistration(cleanEmail);
    if (pending) {
      const validOtp = await emailService.verifyOtp(cleanEmail, dto.otp || '', 'VERIFY');
      if (!validOtp) {
        throw new AppError(
          400,
          ErrorCode.AUTH_OTP_INVALID,
          'Mã OTP không chính xác hoặc đã hết hạn (15 phút). Vui lòng kiểm tra lại Gmail.'
        );
      }

      const existingNow = await authRepository.findUserByEmailOrCanonical(cleanEmail);
      const isExactEmail = Boolean(existingNow && existingNow.email.toLowerCase() === cleanEmail);
      if (existingNow && isExactEmail && existingNow.status === 'ACTIVE') {
        await authRepository.deletePendingRegistration(cleanEmail);
        return {
          status: 'ACTIVE' as const,
          message: 'Tài khoản đã được kích hoạt từ trước. Bạn có thể đăng nhập ngay.',
        };
      }

      if (existingNow && isExactEmail && existingNow.status === 'PENDING_VERIFY') {
        await authRepository.updatePendingUser(cleanEmail, pending.full_name, pending.password_hash);
        await authRepository.activateUser(cleanEmail);
      } else if (existingNow) {
        // Tránh lách Gmail alias (ab@gmail.com vs a.b@gmail.com) hoặc xung đột với tài khoản PENDING_APPROVAL/LOCKED/BANNED
        await authRepository.deletePendingRegistration(cleanEmail);
        throw new AppError(
          409,
          ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
          'Email này (hoặc biến thể Gmail tương đương) đã tồn tại trong hệ thống. Vui lòng đăng nhập hoặc dùng email khác.'
        );
      } else {
        await authRepository.createUser({
          email: cleanEmail,
          passwordHash: pending.password_hash,
          fullName: pending.full_name,
          role: 'USER',
          status: 'ACTIVE',
        });
      }
      await authRepository.deletePendingRegistration(cleanEmail);

      return {
        status: 'ACTIVE' as const,
        message: 'Kích hoạt tài khoản thành công! Bạn có thể đăng nhập ngay bây giờ.',
      };
    }

    // 2. Tương thích ngược với tài khoản PENDING_VERIFY cũ (nếu có) trong auth.users
    const user = await authRepository.findUserByEmail(cleanEmail);
    if (!user) {
      throw new AppError(
        400,
        ErrorCode.AUTH_OTP_INVALID,
        'Mã OTP không chính xác hoặc đã hết hạn (15 phút). Vui lòng đăng ký lại để nhận mã mới.'
      );
    }

    if (user.status === 'ACTIVE') {
      return {
        status: 'ACTIVE' as const,
        message: 'Tài khoản đã được kích hoạt từ trước. Bạn có thể đăng nhập ngay.',
      };
    }

    if (user.status === 'BANNED') {
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_BANNED,
        'Tài khoản đã bị đình chỉ do vi phạm quy định. Vui lòng liên hệ bộ phận hỗ trợ.'
      );
    }

    if (user.status === 'LOCKED') {
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên để mở khóa.'
      );
    }

    const validOtp = await emailService.verifyOtp(cleanEmail, dto.otp || '', 'VERIFY');
    if (!validOtp) {
      throw new AppError(
        400,
        ErrorCode.AUTH_OTP_INVALID,
        'Mã OTP không chính xác hoặc đã hết hạn (15 phút). Vui lòng kiểm tra lại Gmail.'
      );
    }

    await authRepository.activateUser(cleanEmail);

    return {
      status: 'ACTIVE' as const,
      message: 'Kích hoạt tài khoản thành công! Bạn có thể đăng nhập ngay bây giờ.',
    };
  },

  /**
   * Gửi lại mã kích hoạt (Mục 3.4 Contract — hỗ trợ cả pending_registrations lẫn PENDING_VERIFY cũ)
   */
  async resendVerification(email: string) {
    const cleanEmail = email.toLowerCase().trim();
    const pending = await authRepository.findPendingRegistration(cleanEmail);
    const user = pending ? null : await authRepository.findUserByEmail(cleanEmail);
    const targetFullName = pending?.full_name || (user && user.status === 'PENDING_VERIFY' ? user.full_name : null);
    let otpCode: string | undefined;

    if (targetFullName !== null) {
      otpCode = crypto.randomInt(100000, 1000000).toString();
      const emailSent = await emailService.sendActivationEmail(cleanEmail, targetFullName || '', otpCode);
      if (!emailSent) {
        throw new AppError(
          503,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Không thể gửi lại mã OTP do máy chủ gửi thư (SMTP) đang gặp sự cố. Vui lòng thử lại sau.'
        );
      }
      await emailService.saveOtp(cleanEmail, otpCode, 'VERIFY', 15 * 60 * 1000);
      if (pending) {
        await authRepository.savePendingRegistration({
          email: cleanEmail,
          fullName: pending.full_name,
          passwordHash: pending.password_hash,
          ttlMs: 15 * 60 * 1000,
        });
      }
    }

    return {
      message: 'Nếu email này tồn tại và đang chờ kích hoạt, mã xác thực mới đã được gửi tới hộp thư Gmail của bạn.',
      ...(otpCode && !emailService.isSmtpConfigured() && process.env.NODE_ENV !== 'production'
        ? { devOtp: otpCode }
        : {}),
    };
  },

  /**
   * Lấy thông tin phiên hiện tại (Get Profile / Me)
   */
  async getProfile(userId: string) {
    const user = await authRepository.findUserById(userId);
    if (!user) {
      throw new AppError(404, ErrorCode.AUTH_UNAUTHORIZED, 'Không tìm thấy người dùng.');
    }
    const shopRecord =
      user.role === 'SHOP_OWNER' ? await authRepository.findShopByOwnerId(user.id) : null;
    return {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      status: user.status,
      authProvider: resolveAuthProvider(user.password_hash),
      shopStatus: shopRecord?.status || (user.role === 'SHOP_OWNER' ? 'PENDING' : undefined),
      rejectionReason: shopRecord?.rejection_reason || null,
      createdAt: user.created_at,
    };
  },

  /**
   * Quên Mật Khẩu (Forgot Password — phản hồi trung tính chống Account Enumeration OWASP,
   * chỉ phát & gửi mã OTP khi tài khoản tồn tại và không bị PENDING_VERIFY / BANNED / LOCKED)
   */
  async forgotPassword(email: string) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await authRepository.findUserByEmail(cleanEmail);
    const canReset = Boolean(
      user &&
        user.status !== 'PENDING_VERIFY' &&
        user.status !== 'BANNED' &&
        user.status !== 'LOCKED'
    );
    let otpCode: string | undefined;

    if (canReset) {
      otpCode = crypto.randomInt(100000, 1000000).toString();
      await emailService.saveOtp(cleanEmail, otpCode, 'FORGOT');
      emailService.sendPasswordResetEmail(cleanEmail, otpCode).catch(console.error);
    }

    return {
      message: 'Nếu email này đã được đăng ký và đủ điều kiện, mã OTP đặt lại mật khẩu đã được gửi tới hộp thư Gmail của bạn.',
      ...(otpCode && !emailService.isSmtpConfigured() && process.env.NODE_ENV !== 'production'
        ? { devOtp: otpCode }
        : {}),
    };
  },

  /**
   * Xác thực mã OTP Đặt Lại Mật Khẩu (Bước 2 — chỉ cho qua bước nhập mật khẩu mới khi OTP hợp lệ và tài khoản đủ điều kiện)
   */
  async verifyResetOtp(dto: VerifyResetOtpDtoType) {
    const cleanEmail = dto.email.toLowerCase().trim();
    const user = await authRepository.findUserByEmail(cleanEmail);
    const isEligible = Boolean(
      user &&
        user.status !== 'PENDING_VERIFY' &&
        user.status !== 'BANNED' &&
        user.status !== 'LOCKED'
    );
    const validOtp = isEligible ? await emailService.checkOtp(cleanEmail, dto.otp, 'FORGOT') : false;

    if (!validOtp) {
      throw new AppError(
        400,
        ErrorCode.AUTH_OTP_INVALID,
        'Mã OTP không chính xác hoặc đã hết hạn (15 phút). Vui lòng kiểm tra lại Gmail.'
      );
    }

    return {
      verified: true,
      message: 'Xác thực mã OTP thành công. Vui lòng nhập mật khẩu mới.',
    };
  },

  /**
   * Đặt Lại Mật Khẩu (Reset Password - Xác thực trạng thái tài khoản, OTP và lưu mật khẩu mới)
   */
  async resetPassword(dto: ResetPasswordDtoType) {
    const cleanEmail = dto.email.toLowerCase().trim();
    const user = await authRepository.findUserByEmail(cleanEmail);
    const isEligible = Boolean(
      user &&
        user.status !== 'PENDING_VERIFY' &&
        user.status !== 'BANNED' &&
        user.status !== 'LOCKED'
    );
    if (!user || !isEligible) {
      throw new AppError(
        400,
        ErrorCode.AUTH_OTP_INVALID,
        'Mã OTP không chính xác hoặc đã hết hạn.'
      );
    }

    // 1. Kiểm tra OTP hợp lệ trước (chưa tiêu thụ để user có thể nhập lại mật khẩu khác nếu bị trùng mật khẩu cũ)
    const isOtpStillValid = await emailService.checkOtp(cleanEmail, dto.otp, 'FORGOT');
    if (!isOtpStillValid) {
      throw new AppError(400, ErrorCode.AUTH_OTP_INVALID, 'Mã OTP không chính xác hoặc đã hết hạn (15 phút).');
    }

    // 2. Chặn đặt mật khẩu mới trùng với mật khẩu hiện tại (chỉ kiểm tra nếu tài khoản đã có mật khẩu nội bộ)
    if (!isGoogleOAuthHash(user.password_hash)) {
      const isSameAsCurrent = await verifyPassword(dto.newPassword, user.password_hash);
      if (isSameAsCurrent) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_FAILED,
          'Mật khẩu mới không được trùng với mật khẩu hiện tại. Vui lòng chọn mật khẩu khác.'
        );
      }
    }

    // 3. Tiêu thụ mã OTP và lưu mật khẩu mới (bcrypt cost >= 12) + thu hồi phiên đăng nhập cũ
    const validOtp = await emailService.verifyOtp(cleanEmail, dto.otp, 'FORGOT');
    if (!validOtp) {
      throw new AppError(400, ErrorCode.AUTH_OTP_INVALID, 'Mã OTP không chính xác hoặc đã hết hạn (15 phút).');
    }

    const newPasswordHash = await hashPassword(dto.newPassword);
    await authRepository.updatePassword(cleanEmail, newPasswordHash);
    await authRepository.revokeAllUserTokens(user.id);

    return {
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.',
    };
  },

  /**
   * Đăng Nhập / Đăng Ký với Google (Chỉ dành cho Khách hàng / Shop; Khóa cứng đối với ADMIN & xác thực token Google)
   */
  async loginWithGoogle(dto: GoogleAuthDtoType) {
    let email = '';
    let fullName = dto.fullName || 'Google User';
    let avatarUrl = dto.avatarUrl;

    // Bắt buộc xác thực trực tiếp qua máy chủ Google (tuyệt đối không tin email thô từ client gửi lên)
    if (dto.credential) {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(dto.credential)}`
      );
      if (!verifyRes.ok) {
        throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Google ID Token không hợp lệ hoặc đã hết hạn.');
      }
      const gData: any = await verifyRes.json();
      if (!gData.email || gData.email_verified === 'false' || gData.email_verified === false) {
        throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Email Google chưa được xác minh.');
      }
      email = gData.email;
      if (gData.name) fullName = gData.name;
      if (gData.picture) avatarUrl = gData.picture;
    } else if (dto.accessToken) {
      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${dto.accessToken}` },
      });
      if (!userInfoRes.ok) {
        throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Phiên xác thực Google OAuth đã hết hạn hoặc không hợp lệ.');
      }
      const gData: any = await userInfoRes.json();
      if (!gData.email || gData.email_verified === false) {
        throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Tài khoản Google chưa xác minh email.');
      }
      email = gData.email;
      if (gData.name) fullName = gData.name;
      if (gData.picture) avatarUrl = gData.picture;
    } else {
      throw new AppError(401, ErrorCode.AUTH_UNAUTHORIZED, 'Thiếu mã xác thực Google OAuth2 hợp lệ.');
    }

    const cleanEmail = email.toLowerCase().trim();
    const existingAccount =
      dto.mode === 'register'
        ? await authRepository.findUserByEmailOrCanonical(cleanEmail)
        : await authRepository.findUserByEmail(cleanEmail);
    const isProtectedAdminEmail =
      existingAccount?.role === 'ADMIN' ||
      cleanEmail === 'levanthang0166@gmail.com' ||
      cleanEmail === 'admin@fitvision3d.com';

    // Bảo mật: Khóa tài khoản Quản trị viên (ADMIN) không cho đăng nhập qua nút Google Social Login
    if (isProtectedAdminEmail) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN_INSUFFICIENT_PERMISSIONS,
        'Tài khoản Quản trị viên (Admin) bị khóa đăng nhập qua nút Google để bảo mật hệ thống. Vui lòng tự nhập Email và Mật khẩu.'
      );
    }

    // Bảo mật đăng ký: Không tự động đăng nhập nếu người dùng đang ở tab Đăng ký mà email Google đã tồn tại
    if (existingAccount && dto.mode === 'register') {
      throw new AppError(
        409,
        ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
        'Email Google này đã được sử dụng cho một tài khoản trên hệ thống. Vui lòng chuyển sang tab Đăng nhập.'
      );
    }

    const user = await authRepository.findOrCreateGoogleUser({
      email: cleanEmail,
      fullName,
      avatarUrl,
    });

    if (user.status === 'BANNED') {
      throw new AppError(403, ErrorCode.AUTH_ACCOUNT_BANNED, 'Tài khoản Google này đã bị khóa do vi phạm.');
    }

    if (user.status === 'LOCKED') {
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên để mở khóa.'
      );
    }

    // Ghi nhận đăng nhập Google thành công: reset số lần thử sai và cập nhật last_login_at
    await authRepository.resetLoginAttempts(user.id);

    // Cấp phát JWT Access Token (15 phút)
    const accessToken = generateAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    });

    // Cấp phát Refresh Token (30 ngày)
    const rawRefreshToken = generateRefreshTokenString();
    const tokenHash = hashToken(rawRefreshToken);
    const tokenFamily = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await authRepository.saveRefreshToken({
      userId: user.id,
      tokenHash,
      tokenFamily,
      expiresAt,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: 900,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        status: user.status,
        authProvider: resolveAuthProvider(user.password_hash),
      },
    };
  },

  /**
   * Xóa toàn bộ số đo 3D / nhân trắc học của chính user (Zero-Retention & GDPR) + ghi Audit Log.
   */
  async deleteMy3DData(userId: string, ipAddress?: string) {
    const user = await authRepository.findUserById(userId);
    if (!user) {
      throw new AppError(404, ErrorCode.AUTH_UNAUTHORIZED, 'Không tìm thấy tài khoản.');
    }
    const deletedMeasurements = await authRepository.deleteUser3DData(userId);
    await authRepository.logAuditAction({ userId, actionType: 'USER_DELETE_3D_DATA', ipAddress });
    return {
      deletedMeasurements,
      message: 'Toàn bộ dữ liệu số đo 3D và nhân trắc học đã được xóa theo chuẩn Zero-Retention.',
    };
  },

  /**
   * Khách hàng tự yêu cầu khóa tài khoản (chặn ADMIN / SHOP_OWNER tự khóa) + ghi Audit Log.
   */
  async requestAccountLock(userId: string, ipAddress?: string) {
    const user = await authRepository.findUserById(userId);
    if (!user) {
      throw new AppError(404, ErrorCode.AUTH_UNAUTHORIZED, 'Không tìm thấy tài khoản.');
    }
    if (user.role !== 'USER') {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN_INSUFFICIENT_PERMISSIONS,
        'Chỉ tài khoản khách hàng mới có thể tự yêu cầu khóa. Vui lòng liên hệ Quản trị viên.'
      );
    }
    const locked = await authRepository.lockUserStatus(userId);
    if (!locked) {
      throw new AppError(500, ErrorCode.INTERNAL_SERVER_ERROR, 'Không thể khóa tài khoản. Vui lòng thử lại.');
    }
    const revokedSessions = await authRepository.revokeAllUserTokens(userId);
    await authRepository.logAuditAction({ userId, actionType: 'USER_SELF_LOCK', ipAddress });
    return { revokedSessions, message: 'Tài khoản đã được khóa an toàn theo yêu cầu.' };
  },

  async getAdminSecuritySettings() {
    return authRepository.getSecuritySettings();
  },

  async updateAdminSecuritySettings(
    adminUserId: string,
    payload: {
      admin2faEnabled?: boolean;
      maxFailedLoginAttempts?: number;
      lockoutDurationMinutes?: number;
    },
    ipAddress?: string
  ) {
    const current = await authRepository.getSecuritySettings();
    const maxFailed =
      payload.maxFailedLoginAttempts !== undefined
        ? Number(payload.maxFailedLoginAttempts)
        : current.maxFailedLoginAttempts;
    const lockoutMins =
      payload.lockoutDurationMinutes !== undefined
        ? Number(payload.lockoutDurationMinutes)
        : current.lockoutDurationMinutes;
    if (!Number.isFinite(maxFailed) || maxFailed < 3 || maxFailed > 20) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Số lần đăng nhập sai tối đa phải từ 3 đến 20 lần.');
    }
    if (!Number.isFinite(lockoutMins) || lockoutMins < 5 || lockoutMins > 120) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Thời gian tạm khóa phải từ 5 đến 120 phút.');
    }
    const updated = await authRepository.updateSecuritySettings({
      admin2faEnabled:
        payload.admin2faEnabled !== undefined ? Boolean(payload.admin2faEnabled) : current.admin2faEnabled,
      maxFailedLoginAttempts: Math.round(maxFailed),
      lockoutDurationMinutes: Math.round(lockoutMins),
    });
    await authRepository.logAuditAction({
      userId: adminUserId,
      actionType: 'ADMIN_SECURITY_SETTINGS_UPDATED',
      ipAddress,
    });
    return updated;
  },
};

