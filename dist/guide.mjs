import {daysText} from './cash-days.mjs';
import {dateText, invoiceText} from './domain.mjs';

const vnd = value => value.toLocaleString('vi-VN') + ' đ';
const list = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' và ' + names.at(-1) : names.join('');
const some = (items, text, limit = 3) => items.slice(0, limit).map(text).join('; ') + (items.length > limit ? '…' : '');
const say = (text, extra = {}) => ({text, ...extra});
const unique = items => [...new Set(items)];

// Where an invoice is and is not. `has` is null when the source has not been loaded.
function invoicePlaces({amount, trace: {from, hd, refs, gl, other, skipped}}) {
  const place = (name, has, text) => ({name, has, text}), live = gl.filter(item => item.current), later = gl.filter(item => !item.current);
  return [
    place(from, true, vnd(amount)),
    place('VNPT', hd === undefined ? null : hd !== null, hd === undefined ? 'Chưa nạp hóa đơn bán ra' : hd === null ? 'Chưa thấy hóa đơn này' : vnd(hd)),
    place('CTB', refs ? refs.length > 0 : null, !refs ? 'Chưa nạp CTB' : refs.length ? refs.join(', ') : 'Chưa có hóa đơn này ở VN_DESC2'),
    live.length ? place('GL', true, some(live, item => item.ref + ' · dòng ' + item.no + ' · ' + item.sheet + ' · ' + vnd(item.amount)))
      : later.length ? place('GL', true, some(later, item => item.ref + ' về ' + dateText(item.date)))
        : place('GL', false, skipped.length ? some(skipped, item => 'Dòng ' + item.no + ' bị lọc: ' + item.why) : other.length ? some(other, item => 'Dòng ' + item.no + ' ghi L07 ' + item.l07)
          : refs?.length ? 'Chưa có ' + refs.join(', ') : 'Chưa có BR nối được với hóa đơn này')
  ];
}

const names = (places, has) => places.filter(place => place.has === has).map(place => place.name);

// The short form for the status column.
export function whereText(row) {
  if (!row.trace?.from) return '';
  const places = invoicePlaces(row), missing = names(places, false);
  return 'Đã có ' + names(places, true).join(', ') + (missing.length ? ' · chưa có ' + missing.join(', ') : ' · số liệu chưa khớp');
}

const pushLedger = refs => say('CTB đã có ' + refs.join(', ') + ' mà GL chưa có. Nhờ người làm doanh thu đẩy dữ liệu từ Hub vào GL.', {copy: refs.join(', ')});
const reload = name => say('Xuất lại ' + name + ' rồi nạp lại trên web.');
const askBank = say('Kiểm tra tiền đã về bank chưa: hỏi center hoặc tự xem sao kê.');

