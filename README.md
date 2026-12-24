# ZHN · Đối soát tiền đang chuyển

Web đối soát Payment List, RT01 và hóa đơn bán ra với tiền về trên RUN112, dùng CTB để nối BR với số hóa đơn, rồi lập bút toán 113. Quy tắc tính theo macro trong file `Tiền đang chuyển 2026.xlsm`. Dữ liệu chỉ được xử lý và lưu trên trình duyệt của người dùng.

## Dùng hằng tháng

1. **Nạp dữ liệu**: chọn kỳ, vùng và center, bấm **Lấy Payment List, RT01, CTB**.
2. Lấy hóa đơn bán ra cho từng tài khoản. Đăng nhập và gõ captcha trên cổng thuế; web tự lấy tiếp sau khi đăng nhập xong.
3. Chọn file RUN112.
4. **Ghép BR**: xử lý các dòng cần kiểm tra. **Bút toán 113**: nhập số JV rồi tải file.
5. **Kết quả**: tải file từng center (ZIP) hoặc file cả kỳ.

Lần đầu cần chọn file `.xlsm` đang dùng ở trang **Nạp dữ liệu** để lấy danh mục center (L07, TK 131, ký hiệu hóa đơn). Center còn thiếu thì bổ sung ở trang **Center**. Mọi nguồn lấy từ web cũng nhận file xuất tay.

## Nguồn

| Nguồn | Nơi lấy |
| --- | --- |
| Payment List | `hub24.apollo.vn:7777/report/paymentlist` |
| RT01 | `hub24.apollo.vn:3333/retailreport/book-gift-pt-fee`, bảng số 2 |
| CTB | `hub24.apollo.vn:7777/sunintergration/dailyinterface`, AHN và ATH, thêm 5 ngày đầu tháng sau |
| Hóa đơn bán ra | `hoadondientu.gdt.gov.vn`, hai tài khoản |
| RUN112 | File |

## Tiện ích

Việc lấy dữ liệu từ web cần tiện ích **ZHN · Kết nối Hub** bản 2.0.0. Tải và cài theo hướng dẫn ở trang **Nạp dữ liệu**; ai đang dùng bản 1.x phải gỡ và cài lại. Tiện ích đọc trang bằng phiên đăng nhập sẵn có của trình duyệt, không lưu và không gửi mật khẩu.

Sau khi sửa mã tiện ích hoặc `centers.mjs`, `domain.mjs`, `hub-protocol.mjs`, `sources.mjs` trong `dist/`, đóng gói lại:

```sh
python3 integration/package-hub-extension.py
```

## Mã nguồn

| File trong `dist/` | Việc |
| --- | --- |
| `app.mjs`, `worker.mjs` | Giao diện; tính toán và lưu dữ liệu theo kỳ |
| `sources.mjs`, `workbook.mjs` | Đọc và kiểm tra từng nguồn |
| `reconcile.mjs`, `reports.mjs` | Ghép BR, 113; CHECK, TOTAL_PUB, bút toán |
| `export-files.mjs`, `xlsx-export.mjs` | Lập file Excel |
| `centers.mjs`, `domain.mjs`, `hub-protocol.mjs` | Danh sách center, quy tắc nền, địa chỉ và bộ lọc của các trang nguồn |

Web là file tĩnh, không cần build. Chạy tại máy:

```sh
python3 -m http.server 8000 --directory dist
```

Chạy kiểm tra (phần trình duyệt cần Playwright, thiếu thì tự bỏ qua):

```sh
node --test 'tests/*.test.mjs'
```

Vercel phục vụ `dist/` theo `vercel.json`; nhánh `main` chạy tại `https://zhn-doi-soat-hub-gl.vercel.app`.
