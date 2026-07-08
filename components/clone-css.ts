// clone-css.ts — 爆款克隆样式(沿用 create.vibix light-indigo tokens)。
// 全部作用域限定在 .vc 根下,避免与 StudioApp 注入样式冲突。
export const CLONE_CSS = `
.vc{display:grid;grid-template-columns:62px 380px minmax(0,1fr) 300px;height:calc(100vh - 56px);min-height:680px;background:#f7f8fa;font-size:14px;color:#1c1d22}
.vc *{box-sizing:border-box}
@media(max-width:1240px){.vc{grid-template-columns:62px 360px 1fr}.vc .side{display:none}}
.vc button{font:inherit;cursor:pointer}

.vc .rail{background:#fff;border-right:1px solid #ebecef;display:flex;flex-direction:column;align-items:center;padding:12px 0;gap:4px}
.vc .logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#5b8cff,#7c6df2);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;margin-bottom:12px}
.vc .rail .it{width:46px;padding:8px 0;border-radius:11px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;color:#86888f}
.vc .rail .it.on{background:rgba(83,58,253,.08);color:#533afd}
.vc .rail .it .ic{font-size:18px}.vc .rail .it .lb{font-size:10px}
.vc .rail .sp{flex:1}
.vc .octo{display:flex;flex-direction:column;align-items:center;gap:2px;color:#86888f;cursor:pointer}
.vc .octo .o{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#34d399,#10b981);color:#fff;display:flex;align-items:center;justify-content:center}.vc .octo .b{font-size:8px}

.vc .console{background:#fff;border-right:1px solid #ebecef;display:flex;flex-direction:column;overflow:hidden}
.vc .chead{display:flex;gap:8px;padding:14px;border-bottom:1px solid #ebecef;flex-wrap:wrap}
.vc .seg{display:inline-flex;background:#f3f4f6;border-radius:9px;padding:3px;gap:2px}
.vc .seg button{border:none;background:transparent;font-size:12.5px;font-weight:600;color:#86888f;padding:6px 11px;border-radius:7px}
.vc .seg button.on{background:#fff;color:#533afd;box-shadow:0 1px 2px rgba(20,22,28,.06)}
.vc .cbody{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column}
.vc .lab{font-size:11px;font-weight:700;letter-spacing:.04em;color:#a7a9b0;text-transform:uppercase;margin:14px 0 8px}.vc .lab:first-child{margin-top:0}

.vc .steps{display:flex;gap:4px;margin-bottom:4px}
.vc .stp{flex:1;cursor:pointer;text-align:center}
.vc .stp .dot{height:4px;border-radius:3px;background:#eceef1;margin-bottom:6px;transition:.3s}
.vc .stp.done .dot{background:#a5b4fc}
.vc .stp.cur .dot{background:#533afd}
.vc .stp.cur.pay .dot{background:#f59e0b}.vc .stp.done.pay .dot{background:#fcd34d}
.vc .stp .n{font-size:10px;color:#a7a9b0;font-weight:600}
.vc .stp.cur .n,.vc .stp.done .n{color:#43454d}
.vc .zone{display:inline-block;font-size:10px;font-weight:700;border-radius:6px;padding:2px 7px;margin:10px 0 4px}
.vc .zone.free{color:#16a34a;background:#f0fdf4;border:1px solid #bbf7d0}
.vc .zone.pay{color:#c2410c;background:#fff7ed;border:1px solid #fed7aa}
.vc .zone.pays{color:#92400e;background:#fffbeb;border:1px solid #fde68a}

.vc .ta,.vc .inp{width:100%;border:1.5px solid #dcdee3;border-radius:11px;padding:11px;font:inherit;font-size:13.5px;background:#fff}
.vc .ta{resize:vertical;min-height:54px}.vc .ta:focus,.vc .inp:focus{outline:none;border-color:#533afd}
.vc .ta.var{border-color:#c7cdfa;background:#fafaff}
.vc .gbtn{border:1px solid #dcdee3;background:#fff;color:#43454d;border-radius:10px;padding:9px 13px;font-size:12.5px;font-weight:600}
.vc .gbtn:hover{border-color:#cbd0d8}
.vc .gbtn.go{background:#533afd;color:#fff;border-color:#533afd}
.vc .gbtn.pay{background:#ea7317;color:#fff;border-color:#ea7317}
.vc .gbtn:disabled{opacity:.45;cursor:not-allowed}
.vc .mode{border:1.5px solid #ebecef;border-radius:10px;padding:10px;cursor:pointer}
.vc .mode.on{border-color:#533afd;background:rgba(83,58,253,.06)}
.vc .mode .e{font-size:15px}.vc .mode .n{font-size:12px;font-weight:600;margin-top:3px}.vc .mode .d{font-size:10.5px;color:#86888f;margin-top:2px}

.vc .uhead{border:1.5px solid #c7cdfa;background:#fafaff;border-radius:12px;padding:11px 12px;margin-bottom:4px}
.vc .uhead .id{font-size:14px;font-weight:800;color:#533afd;display:flex;align-items:center;gap:7px}
.vc .uhead .id .pill{font-size:10px;font-weight:700;color:#fff;background:#7c6df2;border-radius:5px;padding:2px 7px}
.vc .uhead .meta{font-size:11px;color:#6b6f76;margin-top:5px;display:flex;gap:9px;flex-wrap:wrap}
.vc .uhead .meta b{color:#16a34a}.vc .uhead .meta .pay{color:#c2410c}
.vc .uhead .src{font-size:11px;color:#86888f;margin-top:6px;border-top:1px dashed #e3e1f5;padding-top:6px}
.vc .urow{display:flex;gap:7px;margin-top:8px}
.vc .del{border:1px solid #f3c2c2;background:#fff5f5;color:#c0392b;border-radius:8px;padding:6px 10px;font-size:11.5px;font-weight:600}
.vc .weak{border:1px solid #dcdee3;background:#fff;color:#6b6f76;border-radius:8px;padding:6px 10px;font-size:11.5px;font-weight:600}
.vc .lockbox{font-size:11px;color:#6b6f76;background:#f5f6f8;border:1px solid #ebecef;border-radius:9px;padding:8px 10px;margin-top:10px;line-height:1.55}
.vc .lockbox .k{color:#86888f;font-weight:700;text-transform:uppercase;letter-spacing:.04em;font-size:10px}
.vc .flbl{font-size:11.5px;font-weight:700;color:#533afd;margin:12px 0 5px;display:flex;align-items:center;gap:6px}
.vc .note{font-size:10.5px;color:#a7a9b0;margin-top:4px}
.vc .meter{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:11px}
.vc .mbar{flex:1;height:6px;border-radius:4px;background:#eceef1;overflow:hidden}
.vc .mbar i{display:block;height:100%;background:#16a34a;transition:width .3s,background .3s}
.vc .meter.over .mbar i{background:#ea7317}
.vc .mtxt{font-weight:600;color:#43454d;white-space:nowrap}.vc .meter.over .mtxt{color:#c2410c}
.vc .fixrow{display:flex;gap:6px;margin-top:7px;flex-wrap:wrap}
.vc .fixrow button{font-size:10.5px;font-weight:600;border-radius:7px;padding:5px 8px;border:1px solid #dcdee3;background:#fff;color:#43454d}
.vc .fixrow button.warn{border-color:#fcd34d;background:#fffbeb;color:#b45309}
.vc .ovrd{font-size:9.5px;font-weight:700;color:#fff;background:#533afd;border-radius:5px;padding:1px 6px;margin-left:6px}
.vc .swrow{display:flex;align-items:center;gap:8px;font-size:12.5px;margin-bottom:8px}
.vc .swrow .k{color:#43454d;font-weight:600;min-width:62px}
.vc .selbox{flex:1;border:1.5px solid #dcdee3;border-radius:8px;padding:7px 9px;font:inherit;font-size:12.5px;background:#fff}

.vc .cop{border:1px solid #e7e2ff;background:#f8f7ff;border-radius:11px;padding:11px;margin-top:12px}
.vc .cop .h{font-size:11.5px;font-weight:700;color:#533afd;margin-bottom:7px}
.vc .cop .q{font-size:12px;color:#43454d;line-height:1.5;margin-bottom:7px}.vc .cop .q b{color:#b45309}
.vc .cop .pp{font-size:11px;color:#64748d;background:#fff;border:1px solid #ece9ff;border-radius:7px;padding:7px;margin-bottom:8px}
.vc .cop .acc{font-size:11.5px;font-weight:700;color:#fff;background:linear-gradient(135deg,#6366f1,#533afd);border:none;border-radius:8px;padding:7px 12px}

.vc .canvas{display:flex;flex-direction:column;min-width:0;overflow:hidden}
.vc .cvh{padding:13px 18px;border-bottom:1px solid #ebecef;display:flex;align-items:center;gap:12px}
.vc .cvh .t{font-size:13px;font-weight:700}.vc .cvh .crumb{font-size:11px;color:#a7a9b0}
.vc .spacer{flex:1}
.vc .stage{flex:1;overflow:auto;padding:22px;min-height:0}
.vc .cvfoot{border-top:1px solid #ebecef;padding:11px 18px;display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.vc .hint{font-size:11.5px;color:#a7a9b0}
.vc .blank{height:100%;min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#a7a9b0;text-align:center}
.vc .blank .big{font-size:42px}

.vc .gwrap{position:relative}
.vc .gauge{display:flex;align-items:center;gap:9px;cursor:pointer;user-select:none}
.vc .gauge .gl{font-size:10px;color:#a7a9b0;font-weight:600;text-align:right;line-height:1.15}
.vc .gbar{width:96px;height:7px;border-radius:5px;background:#eceef1;overflow:hidden;position:relative}
.vc .gfill{position:absolute;inset:0 100% 0 0;background:linear-gradient(90deg,#f59e0b,#84cc16 60%,#16a34a);transition:right .7s cubic-bezier(.2,.8,.2,1)}
.vc .gnum{font-size:18px;font-weight:800;min-width:30px;color:#16a34a}
.vc .gcost{font-size:11px;color:#c2410c;font-weight:700;border-left:1px solid #ebecef;padding-left:12px;text-align:right;line-height:1.3}
.vc .gpop{position:absolute;top:38px;right:0;width:280px;background:#fff;border:1px solid #ebecef;border-radius:12px;box-shadow:0 12px 36px rgba(20,22,28,.16);padding:13px;z-index:40}
.vc .gpop .pt{font-size:11px;font-weight:700;color:#86888f;text-transform:uppercase;letter-spacing:.04em;margin-bottom:9px}
.vc .dim{display:flex;align-items:center;gap:9px;margin-bottom:9px;font-size:11.5px;flex-wrap:wrap}
.vc .dim .dn{min-width:34px;font-weight:600;color:#43454d}
.vc .dim .db{flex:1;height:6px;border-radius:4px;background:#eceef1;overflow:hidden}.vc .dim .db i{display:block;height:100%;background:#533afd;transition:width .4s}
.vc .dim.warn .db i{background:#ea7317}
.vc .dim .dv{min-width:22px;text-align:right;font-weight:800}
.vc .dim .dd{flex-basis:100%;font-size:10px;color:#a7a9b0;margin-left:43px;margin-top:-4px}
.vc .gpop .gfoot{font-size:10.5px;color:#a7a9b0;border-top:1px solid #f1f2f4;padding-top:8px;margin-top:2px}

.vc .tlbox{max-width:880px}
.vc .tlruler{display:flex;align-items:flex-end;height:18px;margin:0 0 4px 60px;position:relative;color:#c2c4cb;font-size:9.5px}
.vc .tlruler .tk{position:absolute;border-left:1px solid #e7e8ec;height:7px;padding-left:3px;bottom:0}
.vc .tlrow{display:flex;align-items:stretch;gap:8px;margin-bottom:7px}
.vc .tllab{width:52px;flex:none;font-size:10.5px;font-weight:700;color:#a7a9b0;text-transform:uppercase;letter-spacing:.03em;display:flex;align-items:center;justify-content:flex-end;text-align:right;line-height:1.1}
.vc .tltrack{flex:1;display:flex;gap:4px;min-height:0}
.vc .oblk{border-radius:9px;background:#eef0f3;border:1px solid #e4e6ea;display:flex;flex-direction:column;justify-content:center;padding:7px 9px;overflow:hidden;transition:.15s}
.vc .oblk.hl{background:#e7eafe;border-color:#c7cdfa}
.vc .oblk .ob{font-size:11px;font-weight:700;color:#6b6f76}.vc .oblk .os{font-size:9.5px;color:#a7a9b0;margin-top:2px}
.vc .cblk{position:relative;border-radius:9px;background:linear-gradient(150deg,#6b7686,#3f495b);color:#fff;border:1.5px solid transparent;display:flex;flex-direction:column;justify-content:center;padding:8px 9px;overflow:hidden;cursor:pointer;transition:.15s}
.vc .cblk:hover{filter:brightness(1.07)}
.vc .cblk.on{outline:3px solid rgba(83,58,253,.28);border-color:#fff;box-shadow:0 4px 14px rgba(83,58,253,.25)}
.vc .cblk.fresh{background:linear-gradient(150deg,#f59e0b,#d97706)}
.vc .cblk .cid{font-size:13px;font-weight:800;display:flex;align-items:center;gap:6px}
.vc .cblk .cmeta{font-size:9.5px;opacity:.92;margin-top:3px;display:flex;gap:7px;flex-wrap:wrap}
.vc .cblk .warn{position:absolute;top:5px;right:6px;font-size:11px}
.vc .chrow{display:flex;gap:4px}
.vc .chseg{border-radius:7px;padding:5px 8px;font-size:10px;font-weight:700;display:flex;align-items:center;gap:5px;overflow:hidden;white-space:nowrap}
.vc .chseg.lock{background:#eef9f0;border:1px solid #bbf7d0;color:#15803d}
.vc .chseg.drift{background:#fff7ed;border:1px solid #fed7aa;color:#c2410c}
.vc .chseg.spacer{background:transparent;border:none}
.vc .tlfoot{margin:14px 0 0 60px;font-size:11px;color:#a7a9b0;display:flex;gap:16px;flex-wrap:wrap}
.vc .tlfoot b{color:#43454d}
.vc .tlnote{margin:8px 0 0 60px;font-size:10.5px;color:#a7a9b0}
.vc .dropped{margin:10px 0 0 60px;font-size:11px;color:#c2410c;display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.vc .dropped .chip{background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;padding:2px 8px;font-weight:600}

/* 角色映射卡片(时间轴下方,填补空白 + 与角色轨对齐) */
.vc .mapcards{max-width:880px;margin:20px 0 0 60px}
.vc .mapcards-h{font-size:11px;font-weight:700;color:#a7a9b0;text-transform:uppercase;letter-spacing:.03em;margin-bottom:10px}
.vc .mapcards-row{display:flex;gap:12px;flex-wrap:wrap}
.vc .mapcard{flex:1;min-width:248px;border:1.5px solid #ebecef;border-radius:12px;padding:12px;background:#fff;transition:.15s}
.vc .mapcard.drift{border-color:#fed7aa;background:#fffbf6}
.vc .mc-h{display:flex;align-items:center;gap:9px;margin-bottom:10px}
.vc .mc-av{width:34px;height:34px;border-radius:9px;background:linear-gradient(150deg,#7c6df2,#5b8cff);display:grid;place-items:center;color:#fff;font-size:17px;flex:none}
.vc .mc-nm{font-size:13px;font-weight:700}
.vc .mc-ap{font-size:10.5px;color:#a7a9b0;margin-top:2px}
.vc .mc-row{display:flex;gap:8px;align-items:center}
.vc .mc-row .selbox{flex:1}
.vc .mc-pl{font-size:10.5px;font-weight:700;color:#533afd;margin:10px 0 5px}
.vc .fullp{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,Menlo,monospace;font-size:11.5px;line-height:1.7;color:#43454d;background:#f7f8fa;border:1px solid #e3e1f5;border-radius:9px;padding:11px 12px;margin-top:6px;max-height:340px;overflow:auto;resize:vertical}
.vc .copybtn{font-size:10.5px;font-weight:600;border:1px solid #c7cdfa;background:#fff;color:#533afd;border-radius:7px;padding:4px 9px;cursor:pointer}
.vc .copybtn:hover{background:#f4f3ff}
.vc .mc-warn{font-size:10.5px;color:#c2410c;margin-top:9px;line-height:1.5}
.vc .mapcards-foot{font-size:10.5px;color:#a7a9b0;margin-top:12px;line-height:1.5}
/* 本单元视角:主角高亮 / 缺席置灰 / 主配徽标 */
.vc .mapcard.lead{border-color:#c7cdfa;box-shadow:0 0 0 3px rgba(83,58,253,.1)}
.vc .mapcard.off{opacity:.45}
.vc .mc-badge{display:inline-block;font-size:9px;font-weight:700;border-radius:5px;padding:1px 6px;margin-left:7px;vertical-align:middle}
.vc .mc-badge.lead{background:#eef0ff;color:#533afd;border:1px solid #c7cdfa}
.vc .mc-badge.sub{background:#fff7ed;color:#c2410c;border:1px solid #fed7aa}
.vc .mc-badge.gone{background:#f1f2f4;color:#a7a9b0;border:1px solid #e4e6ea}

.vc .maptbl{max-width:620px;border:1px solid #ebecef;border-radius:13px;overflow:hidden;background:#fff}
.vc .mtr{display:grid;grid-template-columns:1.4fr .7fr 1.4fr .7fr;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #f1f2f4;font-size:12.5px}
.vc .mtr:last-child{border:none}
.vc .mtr.head{background:#f8f9fb;font-size:10.5px;font-weight:700;color:#a7a9b0;text-transform:uppercase;letter-spacing:.04em}
.vc .mtr .who{font-weight:700;color:#1c1d22;display:flex;align-items:center;gap:7px}
.vc .mtr .who .av{width:26px;height:26px;border-radius:7px;background:linear-gradient(150deg,#7c6df2,#5b8cff);display:grid;place-items:center;color:#fff;font-size:13px}
.vc .lkbtn{border-radius:7px;padding:5px 9px;font-size:11px;font-weight:700;cursor:pointer;border:1px solid;text-align:center}
.vc .lkbtn.on{background:#eef9f0;border-color:#bbf7d0;color:#15803d}
.vc .lkbtn.off{background:#fff7ed;border-color:#fed7aa;color:#c2410c}

.vc .gengrid{display:flex;gap:11px;flex-wrap:wrap;max-width:640px}
.vc .gc{width:140px;border:1px solid #ebecef;border-radius:11px;overflow:hidden;background:#fff}
.vc .gc.low{border-color:#fcd34d}
.vc .gc .gpic{height:90px;background:linear-gradient(150deg,#64748b,#334155);display:grid;place-items:center;font-size:22px;color:#fff;position:relative}
.vc .gc .gplay{position:absolute;width:28px;height:28px;border-radius:50%;background:rgba(0,0,0,.45);color:#fff;display:grid;place-items:center;font-size:11px}
.vc .gc .gb{padding:7px 9px;font-size:11px;display:flex;justify-content:space-between;align-items:center}
.vc .fid{font-weight:800;color:#16a34a}.vc .fid.lo{color:#d97706}
.vc .retry{font-size:9.5px;font-weight:600;color:#b45309;border:1px solid #fcd34d;background:#fffbeb;border-radius:5px;padding:2px 6px;cursor:pointer}

.vc .side{background:#fff;border-left:1px solid #ebecef;display:flex;flex-direction:column;overflow:hidden}
.vc .stabs{display:flex;gap:2px;padding:12px 12px 0}
.vc .stabs button{flex:1;font-size:12.5px;font-weight:600;color:#86888f;background:transparent;border:none;padding:9px;border-radius:8px 8px 0 0;border-bottom:2px solid transparent}
.vc .stabs button.on{color:#533afd;border-bottom-color:#533afd}
.vc .assets{flex:1;overflow:auto;padding:11px}
.vc .empty{text-align:center;color:#a7a9b0;font-size:12.5px;padding:30px 10px;line-height:1.6}
.vc .bcard{border:1.5px solid #c7cdfa;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 4px 16px rgba(83,58,253,.1)}
.vc .bhead{padding:11px 12px;border-bottom:1px solid #f1f2f4}
.vc .btitle{font-size:12.5px;font-weight:700;display:flex;align-items:center;gap:7px}
.vc .btags{font-size:10.5px;color:#86888f;margin-top:5px;display:flex;gap:10px;flex-wrap:wrap}.vc .btags b{color:#16a34a}
.vc .bgrid{display:flex;gap:5px;padding:11px 12px;flex-wrap:wrap}
.vc .bgrid i{width:40px;height:56px;border-radius:6px;background:linear-gradient(150deg,#64748b,#334155);display:grid;place-items:center;font-size:13px;color:#fff}
.vc .bact{padding:0 12px 12px;display:flex;flex-direction:column;gap:7px}
.vc .bact button{font-size:11.5px;font-weight:600;border-radius:8px;padding:8px;border:1px solid #dcdee3;background:#fff;color:#43454d}
.vc .bact button.pri{background:#533afd;color:#fff;border-color:#533afd}

/* 角色卡选脸按钮 */
.vc .facebtn{flex:1;display:flex;align-items:center;gap:8px;border:1.5px solid #dcdee3;border-radius:9px;padding:6px 9px;background:#fff;cursor:pointer;text-align:left;overflow:hidden}
.vc .facebtn:hover{border-color:#533afd}
.vc .facethumb{width:26px;height:26px;border-radius:6px;object-fit:cover;flex:none}
.vc .faceemoji{width:26px;height:26px;border-radius:6px;display:grid;place-items:center;background:#f1f2f4;font-size:15px;flex:none}
.vc .facelabel{flex:1;font-size:12px;font-weight:600;color:#43454d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vc .facecaret{font-size:10px;color:#a7a9b0;flex:none}

/* 选脸器弹窗 */
.vc .fp-overlay{position:fixed;inset:0;background:rgba(20,22,28,.45);display:flex;align-items:center;justify-content:center;z-index:80;padding:24px}
.vc .fp-dialog{width:560px;max-width:100%;max-height:86vh;background:#fff;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.3)}
.vc .fp-head{display:flex;align-items:flex-start;justify-content:space-between;padding:16px 18px;border-bottom:1px solid #ebecef;font-size:14px;font-weight:700}
.vc .fp-sub{font-size:11px;font-weight:600;color:#a7a9b0;margin-top:4px}
.vc .fp-x{border:none;background:#f1f2f4;width:28px;height:28px;border-radius:8px;font-size:13px;color:#6b6f76;cursor:pointer;flex:none}
.vc .fp-body{overflow:auto;padding:16px 18px}
.vc .fp-sec{margin-bottom:18px}
.vc .fp-st{font-size:11px;font-weight:700;color:#a7a9b0;text-transform:uppercase;letter-spacing:.03em;margin-bottom:9px}
.vc .fp-quick{display:flex;gap:9px}
.vc .fp-opt{flex:1;border:1.5px solid #ebecef;border-radius:11px;padding:11px;background:#fff;cursor:pointer;text-align:center}
.vc .fp-opt.on{border-color:#533afd;background:rgba(83,58,253,.06)}
.vc .fp-oe{font-size:18px}
.vc .fp-on{font-size:12px;font-weight:700;margin-top:4px;color:#1c1d22}
.vc .fp-od{font-size:10px;color:#86888f;margin-top:2px}
.vc .fp-ai{width:100%;margin-top:10px;border:1.5px solid #c7cdfa;border-radius:9px;padding:9px;font:inherit;font-size:12.5px;background:#fafaff;resize:vertical}
.vc .fp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:9px}
.vc .fp-cell{border:1.5px solid #ebecef;border-radius:10px;overflow:hidden;cursor:pointer;background:#fff}
.vc .fp-cell.on{border-color:#533afd;box-shadow:0 0 0 3px rgba(83,58,253,.14)}
.vc .fp-cell img{width:100%;height:84px;object-fit:cover;display:block;background:#f1f2f4}
.vc .fp-cn{font-size:10.5px;padding:5px 6px;font-weight:600;color:#43454d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vc .fp-empty{font-size:12px;color:#a7a9b0;background:#fafbff;border:1px dashed #e0e1ea;border-radius:9px;padding:12px;line-height:1.5}
.vc .fp-note{font-size:10.5px;color:#a7a9b0;margin-top:8px}

.vc-toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#1c1d22;color:#fff;font-size:12.5px;padding:10px 16px;border-radius:10px;z-index:60;box-shadow:0 10px 30px rgba(0,0,0,.25)}

/* ===== 5 步 baseline-first 新增 ===== */
/* 第3步只读盒子 */
.vc .ro{font-size:12px;color:#43454d;background:#f7f8fa;border:1px solid #ebecef;border-radius:9px;padding:9px 11px;line-height:1.55;margin-top:6px}
/* 第4步代表单元选择列表 */
.vc .pick{display:flex;align-items:center;gap:9px;border:1.5px solid #ebecef;border-radius:10px;padding:9px 11px;margin-bottom:7px;cursor:pointer;font-size:12.5px}
.vc .pick.on{border-color:#533afd;background:rgba(83,58,253,.05)}
.vc .pick .cb{width:17px;height:17px;border-radius:5px;border:1.5px solid #cbd0d8;display:grid;place-items:center;font-size:11px;color:#fff;flex:none}
.vc .pick.on .cb{background:#533afd;border-color:#533afd}
.vc .pick .pn{font-weight:700}.vc .pick .pd{color:#a7a9b0;margin-left:auto;font-size:11px}
/* 时间轴克隆块·基线标黄(第4步) */
.vc .cblk.base{outline:3px solid rgba(245,158,11,.5)}
.vc .cblk .basetag{position:absolute;top:5px;right:6px;font-size:8px;font-weight:700;background:#f59e0b;color:#3a1d00;border-radius:4px;padding:1px 5px}
/* 生成卡·基线橙边 + 副标 */
.vc .gc.base{border-color:#f59e0b}
.vc .gc .b2{padding:0 9px 8px;font-size:10px;color:#a7a9b0}
/* 复刻基线判决 */
.vc .verdict{max-width:680px;margin-top:16px;border-radius:13px;padding:15px 17px;font-size:13px;line-height:1.6}
.vc .verdict.pass{background:#f0fdf4;border:1.5px solid #bbf7d0;color:#15803d}
.vc .verdict.fail{background:#fff7ed;border:1.5px solid #fed7aa;color:#c2410c}
.vc .verdict b{font-size:15px}
/* 侧栏·标准答案卡 */
.vc .basecard{border:1.5px solid #fde68a;border-radius:12px;background:#fffbeb;padding:11px 12px;margin-bottom:11px}
.vc .basecard .bt{font-size:12px;font-weight:700;color:#92400e;display:flex;align-items:center;gap:6px}
.vc .basecard .bd{font-size:11px;color:#a16207;margin-top:5px;line-height:1.5}
/* 步骤条锁死(第5步基线达标前) */
.vc .stp.lock{opacity:.45}
.vc .gnum.na{color:#cbd0d8}
/* 人物参考图(画面预览)+ 参考图来源标签 —— 镜头有脚本,人物有"参考图+提示词",对称透明 */
.vc .cref{display:flex;gap:10px;margin-top:10px;border-top:1px dashed #ebecef;padding-top:9px}
.vc .cref-img{width:54px;height:54px;border-radius:9px;flex:none;background:linear-gradient(150deg,#7c6df2,#5b8cff);display:grid;place-items:center;font-size:26px;color:#fff;object-fit:cover}
.vc .cref-img.keep{background:#eceef1;color:#a7a9b0}
.vc .cref-b{flex:1;min-width:0}
.vc .cref-src{font-size:10.5px;color:#6b6f76}
.vc .cref-src b{color:#43454d}
.vc .cref-pl{font-size:10px;font-weight:700;color:#533afd;margin:6px 0 2px}
`;
