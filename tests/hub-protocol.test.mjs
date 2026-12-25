import assert from 'node:assert/strict';
import {test} from 'node:test';
import {centerIds, regions} from '../dist/centers.mjs';
import {contractLinks, hubJob, hubScopes, orderLinks, paymentUrl, retailUrl, sunRanges, taxRow, taxScope} from '../dist/hub-protocol.mjs';
import {serialOf} from '../dist/domain.mjs';
import {day} from './fixtures.mjs';

const job = hubJob({source: 'pml', period: '2026-12', region: 'north', centers: ['HN2.TH', 'HN5.NVL']});

test('địa chỉ báo cáo đúng kỳ, vùng và center', () => {
  assert.equal(retailUrl(job, '1'), 'https://hub24.apollo.vn:3333/retailreport/book-gift-pt-fee?regionId=1&fromDate=2026-12-01&toDate=2026-12-31&isFree=false');
  const [chosen] = hubScopes({centers: ['HN30.AKH', 'HN33.DAH', 'HN31.AHG', 'HN17.HNI']});
  assert.equal(paymentUrl(job, chosen, 115), 'https://hub24.apollo.vn:7777/report/PaymentList?fromDate=2026-12-01&toDate=2026-12-31&region=1&centers=87_98_85_12&ps=115');
  assert.deepEqual(hubScopes({centers: ['HN30.AKH', 'HCM1.DBP']}).map(({regionId, ids}) => [regionId, ids]), [['1', ['87']], ['2', ['6']]]);
  assert.equal(new Set(regions.nationwide.centers.map(code => centerIds[code])).size, 101);
  assert.equal(retailUrl(job, '1', ['87', '66'], 7189, 2, ['pageSize']), 'https://hub24.apollo.vn:3333/retailreport/book-gift-pt-fee?regionId=1&fromDate=2026-12-01&toDate=2026-12-31&isFree=false&centers=87_66&pageSize=7189&p=2&page=2');
  assert.deepEqual(taxScope(hubJob({source: 'hd', period: '2026-02'})), {from: '01/02/2026', to: '28/02/2026', key: 'ban|01/02/2026|28/02/2026|dt||'});
  assert.equal(taxScope(hubJob({source: 'hd', period: '2026-02', register: true})).key, 'ban|01/02/2026|28/02/2026|dt,mtt||');
  const running = hubJob({source: 'hd', period: '2026-12'}), december = number => serialOf(2026, 12, number);
  assert.deepEqual(taxScope(running, december(25)), {from: '01/12/2026', to: '25/12/2026', key: 'ban|01/12/2026|25/12/2026|dt||'});
  assert.equal(taxScope(running, december(1)).to, '01/12/2026');
  assert.equal(taxScope(running, december(31) + 1).to, '31/12/2026');
  assert.throws(() => taxScope(running, december(1) - 1), /12\/2026 chưa bắt đầu/);
  assert.throws(() => hubJob({source: 'pml', period: '2026-12', region: 'north', centers: ['HCM1.DBP']}), /thuộc vùng North/);
  assert.throws(() => hubJob({source: 'gl', period: '2026-12'}), /không hợp lệ/);
});

test('CTB lấy thêm BR đầu tháng sau khi tháng đó đã bắt đầu', () => {
  const october = hubJob({source: 'ctb', period: '2026-10', region: 'north', centers: ['HN2.TH']});
  assert.deepEqual(sunRanges(october, day(31)), [{from: '2026-10-01', to: '2026-10-31'}]);
  assert.deepEqual(sunRanges(october, day(2, 11))[1], {from: '2026-11-01', to: '2026-11-02'});
  assert.deepEqual(sunRanges(october, day(20, 12))[1], {from: '2026-11-01', to: '2026-11-05'});
});

