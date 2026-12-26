import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Lock,
  Mail,
  User,
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Check,
  ArrowLeft,
  CheckCircle2,
  Scissors,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { authApi } from '@/services/authApi';
import { useI18n } from '@/i18n';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { validateEmail, validatePassword } from '@/lib/validationRules';
import { FitVisionAuthShowcase } from './FitVisionAuthShowcase';

const SPECIAL_CHAR_REGEX = /[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/;

/** Tự động loại bỏ dấu cách và ký tự trắng ẩn (zero-width) khi người dùng gõ hoặc paste email */
const sanitizeEmailInput = (raw: string): string =>
  raw.replace(/[\s\u200B-\u200D\uFEFF\u00A0]+/g, '');

/** Chỉ giữ lại tối đa 6 chữ số (0-9) cho mã OTP */
const sanitizeOtpInput = (raw: string): string =>
  raw.replace(/\D+/g, '').slice(0, 6);

export const AuthModal: React.FC = () => {
  const {
    isAuthModalOpen,
    authModalTab,
    closeAuthModal,
    openRegister,
    openSignIn,
    openForgotPassword,
    openVerifyEmail,
    signIn,
    register,
    verifyEmail,
    forgotPassword,
    verifyResetOtp,
    resetPassword,
    signInWithGoogle,
  } = useAuth();
  const { t, locale } = useI18n();

  // Inputs strictly initialized to EMPTY strings (user types everything)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [websiteTrap, setWebsiteTrap] = useState(''); // Honeypot trap
  const formPaneRef = useRef<HTMLDivElement>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Forgot password & Verify & Admin 2FA states
  const [forgotStep, setForgotStep] = useState<'request' | 'verify_otp' | 'reset'>('request');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [adminOtpRequired, setAdminOtpRequired] = useState(false);
  const [adminOtp, setAdminOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Anti-autofill: keep readOnly until user explicitly focuses or clicks
  const [emailUnlocked, setEmailUnlocked] = useState(false);
  const [passwordUnlocked, setPasswordUnlocked] = useState(false);
  const [resetOtpUnlocked, setResetOtpUnlocked] = useState(false);
  const [resetNewPassUnlocked, setResetNewPassUnlocked] = useState(false);
  const [resetConfirmPassUnlocked, setResetConfirmPassUnlocked] = useState(false);

  // Track form submit attempts for empty required fields
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const pendingSuccessBannerRef = useRef<string | null>(null);
  const prevTabRef = useRef<string | null>(null);

  // Countdown timer for Resend OTP cooldown (60s anti-spam)
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Reset all credential inputs and unlock flags whenever modal closes or switches tab (Sign In / Register / Forgot)
  useEffect(() => {
    const prevTab = prevTabRef.current;
    prevTabRef.current = authModalTab;

    setErrorMessage(null);
    if (pendingSuccessBannerRef.current) {
      setSuccessMessage(pendingSuccessBannerRef.current);
      pendingSuccessBannerRef.current = null;
    } else {
      setSuccessMessage(null);
    }
    setEmailUnlocked(false);
    setPasswordUnlocked(false);
    setResetOtpUnlocked(false);
    setResetNewPassUnlocked(false);
    setResetConfirmPassUnlocked(false);
    setSubmitAttempted(false);
    setShowPassword(false);
    setWebsiteTrap('');

    if (!isAuthModalOpen) {
      setEmail('');
      setPassword('');
      setFullName('');
      setConfirmPassword('');
      setForgotStep('request');
      setOtpCode('');
      setResendCooldown(0);
      setAdminOtpRequired(false);
      setAdminOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
      return;
    }

    if (authModalTab === 'signin' || authModalTab === 'register' || authModalTab === 'forgot') {
      setEmail('');
      setPassword('');
      setFullName('');
      setConfirmPassword('');
      setForgotStep('request');
      setOtpCode('');
      setResendCooldown(0);
      setAdminOtpRequired(false);
      setAdminOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
    } else if (authModalTab === 'verify' && prevTab !== 'register' && prevTab !== 'signin') {
      setPassword('');
      setFullName('');
      setConfirmPassword('');
      setOtpCode('');
    }
  }, [authModalTab, isAuthModalOpen]);

  
  // Helper dịch mã lỗi sang ngôn ngữ đang chọn (VI/EN)
  const getLocalizedErrorMessage = (code?: string, rawMsg?: string): string => {
    const isEn = locale === 'en';

    // Ưu tiên kiểm tra Rate Limit (429) trước mọi luật khác để không bị báo nhầm thành lỗi OTP
    if (
      code === 'AUTH_RATE_LIMIT_EXCEEDED' ||
      (rawMsg &&
        /quá nhanh|yêu cầu quá|thử quá|quá số lần|quá nhiều lần|rate limit|đợi 1-2 phút|đợi 10 phút/i.test(rawMsg))
    ) {
      if (!isEn && rawMsg && /giây|phút/i.test(rawMsg)) {
        return rawMsg;
      }
      return t('app.authErrors.AUTH_RATE_LIMIT_EXCEEDED');
    }

    // Ưu tiên kiểm tra lỗi gửi email / SMTP (503) trước khi match từ khóa "mã otp"
    if (
      code === 'INTERNAL_SERVER_ERROR' ||
      (rawMsg && /không thể gửi.*otp|máy chủ gửi thư|smtp/i.test(rawMsg))
    ) {
      return isEn
        ? 'Unable to send the OTP email right now due to mail server (SMTP) issues. Please try again later or contact Admin.'
        : rawMsg || 'Không thể gửi mã OTP tới email của bạn do máy chủ gửi thư (SMTP) đang gặp sự cố. Vui lòng thử lại sau.';
    }

    // Xử lý theo nội dung rawMsg trước để bắt chính xác các câu từ backend
    if (rawMsg) {
      const lower = rawMsg.toLowerCase();
      // Chỉ báo "Mã OTP không chính xác hoặc đã hết hạn" khi thực sự là lỗi xác thực/hết hạn OTP
      if (
        code === 'AUTH_OTP_INVALID' ||
        /mã otp.*(không chính xác|không đúng|sai|hết hạn|không hợp lệ)|otp.*(invalid|expired|incorrect)/i.test(lower)
      ) {
        return t('app.authErrors.AUTH_OTP_INVALID');
      }
      if (lower.includes('chưa được đăng ký') || lower.includes('not registered')) {
        return t('app.authErrors.AUTH_EMAIL_NOT_FOUND');
      }
      if (
        lower.includes('trùng với mật khẩu') ||
        lower.includes('khác mật khẩu hiện tại') ||
        lower.includes('different from your current password')
      ) {
        return t('app.authErrors.AUTH_PASSWORD_SAME_AS_OLD');
      }
      if (lower.includes('vui lòng nhập email') || lower.includes('nhập địa chỉ email') || lower.includes('email.')) {
        return t('app.authErrors.AUTH_EMAIL_REQUIRED');
      }
      if (lower.includes('vui lòng nhập mật khẩu') || lower.includes('mật khẩu không được để trống') || lower.includes('mật khẩu mới')) {
        return t('app.authErrors.AUTH_PASSWORD_REQUIRED');
      }
      if (lower.includes('họ và tên') || lower.includes('tối thiểu 2 ký tự')) {
        return t('app.authErrors.AUTH_NAME_REQUIRED');
      }
      if (lower.includes('email hoặc mật khẩu') || lower.includes('không chính xác')) {
        return t('app.authErrors.AUTH_INVALID_CREDENTIALS');
      }
      if (lower.includes('chưa được kích hoạt')) {
        return t('app.authErrors.AUTH_EMAIL_NOT_VERIFIED');
      }
      if (
        (lower.includes('đã được đăng ký') ||
          lower.includes('đã được kích hoạt') ||
          lower.includes('đã được sử dụng') ||
          lower.includes('đã tồn tại')) &&
        lower.includes('google')
      ) {
        return isEn
          ? 'This email is already activated via Google in our system. Please switch to Sign In and click "Continue with Google".'
          : rawMsg;
      }
      if (
        lower.includes('đã được đăng ký') ||
        lower.includes('đã được kích hoạt') ||
        lower.includes('đã được sử dụng') ||
        lower.includes('đã tồn tại')
      ) {
        return t('app.authErrors.AUTH_EMAIL_ALREADY_EXISTS');
      }
      if (lower.includes('tạm thời') || lower.includes('rác') || lower.includes('disposable')) {
        return t('app.authErrors.AUTH_DISPOSABLE_EMAIL');
      }
      if (lower.includes('không trùng khớp') || lower.includes('không khớp') || lower.includes('mismatch')) {
        return t('app.authErrors.AUTH_PASSWORD_MISMATCH');
      }
      if (lower.includes('quá số lần') || lower.includes('quá nhiều lần') || lower.includes('rate limit') || lower.includes('đợi 1-2 phút') || lower.includes('đợi 10 phút')) {
        return t('app.authErrors.AUTH_RATE_LIMIT_EXCEEDED');
      }
      if (lower.includes('tạm ngưng') || lower.includes('đình chỉ') || lower.includes('vi phạm') || lower.includes('bị vô hiệu') || lower.includes('banned')) {
        return t('app.authErrors.AUTH_ACCOUNT_BANNED');
      }
      if ((lower.includes('quản trị viên') || lower.includes('admin')) && lower.includes('google')) {
        return rawMsg;
      }
      if (lower.includes('tạm khóa') || lower.includes('tạm thời bị khóa') || lower.includes('nhập sai quá nhiều') || lower.includes('nhập sai mật khẩu nhiều')) {
        return t('app.authErrors.AUTH_ACCOUNT_TEMP_LOCKED');
      }
      if (lower.includes('bị khóa') || lower.includes('locked')) {
        return t('app.authErrors.AUTH_ACCOUNT_LOCKED');
      }
      if (
        code === 'AUTH_OTP_INVALID' ||
        /mã otp.*(không chính xác|không đúng|sai|hết hạn|không hợp lệ)|otp.*(invalid|expired|incorrect)/i.test(lower)
      ) {
        return t('app.authErrors.AUTH_OTP_INVALID');
      }
      if (lower.includes('máy chủ xác thực') || lower.includes('network') || lower.includes('failed to fetch') || lower.includes('lỗi mạng')) {
        return t('app.authErrors.NETWORK_ERROR');
      }
      if (lower.includes('bot') || lower.includes('honeypot')) {
        return t('app.authErrors.BOT_DETECTED');
      }
      if (lower.includes('quản trị viên') || lower.includes('admin')) {
        return rawMsg;
      }
      if (lower.includes('google')) {
        return t('app.authErrors.GOOGLE_LOGIN_FAILED');
      }
    }

    // Xử lý theo mã lỗi chuẩn (code)
    if (code) {
      if (code === 'VALIDATION_FAILED') {
        if (rawMsg?.toLowerCase().includes('email')) return t('app.authErrors.AUTH_EMAIL_REQUIRED');
        if (rawMsg?.toLowerCase().includes('mật khẩu') || rawMsg?.toLowerCase().includes('password')) return t('app.authErrors.AUTH_PASSWORD_REQUIRED');
        return t('app.authErrors.VALIDATION_FAILED');
      }
      const key = "app.authErrors." + code;
      const translated = t(key);
      if (translated && translated !== key) {
        return translated;
      }
    }

    // Nếu đang ở tiếng Anh mà thông điệp vẫn chứa chữ tiếng Việt, không bao giờ để lọt
    if (isEn && rawMsg && /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(rawMsg)) {
      return t('app.authErrors.DEFAULT_ERROR');
    }

    return rawMsg || t('app.authErrors.DEFAULT_ERROR');
  };

  // Lock background page scroll while full-screen auth portal is open
  useEffect(() => {
    if (!isAuthModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isAuthModalOpen]);

  if (!isAuthModalOpen) return null;

  // ── Shared Live Field Validation (Reusing @/lib/validationRules.ts) ──
  const emailValidation = validateEmail(email);
  const passwordValidation = validatePassword(password);
  const trimmedName = fullName.trim();

  const shouldValidateName = submitAttempted || fullName.length > 0;
  const nameError =
    shouldValidateName && trimmedName.length < 2
      ? t('authW1.nameMinLengthError')
      : null;

  const shouldValidateEmail = submitAttempted || email.trim().length > 0;
  const emailSuggestion = shouldValidateEmail && !emailValidation.valid ? emailValidation.suggestion : undefined;
  const emailError = shouldValidateEmail && !emailValidation.valid
    ? (() => {
        if (emailValidation.code === 'EMAIL_REQUIRED') {
          return t('authW1.emailRequired');
        }
        if (emailValidation.code === 'AUTH_DISPOSABLE_EMAIL') {
          return t('authW1.disposableEmail');
        }
        if (emailValidation.code === 'EMAIL_TOO_LONG') {
          return t('authW1.emailTooLong');
        }
        if (emailValidation.code === 'EMAIL_DOMAIN_TYPO') {
          return emailSuggestion
            ? t('authW1.emailDomainTypoSuggest', { suggestion: emailSuggestion })
            : t('authW1.emailDomainTypo');
        }
        if (emailValidation.code === 'EMAIL_GMAIL_INVALID') {
          return t('authW1.emailGmailInvalid');
        }
        if (emailValidation.code === 'EMAIL_GMAIL_LENGTH') {
          return t('authW1.emailGmailLength');
        }
        return t('authW1.emailInvalidFormat');
      })()
    : null;

  const hasValidLength = password.length >= 6 && password.length <= 32;
  const hasSpecialChar = SPECIAL_CHAR_REGEX.test(password);
  const shouldValidatePassword = submitAttempted || password.length > 0;
  const passwordError = shouldValidatePassword && !passwordValidation.valid
    ? passwordValidation.code === 'PASSWORD_REQUIRED'
      ? t('authW1.passwordRequired')
      : passwordValidation.code === 'PASSWORD_LENGTH_INVALID'
      ? t('authW1.passwordLengthInvalid')
      : t('authW1.passwordComplexityFailed')
    : null;

  const signInPasswordError =
    submitAttempted && password.length === 0
      ? t('authW1.passwordRequired')
      : null;

  const hasConfirmInput = confirmPassword.length > 0;
  const confirmMatches = hasConfirmInput && confirmPassword === password;
  const shouldShowConfirmError =
    (hasConfirmInput && confirmPassword !== password) ||
    (submitAttempted && confirmPassword.length === 0);
  const confirmError = shouldShowConfirmError
    ? confirmPassword.length === 0
      ? t('authW1.confirmPasswordRequired')
      : t('authW1.passwordsDoNotMatch')
    : null;

  const termsError =
    submitAttempted && !termsAgreed
      ? t('authW1.termsRequired')
      : null;

  // 1. Handle Sign In
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!emailValidation.valid || password.length === 0) {
      return;
    }
    if (adminOtpRequired && adminOtp.trim().length < 6) {
      setErrorMessage(t('authW1.adminOtpRequiredError'));
      return;
    }

    const otpToSubmit = adminOtpRequired ? adminOtp.trim() : undefined;
    setLoading(true);
    const res = await signIn(email, password, websiteTrap, otpToSubmit);
    setLoading(false);

    if (res.success) {
      setEmail('');
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setAdminOtpRequired(false);
      setAdminOtp('');
      setWebsiteTrap('');
    } else if ((res as any).requiresAdmin2fa) {
      setAdminOtpRequired(true);
      setSuccessMessage((res as any).message || t('authW1.adminOtpSentNotice'));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      if (res.errorCode === 'AUTH_EMAIL_NOT_VERIFIED') {
        setErrorMessage(getLocalizedErrorMessage('AUTH_EMAIL_NOT_VERIFIED', res.error));
        formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        setErrorMessage(getLocalizedErrorMessage((res as any).errorCode, res.error));
        formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  // 2. Handle Register
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    if (
      trimmedName.length < 2 ||
      !emailValidation.valid ||
      !passwordValidation.valid ||
      confirmPassword !== password ||
      !termsAgreed
    ) {
      return;
    }

    setLoading(true);
    const res = await register({
      fullName,
      email,
      password,
      confirmPassword,
      termsAgreed,
      website_trap: websiteTrap,
    });
    setLoading(false);

    if (res.success) {
      setPassword('');
      setConfirmPassword('');
      setFullName('');
      setShowPassword(false);
      setWebsiteTrap('');
      setSuccessMessage(res.devOtp && res.message ? res.message : t('authW1.successRegister'));
      setOtpCode(res.devOtp || '');
      setResetOtpUnlocked(false);
      setResendCooldown(60);
      openVerifyEmail(res.email || email);
    } else {
      setErrorMessage(getLocalizedErrorMessage((res as any)?.errorCode, res.error));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // 3. Handle Verify Email
  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanOtp = sanitizeOtpInput(otpCode);
    if (cleanOtp.length !== 6) {
      setErrorMessage(getLocalizedErrorMessage('AUTH_OTP_INVALID', t('authW1.otpSixDigitsError')));
      return;
    }

    setLoading(true);
    const res = await verifyEmail(email, cleanOtp);
    setLoading(false);

    if (res.success) {
      const verifyMsg = t('authW1.successVerify');
      setSuccessMessage(verifyMsg);
      pendingSuccessBannerRef.current = verifyMsg;
      setTimeout(() => {
        openSignIn();
      }, 1200);
    } else {
      setErrorMessage(getLocalizedErrorMessage(res.errorCode, res.error));
    }
  };

  // 4. Handle Request Forgot Password OTP
  const handleRequestForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    if (!emailValidation.valid) {
      return;
    }
    setLoading(true);

    const res = await forgotPassword(email);
    setLoading(false);

    if (res.success) {
      setSubmitAttempted(false);
      setSuccessMessage(t('authW1.successForgot'));
      setOtpCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setResetOtpUnlocked(false);
      setResetNewPassUnlocked(false);
      setResetConfirmPassUnlocked(false);
      setResendCooldown(60);
      setForgotStep('verify_otp');
    } else {
      setErrorMessage(getLocalizedErrorMessage(res.errorCode, res.error));
    }
  };

  // 4b. Handle Verify Forgot Password OTP (Bước 2 — đúng OTP mới được qua bước nhập mật khẩu mới)
  const handleVerifyResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanOtp = sanitizeOtpInput(otpCode);
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage(t('authW1.otpGmailError'));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setLoading(true);
    const res = await verifyResetOtp(email, cleanOtp);
    setLoading(false);

    if (res.success) {
      setSubmitAttempted(false);
      setNewPassword('');
      setConfirmNewPassword('');
      setResetNewPassUnlocked(false);
      setResetConfirmPassUnlocked(false);
      setSuccessMessage(t('authW1.otpVerifiedSuccess'));
      setForgotStep('reset');
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setErrorMessage(getLocalizedErrorMessage(res.errorCode, res.error));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // 5. Handle Reset Password with OTP
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanOtp = sanitizeOtpInput(otpCode);
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage(t('authW1.otpGmailError'));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const passCheck = validatePassword(newPassword);
    if (!passCheck.valid) {
      setErrorMessage(t('authW1.newPasswordRuleError'));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setErrorMessage(t('authW1.passwordsDoNotMatch'));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setLoading(true);
    const res = await resetPassword({
      email,
      otp: cleanOtp,
      newPassword,
      confirmPassword: confirmNewPassword,
    });
    setLoading(false);

    if (res.success) {
      const doneMsg = res.message || t('authW1.successReset');
      setSuccessMessage(doneMsg);
      pendingSuccessBannerRef.current = doneMsg;
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      setTimeout(() => {
        setPassword('');
        openSignIn();
      }, 1500);
    } else {
      setErrorMessage(getLocalizedErrorMessage(res.errorCode, res.error));
      formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // 6. Handle Google Login với Google OAuth 2.0 Popup chuẩn quốc tế
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  const [copiedAppLink, setCopiedAppLink] = useState(false);

  const inAppBrowserName = React.useMemo(() => {
    if (typeof navigator === 'undefined') return null;
    const ua = navigator.userAgent || '';
    if (/Zalo/i.test(ua)) return 'Zalo';
    if (/Messenger|FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook / Messenger';
    if (/Instagram/i.test(ua)) return 'Instagram';
    if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) return 'TikTok';
    if (/Line\/|MicroMessenger/i.test(ua)) return 'In-App Browser';
    return null;
  }, []);

  const handleCopyCurrentUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2500);
    } catch {
      // Fallback for restricted WebViews
      const el = document.createElement('textarea');
      el.value = window.location.href;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2500);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (inAppBrowserName) {
      setErrorMessage(
        locale === 'en'
          ? `Google Sign-In is blocked inside ${inAppBrowserName}'s built-in browser. Tap (•••) at the top-right and choose "Open in Safari / Chrome", or sign in with Email & Password below.`
          : `Google không hỗ trợ đăng nhập trực tiếp trong trình duyệt của ${inAppBrowserName}. Hãy bấm nút (•••) góc trên phải → chọn "Mở bằng Safari / Chrome", hoặc đăng nhập bằng Email & Mật khẩu ở trên.`
      );
      return;
    }

    if (!googleClientId || googleClientId.trim() === '') {
      setErrorMessage(t('app.authErrors.GOOGLE_CONFIG_MISSING'));
      return;
    }

    if (typeof window === 'undefined' || !(window as any).google?.accounts?.oauth2) {
      setErrorMessage(t('app.authErrors.GOOGLE_SDK_LOADING'));
      return;
    }

    try {
      const tokenClient = (window as any).google.accounts.oauth2.initTokenClient({
        client_id: googleClientId.trim(),
        scope: 'email profile openid',
        prompt: 'select_account',
        callback: async (tokenResponse: any) => {
          if (tokenResponse.error) {
            setLoading(false);
            if (tokenResponse.error !== 'popup_closed_by_user') {
              setErrorMessage(`${t('app.authErrors.GOOGLE_LOGIN_FAILED')}: ${tokenResponse.error_description || tokenResponse.error}`);
            }
            return;
          }

          if (tokenResponse.access_token) {
            setLoading(true);
            try {
              // Lấy thông tin tài khoản thật từ Google OpenID API
              const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
              });
              const googleUser = await userInfoRes.json();

              if (!googleUser.email) {
                setLoading(false);
                setErrorMessage(t('app.authErrors.GOOGLE_LOGIN_FAILED'));
                return;
              }

              // Gửi accessToken từ Google về Backend để máy chủ xác thực trực tiếp với Google + chặn tài khoản Admin + phân biệt Đăng ký / Đăng nhập
              const res = await signInWithGoogle({
                accessToken: tokenResponse.access_token,
                email: googleUser.email,
                fullName: googleUser.name || googleUser.email.split('@')[0],
                avatarUrl: googleUser.picture,
                googleId: googleUser.sub,
                mode: authModalTab === 'register' ? 'register' : 'signin',
              });

              setLoading(false);
              if (!res.success) {
                if (res.errorCode === 'FORBIDDEN_INSUFFICIENT_PERMISSIONS') {
                  setErrorMessage(res.error || '');
                } else if (res.errorCode === 'AUTH_EMAIL_ALREADY_EXISTS') {
                  setErrorMessage(getLocalizedErrorMessage('AUTH_EMAIL_ALREADY_EXISTS', res.error));
                } else {
                  setErrorMessage(getLocalizedErrorMessage(res.errorCode || 'GOOGLE_LOGIN_FAILED', res.error));
                }
                formPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
              }
            } catch (err: any) {
              setLoading(false);
              setErrorMessage(t('app.authErrors.GOOGLE_LOGIN_FAILED'));
            }
          }
        },
      });

      // Bật cửa sổ Popup chọn tài khoản Google thật
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err: any) {
      setLoading(false);
      setErrorMessage(t('app.authErrors.GOOGLE_LOGIN_FAILED'));
    }
  };

  const handleGoHome = () => {
    closeAuthModal();
    if (window.location.pathname !== '/') {
      window.location.href = '/';
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const fieldBorderClass = (hasError: boolean, isValid = false) =>
    hasError
      ? 'border-rose-500 bg-rose-50/40 hover:border-rose-600 focus:border-rose-600'
      : isValid
      ? 'border-emerald-500/90 bg-white hover:border-emerald-600 focus:border-emerald-600'
      : 'border-slate-400/80 bg-white hover:border-slate-500 focus:border-blue-600';

  const inputBaseClass = `w-full h-11 pl-10 pr-4 rounded-xl border-[1.5px] shadow-2xs text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(false)}`;

  const renderEmailFeedback = (showSuccessHint = false) => {
    if (emailError) {
      return (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <p className="text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0 leading-snug">
            <AlertCircle size={13} className="shrink-0" />
            <span>{emailError}</span>
          </p>
          {emailSuggestion && (
            <button
              type="button"
              onClick={() => setEmail(emailSuggestion)}
              className="px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-300 text-[11px] font-bold text-rose-700 cursor-pointer transition-colors"
            >
              {t('authW1.fixEmailSuggestion', { suggestion: emailSuggestion })}
            </button>
          )}
        </div>
      );
    }
    if (showSuccessHint && email.trim() && emailValidation.valid) {
      return (
        <p className="mt-1 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5 m-0">
          <Check size={13} className="shrink-0" />
          <span>{t('authW1.validEmailOtpHint')}</span>
        </p>
      );
    }
    return null;
  };

  return (
    <div className="zf-auth-fullscreen animate-fade-in">
      {/* ── UNIFIED TOP STOREFRONT HEADER (#14171C OBSIDIAN) ── */}
      <header className="h-14 sm:h-16 px-4 sm:px-8 bg-[#14171C] text-white border-b border-white/10 flex items-center justify-between gap-4 shrink-0 z-30">
        {/* Left: Clickable FitVision 3D Brand -> Quay lại trang chủ */}
        <button
          type="button"
          onClick={handleGoHome}
          className="flex items-center gap-2.5 group bg-transparent border-0 p-0 text-left cursor-pointer"
          title={t('authW1.backHomeTitle')}
        >
          <div className="w-9 h-9 rounded-xl bg-blue-600 group-hover:bg-blue-500 text-white flex items-center justify-center shadow-sm transition-colors">
            <Scissors size={18} strokeWidth={2.2} />
          </div>
          <div>
            <span className="font-black text-base sm:text-lg tracking-tight text-white block leading-none">
              FitVision <span className="text-blue-400">3D</span>
            </span>
            <span className="text-[10px] font-medium text-stone-400 group-hover:text-amber-300 flex items-center gap-1 mt-0.5 transition-colors">
              <ArrowLeft size={10} />
              <span>{t('authW1.backHome')}</span>
            </span>
          </div>
        </button>

        {/* Right: VI/EN + Close Button */}
        <div className="flex items-center gap-2.5">
          <LanguageSwitcher compact variant="dark" />
          <button
            type="button"
            onClick={closeAuthModal}
            className="w-9 h-9 grid place-items-center bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-white cursor-pointer transition-colors"
            aria-label={t('authW1.close')}
          >
            <X size={17} />
          </button>
        </div>
      </header>

      {/* ── MAIN SPLIT BODY: 54% LIVE 3D ATELIER STAGE | 46% EDITORIAL FORM SHEET ── */}
      <div className="zf-auth-body">
        <FitVisionAuthShowcase />

        <div ref={formPaneRef} className="zf-auth-form-pane px-6 sm:px-10 py-5 sm:py-6">
          <div className="zf-auth-sheet">
            {/* Editorial Header */}
            <div className="mb-4">
              <h1 className="font-sans text-2xl sm:text-[26px] font-extrabold text-[#14171C] tracking-tight m-0 leading-snug">
                {authModalTab === 'signin'
                  ? t('authW1.signinTitle')
                  : authModalTab === 'register'
                  ? t('authW1.registerTitle')
                  : authModalTab === 'forgot'
                  ? t('authW1.forgotTitle')
                  : t('authW1.verifyTitle')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 mb-0">
                {authModalTab === 'signin'
                  ? t('authW1.signinDesc')
                  : authModalTab === 'register'
                  ? t('authW1.registerDesc')
                  : authModalTab === 'forgot'
                  ? t('authW1.forgotDesc')
                  : t('authW1.verifyDesc')}
              </p>
            </div>

            {/* Clean Segmented Tab Switcher (Obsidian #14171C Active Tab) */}
            {(authModalTab === 'signin' || authModalTab === 'register') && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-200/70 border border-stone-300/60 rounded-xl mb-4">
                <button
                  type="button"
                  onClick={openSignIn}
                  className={`py-2.5 px-3 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    authModalTab === 'signin'
                      ? 'bg-[#14171C] text-white shadow-sm'
                      : 'text-slate-600 hover:text-[#14171C] bg-transparent'
                  }`}
                >
                  {t('authW1.tabSignin')}
                </button>
                <button
                  type="button"
                  onClick={openRegister}
                  className={`py-2.5 px-3 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    authModalTab === 'register'
                      ? 'bg-[#14171C] text-white shadow-sm'
                      : 'text-slate-600 hover:text-[#14171C] bg-transparent'
                  }`}
                >
                  {t('authW1.tabRegister')}
                </button>
              </div>
            )}

            {/* Success Message Banner */}
            {successMessage && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
                <span className="font-medium leading-relaxed">{successMessage}</span>
              </div>
            )}

            {/* Error Message Banner */}
            {errorMessage && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                <div className="flex-1">
                  <span className="font-medium leading-relaxed">{errorMessage}</span>
                  {!errorMessage.includes('Quản trị viên') &&
                    (errorMessage.includes('chưa được kích hoạt') ||
                      errorMessage.toLowerCase().includes('activated')) && (
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => openVerifyEmail(email)}
                        className="text-blue-600 hover:text-blue-800 font-bold underline cursor-pointer bg-transparent border-0 p-0 text-xs"
                      >
                        {t('authW1.clickToVerify')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── 1. SIGN IN FORM ── */}
            {authModalTab === 'signin' && (
              <form onSubmit={handleSignIn} noValidate className="flex flex-col gap-4">
                {/* Browser autofill & honeypot traps */}
                <input
                  type="text"
                  name="b_trap_username"
                  style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />
                <input
                  type="password"
                  name="b_trap_password"
                  style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />
                <input
                  type="text"
                  name="website_trap"
                  value={websiteTrap}
                  onChange={(e) => setWebsiteTrap(e.target.value)}
                  style={{ display: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />

                {/* Email */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    {t('authW1.emailLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${emailError ? 'text-rose-500' : email.trim() && emailValidation.valid ? 'text-emerald-600' : 'text-slate-400'}`}>
                      <Mail size={16} />
                    </span>
                    <input
                      type="email"
                      name="fv3d_user_email"
                      required
                      autoComplete="off"
                      readOnly={!emailUnlocked}
                      onFocus={() => setEmailUnlocked(true)}
                      onClick={() => setEmailUnlocked(true)}
                      onFocusCapture={() => setEmailUnlocked(true)}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') e.preventDefault();
                    }}
                    onBlur={() => setEmail((prev) => sanitizeEmailInput(prev))}
                      placeholder={t('authW1.emailPh')}
                      className={`w-full h-11 pl-10 pr-10 rounded-xl border-[1.5px] shadow-2xs text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(emailError), Boolean(email.trim() && emailValidation.valid))}`}
                    />
                    {email.trim() && emailValidation.valid && (
                      <span className="absolute right-3 text-emerald-600 pointer-events-none flex items-center">
                        <CheckCircle2 size={16} />
                      </span>
                    )}
                  </div>
                  {renderEmailFeedback(false)}
                </div>

                {/* Password */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    {t('authW1.passwordLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${signInPasswordError ? 'text-rose-500' : 'text-slate-400'}`}>
                      <Lock size={16} />
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="fv3d_user_pass"
                      required
                      autoComplete="new-password"
                      readOnly={!passwordUnlocked}
                      onFocus={() => setPasswordUnlocked(true)}
                      onClick={() => setPasswordUnlocked(true)}
                      onFocusCapture={() => setPasswordUnlocked(true)}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('authW1.passwordPh')}
                      className={`w-full h-11 pl-10 pr-11 rounded-xl border-[1.5px] shadow-2xs text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(signInPasswordError), false)}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 p-1 text-slate-500 hover:text-[#14171C] bg-transparent border-0 cursor-pointer flex items-center"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {signInPasswordError && (
                    <p className="mt-1.5 text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{signInPasswordError}</span>
                    </p>
                  )}
                </div>

                {/* Admin 2FA OTP Input (shown when backend requires 2-step Admin verification) */}
                {adminOtpRequired && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-900">
                      {t('authW1.adminOtpLabel')}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={adminOtp}
                      onChange={(e) => setAdminOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder={t('authW1.adminOtpPh')}
                      className="w-full h-10 px-3.5 rounded-xl border border-amber-300 bg-white text-sm font-mono font-bold tracking-[0.25em] text-[#14171C] outline-none focus:border-blue-600"
                    />
                  </div>
                )}

                {/* Remember & Forgot */}
                <div className="flex items-center justify-between text-xs">
                  <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer select-none">
                    <input type="checkbox" defaultChecked className="accent-blue-600 cursor-pointer rounded" />
                    <span>{t('authW1.rememberMe')}</span>
                  </label>
                  <button
                    type="button"
                    onClick={openForgotPassword}
                    className="text-blue-600 hover:text-blue-800 font-bold text-xs bg-transparent border-0 cursor-pointer p-0"
                  >
                    {t('authW1.forgotPassword')}
                  </button>
                </div>

                {/* Submit Action */}
                <button
                  type="submit"
                  disabled={loading}
                  className="h-12 mt-1 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                >
                  <span>{loading ? t('authW1.loadingSignin') : t('authW1.submitSignin')}</span>
                  <ArrowRight size={16} />
                </button>

                {/* OR divider */}
                <div className="flex items-center gap-3 my-1">
                  <div className="flex-1 h-px bg-slate-300/80" />
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    {t('authW1.orContinueWith')}
                  </span>
                  <div className="flex-1 h-px bg-slate-300/80" />
                </div>

                {/* Google Sign In */}
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="h-11 w-full rounded-xl bg-white hover:bg-slate-50 border-[1.5px] border-slate-400/85 hover:border-[#14171C] text-[#14171C] font-bold text-xs flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-xs"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>{t('authW1.googleSignIn')}</span>
                </button>

                {inAppBrowserName && (
                  <div className="rounded-xl border border-amber-300/90 bg-amber-50/90 px-3 py-2.5 text-[11px] leading-relaxed text-amber-950 flex flex-col gap-2">
                    <span>
                      {locale === 'en'
                        ? `Opening inside ${inAppBrowserName}: Google blocks popup sign-in here. Tap (•••) → "Open in Safari / Chrome" for Google Login & Camera 3D.`
                        : `Đang mở trong ${inAppBrowserName}: Google chặn popup đăng nhập tại đây. Bấm (•••) góc trên phải → "Mở bằng Safari / Chrome" để dùng Google & Camera 3D mượt nhất.`}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCurrentUrl}
                      className="self-start px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition-colors cursor-pointer"
                    >
                      {copiedAppLink
                        ? (locale === 'en' ? '✓ Link copied! Paste into Safari/Chrome' : '✓ Đã sao chép link! Dán vào Safari/Chrome')
                        : (locale === 'en' ? 'Copy link to open in Safari/Chrome' : 'Sao chép link mở bằng Safari/Chrome')}
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* ── 2. REGISTER FORM ── */}
            {authModalTab === 'register' && (
              <form onSubmit={handleRegister} noValidate className="flex flex-col gap-3">
                <input
                  type="text"
                  name="b_trap_username"
                  style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />
                <input
                  type="password"
                  name="b_trap_password"
                  style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />
                <input
                  type="text"
                  name="website_trap"
                  value={websiteTrap}
                  onChange={(e) => setWebsiteTrap(e.target.value)}
                  style={{ display: 'none' }}
                  tabIndex={-1}
                  autoComplete="off"
                />

                {/* Full Name */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    {t('authW1.nameRegLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${nameError ? 'text-rose-500' : trimmedName.length >= 2 ? 'text-emerald-600' : 'text-slate-500'}`}>
                      <User size={15} />
                    </span>
                    <input
                      type="text"
                      name="fv3d_reg_fullname"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={t('authW1.nameRegPh')}
                      className={`w-full h-10 pl-10 pr-9 rounded-xl border-[1.5px] shadow-2xs text-xs sm:text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(nameError), trimmedName.length >= 2)}`}
                    />
                    {trimmedName.length >= 2 && (
                      <span className="absolute right-3 text-emerald-600 pointer-events-none flex items-center">
                        <CheckCircle2 size={15} />
                      </span>
                    )}
                  </div>
                  {nameError && (
                    <p className="mt-1 text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{nameError}</span>
                    </p>
                  )}
                </div>

                {/* Email */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    {t('authW1.emailRegLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${emailError ? 'text-rose-500' : email.trim() && emailValidation.valid ? 'text-emerald-600' : 'text-slate-500'}`}>
                      <Mail size={15} />
                    </span>
                    <input
                      type="email"
                      name="fv3d_reg_email"
                      required
                      autoComplete="off"
                      readOnly={!emailUnlocked}
                      onFocus={() => setEmailUnlocked(true)}
                      onClick={() => setEmailUnlocked(true)}
                      onFocusCapture={() => setEmailUnlocked(true)}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') e.preventDefault();
                    }}
                    onBlur={() => setEmail((prev) => sanitizeEmailInput(prev))}
                      placeholder="name@gmail.com"
                      className={`w-full h-10 pl-10 pr-9 rounded-xl border-[1.5px] shadow-2xs text-xs sm:text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(emailError), Boolean(email.trim() && emailValidation.valid))}`}
                    />
                    {email.trim() && emailValidation.valid && (
                      <span className="absolute right-3 text-emerald-600 pointer-events-none flex items-center">
                        <CheckCircle2 size={15} />
                      </span>
                    )}
                  </div>
                  {renderEmailFeedback(true)}
                </div>

                {/* Password (Full-width with real-time rule guidance) */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    {t('authW1.passwordLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${passwordError ? 'text-rose-500' : passwordValidation.valid ? 'text-emerald-600' : 'text-slate-500'}`}>
                      <Lock size={15} />
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="fv3d_reg_pass"
                      required
                      autoComplete="new-password"
                      readOnly={!passwordUnlocked}
                      onFocus={() => setPasswordUnlocked(true)}
                      onClick={() => setPasswordUnlocked(true)}
                      onFocusCapture={() => setPasswordUnlocked(true)}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="FitVision@2026"
                      className={`w-full h-10 pl-10 pr-10 rounded-xl border-[1.5px] shadow-2xs text-xs sm:text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(passwordError), passwordValidation.valid)}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 p-1 text-slate-500 hover:text-[#14171C] bg-transparent border-0 cursor-pointer flex items-center"
                      aria-label={showPassword ? t('authW1.hidePassword') : t('authW1.showPassword')}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>

                  {/* Live Password Criteria Chips (Always guide user clearly; red when unmet, green when met) */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-colors ${
                        hasValidLength
                          ? 'text-emerald-700'
                          : shouldValidatePassword
                          ? 'text-rose-600'
                          : 'text-slate-500'
                      }`}
                    >
                      {hasValidLength ? <Check size={12} strokeWidth={2.5} /> : <AlertCircle size={12} />}
                      <span>{t('authW1.ruleLength')}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-colors ${
                        hasSpecialChar
                          ? 'text-emerald-700'
                          : shouldValidatePassword
                          ? 'text-rose-600'
                          : 'text-slate-500'
                      }`}
                    >
                      {hasSpecialChar ? <Check size={12} strokeWidth={2.5} /> : <AlertCircle size={12} />}
                      <span>{t('authW1.ruleSpecialChar')}</span>
                    </span>
                  </div>
                </div>

                {/* Confirm Password (Live stroke-by-stroke match / mismatch feedback) */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    {t('authW1.confirmLabel')}
                  </label>
                  <div className="relative flex items-center">
                    <span className={`absolute left-3.5 pointer-events-none ${confirmError ? 'text-rose-500' : confirmMatches ? 'text-emerald-600' : 'text-slate-500'}`}>
                      <Lock size={15} />
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="fv3d_reg_pass_confirm"
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t('authW1.confirmPh')}
                      className={`w-full h-10 pl-10 pr-10 rounded-xl border-[1.5px] shadow-2xs text-xs sm:text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(confirmError), confirmMatches)}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 p-1 text-slate-500 hover:text-[#14171C] bg-transparent border-0 cursor-pointer flex items-center"
                      aria-label={showPassword ? t('authW1.hidePassword') : t('authW1.showPassword')}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  {confirmError ? (
                    <p className="mt-1 text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{confirmError}</span>
                    </p>
                  ) : confirmMatches ? (
                    <p className="mt-1 text-[11.5px] font-semibold text-emerald-700 flex items-center gap-1.5 m-0">
                      <CheckCircle2 size={13} className="shrink-0" />
                      <span>{t('authW1.passwordsMatch')}</span>
                    </p>
                  ) : null}
                </div>

                {/* Terms */}
                <div>
                  <label className="flex items-start gap-2 pt-0.5 text-[11px] text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="terms-fullscreen"
                      checked={termsAgreed}
                      onChange={(e) => setTermsAgreed(e.target.checked)}
                      className="mt-0.5 accent-blue-600 cursor-pointer rounded"
                    />
                    <span className="leading-snug">
                      {t('authW1.termsLabel')}
                    </span>
                  </label>
                  {termsError && (
                    <p className="mt-1 text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{termsError}</span>
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="h-11 mt-0.5 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                >
                  <span>{loading ? t('authW1.loadingRegister') : t('authW1.submitRegister')}</span>
                  <ArrowRight size={16} />
                </button>

                <div className="flex items-center gap-3 my-0.5">
                  <div className="flex-1 h-px bg-slate-300/80" />
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    {t('authW1.orContinueWith')}
                  </span>
                  <div className="flex-1 h-px bg-slate-300/80" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="h-10.5 py-2.5 w-full rounded-xl bg-white hover:bg-slate-50 border-[1.5px] border-slate-400/85 hover:border-[#14171C] text-[#14171C] font-bold text-xs flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-xs"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>{t('authW1.googleSignUp')}</span>
                </button>

                {inAppBrowserName && (
                  <div className="rounded-xl border border-amber-300/90 bg-amber-50/90 px-3 py-2 text-[11px] leading-relaxed text-amber-950 flex items-center justify-between gap-2">
                    <span>
                      {locale === 'en'
                        ? `In ${inAppBrowserName}: open in Safari/Chrome to sign up with Google.`
                        : `Trong ${inAppBrowserName}: bấm (•••) → Mở bằng Safari/Chrome để dùng Google.`}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCurrentUrl}
                      className="shrink-0 px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10.5px] cursor-pointer"
                    >
                      {copiedAppLink ? '✓ OK' : (locale === 'en' ? 'Copy link' : 'Copy link')}
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* ── 3. FORGOT PASSWORD VIEW ── */}
            {authModalTab === 'forgot' && (
              <div>
                {forgotStep === 'request' ? (
                  <form onSubmit={handleRequestForgotOtp} noValidate className="flex flex-col gap-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        {t('authW1.forgotEmailLabel')}
                      </label>
                      <div className="relative flex items-center">
                        <span className={`absolute left-3.5 pointer-events-none ${emailError ? 'text-rose-500' : email.trim() && emailValidation.valid ? 'text-emerald-600' : 'text-slate-400'}`}>
                          <Mail size={16} />
                        </span>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') e.preventDefault();
                    }}
                    onBlur={() => setEmail((prev) => sanitizeEmailInput(prev))}
                          placeholder="name@gmail.com"
                          className={`w-full h-11 pl-10 pr-10 rounded-xl border-[1.5px] shadow-2xs text-sm font-medium text-[#14171C] placeholder:text-slate-400 focus:outline-none transition-all ${fieldBorderClass(Boolean(emailError), Boolean(email.trim() && emailValidation.valid))}`}
                        />
                        {email.trim() && emailValidation.valid && (
                          <span className="absolute right-3 text-emerald-600 pointer-events-none flex items-center">
                            <CheckCircle2 size={16} />
                          </span>
                        )}
                      </div>
                      {renderEmailFeedback(false)}
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="h-11 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                    >
                      <span>{loading ? t('authW1.sendingOtpBtn') : t('authW1.sendOtpBtn')}</span>
                      <ArrowRight size={16} />
                    </button>
                  </form>
                ) : forgotStep === 'verify_otp' ? (
                  <form onSubmit={handleVerifyResetOtp} noValidate autoComplete="off" className="flex flex-col gap-3.5">
                    <div>
                      <div className="flex justify-between mb-1">
                        <label
                          htmlFor="fv3d-forgot-otp-code"
                          className="text-[11px] font-bold uppercase tracking-wider text-slate-600"
                        >
                          {t('authW1.otpLabel')}
                        </label>
                        <span className="text-[11px] font-mono font-semibold text-blue-600">
                          {t('authW1.checkGmailInbox')}
                        </span>
                      </div>
                      <input
                        id="fv3d-forgot-otp-code"
                        name="fv3d_forgot_otp_code"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        required
                        autoComplete="one-time-code"
                        spellCheck={false}
                        readOnly={!resetOtpUnlocked}
                        onFocus={() => setResetOtpUnlocked(true)}
                        onClick={() => setResetOtpUnlocked(true)}
                        onFocusCapture={() => setResetOtpUnlocked(true)}
                        value={otpCode}
                        onChange={(e) => setOtpCode(sanitizeOtpInput(e.target.value))}
                        placeholder="••••••"
                        className="w-full h-11 px-4 rounded-xl bg-white border-[1.5px] border-slate-400/80 shadow-2xs text-[#14171C] font-mono text-base font-bold tracking-[0.35em] text-center placeholder:text-slate-300 placeholder:font-normal focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="h-11 mt-1 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                    >
                      <span>{loading ? t('authW1.verifyingOtpBtn') : t('authW1.verifyOtpBtn')}</span>
                      <ArrowRight size={16} />
                    </button>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setErrorMessage(null);
                          setSuccessMessage(null);
                          setOtpCode('');
                          setResendCooldown(0);
                          setForgotStep('request');
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-blue-600 bg-transparent border-0 cursor-pointer"
                      >
                        {t('authW1.changeEmailBtn')}
                      </button>
                      <button
                        type="button"
                        disabled={loading || resendCooldown > 0}
                        onClick={async () => {
                          if (resendCooldown > 0) return;
                          setErrorMessage(null);
                          setSuccessMessage(null);
                          setLoading(true);
                          const res = await forgotPassword(email);
                          setLoading(false);
                          if (res.success) {
                            setOtpCode('');
                            setResendCooldown(60);
                            setSuccessMessage(t('authW1.successForgot'));
                          } else {
                            setErrorMessage(getLocalizedErrorMessage(res.errorCode, res.error));
                          }
                        }}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:text-slate-400 disabled:cursor-not-allowed bg-transparent border-0 cursor-pointer"
                      >
                        {resendCooldown > 0
                          ? `${t('authW1.resendOtpBtn')} (${resendCooldown}s)`
                          : t('authW1.resendOtpBtn')}
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleResetPassword} noValidate autoComplete="off" className="flex flex-col gap-3.5">
                    <div>
                      <label
                        htmlFor="fv3d-forgot-new-password"
                        className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                      >
                        {t('authW1.newPasswordLabel')}
                      </label>
                      <input
                        id="fv3d-forgot-new-password"
                        name="fv3d_forgot_new_password"
                        type="password"
                        required
                        autoComplete="new-password"
                        readOnly={!resetNewPassUnlocked}
                        onFocus={() => setResetNewPassUnlocked(true)}
                        onClick={() => setResetNewPassUnlocked(true)}
                        onFocusCapture={() => setResetNewPassUnlocked(true)}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('authW1.newPasswordPh')}
                        className={`w-full h-10 px-4 rounded-xl border-[1.5px] shadow-2xs text-sm text-[#14171C] focus:outline-none transition-all ${fieldBorderClass(newPassword.length > 0 && !validatePassword(newPassword).valid, newPassword.length > 0 && validatePassword(newPassword).valid)}`}
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${newPassword.length >= 6 && newPassword.length <= 32 ? 'text-emerald-700' : newPassword.length > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                          {newPassword.length >= 6 && newPassword.length <= 32 ? <Check size={12} strokeWidth={2.5} /> : <AlertCircle size={12} />}
                          <span>{t('authW1.ruleLength')}</span>
                        </span>
                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${SPECIAL_CHAR_REGEX.test(newPassword) ? 'text-emerald-700' : newPassword.length > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                          {SPECIAL_CHAR_REGEX.test(newPassword) ? <Check size={12} strokeWidth={2.5} /> : <AlertCircle size={12} />}
                          <span>{t('authW1.ruleSpecialChar')}</span>
                        </span>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="fv3d-forgot-confirm-new-password"
                        className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                      >
                        {t('authW1.confirmNewPasswordLabel')}
                      </label>
                      <input
                        id="fv3d-forgot-confirm-new-password"
                        name="fv3d_forgot_confirm_new_password"
                        type="password"
                        required
                        autoComplete="new-password"
                        readOnly={!resetConfirmPassUnlocked}
                        onFocus={() => setResetConfirmPassUnlocked(true)}
                        onClick={() => setResetConfirmPassUnlocked(true)}
                        onFocusCapture={() => setResetConfirmPassUnlocked(true)}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder={t('authW1.confirmNewPasswordPh')}
                        className={`w-full h-10 px-4 rounded-xl border-[1.5px] shadow-2xs text-sm text-[#14171C] focus:outline-none transition-all ${fieldBorderClass(confirmNewPassword.length > 0 && confirmNewPassword !== newPassword, confirmNewPassword.length > 0 && confirmNewPassword === newPassword)}`}
                      />
                      {confirmNewPassword.length > 0 && confirmNewPassword !== newPassword && (
                        <p className="mt-1 text-[11.5px] font-semibold text-rose-600 flex items-center gap-1.5 m-0">
                          <AlertCircle size={13} className="shrink-0" />
                          <span>{t('authW1.passwordsDoNotMatch')}</span>
                        </p>
                      )}
                      {confirmNewPassword.length > 0 && confirmNewPassword === newPassword && (
                        <p className="mt-1 text-[11.5px] font-semibold text-emerald-700 flex items-center gap-1.5 m-0">
                          <CheckCircle2 size={13} className="shrink-0" />
                          <span>{t('authW1.passwordsMatch')}</span>
                        </p>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="h-11 mt-1 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                    >
                      <span>{loading ? t('authW1.updatingPasswordBtn') : t('authW1.updatePasswordBtn')}</span>
                      <ArrowRight size={16} />
                    </button>
                  </form>
                )}

                <div className="text-center mt-4">
                  <button
                    type="button"
                    onClick={openSignIn}
                    className="text-xs font-semibold text-slate-500 hover:text-blue-600 bg-transparent border-0 cursor-pointer"
                  >
                    {t('authW1.backToSignIn')}
                  </button>
                </div>
              </div>
            )}

            {/* ── 4. VERIFY EMAIL VIEW ── */}
            {authModalTab === 'verify' && (
              <form onSubmit={handleVerifyEmail} noValidate autoComplete="off" className="flex flex-col gap-4">
                <div>
                  <label
                    htmlFor="fv3d-verify-email"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                  >
                    {t('authW1.verifyEmailLabel')}
                  </label>
                  <input
                    id="fv3d-verify-email"
                    name="fv3d_verify_email"
                    type="email"
                    required
                    autoComplete="off"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') e.preventDefault();
                    }}
                    onBlur={() => setEmail((prev) => sanitizeEmailInput(prev))}
                    className="w-full h-10 px-4 rounded-xl bg-white border-[1.5px] border-slate-400/80 shadow-2xs text-sm text-[#14171C] focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <label
                      htmlFor="fv3d-verify-otp-code"
                      className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                    >
                      {t('authW1.verifyOtpLabel')}
                    </label>
                    <span className="text-[11px] font-mono font-semibold text-blue-600">
                      {t('authW1.checkGmailInbox')}
                    </span>
                  </div>
                  <input
                    id="fv3d-verify-otp-code"
                    name="fv3d_verify_otp_code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    autoComplete="one-time-code"
                    spellCheck={false}
                    readOnly={!resetOtpUnlocked}
                    onFocus={() => setResetOtpUnlocked(true)}
                    onClick={() => setResetOtpUnlocked(true)}
                    onFocusCapture={() => setResetOtpUnlocked(true)}
                    value={otpCode}
                    onChange={(e) => setOtpCode(sanitizeOtpInput(e.target.value))}
                    placeholder="••••••"
                    className="w-full h-11 px-4 rounded-xl bg-white border-[1.5px] border-slate-400/80 shadow-2xs text-blue-700 font-mono text-lg font-bold tracking-[0.4em] text-center placeholder:text-slate-300 placeholder:font-normal focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="h-11 w-full rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer border-0"
                >
                  <span>{loading ? t('authW1.activatingBtn') : t('authW1.activateBtn')}</span>
                  <CheckCircle2 size={16} />
                </button>

                <div className="flex items-center justify-between mt-1">
                  <button
                    type="button"
                    onClick={openSignIn}
                    className="text-xs font-semibold text-slate-500 hover:text-blue-600 bg-transparent border-0 cursor-pointer"
                  >
                    {t('authW1.backToSignIn')}
                  </button>
                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0 || !email.trim()}
                    onClick={async () => {
                      if (resendCooldown > 0 || !email.trim()) return;
                      setErrorMessage(null);
                      setSuccessMessage(null);
                      setLoading(true);
                      const res = await authApi.resendVerification(email.trim());
                      setLoading(false);
                      if (res.success) {
                        setOtpCode('');
                        setResendCooldown(60);
                        setSuccessMessage(res.data?.message || t('authW1.successRegister'));
                      } else {
                        setErrorMessage(getLocalizedErrorMessage(res.error?.code, res.error?.message));
                      }
                    }}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:text-slate-400 disabled:cursor-not-allowed bg-transparent border-0 cursor-pointer"
                  >
                    {resendCooldown > 0
                      ? `${t('authW1.resendOtpBtn')} (${resendCooldown}s)`
                      : t('authW1.resendOtpBtn')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

