# Đối soát theo workbook: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Thay web hiện tại bằng quy trình của workbook "Tiền đang chuyển 2026", lấy nguồn trực tiếp tại Hub và cổng hóa đơn.

**Architecture:** Module thuần tính toán trong `dist/` chạy trong Web Worker. Tiện ích Chrome đọc trang nguồn và trả bảng thô; Worker kiểm tra, tính và lưu IndexedDB; `app.mjs` hiển thị.

**Tech Stack:** ES modules, không bước build, `node --test`, Chrome MV3.

**Spec:** `docs/superpowers/specs/2026-12-24-doi-soat-theo-workbook-design.md`

## Global Constraints

- Không thêm thư viện. Không đưa dữ liệu khách hàng hoặc danh mục center vào repo.
- Không lưu mật khẩu, mã phiên; không tự điền captcha.
- Số tiền so theo `Math.round(x * 100)`; ngày là số serial Excel.
- Chữ trên giao diện bằng tiếng Việt.

## Review Focus

- Hub trả thiếu dòng hoặc đổi số dòng giữa các trang: dừng, giữ dữ liệu cũ.
- Hai lần lấy hóa đơn cùng một mã số thuế: báo rõ, không cộng đôi.
- Ngày lập hóa đơn trên cổng thuế là giờ UTC: đổi sang giờ Việt Nam trước khi xét kỳ.
- Hai hóa đơn cùng số tiền và một BR: không tự ghép.
- Center chưa có TK 131 hoặc Business: báo thiếu, không ghi bút toán rỗng.

## Tasks

- [x] **1. Quy tắc nền** · `dist/domain.mjs`, `dist/centers.mjs`, `tests/domain.test.mjs`. Chuẩn hóa chữ, ngày, số tiền, kỳ; danh sách vùng 101/50/51 center.
- [x] **2. Đọc nguồn** · `dist/sources.mjs`, `dist/workbook.mjs`, `tests/sources.test.mjs`. `readSource(kind, sheets, period)` cho pml, retail, hd, gl, ctb; `mergeInvoices`; `readDirectory`.
- [x] **3. Đối soát** · `dist/reconcile.mjs`, `tests/reconcile.test.mjs`. `reconcile({period, directory, sources, decisions})`, `receiptChoices`, `autoPick`. So với tháng 10 bằng script ngoài repo.
- [x] **4. Báo cáo và xuất file** · `dist/reports.mjs`, `dist/xlsx-export.mjs`, `tests/reconcile.test.mjs`. TOTAL_PUB, CHECK, bút toán 113, Tổng hợp, ZIP từng center.
- [x] **5. Tiện ích Hub** · `dist/hub-protocol.mjs`, `integration/hub-extension/*`, `tests/extension.test.mjs`. Payment List, RT01 bảng 2, CTB.
- [x] **6. Hóa đơn bán ra** · `dist/hub-protocol.mjs`, `integration/hub-extension/*`. Hai tài khoản, đổi cột sang HD.
- [x] **7. Giao diện** · `tests/site.test.mjs`, `dist/index.html`, `dist/app.mjs`, `dist/styles.css`, `dist/worker.mjs`. Xóa `accounting.mjs`, `demo.mjs`, `hub-tables.mjs`.
- [x] **8. Chạy thử, README, đóng gói tiện ích, đẩy nhánh.**
