// Every center with the CenterId that the Hub puts in its addresses.
const list = `HN30.AKH:87 NTW.AA:55 ASP.HCM:54 ASP.HN:53 VT02.BRI:104 HCM6.BC:1 BD3.BDA:93 HCM11.BT:2 HCM30.BT2:89 AJ.CC:49
CT1.BTT:82 VIN01.CT:3 HCM0000.COR:73 HN0.CORPN:60 DN1.DD:4 HCM16.DVB:5 BD2.DAN:90 HCM1.DBP:6 HCM28.DLP:81 HN33.DAH:98
HN31.AHG:85 HY01.ECP:75 HCM14.EST:7 HCM9.GV:8 HP2.HBT:11 QN01.HL:10 HN17.HNI:12 HN20.HNA:13 HN11.HDT:14 HN3.HQV:15
HN34.HTN:105 HCM24.HP:72 PT01.HVG:103 HCM26.HTP:79 HP3.VIN:16 HN32.LLQ:99 HCM22.LDH2:62 HP1.LHP:18 KH1.LTP:77
HN25.LTT:70 HCM10.LVV:19 HN4.LG:20 HN23.LD:66 HCM21.LBB:58 MCW1.N:63 MCW2.S:64 NTW2.OAT:84 NTW1.AHP:65 NTW4.CTN:101
NTW3.CTS:100 NewCenterNorth:91 NewCenterSouth:92 HN21.NGD:22 BN1.NSL:21 HCM27.NAT:80 HN12.NHT:23 DN2.NHO:24 HN19.NT:25
HN13.NVC:26 HN5.NVL:27 HN22.NVO:59 HCM17.NVG:28 HCM19.GV2:56 HCM25.NX:76 HCM33.NBE:106 HN27.OP:74 HCM2.PNT:29
HN28.PVD:78 BH1.PVT:30 HN16.PDP:31 HCM18.PVH:32 HN1.PH:33 HN8.PH360:52 HCM13.PQ:34 HCM8.PMH:35 HCM31.GV3:94 KG1.RGI:96
HN14.TM:36 HCM12.TKQ:37 HN2.TH:38 TN01.LNQ:97 TH01.TPU:95 HN10.TG:39 HN24.TC:67 HCM20.THT:57 HCM23.TNV:68 HCM4.TBT:40
BD1.THD:41 HCM15.TS:42 BN2.TUS:43 HN15.VP:44 HN7.VQ:45 HN26.VH:71 HCM29.VGP:88 VP01.PCT:86 VT1.LHG:69 HN29.VPH:83
HN18.VTP:46 HCM32.XVT:102 HN9.XD:47 HN6.XT360:51`.split(/\s+/).map(item => item.split(':'));
const nationwide = list.map(([code]) => code);
export const centerIds = Object.freeze(Object.fromEntries(list));

const north = new Set(`HN30.AKH ASP.HN VIN01.CT HN0.CORPN HN33.DAH HN31.AHG HY01.ECP HP2.HBT QN01.HL HN17.HNI HN20.HNA HN11.HDT
HN3.HQV HN34.HTN PT01.HVG HP3.VIN HN32.LLQ HP1.LHP HN25.LTT HN4.LG HN23.LD NTW4.CTN NewCenterNorth HN21.NGD BN1.NSL HN12.NHT
HN19.NT HN13.NVC HN5.NVL HN22.NVO HN27.OP HN28.PVD HN16.PDP HN1.PH HN8.PH360 HN14.TM HN2.TH TN01.LNQ TH01.TPU HN10.TG
HN24.TC BN2.TUS HN15.VP HN7.VQ HN26.VH VP01.PCT HN29.VPH HN18.VTP HN9.XD HN6.XT360`.split(/\s+/));

export const regions = Object.freeze({
  nationwide: Object.freeze({label: 'Nationwide', centers: Object.freeze(nationwide)}),
  north: Object.freeze({label: 'North', centers: Object.freeze(nationwide.filter(code => north.has(code)))}),
  south: Object.freeze({label: 'South', centers: Object.freeze(nationwide.filter(code => !north.has(code)))})
});

export function centerScope(region, centers) {
  if (!Object.hasOwn(regions, region)) throw Error('Chọn vùng Nationwide, North hoặc South.');
  const wanted = new Set(centers);
  const selected = regions[region].centers.filter(code => wanted.has(code));
  if (!selected.length || selected.length !== wanted.size) throw Error('Chọn ít nhất một center thuộc vùng ' + regions[region].label + '.');
  return selected;
}