function ledgerSteps(row) {
  const {trace: {from, refs, gl, other, skipped}, amount} = row, live = gl.filter(item => item.current);
  if (!live.length) {
    if (gl.length) return [say('BR về sau kỳ này nên khoản này nằm ở 113. Kiểm tra lại khi đối soát kỳ sau.')];
    if (skipped.length) {
      return [say(some(skipped, item => 'RUN112 dòng ' + item.no + ' có ' + item.ref + ' nhưng web không tính vì ' + item.why) + '.'),
        say('Hỏi người làm GL khoản này có phải học phí không. Nếu ghi nhầm mã thì sửa trên GL.'), reload('RUN112')];
    }
    if (other.length) {
      return [say(some(other, item => 'RUN112 dòng ' + item.no + ' ghi ' + item.ref + ' cho L07 ' + item.l07) + ', còn CTB ghi cho L07 ' + row.l07 + '.'),
        say('Hỏi center để biết tiền của bên nào, rồi nhờ sửa L07 ở bên ghi sai.')];
    }
    return [pushLedger(refs), reload('RUN112')];
  }
  const own = live.filter(item => item.amount !== amount), away = live.filter(item => item.sheet !== row.sheet), taken = live.filter(item => item.owner && item.owner !== row.invoice);
  const steps = [];
  if (own.length) {
    steps.push(say(some(own, item => 'GL ghi ' + item.ref + ' là ' + vnd(item.amount)) + ', ' + from + ' ghi ' + vnd(amount) + '.'), say('So với hóa đơn trên VNPT và sao kê để biết bên nào ghi sai, nhờ bên đó sửa rồi nạp lại.'));
  }
  if (away.length) steps.push(say(some(away, item => 'GL ghi ' + item.ref + ' ở ' + item.sheet) + ', ' + from + ' ghi ở ' + row.sheet + '. Hỏi center khách trả bằng cách nào.'));
  if (taken.length) steps.push(say(some(taken, item => item.ref + ' đang ghép với hóa đơn ' + invoiceText(item.owner)) + '. Mở hóa đơn đó để kiểm tra, bỏ ghép nếu sai.'));
  if (row.across) steps.push(say('Nếu đúng là một khoản thì bấm Ghép ở bảng Cùng hóa đơn bên dưới.'));
  if (!steps.length) {
    steps.push(live.length > 1 ? say('RUN112 có ' + live.length + ' dòng cùng BR và số tiền: dòng ' + live.map(item => item.no).join(', ') + '. Kiểm tra dòng nào bị ghi trùng.')
      : say('Xem VN_DESC2 của ' + live[0].ref + ' trên CTB: BR này còn gắn với hóa đơn khác hoặc hóa đơn tháng trước.'));
  }
  return steps;
}

const lateSummary = ({due, days, on, closed}) => ' Center nộp tiền mặt ' + daysText(on) + ' hằng tuần, ngày nộp ' + (closed ? 'cuối trong kỳ' : 'gần nhất') + ' là ' +
  (days ? dateText(due) + ', đã trễ ' + days + ' ngày.' : 'hôm nay, ' + dateText(due) + '.');

// The web sees receipts, not the cash itself: a late row may be handed in already and only lack its BR.
function lateSteps({center, invoice, date, amount, late: {due, days}, now}) {
  return [say('Hỏi center đã nộp khoản tiền mặt này chưa, nộp ngày nào.', {copy: [center, invoiceText(invoice), dateText(date), vnd(amount), 'hạn nộp ' + dateText(due), ...days ? ['trễ ' + days + ' ngày'] : []].join(' · ')}),
    say('Đã nộp: nhờ người làm doanh thu đẩy BR lên GL và CTB, rồi nạp lại hai nguồn này.'),
    say('Chưa nộp: nhắc center nộp ngay. ' + (now ? 'Khoản này đang ở 113 vì bạn đã đưa vào.' : 'Cần ghi nhận trong kỳ này thì bấm Đưa vào 113 tháng này.'))];
}

