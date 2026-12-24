import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ScanLine,
  Scissors,
  Table2,
  Box,
  Shield,
  Store as StoreIcon,
  Clock,
  LogIn,
  AlertTriangle,
  Sparkles,
  ShoppingBag,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useI18n } from '@/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';
import { UserProfileDropdown } from './UserProfileDropdown';
import { AuthModal } from '../auth/AuthModal';
import { MerchantOnboardingModal } from '../store/MerchantOnboardingModal';
import { StoreStatusModal } from '../store/StoreStatusModal';
import { NCKH_3D_ONLY_MODE } from '@/config/featureFlags';

interface NavbarProps {
  onDemoMode?: () => void;
  isDemoMode?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({ onDemoMode, isDemoMode = false }) => {
  const { pathname } = useLocation();
  const { t } = useI18n();
  const {
    currentStore,
    isAuthenticated,
    userRole,
    stores,
    openSignIn,
  } = useAuth();

  const isUser = userRole === 'user' || userRole === 'customer';
  const isStore = userRole === 'store' || userRole === 'retailer';
  const isAdmin = userRole === 'admin';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const pendingStoresCount = stores.filter((s) => s.status === 'PENDING').length;

  return (
    <>
      <header className="h-14 sm:h-16 px-3 sm:px-8 border-b border-white/10 bg-[#14171C] text-white shadow-sm sticky top-0 z-50 flex items-center justify-between gap-2 no-print select-none" id="app-navbar">
        {/* Left: Brand Logo (Admin stays inside /admin; others go to storefront) */}
        <div className="flex items-center gap-2 min-w-0 shrink">
          <Link to={NCKH_3D_ONLY_MODE ? '/dashboard' : (isAdmin ? '/admin' : '/')} className="flex items-center gap-2 min-w-0" id="brand-link">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <Scissors size={16} strokeWidth={2.2} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-black text-sm sm:text-base tracking-tight text-white leading-none uppercase whitespace-nowrap">
                FITVISION <span className="text-blue-400">3D</span>
              </span>
              <span className="hidden sm:block text-[9px] font-mono font-bold uppercase tracking-wider text-slate-400 mt-0.5 whitespace-nowrap">
                {isAdmin ? t('navW2.brandSubAdmin') : t('navW2.brandSubDefault')}
              </span>
            </div>
          </Link>
        </div>

        {/* Center: Dynamic Role-Based Navigation Links */}
        <nav className="hidden md:flex items-center gap-2" aria-label={t('navW2.mainNavAria')}>
          {/* Customer / Guest / Store Tabs (Hidden for pure System Admin) */}
          {(!isAdmin || NCKH_3D_ONLY_MODE) && (
            <>
              {!NCKH_3D_ONLY_MODE && (
                <Link
                  to="/"
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                    pathname === '/'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white/10 text-slate-100 border border-white/15 hover:bg-white/15 hover:text-white'
                  }`}
                  id="nav-store"
                >
                  <ShoppingBag size={15} strokeWidth={2} />
                  <span>{t('ecommerce.nav.store', 'Sàn Thời Trang')}</span>
                </Link>
              )}

              <Link
                to="/dashboard"
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                  pathname === '/dashboard' || (NCKH_3D_ONLY_MODE && pathname === '/')
                    ? 'bg-[#F5EBD8] text-[#14171C] border border-[#E5D3B3] shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10 border border-transparent'
                }`}
                id="nav-dashboard"
              >
                <ScanLine size={15} strokeWidth={2} />
                <span>{t('app.nav.dashboard', 'Phòng Đo 3D')}</span>
              </Link>

              <Link
                to={NCKH_3D_ONLY_MODE ? '/dashboard?openStudio=1' : '/?openStudio=1'}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold text-blue-200 bg-blue-500/15 hover:bg-blue-500/25 hover:text-white border border-blue-400/30 transition-all"
                id="nav-virtual-studio"
              >
                <Sparkles size={15} strokeWidth={2} className="text-blue-300" />
                <span>{t('ecommerce.sidebar.virtualTryOn', 'Phòng Thử Đồ 3D')}</span>
              </Link>

              {!NCKH_3D_ONLY_MODE && isAuthenticated && (
                <Link
                  to="/size-charts"
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                    pathname === '/size-charts'
                      ? 'bg-[#F5EBD8] text-[#14171C] border border-[#E5D3B3] shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-white/10 border border-transparent'
                  }`}
                  id="nav-size-charts"
                >
                  <Table2 size={15} strokeWidth={2} />
                  <span>{t('app.nav.sizeCharts', 'Bảng Kích Cỡ')}</span>
                </Link>
              )}
            </>
          )}

          {/* Chỉ hiển thị cho đối tác Chủ Shop đã được duyệt */}
          {!NCKH_3D_ONLY_MODE && isAuthenticated && isStore && (
            <Link
              to="/shop"
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                pathname === '/shop'
                  ? 'bg-emerald-400 text-[#14171C] shadow-xs'
                  : 'text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30'
              }`}
              id="nav-shop"
            >
              <StoreIcon size={15} strokeWidth={2} />
              <span>{t('app.nav.shop', 'Kênh Người Bán')}</span>
            </Link>
          )}

          {/* Chỉ hiển thị cho Admin */}
          {!NCKH_3D_ONLY_MODE && isAuthenticated && isAdmin && (
            <Link
              to="/admin"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                pathname === '/admin'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'bg-purple-500/20 text-purple-200 border border-purple-400/30 hover:bg-purple-500/30'
              }`}
              id="nav-admin"
            >
              <Shield size={14} strokeWidth={2} />
              <span>{t('app.nav.adminShort', 'Quản Trị Sàn')}</span>
              {pendingStoresCount > 0 && (
                <span className="bg-amber-500 text-white text-[10px] font-mono px-1.5 py-0.2 rounded-full">
                  {pendingStoresCount}
                </span>
              )}
            </Link>
          )}
        </nav>

        {/* Right: Language Switcher, Auth & Mobile Hamburger */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <LanguageSwitcher compact variant="dark" />

          {isAuthenticated ? (
            <UserProfileDropdown variant="dark" />
          ) : (
            <button
              type="button"
              onClick={openSignIn}
              className="flex items-center gap-1.5 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-black text-xs shadow-sm transition-all cursor-pointer whitespace-nowrap"
              id="nav-signin-btn"
            >
              <LogIn size={14} strokeWidth={2.4} />
              <span>{t('app.nav.signIn', 'Đăng Nhập')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center cursor-pointer shrink-0"
            aria-label={t('navW2.toggleMobileNavAria')}
            aria-expanded={mobileMenuOpen}
            id="nav-mobile-toggle"
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <nav
          className="md:hidden bg-[#14171C] border-b border-white/15 px-4 py-3 flex flex-col gap-2 text-white shadow-lg sticky top-14 z-40 no-print"
          aria-label={t('navW2.mobileNavAria')}
        >
          {(!isAdmin || NCKH_3D_ONLY_MODE) && (
            <>
              {!NCKH_3D_ONLY_MODE && (
                <Link
                  to="/"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold ${
                    pathname === '/' ? 'bg-blue-600 text-white' : 'bg-white/5 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <ShoppingBag size={15} />
                  <span>{t('ecommerce.nav.store', 'Sàn Thời Trang')}</span>
                </Link>
              )}
              <Link
                to="/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold ${
                  pathname === '/dashboard' || (NCKH_3D_ONLY_MODE && pathname === '/')
                    ? 'bg-[#F5EBD8] text-[#14171C]'
                    : 'bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                <ScanLine size={15} />
                <span>{t('app.nav.dashboard', 'Phòng Đo 3D')}</span>
              </Link>
              <Link
                to={NCKH_3D_ONLY_MODE ? '/dashboard?openStudio=1' : '/?openStudio=1'}
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-blue-500/15 text-blue-200 border border-blue-400/25"
              >
                <Sparkles size={15} />
                <span>{t('ecommerce.sidebar.virtualTryOn', 'Phòng Thử Đồ 3D')}</span>
              </Link>
              {!NCKH_3D_ONLY_MODE && isAuthenticated && (
                <Link
                  to="/size-charts"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold ${
                    pathname === '/size-charts' ? 'bg-[#F5EBD8] text-[#14171C]' : 'bg-white/5 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Table2 size={15} />
                  <span>{t('app.nav.sizeCharts', 'Bảng Kích Cỡ')}</span>
                </Link>
              )}
            </>
          )}
          {!NCKH_3D_ONLY_MODE && isAuthenticated && isStore && (
            <Link
              to="/shop"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-emerald-500/15 text-emerald-200 border border-emerald-400/25"
            >
              <StoreIcon size={15} />
              <span>{t('app.nav.shop', 'Kênh Người Bán')}</span>
            </Link>
          )}
          {!NCKH_3D_ONLY_MODE && isAuthenticated && isAdmin && (
            <Link
              to="/admin"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-purple-600 text-white"
            >
              <Shield size={15} />
              <span>{t('app.nav.adminShort', 'Quản Trị Sàn')}</span>
            </Link>
          )}
        </nav>
      )}

      {/* Global Modals Mounted from Auth Context */}
      <AuthModal />
      <MerchantOnboardingModal />
      <StoreStatusModal />
    </>
  );
};

export default Navbar;