test('hóa đơn cổng thuế đổi sang giờ Việt Nam và cột của sheet HD', () => {
  const invoice = {khmshdon: 1, khhdon: 'C26TVL', shdon: 12, tthai: 5, ttxly: 5, tdlap: '2026-10-30T17:00:00Z', nky: '2026-10-31T05:00:00Z', nbten: 'Công ty A', nmtnmua: 'An', tgtttbso: -500};
  const row = taxRow(invoice, 0);
  assert.deepEqual([row[2], row[3], row[4], row[5], row[6], row[9], row[11], row[15]], ['C26TVL', '12', 'Bị điều chỉnh', day(31), day(31) + 0.5, 'Công ty A', 'An', -500]);
  assert.throws(() => taxRow({...invoice, tgtttbso: null}, 0), /C26TVL số 12 thiếu ngày lập hoặc tổng tiền/);
});

test('link hợp đồng lấy đúng địa chỉ Hub đã gắn, không tự suy ra', () => {
  const hub = 'https://hub24.apollo.vn:7777';
  const links = list => contractLinks(list).links;
  assert.deepEqual(links([['NVL2610-CT-0001', hub + '/contract/detail/51'], ['nvl2610-dep-0002', hub + '/deposit/view?id=62'], ['NVL2610-CT-0001', hub + '/contract/detail/51']]),
    {'NVL2610-CT-0001': hub + '/contract/detail/51', 'NVL2610-DEP-0002': hub + '/deposit/view?id=62'});
  for (const url of ['javascript:alert(1)', 'https://example.com/contract/detail/51', 'https://hub24.apollo.vn:10000/contract/detail/51', hub + '/contract/detail/51?token=x', hub + '/contract/detail/0',
    'https://a:b@hub24.apollo.vn:7777/contract/detail/51', hub + '/contract/list', '']) assert.deepEqual(links([['NVL2610-CT-0001', url]]), {}, url);
  assert.deepEqual(links([['Xem', hub + '/contract/detail/51']]), {});
  // A contract paid several times carries the payment in its address; the first address is kept.
  assert.deepEqual(links([['NVL2610-CT-0001', hub + '/contract/detail/51?paymentId=7'], ['NVL2610-CT-0001', hub + '/contract/detail/51?paymentId=8&tab=fee'], ['NVL2610-CT-0003', hub + '/deposit/detail/53#history']]),
    {'NVL2610-CT-0001': hub + '/contract/detail/51?paymentId=7', 'NVL2610-CT-0003': hub + '/deposit/detail/53#history'});
  // A later row can carry the link the first one lacks.
  assert.deepEqual(contractLinks([['NVL2610-CT-0001', ''], ['NVL2610-CT-0001', hub + '/contract/detail/51'], ['NVL2610-CT-0002', ''], ['NVL2610-CT-0003', hub + '/hop-dong/51?ma=abc']]),
    {links: {'NVL2610-CT-0001': hub + '/contract/detail/51'}, bare: 1, odd: 1, shape: '/hop-dong/#?ma'});
});

test('link phiếu RT01 nhận địa chỉ Hub ở mọi cổng, trừ chính trang báo cáo', () => {
  const shop = 'https://hub24.apollo.vn:3333', order = 'IHN0005.NVLEC2612000001';
  for (const url of [shop + '/order/detail/9', 'https://hub24.apollo.vn:7777/retail/order?id=9', shop + '/#/order/9']) assert.deepEqual(orderLinks([[order, url]]).links, {[order]: url}, url);
  for (const url of ['javascript:void(0)', 'https://example.com/order/9', 'http://hub24.apollo.vn:3333/order/9', shop + '/retailreport/book-gift-pt-fee?regionId=1#', shop + '/', shop + '/order/9?access_token=x']) assert.deepEqual(orderLinks([[order, url]]).links, {}, url);
  assert.deepEqual(orderLinks([[order, '', shop + '/invoice/12']]), {links: {}, bare: 1, odd: 0, shape: '/invoice/#'});
});
