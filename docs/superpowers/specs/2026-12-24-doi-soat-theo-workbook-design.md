# Đối soát tiền thu theo workbook "Tiền đang chuyển 2026"

Người dùng duyệt ngày 24/12/2026 với ý "thay hẳn": bỏ các trang Tổng quan, Final và Check cũ, RUN112 nạp bằng file, CTB lấy từ Daily Interface.

## Mục đích

Web làm thay workbook: chọn vùng, center và tháng, lấy dữ liệu tại Hub và cổng hóa đơn, rồi cho ra PML REPORT, Card/Trans/Cash, 113, CHECK và TOTAL_PUB với cùng quy tắc của macro.

## Nguồn

| Nguồn | Nơi lấy | Dùng cho |
|---|---|---|
| Payment List | `hub24.apollo.vn:7777/report/PaymentList` | PML |
| RT01, bảng số 2 | `hub24.apollo.vn:3333/retailreport/book-gift-pt-fee` | RETAIL |
| CTB | `hub24.apollo.vn:7777/SunIntergration/dailyinterface` | CTB |
| Hóa đơn bán ra, hai tài khoản | Công cụ Tải HĐ hàng loạt chạy trên `hoadondientu.gdt.gov.vn` | HD |
| RUN112 | file người dùng chọn | RUN112 |
| Danh mục center | file workbook, một lần | Ký hiệu HĐ, TK 131, L07, Business |

Mỗi nguồn lấy tại web cũng nhận file xuất tương ứng, vì trang nguồn có thể đổi cấu trúc.

## Quyết định

- Vùng Nationwide, North, South; South là Nationwide trừ North. ID vùng và ID center đọc từ dropdown của Hub lúc chạy.
- Lấy thiếu dòng, sai kỳ hoặc số tiền không hợp lệ thì dừng và nêu dòng lỗi. Dữ liệu đã nạp trước đó giữ nguyên.
- Người dùng tự đăng nhập cổng thuế và tự gõ captcha. Tiện ích chạy công cụ Tải HĐ hàng loạt trong tab đã đăng nhập rồi đọc danh sách của công cụ, không lưu và không gửi mật khẩu hay mã phiên. Trình duyệt ghi nhớ mật khẩu.
- Danh mục center nằm trong trình duyệt của người dùng, không nằm trong mã nguồn. L07, tiền tố chứng từ, ký hiệu và Business được bổ sung từ RT01, HD và CTB như macro; phần còn thiếu nhập trên web.
- Chọn BR tay, tự chọn BR, phân loại BR và đánh dấu 113 được lưu theo kỳ.
- Xuất hai file cho mỗi center trong một ZIP.

## Cách khác đã xét

- Giữ trang Final song song: phải duy trì hai cách tính và vẫn cần CR01. Người dùng chọn bỏ.
- Chạy macro trên máy chủ: phải gửi dữ liệu khách hàng ra ngoài trình duyệt. Không chọn.

## Khác macro có chủ ý

- "Tổng hợp" tra BR trên CTB bằng L07, ngày và số hóa đơn đầy đủ. Công thức cũ ghép chuỗi "0" với số hóa đơn nên chỉ đúng khi số có ba chữ số.
- Nguồn báo tối đa năm dòng lỗi mỗi lần thay vì chỉ dòng đầu.
- Ngày dạng chữ của RT01 nhận cả tháng/ngày và ngày/tháng; web chọn thứ tự đưa mọi dòng về đúng kỳ.

## Kiểm chứng

So với dữ liệu tháng 10/2026 trong workbook: tổng Card, Trans, Cash, 113 tháng này, 113 tháng trước, số dòng từng trạng thái và tổng từng center. Trang Hub và cổng thuế chỉ kiểm được trên trình duyệt đã đăng nhập của người dùng.
