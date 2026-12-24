const nationwide = `HN30.AKH NTW.AA ASP.HCM ASP.HN VT02.BRI HCM6.BC BD3.BDA HCM11.BT HCM30.BT2 AJ.CC CT1.BTT VIN01.CT
HCM0000.COR HN0.CORPN DN1.DD HCM16.DVB BD2.DAN HCM1.DBP HCM28.DLP HN33.DAH HN31.AHG HY01.ECP HCM14.EST HCM9.GV HP2.HBT
QN01.HL HN17.HNI HN20.HNA HN11.HDT HN3.HQV HN34.HTN HCM24.HP PT01.HVG HCM26.HTP HP3.VIN HN32.LLQ HCM22.LDH2 HP1.LHP
KH1.LTP HN25.LTT HCM10.LVV HN4.LG HN23.LD HCM21.LBB MCW1.N MCW2.S NTW2.OAT NTW1.AHP NTW4.CTN NTW3.CTS NewCenterNorth
NewCenterSouth HN21.NGD BN1.NSL HCM27.NAT HN12.NHT DN2.NHO HN19.NT HN13.NVC HN5.NVL HN22.NVO HCM17.NVG HCM19.GV2 HCM25.NX
HCM33.NBE HN27.OP HCM2.PNT HN28.PVD BH1.PVT HN16.PDP HCM18.PVH HN1.PH HN8.PH360 HCM13.PQ HCM8.PMH HCM31.GV3 KG1.RGI
HN14.TM HCM12.TKQ HN2.TH TN01.LNQ TH01.TPU HN10.TG HN24.TC HCM20.THT HCM23.TNV HCM4.TBT BD1.THD HCM15.TS BN2.TUS HN15.VP
HN7.VQ HN26.VH HCM29.VGP VP01.PCT VT1.LHG HN29.VPH HN18.VTP HCM32.XVT HN9.XD HN6.XT360`.split(/\s+/);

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
