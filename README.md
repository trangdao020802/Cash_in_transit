# ZHN Đối soát Hub – GL

Ứng dụng đối soát PML, CR01 và sổ GL RUN112 theo kỳ kế toán. Dữ liệu Hub và tệp đối soát được xử lý và lưu trên trình duyệt.

## Chạy tại máy

```sh
python3 -m http.server 8000 --directory dist
```

Mở `http://localhost:8000` để xem và kiểm tra bằng dữ liệu mẫu.

## Vercel và bộ kết nối Hub

Vercel phục vụ các tệp trong `dist/` theo `vercel.json`. Bản production chạy tại `https://zhn-doi-soat-hub-gl.vercel.app`.

Tải bộ kết nối trong **Nguồn dữ liệu** và nạp tiện ích đã giải nén vào Chrome hoặc Edge. Đăng nhập Apollo Hub trong cùng trình duyệt rồi chọn **Nạp từ Hub**. Dữ liệu lưu trên trình duyệt theo từng tên miền, vì vậy cần nạp nguồn ở lần đầu mở Vercel.

Sau khi sửa mã tiện ích, tạo lại gói tải xuống bằng `python3 integration/package-hub-extension.py`.
