# ZHN · Đối soát tiền đang chuyển

Web đối soát Payment List, RT01 và hóa đơn bán ra với tiền về trên RUN112, dùng CTB để nối BR với số hóa đơn, rồi lập bút toán 113. Quy tắc tính theo macro trong file `Tiền đang chuyển 2026.xlsm`. Dữ liệu chỉ được xử lý và lưu trên trình duyệt của người dùng.

## Dùng hằng tháng

1. **Nạp dữ liệu**: chọn kỳ, bấm **Chọn thư mục** và chọn thư mục chứa các file đã xuất. Chỉ chọn một lần, trình duyệt nhớ thư mục.
2. Xuất Payment List, RT01, CTB từ Hub và hóa đơn bán ra từ VNPT hoặc trang thuế vào thư mục đó, rồi quay lại web. Web tự đọc file mới. Nút **Cách lấy file** ở từng nguồn ghi các bước xuất theo kỳ đang mở.
3. Để file RUN112 vào cùng thư mục. Web đọc sheet `RUN112`: tiêu đề ở dòng 7, dữ liệu từ dòng 8. Lọc xong không còn dòng nào thì web không nạp, và báo cột cùng giá trị đã loại các dòng đó.
4. **Dữ liệu gốc**: xem lại các dòng đã nạp của từng nguồn, tìm theo mã, tên, ngày hoặc số tiền. Mã ở cột Contract code của Payment List và Order code của RT01 mở hồ sơ, phiếu trên Hub. Nút **Tải cả bảng** tải bảng đang mở thành một file Excel riêng, ví dụ `CTB_12.26.xlsx`: đủ mọi dòng dù đang tìm kiếm, cùng cột với bảng trên web. Cột trống được ẩn, riêng CTB luôn đủ 30 cột như trên Hub.
5. **Ghép BR**: xử lý các dòng cần kiểm tra. Mở một dòng chưa khớp, khung **Cách xử lý** ghi khoản đó đã có và còn thiếu ở đâu (PML hoặc RT01, VNPT, CTB, GL) rồi hướng dẫn từng bước. VNPT ở đây là hóa đơn bán ra lấy từ trang thuế. Hóa đơn và BR khác phương thức (ví dụ Hub ghi Card, BR ghi Trans) hoặc lệch tối đa 1.000 đ không tự ghép; khi cùng center và cùng số hóa đơn theo VN_DESC2, mở một trong hai dòng để ghép tay. Số lệch vẫn nằm trong CHECK. Tab **113 tháng này** gom các hóa đơn của Card, Trans và Cash được đưa vào 113. **Bút toán 113**: nhập số JV rồi tải file.
6. **Kết quả**: tải file từng center (ZIP) hoặc file cả kỳ.

Trên máy tính, mỗi trang vừa đúng một màn hình: phần đầu trang và bộ lọc đứng yên, chỉ bảng cuộn. Màn hình hẹp hơn 871 px hoặc thấp hơn 460 px thì cả trang cuộn như thường. Hẹp hơn 1081 px thì các trang nằm trong nút menu.

Danh mục center (L07, TK 131, ký hiệu hóa đơn, business) của 40 center đã ghi sẵn trong `dist/center-directory.mjs`, không cần nạp. Khi danh mục đổi, bấm **Cập nhật từ file** ở trang **Nạp dữ liệu** và chọn file Center (các cột `center`, `l07`, `ký hiệu hóa đơn`, `tk 131`, `business`) hoặc workbook, hoặc sửa ở trang **Center**; trình duyệt nhớ phần đã sửa. 
## Nạp từ thư mục

Cách nạp chính là đọc file trong một thư mục, không cần cài gì thêm. Web chỉ đọc, không ghi và không gửi file đi đâu.