function invoiceGuide(row) {
  const {trace, invoice, now} = row, {from, hd, refs} = trace;
  if (!(invoice > 0)) {
    return {summary: 'Khoản này chưa có số hóa đơn trên ' + from + ', nên không nối được với CTB và GL.', places: [], steps: [
      say('Mở phiếu trên Hub để xem hóa đơn đã phát hành chưa.', {paper: true}), say('Chưa có số hóa đơn thì gửi link phiếu cho center nhờ IT fix INV.'), say('Có số hóa đơn rồi thì lấy lại ' + (from === 'PML' ? 'Payment List' : from) + '.')]};
  }
  const places = invoicePlaces(row), missing = names(places, false), steps = [];
  const summary = 'Hóa đơn ' + invoiceText(invoice) + ' đã có trên ' + list(names(places, true)) + (missing.length ? ', nhưng chưa có trên ' + list(missing) + '.' : ', nhưng số liệu chưa khớp nhau.') + (row.late ? lateSummary(row.late) : '');
  if (hd === null) steps.push(say('VNPT chưa có hóa đơn này: kiểm tra đã lấy hóa đơn bán ra của cả hai tài khoản chưa, rồi hỏi center hóa đơn đã phát hành chưa.'));
  if (!refs) steps.push(say('Lấy CTB ở trang Nạp dữ liệu để nối hóa đơn với BR.'));
  else if (refs.length) steps.push(...ledgerSteps(row));
  else if (!row.l07) steps.push(say('Center này chưa có L07. Bổ sung ở trang Center.'));
  else {
    if (row.choices) {
      steps.push(say('GL có ' + row.choices + ' BR cùng số tiền chưa ghép. So ngày và nội dung chuyển khoản với hóa đơn này, đúng khoản thì bấm Ghép ở bảng bên dưới.'),
        say('Nhờ người làm doanh thu điền số hóa đơn vào VN_DESC2 của BR đó trên CTB.'));
    }
    if (row.state.includes('Nghi xuất bù')) steps.push(say('Hỏi center hóa đơn này có xuất bù cho tiền đã về tháng trước không.'));
    if (row.late) steps.push(...lateSteps(row));
    else steps.push(askBank, say('Đã về bank: nhờ người làm doanh thu đẩy BR lên GL và CTB, rồi nạp lại hai nguồn này.'),
      say(now ? 'Chưa về bank: giữ khoản này ở 113, kiểm tra lại ở kỳ sau.' : 'Chưa về bank: bấm Đưa vào 113 tháng này.'));
  }
  return {summary, places, steps};
}

