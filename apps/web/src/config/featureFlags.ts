/**
 * NCKH 3D-Only Mode (dành cho bản ver2 nghiên cứu khoa học):
 * - true: Tạm ẩn Sàn thương mại điện tử (bán hàng, giỏ hàng, thanh toán, kênh shop),
 *         chỉ giữ Phòng Đo Nhân Trắc Học 3D + Phòng Thử Đồ 3D/2D + Đăng nhập.
 * - false: Mở lại toàn bộ Sàn thời trang + Giỏ hàng + Kênh người bán.
 *
 * Để mở lại web bán hàng bất cứ lúc nào:
 *   1) Đổi 'true' bên dưới thành 'false', HOẶC
 *   2) Thêm biến môi trường VITE_NCKH_3D_ONLY=false trên Vercel rồi Redeploy.
 */
export const NCKH_3D_ONLY_MODE =
  String(import.meta.env.VITE_NCKH_3D_ONLY ?? 'true').toLowerCase() !== 'false';