- Nên dùng một thư mục riêng, ví dụ `ZHN` nằm trong Downloads. Chrome có thể không cho chọn thẳng thư mục Downloads.
- Web đọc lại khi mở trang, khi đổi kỳ và khi quay lại tab. Chrome có thể hỏi lại quyền; khi đó bấm **Cho phép đọc thư mục**.
- Web nhận loại file theo tiêu đề cột, không theo tên file. File của kỳ khác, file tổng hợp nhiều nguồn và file lạ được bỏ qua. **Xem các file** ghi từng file đang được dùng hay không, và lỗi nếu có.
- Nhiều file cùng một nguồn: file mới nhất được dùng. File cũ chỉ bù phần file mới không có, như vùng khác hoặc nửa đầu tháng. RUN112 luôn lấy nguyên file mới nhất.
- Bỏ một nguồn bằng tay thì web tạm dừng tự đọc, đến khi bấm **Đọc lại thư mục**.
- Không dùng thư mục thì nạp bằng nút, xem phần dưới.
- File xuất không kèm link hợp đồng và phiếu trên Hub, nên các mã ở **Dữ liệu gốc** là chữ thường.
- File từ nút **Xuất hóa đơn** của trang thuế chưa được thử với file thật. Thiếu cột thì web báo tên cột thiếu và các cột đang có.

## Nạp bằng nút chọn file

Dùng được cả khi đã cài tiện ích và đã lấy dữ liệu từ web.

- **Chọn nhiều file**: chọn một lần các file Payment List, RT01, CTB, hóa đơn bán ra và RUN112. Web nhận từng file theo tiêu đề cột rồi xếp vào mục tương ứng, dữ liệu cũ của mục đó được thay. Mục không có file nào thì giữ nguyên.
- Hai file hóa đơn được phân theo cột **Tên công ty**: trụ sở vào tài khoản 1, chi nhánh vào tài khoản 2. Nhiều file của cùng một đơn vị được gộp vào một mục.
- Chọn nhiều file cùng một nguồn thì web dùng hết các file, dòng giống hệt nhau chỉ tính một lần. Payment List hoặc RT01 có dòng cùng mã, ngày và số tiền nhưng khác nội dung thì web giữ cả hai và ghi chú dưới mục đó. Riêng RUN112 chỉ lấy file mới nhất.
- Có file không dùng được thì web mở danh sách ghi từng file vào mục nào, kỳ nào, và file lạ giống nguồn nào nhất, thiếu cột gì.
- **Chọn file** ở từng mục chỉ nhận đúng nguồn của mục đó. Chọn nhầm thì dữ liệu đang có được giữ nguyên và web nói file thuộc mục nào.
- File xuất tay khác với dữ liệu lấy từ web vẫn đọc được: có bảng tổng hợp ở trên, RT01 có ba bảng trong một sheet, báo cáo VNPT 13 cột.

## Nhắc nộp tiền mặt trễ

Mỗi center nộp tiền mặt vào một hoặc nhiều thứ cố định trong tuần. Lịch này không ghi trong mã nguồn vì repository công khai: bấm **Nạp file lịch** ở trang **Nộp tiền mặt** (hoặc **Cập nhật từ file** ở trang **Nạp dữ liệu**) và chọn file có hai cột `Centre code (GCM)` và `Ngày kiểm tiền/Cash count Date` (ví dụ `Thứ 3 và thứ 6, weekly`), hoặc ghi ở cột **Thứ nộp tiền mặt** của trang **Center**. Trình duyệt nhớ lịch; không đưa lịch thật vào `dist/`, `tests/` hay tài liệu.

- Ngày nộp gần nhất = `TODAY() - MOD(WEEKDAY(TODAY()) - thứ; 7)`. Center nộp nhiều ngày một tuần thì lấy ngày gần hơn.
- Hóa đơn Cash chưa có BR và có ngày trước ngày nộp gần nhất chuyển sang **Cần xử lý**, không tự vào 113. Khung **Cách xử lý** ghi ngày nộp gần nhất và số ngày trễ, tính từ ngày nộp gần nhất đến hôm nay. Bấm **Đưa vào 113 tháng này** nếu vẫn cần ghi nhận.
- Mở lại kỳ đã qua thì ngày nộp gần nhất dừng ở ngày cuối kỳ, để số 113 không đổi theo ngày mở.
- Trang **Nộp tiền mặt** gom các khoản này theo center: ngày nộp gần nhất, số ngày trễ, số hóa đơn, tiền chưa có BR, và lời nhắc để copy gửi center. Số cạnh tên trang là số center đang có khoản quá hạn; dấu ! nghĩa là chưa nạp lịch.
- Chỉ nhắc khi đã nạp RUN112 và CTB. Web không đọc sao kê, nên khoản bị nhắc có thể đã nộp mà BR chưa lên GL hoặc CTB.

