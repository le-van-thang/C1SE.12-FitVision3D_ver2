import React from "react";
import { Routes, Route, Navigate, BrowserRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { OrderProvider } from "./context/OrderContext";
import { I18nProvider } from "./i18n";
import { Landing } from "./landing/Landing";
import { FashionStoreHome } from "./features/ecommerce/FashionStoreHome";
import { Dashboard } from "./pages/Dashboard";
import { SizeChartManager } from "./pages/SizeChartManager";
import { AdminPortal } from "./pages/AdminPortal";
import { ShopPortal } from "./pages/ShopPortal";
import { ShopStorefrontPage } from "./pages/ShopStorefrontPage";
import { UserSettingsPage } from "./pages/UserSettingsPage";
import { GlobalToastHost } from "./components/common/GlobalToastHost";
import { MaintenanceGate } from "./components/common/MaintenanceGate";
import { MerchantOnboardingModal } from "./components/store/MerchantOnboardingModal";
import { NCKH_3D_ONLY_MODE } from "./config/featureFlags";
import "./index.css";

/** Customer-only Account Settings: Admin -> /admin, Seller -> /shop, Guest -> / */
const RequireCustomer: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { isAuthenticated, userRole } = useAuth();
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (userRole === 'admin') return <Navigate to="/admin" replace />;
  if (userRole === 'store') return <Navigate to="/shop" replace />;
  return children;
};

/** Storefront & Size chart studio only accessible to Approved Store Partners or Admin */
const RequireStore: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { isAuthenticated, userRole } = useAuth();
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (userRole !== 'store' && userRole !== 'admin') {
    return <Navigate to="/" replace />;
  }
  return children;
};

/** Admin Portal handles its own dedicated Admin Login Gate without bouncing to shopping home */
const AdminRoute: React.FC = () => <AdminPortal />;

/** Strict Admin & Seller isolation: Admin -> /admin, Seller (SHOP_OWNER) -> /shop */
const HomeRoute: React.FC = () => {
  const { isAuthenticated, userRole } = useAuth();
  if (NCKH_3D_ONLY_MODE) {
    return <Dashboard />;
  }
  if (isAuthenticated && userRole === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  if (isAuthenticated && userRole === 'store') {
    return <Navigate to="/shop" replace />;
  }
  return <FashionStoreHome />;
};

/** Customer / Guest Dashboard: strictly redirect Admin -> /admin and Seller -> /shop */
const DashboardRoute: React.FC = () => {
  const { isAuthenticated, userRole } = useAuth();
  if (NCKH_3D_ONLY_MODE) {
    return <Dashboard />;
  }
  if (isAuthenticated && userRole === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  if (isAuthenticated && userRole === 'store') {
    return <Navigate to="/shop" replace />;
  }
  return <Dashboard />;
};

/** Fallback route aligned with authenticated role */
const RoleFallbackRoute: React.FC = () => {
  const { isAuthenticated, userRole } = useAuth();
  if (NCKH_3D_ONLY_MODE) {
    return <Navigate to="/dashboard" replace />;
  }
  if (isAuthenticated && userRole === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  if (isAuthenticated && userRole === 'store') {
    return <Navigate to="/shop" replace />;
  }
  return <Navigate to="/" replace />;
};

export const App: React.FC = () => (
  <BrowserRouter>
    <I18nProvider>
      <AuthProvider>
        <OrderProvider>
          <GlobalToastHost />
          <MaintenanceGate />
          <MerchantOnboardingModal />
          <Routes>
            <Route path="/" element={<HomeRoute />} />
            <Route path="/stores/:slug" element={NCKH_3D_ONLY_MODE ? <Navigate to="/dashboard" replace /> : <ShopStorefrontPage />} />
            <Route path="/legacy-landing" element={NCKH_3D_ONLY_MODE ? <Navigate to="/dashboard" replace /> : <Landing />} />
            <Route path="/dashboard" element={<DashboardRoute />} />
            <Route path="/settings" element={<RequireCustomer><UserSettingsPage /></RequireCustomer>} />
            <Route path="/shop" element={NCKH_3D_ONLY_MODE ? <Navigate to="/dashboard" replace /> : <RequireStore><ShopPortal /></RequireStore>} />
            <Route path="/size-charts" element={NCKH_3D_ONLY_MODE ? <Navigate to="/dashboard" replace /> : <RequireStore><SizeChartManager /></RequireStore>} />
            <Route path="/admin" element={NCKH_3D_ONLY_MODE ? <Navigate to="/dashboard" replace /> : <AdminRoute />} />
            <Route path="*" element={<RoleFallbackRoute />} />
          </Routes>
        </OrderProvider>
      </AuthProvider>
    </I18nProvider>
  </BrowserRouter>
);

export default App;
