# LiteVoice v2 — Phòng tạm (6 số) + Phòng cố định lưu vĩnh viễn (4 chữ cái)

## Điểm mới ở v2
- **Phòng cố định (giống Discord)**:
  - Nhập tên phòng và bấm **Tạo & lưu phòng**.
  - Server sinh mã **4 chữ cái in hoa (A–Z)** (VD: `ABCD`) và lưu vĩnh viễn vào `server/data/saved-rooms.json`.
  - Phòng tự động ghim vào mục **Phòng đã lưu của bạn** ở Trang chủ và cột trái trong phòng (bấm 1 chạm để vào lại).
- **Phòng tạm**:
  - Bấm **Tạo phòng tạm** để nhận mã **6 chữ số** (VD: `482910`). Tự xóa khỏi RAM khi phòng trống.
- **Vào phòng bằng mã chung**:
  - Một ô nhập duy nhất tự nhận diện: **4 chữ cái** = phòng cố định, **6 chữ số** = phòng tạm.

## Cách lấy file `litevoice.exe` (chạy thẳng không cần cài đặt)
Đã kèm sẵn cấu hình **GitHub Actions** tại `.github/workflows/build-windows.yml` để bạn **không cần cài Rust hay Node.js trên máy cá nhân**:
1. Tạo 1 repository mới trên [GitHub](https://github.com) (Public hoặc Private đều được).
2. Upload toàn bộ thư mục `litevoice-v2` (nhớ giữ cả thư mục `.github/`).
3. Vào tab **Actions** trên GitHub → chọn **Build LiteVoice Windows EXE** → bấm **Run workflow**.
4. Đợi ~3–5 phút build xong → bấm tải file **`LiteVoice-Windows-EXE`** → giải nén sẽ có file **`litevoice.exe`**. Gửi thẳng file này cho bạn bè là mở lên dùng được ngay!

> Lưu ý: Windows 10/11 đã có sẵn WebView2 nên mở `litevoice.exe` là chạy luôn, siêu nhẹ và ăn ít RAM.

## Cách cho bạn bè ở khác mạng Wi-Fi dùng chung
Vì `litevoice.exe` là phần mềm gọi thoại P2P nên vẫn cần 1 **signaling server nhỏ** online để ghép mã phòng 4 chữ / 6 số:
1. Deploy thư mục `server/` lên **Render**, **Railway**, hoặc **Fly.io** (lệnh start: `npm start`).
2. Mở `litevoice.exe` → bấm **Cài đặt (⚙)** → dán địa chỉ `wss://ten-server-cua-ban.com` vào ô **Địa chỉ Signaling Server** → **Lưu cài đặt**.
   *(Nếu muốn đóng gói sẵn URL server vào app để bạn bè mở lên dùng luôn không cần chỉnh, thay dòng `return "ws://localhost:8080";` trong `client/public/app.js` thành URL `wss://...` của bạn trước khi build `.exe`.)*

## Chạy thử nhanh ở máy local
```bash
cd server
npm install
npm start
```
Mở `http://localhost:8080` trên trình duyệt.