## Nguồn

| Nguồn | Nơi lấy |
| --- | --- |
| Payment List | `hub24.apollo.vn:7777/report/paymentlist` |
| RT01 | `hub24.apollo.vn:3333/retailreport/book-gift-pt-fee`, bảng số 2 |
| CTB | `hub24.apollo.vn:7777/sunintergration/dailyinterface`, AHN và ATH, thêm 5 ngày đầu tháng sau |
| Hóa đơn bán ra | Hai tài khoản: file `BaoCaoChiTietHoaDon.xlsx` từ VNPT, hoặc file từ nút **Xuất hóa đơn** trên `hoadondientu.gdt.gov.vn` |
| RUN112 | File, sheet `RUN112`, dữ liệu từ dòng 8 |

## Tiện ích (tùy chọn)

Máy được phép cài tiện ích **ZHN · Kết nối Hub** bản 2.7.0 (`dist/ZHN_Hub_Connect.zip`) thì trang **Nạp dữ liệu** hiện thêm chọn vùng, center và các nút lấy thẳng từ web, thay cho phần thư mục. Máy không có tiện ích thì trang không nhắc đến nó. Tiện ích đọc trang bằng phiên đăng nhập sẵn có của trình duyệt, không lưu và không gửi mật khẩu.

Tiện ích không tạo tab nào. Báo cáo Hub được mở trong một khung ẩn của tab Hub đang mở, đọc xong thì gỡ khung; trang trên tab đó giữ nguyên. Chưa có tab Hub hoặc phiên đã hết thì web nhắc mở hoặc đăng nhập rồi tự lấy tiếp.

- **Center**: CenterId của 101 center ghi sẵn trong `dist/centers.mjs` và được đưa thẳng vào địa chỉ. Region 1 là North, 2 là South; Nationwide được đọc lần lượt hai vùng rồi gộp lại. Hub mở center mới thì thêm mã và CenterId vào file này.
- **Payment List**: mở `/report/PaymentList?fromDate=…&toDate=…&region=1&centers=87_98_85_12&ps=50`, đọc tổng số dòng ở chân bảng, rồi mở lại đúng địa chỉ đó với `ps=<tổng>`. Không lật trang. Số dòng đọc được khác tổng Hub báo thì web không nạp.
- **Chỉ hóa đơn Paid**: tên tham số của bộ lọc E-invoice Status trên địa chỉ chưa biết, nên web đọc đủ dòng rồi chỉ giữ dòng có Invoice status là `Paid` và ghi số dòng Adjusted, Cancelled đã bỏ. File Payment List nạp tay cũng theo quy tắc này.
- **Link hợp đồng**: lấy đúng địa chỉ Hub đã gắn trên mã CT hoặc DEP trong bảng Payment List, đọc ngay trong ô của mã. Địa chỉ phải ở máy chủ Hub, là trang contract hoặc deposit và có ID. Hợp đồng thu nhiều lần có thể có địa chỉ khác nhau ở từng lần, web giữ địa chỉ đầu tiên. Web không tự suy ra ID; mã nào không có link thì để chữ thường và lý do ghi dưới nguồn Payment List.
- **Link phiếu**: cách đọc như trên với cột Order code của RT01, nhận mọi trang trên máy chủ Hub trừ chính trang báo cáo.
- **CTB**: lấy đủ 30 cột của Daily Interface, từ REFERENCE đến L10, chỉ giữ dòng có mã BR. Hub không gửi cột nào, hoặc file nạp tay thiếu cột nào, thì ghi chú dưới nguồn CTB nêu tên cột đó. CTB nạp bằng bản web cũ chỉ có 7 cột: nạp lại một lần để có đủ.
- **RT01 cần xử lý**: dòng có Price khác 0, Product code bắt đầu bằng B hoặc PT, chưa có E-invoice và Status là Paid. Mã AE có Price khác 0 (đã Paid hoặc đã có hóa đơn) được nhắc sửa TK thành 632. Hai loại này chỉ để theo dõi, chưa cộng vào Card, Trans, Cash khi chưa có số hóa đơn.
- **RT01**: dùng cùng CenterId và thử các tên tham số cỡ trang thường gặp, không được thì lật từng trang. Trang không lọc theo center thì web tải cả vùng rồi giữ center đã chọn.
- Khi lỗi, mục **Chi tiết kỹ thuật** mô tả cấu tạo trang (số bảng, nút trang, tên tham số), không có dữ liệu khách hàng.