function receiptGuide(row) {
  const {trace: {no, inCtb, others, voucher, pml, rt01, hd, dropped}, ref, refDate, base, token} = row;
  const place = (name, has, text) => ({name, has, text}), ledger = place('GL', true, 'RUN112 dòng ' + no + ' · ' + vnd(base)), at = 'BR này đã có trên GL (RUN112 dòng ' + no + ')';
  const ask = [say('Xin lại sao kê bank, phần nội dung chuyển khoản của BR này.', {copy: [ref, dateText(refDate), vnd(base)].join(' · ')}), say('Gửi nội dung đó cho center để kiểm tra, và xin họ thông tin về hóa đơn.')];
  if (inCtb === undefined) return {summary: at + '. Web chưa có CTB để tìm hóa đơn.', places: [ledger, place('CTB', null, 'Chưa nạp CTB')], steps: [say('Lấy CTB ở trang Nạp dữ liệu.')]};
  if (!inCtb && others.length) {
    return {summary: at + ' cho L07 ' + row.l07 + ', nhưng CTB ghi cho L07 ' + others.join(', ') + '.', places: [ledger, place('CTB', false, 'Ghi L07 ' + others.join(', '))],
      steps: [say('Hỏi center để biết tiền của bên nào: ' + row.l07 + ' hay ' + others.join(', ') + '.', {copy: ref}), say('Nhờ người làm doanh thu sửa L07 ở bên ghi sai, rồi nạp lại nguồn đó.')]};
  }
  if (!inCtb) {
    return {summary: at + ' nhưng chưa có trên CTB. Người làm doanh thu chỉ đẩy lên CTB khi đã đủ thông tin hóa đơn và các cột bắt buộc.', places: [ledger, place('CTB', false, 'Chưa có cặp BR + L07 ' + row.l07)],
      steps: [...ask, say('Có hóa đơn rồi thì nhờ người làm doanh thu đẩy lên CTB, sau đó lấy lại CTB.')]};
  }
  const known = place('CTB', true, token || 'VN_DESC2 trống');
  if (!voucher) {
    const several = /nhiều/i.test(token);
    return {summary: at + ' và CTB, nhưng ' + (several ? 'CTB gắn BR này với nhiều VN_DESC2.' : 'cột VN_DESC2 trên CTB chưa có số hóa đơn hợp lệ.'), places: [ledger, known, place('Số hóa đơn', false, several ? 'Nhiều hóa đơn' : 'Chưa có')],
      steps: several ? [say('Mở CTB xem BR này trả cho những hóa đơn nào.', {copy: ref}), say('Tìm từng hóa đơn đó ở Card, Trans, Cash rồi chọn BR bằng tay nếu đúng khoản.')]
        : [...ask, say('Nhờ người làm doanh thu điền số hóa đơn vào VN_DESC2, sau đó lấy lại CTB.')]};
  }
  const sale = pml ?? rt01, source = pml || !rt01 ? 'PML' : 'RT01', name = 'Hóa đơn ' + invoiceText(voucher.number);
  const places = [ledger, known, place(source, Boolean(sale), sale ? vnd(sale.amount) + ' · ' + dateText(sale.date) : dropped ? 'Có nhưng trạng thái ' + dropped : 'Chưa thấy hóa đơn này'),
    place('VNPT', hd === undefined ? null : hd !== null, hd === undefined ? 'Chưa nạp hóa đơn bán ra' : hd === null ? 'Chưa thấy hóa đơn này' : vnd(hd))];
  const summary = name + ' của BR này đã có trên ' + list(names(places, true)) + (names(places, false).length ? ', nhưng chưa có trên ' + list(names(places, false)) + '.' : ', nhưng số liệu chưa khớp nhau.');
  const steps = [];
  if (sale) {
    if (sale.amount !== base) steps.push(say('GL ghi ' + vnd(base) + ', ' + source + ' ghi ' + vnd(sale.amount) + '. So với hóa đơn trên VNPT và sao kê để biết bên nào ghi sai.'));
    if (dateText(sale.date) !== dateText(voucher.date)) steps.push(say('CTB ghi ngày hóa đơn ' + dateText(voucher.date) + ', ' + source + ' ghi ' + dateText(sale.date) + '. Kiểm tra lại ngày ở VN_DESC2.'));
    if (row.across) steps.push(say('Nếu đúng là một khoản thì bấm Ghép ở bảng Cùng hóa đơn bên dưới.'));
    if (!steps.length) steps.push(say('Mở hóa đơn này ở Card, Trans, Cash để xem đang ghép với BR nào, và kiểm tra BR có bị ghi trùng không.'));
  } else {
    if (dropped) steps.push(say('Payment List có hóa đơn này nhưng trạng thái là ' + dropped + ', nên web đã bỏ. Hỏi center hóa đơn nào thay thế.'));
    else if (hd != null) steps.push(say('VNPT đã có mà PML chưa có: tìm hóa đơn trên Hub, có thể khoản này ở center khác, tháng khác hoặc chưa Paid.', {copy: invoiceText(voucher.number)}), say('Có trên Hub rồi thì lấy lại Payment List và RT01.'));
    else steps.push(say('Cả PML và VNPT đều chưa có, nên số hóa đơn trên CTB có thể ghi sai. Nhờ người làm doanh thu kiểm tra lại VN_DESC2.', {copy: ref + ' · ' + token}), ...ask);
  }
  return {summary, places, steps};
}

function orderGuide({order, unbilled, booked, items}) {
  const steps = [];
  if (unbilled) {
    steps.push(say('Kiểm tra khoản này đã về bank chưa: hỏi center hoặc tự xem sao kê.'), say('Đã về bank: copy link phiếu dưới đây, gửi center nhờ IT fix INV.', {paper: true}),
      say('Không có tiền tại bank: báo center nhờ IT xóa phiếu.'));
  }
  if (booked) steps.push(say('Sửa tài khoản của ' + unique(items.filter(item => item.issue.includes('632')).map(item => item.code)).join(', ') + ' thành 632.', {paper: !unbilled}));
  return {summary: 'Phiếu ' + order + (unbilled ? ' đã Paid trên RT01 nhưng chưa có hóa đơn' : ' có sản phẩm mã AE') + (unbilled && booked ? ', và có sản phẩm mã AE.' : '.'), places: [], steps};
}

// What the detail panel tells the user to do about a row, or null when nothing is left to do.
export function guideOf(row) {
  if (row.items) return orderGuide(row);
  if (row.tone === 'green' || !row.trace) return null;
  return row.trace.from ? invoiceGuide(row) : receiptGuide(row);
}
