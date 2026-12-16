# Web Quan Ao

## Cấu trúc

- `src/app.js`: khởi tạo server Express.
- `src/routes/`: khai báo endpoint HTTP.
- `src/controllers/`: xử lý request và render view.
- `src/models/`: truy vấn và logic dữ liệu.
- `src/middleware/`: xác thực, session, upload và dữ liệu chung.
- `src/validators/`: kiểm tra dữ liệu đầu vào.
- `src/config/`: cấu hình database, địa chỉ và thanh toán.
- `src/views/`: template EJS.
- `src/public/`: CSS, JavaScript và tài nguyên trình duyệt.
- `data/`: dữ liệu địa chỉ tĩnh.
- `database/migrations/`: các migration SQL.
- `scripts/`: công cụ vận hành và kiểm thử thủ công.
- `legacy/static-pages/`: trang HTML tĩnh cũ, không phải luồng Express hiện tại.

## Chạy dự án

1. Sao chép `.env.example` thành `.env` và điền thông tin database.
2. Chạy migration trong `database/migrations/`.
3. Cài dependency: `npm install`
4. Chạy: `npm run dev`