`integration/hub-extension/tai-hd-hang-loat.js` là nguyên văn công cụ "Tải HĐ hàng loạt" 1.12.0 của [Quản trị tử tế](https://quantritute.com/tools/xu-ly-hoa-don/). Công cụ chỉ gọi trang thuế, nghỉ 5 giây giữa các lần tra và không tự đọc captcha.

Tháng chưa kết thúc thì hóa đơn chỉ được tra đến ngày hôm nay, và web nhắc lấy lại khi hết tháng.

Công cụ hỏi trang thuế 50 hóa đơn mỗi lần. Khi câu trả lời đầu chưa đủ, tiện ích hỏi thêm một lần với số dòng bằng tổng trang thuế báo rồi đưa kết quả cho công cụ. Trang thuế từ chối hoặc vẫn trả 50 dòng thì công cụ lấy tiếp từng 50 dòng như cũ, và dòng tiến độ trên web ghi rõ điều đó. Trang thuế thật có cho lấy quá 50 dòng hay không thì chưa kiểm được. Lần hỏi thêm cũng giữ đúng nhịp nghỉ của công cụ. Hóa đơn máy tính tiền không áp dụng cách này.

Công cụ luôn quét cả tháng ít nhất hai lượt. Tiện ích giữ bản sao kết quả của lượt đầu và dừng công cụ ngay khi lượt đó đã đủ: mỗi đoạn ngày có đúng số hóa đơn trang thuế báo, không trùng, và số hóa đơn của từng ký hiệu liên tục. Chưa đủ thì công cụ quét đối chiếu như bình thường. Hóa đơn máy tính tiền (ký hiệu dạng `C26M…`, phải gõ captcha cho từng trang) chỉ được tra khi danh mục center có ký hiệu loại này.

Sau khi sửa mã tiện ích hoặc `centers.mjs`, `domain.mjs`, `hub-protocol.mjs`, `sources.mjs` trong `dist/`, đóng gói lại:

```sh
python3 integration/package-hub-extension.py
```

## Font

Web dùng Aptos Narrow có sẵn trên máy; font này của Microsoft nên không kèm theo web. Máy chưa có thì tải ở [Microsoft](https://www.microsoft.com/en-us/download/details.aspx?id=106087), cài các file Aptos-Narrow rồi mở lại Chrome.

## Mã nguồn

| File trong `dist/` | Việc |
| --- | --- |
| `app.mjs`, `worker.mjs` | Giao diện; tính toán và lưu dữ liệu theo kỳ |
| `sources.mjs`, `workbook.mjs` | Đọc và kiểm tra từng nguồn |
| `folder.mjs` | Nhận loại file, kỳ và chọn file mới nhất trong thư mục |
| `raw-data.mjs` | Bảng của trang Dữ liệu gốc |
| `retail.mjs`, `guide.mjs` | Phiếu RT01 cần xử lý; nơi có, nơi thiếu dữ liệu và các bước xử lý |
| `cash-days.mjs` | Lịch nộp tiền mặt: đọc file lịch, tính ngày nộp gần nhất |
| `reconcile.mjs`, `reports.mjs` | Ghép BR, 113; CHECK, TOTAL_PUB, bút toán |
| `export-files.mjs`, `xlsx-export.mjs` | Lập file Excel |
| `centers.mjs`, `center-directory.mjs` | Center của từng vùng; L07, TK 131, ký hiệu và business của từng center |
| `domain.mjs`, `hub-protocol.mjs` | Quy tắc nền; địa chỉ và bộ lọc của các trang nguồn |

Web là file tĩnh, không cần build. Chạy tại máy:

```sh
python3 -m http.server 8000 --directory dist
```

Chạy kiểm tra (phần trình duyệt cần Playwright, thiếu thì tự bỏ qua):

```sh
node --test 'tests/*.test.mjs'
```

Vercel phục vụ `dist/` theo `vercel.json`; nhánh `main` chạy tại `https://zhn-doi-soat-hub-gl.vercel.app`.
