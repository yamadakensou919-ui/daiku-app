import { useEffect, useMemo, useState } from "react";
import { db, doc, setDoc, deleteDoc, onSnapshot, collection, query, where } from "./firebase";

const C = {
  bg: "#0b0e17",
  bgDeep: "#060810",
  bgCard: "#131927",
  text: "#e8ebf2",
  textSub: "#6b7389",
  gold: "#d4a853",
  border: "#1e2638",
  red: "#e26969",
  redDk: "#2a1515",
  green: "#5fb878",
  orange: "#e08856",
  blue: "#5ba8d4",
};

const TARGET_PROFIT_RATE = 0.30;
const TARGET_LABOR_UNIT = 15000;

function calcTargetDays(contract) {
  const c = +contract || 0;
  if (c <= 0) return 0;
  return Math.round(c * (1 - TARGET_PROFIT_RATE) / TARGET_LABOR_UNIT * 10) / 10;
}

// 現場色パレット（現場ごとに割り当て）
const SITE_PALETTE = [
  "#d4a853", // gold
  "#5fb878", // green
  "#5ba8d4", // blue
  "#e08856", // orange
  "#9b7de8", // purple
  "#5cc98a", // mint
  "#e26969", // red
  "#d4b853", // yellow
];

// イベントタイプ定義
const EVENT_TYPES = [
  { id: "onsite",     label: "予定あり",       color: "#5fb878", icon: "🟢", canWork: true  },
  { id: "inspection", label: "立ち会い必須",   color: "#e26969", icon: "🔴", canWork: true  },
  { id: "leave",      label: "現場を抜ける",   color: "#5ba8d4", icon: "🔵", canWork: false },
  { id: "holiday",    label: "休み",           color: "#6b7389", icon: "⚪️", canWork: false },
];

function getEventTypeInfo(typeId) {
  return EVENT_TYPES.find(t => t.id === typeId) || EVENT_TYPES[0];
}

function getTypes(ev) {
  if (!ev) return [];
  if (Array.isArray(ev.types) && ev.types.length > 0) return ev.types;
  if (ev.type) return [ev.type];
  return [];
}

function canWorkWithTypes(types) {
  if (!types || types.length === 0) return true;
  return !types.some(t => getEventTypeInfo(t).canWork === false);
}

function ymStr(y, m) {
  return `${y}-${String(m+1).padStart(2,"0")}`;
}
function parseYM(ym) {
  const [y, m] = ym.split("-").map(Number);
  return [y, m-1];
}
function daysInMonth(y, m) {
  return new Date(y, m+1, 0).getDate();
}
function dateStr(y, m, d) {
  return `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
}
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

/**
 * カレンダー兼計画立案ビュー（複数現場まとめ表示）
 *
 * props:
 *   sites: Array - 対象の現場（職長は担当現場、親方は全現場）
 *   user, ownerData, byRole
 */
export default function ForemanCalendar({ sites, user, ownerData, byRole = "foreman" }) {
  const now = new Date();
  const [viewYM, setViewYM] = useState(ymStr(now.getFullYear(), now.getMonth()));
  const [eventsBySite, setEventsBySite] = useState({}); // {siteId: {date: event}}
  const [selectedDate, setSelectedDate] = useState(null);
  const [editing, setEditing] = useState(null); // { siteId, date }

  const siteIdsKey = sites.map(s => s.id).join(",");

  // 現場ごとのイベント購読
  useEffect(() => {
    if (!sites || sites.length === 0) { setEventsBySite({}); return; }
    const unsubs = sites.map(site => {
      const q = query(collection(db, "siteCalendar"), where("siteId", "==", site.id));
      return onSnapshot(q, (snap) => {
        const map = {};
        snap.forEach(d => { const data = d.data(); if (data?.date) map[data.date] = data; });
        setEventsBySite(prev => ({ ...prev, [site.id]: map }));
      }, (err) => console.warn("calendar sub:", err));
    });
    return () => unsubs.forEach(u => u());
  }, [siteIdsKey]);

  // 現場色マップ
  const siteColors = useMemo(() => {
    const map = {};
    sites.forEach((s, i) => { map[s.id] = SITE_PALETTE[i % SITE_PALETTE.length]; });
    return map;
  }, [siteIdsKey]);

  const [y, m] = parseYM(viewYM);
  const dim = daysInMonth(y, m);
  const firstDow = new Date(y, m, 1).getDay();
  const today = todayStr();

  const grid = useMemo(() => {
    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= dim; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [y, m, dim, firstDow]);

  const changeMonth = (delta) => {
    const d = new Date(y, m + delta, 1);
    setViewYM(ymStr(d.getFullYear(), d.getMonth()));
  };

  // 指定日の全現場のイベント配列を返す
  const getDayEvents = (date) => {
    return sites.map(site => ({
      site,
      ev: eventsBySite[site.id]?.[date] || null,
    })).filter(x => x.ev);
  };

  // 日付の人工数合計
  const getDayNinTotal = (date) => {
    let sum = 0;
    sites.forEach(site => {
      const ev = eventsBySite[site.id]?.[date];
      if (ev && +ev.plannedNin > 0) sum += +ev.plannedNin;
    });
    return Math.round(sum * 10) / 10;
  };

  const saveEvent = async (siteId, date, types, note, plannedNin) => {
    if (!siteId) return;
    if (!types || types.length === 0) {
      return removeEvent(siteId, date);
    }
    const id = `${siteId}_${date}`;
    const canWork = canWorkWithTypes(types);
    try {
      await setDoc(doc(db, "siteCalendar", id), {
        siteId, date, types, type: types[0],
        note: note || "",
        plannedNin: canWork ? (+plannedNin || 0) : 0,
        by: byRole, byUid: user?.uid || "",
        updatedAt: Date.now(),
      });
      setEditing(null);
    } catch (e) {
      console.error(e);
      alert("保存に失敗しました: " + (e.message || e.code));
    }
  };

  const removeEvent = async (siteId, date) => {
    const id = `${siteId}_${date}`;
    try {
      await deleteDoc(doc(db, "siteCalendar", id));
      setEditing(null);
    } catch (e) {
      console.error(e);
      alert("削除に失敗しました: " + (e.message || e.code));
    }
  };

  if (!sites || sites.length === 0) {
    return (
      <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
        <div style={{fontSize:28,marginBottom:8}}>🏗</div>
        <div style={{fontSize:13}}>現場がありません</div>
      </div>
    );
  }

  return (
    <div>
      {/* 現場凡例（色の対応表） */}
      {sites.length > 1 && (
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:12}}>
          {sites.map(s => (
            <div key={s.id} style={{display:"flex",alignItems:"center",gap:5,background:C.bgCard,border:`1px solid ${C.border}`,padding:"4px 10px",borderRadius:8}}>
              <span style={{width:10,height:10,borderRadius:3,background:siteColors[s.id],display:"inline-block"}}/>
              <span style={{fontSize:11,color:C.text,fontWeight:600}}>{s.name}</span>
            </div>
          ))}
        </div>
      )}

      {/* 計画メーター（現場ごと） */}
      {sites.map(site => (
        <PlanMeter
          key={site.id}
          site={site}
          siteColor={siteColors[site.id]}
          events={eventsBySite[site.id] || {}}
          ownerData={ownerData}
          today={today}
          compact={sites.length > 1}
        />
      ))}

      {/* 月ナビ */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12,background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:12,padding:"8px 12px"}}>
        <button onClick={()=>changeMonth(-1)} style={{background:C.bgDeep,border:`1px solid ${C.border}`,color:C.gold,fontSize:16,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>‹</button>
        <div style={{fontSize:15,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
          {y}年{m+1}月
        </div>
        <button onClick={()=>changeMonth(1)} style={{background:C.bgDeep,border:`1px solid ${C.border}`,color:C.gold,fontSize:16,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>›</button>
      </div>

      {/* カレンダーグリッド */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:10,marginBottom:12}}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:4,marginBottom:6}}>
          {["日","月","火","水","木","金","土"].map((d,i)=>(
            <div key={d} style={{textAlign:"center",fontSize:10,color:i===0?C.red:i===6?C.blue:C.textSub,fontWeight:700,padding:"4px 0"}}>{d}</div>
          ))}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:4}}>
          {grid.map((d, idx) => {
            if (d === null) return <div key={`e${idx}`} style={{aspectRatio:"1",background:"transparent"}}/>;
            const date = dateStr(y, m, d);
            const dow = idx % 7;
            const isToday = date === today;
            const dayEvents = getDayEvents(date);
            const totalNin = getDayNinTotal(date);
            const hasAny = dayEvents.length > 0;
            return (
              <button
                key={date}
                onClick={()=>setSelectedDate(date)}
                style={{
                  aspectRatio:"1",
                  background: hasAny ? C.bgCard : C.bgDeep,
                  border: isToday ? `2px solid ${C.gold}` : `1px solid ${C.border}`,
                  borderRadius: 8,
                  cursor: "pointer",
                  padding: 2,
                  fontFamily: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "space-between",
                  color: dow === 0 ? C.red : dow === 6 ? C.blue : C.text,
                  overflow: "hidden",
                }}
              >
                <div style={{fontSize:12, fontWeight:isToday?800:600, lineHeight:1, marginTop:2}}>{d}</div>
                {/* 現場ドット（最大3個まで表示） */}
                {hasAny && (
                  <div style={{display:"flex",gap:2,flexWrap:"wrap",justifyContent:"center",alignItems:"center",lineHeight:1}}>
                    {dayEvents.slice(0, 3).map(({ site }) => (
                      <span key={site.id} style={{
                        width: 6, height: 6, borderRadius: 2,
                        background: siteColors[site.id],
                        display:"inline-block",
                      }}/>
                    ))}
                    {dayEvents.length > 3 && <span style={{fontSize:8,color:C.textSub}}>+{dayEvents.length-3}</span>}
                  </div>
                )}
                {totalNin > 0 && (
                  <div style={{fontSize:9,fontWeight:800,color:C.gold,fontFamily:"'JetBrains Mono',monospace",lineHeight:1,marginBottom:2}}>
                    {totalNin}<span style={{fontSize:7,marginLeft:1}}>人</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* タイプ凡例 */}
      <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:12}}>
        {EVENT_TYPES.map(t => (
          <div key={t.id} style={{display:"flex",alignItems:"center",gap:3,fontSize:10,color:C.textSub,background:C.bgCard,padding:"3px 8px",borderRadius:6,border:`1px solid ${C.border}`}}>
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </div>
        ))}
      </div>

      {/* 今月の予定メモ一覧（全現場） */}
      <MonthEventList
        sites={sites}
        siteColors={siteColors}
        eventsBySite={eventsBySite}
        y={y} m={m} today={today}
        onSelectDate={setSelectedDate}
      />

      {/* 日付クリック時：現場選択モーダル */}
      {selectedDate && !editing && (
        <DaySitesPicker
          date={selectedDate}
          sites={sites}
          siteColors={siteColors}
          eventsBySite={eventsBySite}
          onPick={(siteId)=>{ setEditing({ siteId, date: selectedDate }); }}
          onClose={()=>setSelectedDate(null)}
          onDelete={(siteId)=>removeEvent(siteId, selectedDate)}
        />
      )}

      {/* 編集モーダル */}
      {editing && (
        <EventEditor
          siteName={sites.find(s=>s.id===editing.siteId)?.name || ""}
          siteColor={siteColors[editing.siteId]}
          date={editing.date}
          existing={eventsBySite[editing.siteId]?.[editing.date]}
          onSave={(types, note, nin) => saveEvent(editing.siteId, editing.date, types, note, nin)}
          onRemove={() => removeEvent(editing.siteId, editing.date)}
          onClose={() => { setEditing(null); setSelectedDate(null); }}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 計画メーター（1現場分）
// ─────────────────────────────────────────────────────────
function PlanMeter({ site, siteColor, events, ownerData, today, compact = false }) {
  const targetDays = calcTargetDays(site.contract);

  const consumed = useMemo(() => {
    const attendance = ownerData?.attendance || {};
    let sum = 0;
    Object.values(attendance).forEach(day => {
      (day.employees||[]).forEach(r => { if (r.siteId === site.id) sum += (+r.hours || 0); });
      (day.subcontractors||[]).forEach(r => { if (r.siteId === site.id) sum += (+r.count || 0); });
    });
    return Math.round(sum * 10) / 10;
  }, [site, ownerData]);

  const planned = useMemo(() => {
    let sum = 0;
    Object.values(events).forEach(ev => {
      if (ev.date >= today && (+ev.plannedNin) > 0) sum += +ev.plannedNin;
    });
    return Math.round(sum * 10) / 10;
  }, [events, today]);

  const remaining = Math.max(0, targetDays - consumed);
  const unplanned = Math.round((remaining - planned) * 10) / 10;

  const total = targetDays || 1;
  const consumedPct = Math.min(100, (consumed / total) * 100);
  const plannedPct = Math.min(100 - consumedPct, (planned / total) * 100);
  const isOver = unplanned < 0;

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderLeft:`4px solid ${siteColor}`,borderRadius:12,padding:12,marginBottom:10}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <div style={{fontSize:15,fontWeight:700,color:C.text}}>{site.name}</div>
        </div>
        <div style={{fontSize:10,color:C.textSub}}>{site.category || "現場"}</div>
      </div>

      <div style={{height:10,background:C.border,borderRadius:5,overflow:"hidden",display:"flex",marginBottom:8,marginTop:6}}>
        <div style={{width:`${consumedPct}%`,background:`linear-gradient(90deg,${C.green},${C.green}cc)`,transition:"width .3s"}}/>
        <div style={{width:`${plannedPct}%`,background:`linear-gradient(90deg,${C.gold}aa,${C.gold}55)`,transition:"width .3s"}}/>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:5}}>
        <MeterStat label="目標" value={targetDays > 0 ? targetDays.toFixed(1) : "-"} color={C.text}/>
        <MeterStat label="消化" value={consumed.toFixed(1)} color={C.green}/>
        <MeterStat label="計画" value={planned.toFixed(1)} color={C.gold}/>
        <MeterStat label={isOver ? "超過" : "未計画"} value={Math.abs(unplanned).toFixed(1)} color={isOver ? C.red : unplanned > 0 ? C.orange : C.textSub}/>
      </div>
    </div>
  );
}

function MeterStat({ label, value, color }) {
  return (
    <div style={{background:C.bgDeep,borderRadius:7,padding:"6px 3px",textAlign:"center",border:`1px solid ${C.border}`}}>
      <div style={{fontSize:9,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:2}}>{label}</div>
      <div style={{fontSize:13,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
        {value}<span style={{fontSize:8,color:C.textSub,marginLeft:1}}>人</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 日付タップ時の現場選択モーダル
// ─────────────────────────────────────────────────────────
function DaySitesPicker({ date, sites, siteColors, eventsBySite, onPick, onClose, onDelete }) {
  const d = new Date(date);
  const dowName = ["日","月","火","水","木","金","土"][d.getDay()];

  return (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()}
        style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderBottom:"none",padding:"20px 18px 24px",maxHeight:"85vh",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
          <div>
            <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>この日の予定</div>
            <div style={{fontSize:20,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
              {date} ({dowName})
            </div>
          </div>
          <button onClick={onClose}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:14,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>✕</button>
        </div>

        <div style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:8}}>現場を選んで編集・追加</div>

        {sites.map(site => {
          const ev = eventsBySite[site.id]?.[date];
          const types = getTypes(ev);
          const nin = +ev?.plannedNin || 0;
          const color = siteColors[site.id];
          return (
            <div key={site.id}
              style={{background:C.bgDeep,border:`1px solid ${C.border}`,borderLeft:`4px solid ${color}`,borderRadius:10,padding:"10px 12px",marginBottom:8}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:ev?6:0}}>
                <div style={{fontSize:14,fontWeight:700,color:C.text}}>{site.name}</div>
                <div style={{display:"flex",gap:6}}>
                  {ev && (
                    <button onClick={()=>{
                      if (window.confirm(`${site.name}の${date}の予定を削除しますか？`)) onDelete(site.id);
                    }}
                      style={{background:"transparent",border:`1px solid ${C.red}40`,color:C.red,fontSize:11,fontWeight:700,padding:"4px 10px",borderRadius:7,cursor:"pointer",fontFamily:"inherit"}}>
                      削除
                    </button>
                  )}
                  <button onClick={()=>onPick(site.id)}
                    style={{background:ev?C.gold+"22":`linear-gradient(135deg,${C.gold},#b8882a)`,border:ev?`1px solid ${C.gold}80`:"none",color:ev?C.gold:C.bgDeep,fontSize:11,fontWeight:700,padding:"4px 12px",borderRadius:7,cursor:"pointer",fontFamily:"inherit"}}>
                    {ev ? "編集" : "追加"}
                  </button>
                </div>
              </div>
              {ev && (
                <div>
                  <div style={{display:"flex",flexWrap:"wrap",gap:4,marginBottom:ev.note?4:0}}>
                    {types.map(t => {
                      const info = getEventTypeInfo(t);
                      return (
                        <span key={t} style={{display:"inline-flex",alignItems:"center",gap:3,background:info.color+"22",color:info.color,fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:5}}>
                          <span>{info.icon}</span><span>{info.label}</span>
                        </span>
                      );
                    })}
                    {nin > 0 && (
                      <span style={{fontSize:10,background:C.gold+"22",color:C.gold,fontWeight:800,padding:"2px 8px",borderRadius:5,fontFamily:"'JetBrains Mono',monospace"}}>
                        {nin}人工
                      </span>
                    )}
                  </div>
                  {ev.note && (
                    <div style={{fontSize:11,color:C.textSub,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>
                      📝 {ev.note}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 今月の予定メモ一覧（全現場合算）
// ─────────────────────────────────────────────────────────
function MonthEventList({ sites, siteColors, eventsBySite, y, m, today, onSelectDate }) {
  const monthPrefix = `${y}-${String(m+1).padStart(2,"0")}-`;
  // 全現場のイベントを {date, site, ev} 形式に平坦化
  const allEvents = [];
  sites.forEach(site => {
    const events = eventsBySite[site.id] || {};
    Object.values(events).forEach(ev => {
      if (ev.date && ev.date.startsWith(monthPrefix)) {
        allEvents.push({ date: ev.date, site, ev });
      }
    });
  });
  allEvents.sort((a, b) => a.date.localeCompare(b.date) || a.site.name.localeCompare(b.site.name));

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
        <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>今月の予定</div>
        <div style={{fontSize:10,color:C.textSub,fontWeight:700}}>{allEvents.length}件</div>
      </div>

      {allEvents.length === 0 ? (
        <div style={{textAlign:"center",padding:"20px 0",color:C.textSub,fontSize:12}}>
          <div style={{fontSize:24,marginBottom:4}}>🗒</div>
          <div>予定はまだありません</div>
          <div style={{fontSize:10,marginTop:4}}>カレンダーの日付をタップして登録できます</div>
        </div>
      ) : (
        allEvents.map(({ date, site, ev }) => {
          const types = getTypes(ev);
          const d = new Date(date);
          const dowName = ["日","月","火","水","木","金","土"][d.getDay()];
          const isPast = date < today;
          const isToday = date === today;
          const nin = +ev.plannedNin || 0;
          const siteColor = siteColors[site.id];
          return (
            <button key={`${date}_${site.id}`} onClick={()=>onSelectDate(date)}
              style={{
                width:"100%",
                display:"flex",alignItems:"flex-start",gap:12,
                background: isToday ? siteColor+"15" : C.bgDeep,
                border: `1px solid ${isToday ? siteColor+"80" : C.border}`,
                borderLeft: `4px solid ${siteColor}`,
                borderRadius:10,
                padding:"10px 12px",
                marginBottom:6,
                cursor:"pointer",
                fontFamily:"inherit",
                textAlign:"left",
                opacity: isPast && !isToday ? 0.55 : 1,
              }}>
              <div style={{minWidth:46,textAlign:"center",borderRight:`1px solid ${C.border}`,paddingRight:10}}>
                <div style={{fontSize:9,color:C.textSub,fontWeight:700,letterSpacing:1}}>{d.getMonth()+1}月</div>
                <div style={{fontSize:20,fontWeight:800,color:isToday?C.gold:C.text,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
                  {d.getDate()}
                </div>
                <div style={{fontSize:9,color:d.getDay()===0?C.red:d.getDay()===6?C.blue:C.textSub,fontWeight:700}}>
                  ({dowName})
                </div>
              </div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",alignItems:"center",gap:4,marginBottom:4,flexWrap:"wrap"}}>
                  <span style={{fontSize:11,fontWeight:700,color:siteColor,background:siteColor+"18",padding:"2px 8px",borderRadius:5}}>
                    {site.name}
                  </span>
                  {isToday && <span style={{fontSize:9,background:C.gold,color:C.bgDeep,fontWeight:800,padding:"1px 6px",borderRadius:4,letterSpacing:1}}>TODAY</span>}
                </div>
                <div style={{display:"flex",alignItems:"center",gap:4,marginBottom:4,flexWrap:"wrap"}}>
                  {types.map(t => {
                    const info = getEventTypeInfo(t);
                    return (
                      <span key={t} style={{display:"inline-flex",alignItems:"center",gap:3,background:info.color+"22",color:info.color,fontSize:11,fontWeight:700,padding:"2px 8px",borderRadius:6}}>
                        <span>{info.icon}</span><span>{info.label}</span>
                      </span>
                    );
                  })}
                  {nin > 0 && (
                    <span style={{fontSize:11,background:C.gold+"22",color:C.gold,fontWeight:800,padding:"2px 8px",borderRadius:6,fontFamily:"'JetBrains Mono',monospace"}}>
                      {nin}人工
                    </span>
                  )}
                </div>
                {ev.note && (
                  <div style={{fontSize:12,color:C.text,lineHeight:1.5,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>
                    {ev.note}
                  </div>
                )}
                {ev.by && (
                  <div style={{fontSize:9,color:C.textSub,marginTop:4,letterSpacing:1}}>
                    登録: {ev.by === "owner" ? "親方" : "職長"}
                  </div>
                )}
              </div>
            </button>
          );
        })
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 日付編集モーダル（タイプ複数選択 + 予定人工 + メモ）
// ─────────────────────────────────────────────────────────
function EventEditor({ siteName, siteColor, date, existing, onSave, onRemove, onClose }) {
  const [types, setTypes] = useState(() => {
    const t = getTypes(existing);
    return t.length > 0 ? t : ["onsite"];
  });
  const [note, setNote] = useState(existing?.note || "");
  const [ninStr, setNinStr] = useState(() => {
    if (existing && typeof existing.plannedNin === "number") return String(existing.plannedNin);
    return "";
  });

  const canWork = canWorkWithTypes(types);
  const nonWorkLabel = types
    .map(t => getEventTypeInfo(t))
    .filter(info => !info.canWork)
    .map(info => info.label)
    .join(" / ");

  const d = new Date(date);
  const dowName = ["日","月","火","水","木","金","土"][d.getDay()];

  const toggleType = (id) => {
    setTypes(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleSave = () => {
    const num = canWork ? (parseFloat(ninStr) || 0) : 0;
    onSave(types, note, num);
  };

  return (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.85)",zIndex:110,display:"flex",alignItems:"flex-end",justifyContent:"center",padding:0}}>
      <div onClick={e=>e.stopPropagation()}
        style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderTop:`4px solid ${siteColor}`,padding:"20px 18px 24px",maxHeight:"85vh",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
          <div>
            <div style={{fontSize:11,color:siteColor,letterSpacing:1,fontWeight:700,marginBottom:2}}>{siteName}</div>
            <div style={{fontSize:20,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
              {date} ({dowName})
            </div>
          </div>
          <button onClick={onClose}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:14,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>✕</button>
        </div>

        <div style={{marginBottom:14}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>
            タイプ（複数選択可）
          </label>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
            {EVENT_TYPES.map(t => {
              const selected = types.includes(t.id);
              return (
                <button key={t.id} onClick={()=>toggleType(t.id)}
                  style={{
                    background: selected ? t.color+"33" : C.bgDeep,
                    border: `1.5px solid ${selected ? t.color : C.border}`,
                    borderRadius: 10,
                    padding: "10px 8px",
                    fontSize: 13,
                    fontWeight: selected ? 700 : 500,
                    color: selected ? t.color : C.text,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    textAlign: "left",
                    display:"flex",alignItems:"center",gap:8,
                  }}>
                  <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:18,height:18,borderRadius:4,border:`1.5px solid ${selected?t.color:C.border}`,background:selected?t.color:"transparent",color:C.bgDeep,fontSize:12,fontWeight:900,lineHeight:1}}>{selected?"✓":""}</span>
                  <span style={{marginRight:4}}>{t.icon}</span>
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
          {types.length === 0 && (
            <div style={{marginTop:8,fontSize:11,color:C.red}}>※ 少なくとも1つ選んでください（保存時に削除扱いになります）</div>
          )}
        </div>

        {canWork ? (
          <div style={{marginBottom:14}}>
            <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>
              この日の予定人工
            </label>
            <div style={{display:"flex",alignItems:"center",gap:8}}>
              <input type="number" step="0.5" min="0" value={ninStr} onChange={e=>setNinStr(e.target.value)}
                placeholder="0"
                style={{flex:1,background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px",fontSize:24,color:C.gold,outline:"none",boxSizing:"border-box",fontFamily:"'JetBrains Mono',monospace",textAlign:"center",fontWeight:800}}/>
              <span style={{fontSize:14,color:C.textSub,fontWeight:700}}>人工</span>
            </div>
            <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}>
              {[0.5, 1, 2, 3, 4, 5].map(n => (
                <button key={n} onClick={()=>setNinStr(String(n))}
                  style={{flex:1,background:ninStr===String(n)?C.gold+"33":C.bgDeep,border:`1px solid ${ninStr===String(n)?C.gold+"80":C.border}`,color:ninStr===String(n)?C.gold:C.textSub,fontSize:12,fontWeight:700,padding:"6px",borderRadius:8,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace"}}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{marginBottom:14,background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:12,color:C.textSub}}>
            ※ {nonWorkLabel} が含まれる日は自動で 0人工 として扱われます
          </div>
        )}

        <div style={{marginBottom:16}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>メモ（任意）</label>
          <textarea value={note} onChange={e=>setNote(e.target.value)} rows={3}
            placeholder="例: 10時から基礎屋さん立ち会い"
            style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:13,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit",resize:"vertical"}}/>
        </div>

        <div style={{display:"grid",gridTemplateColumns: existing ? "1fr 1fr 1fr" : "1fr 1fr",gap:8}}>
          <button onClick={onClose}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:13,fontWeight:600,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
            キャンセル
          </button>
          {existing && (
            <button onClick={onRemove}
              style={{background:C.redDk,border:`1px solid ${C.red}80`,color:C.red,fontSize:13,fontWeight:700,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
              削除
            </button>
          )}
          <button onClick={handleSave}
            style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",color:C.bgDeep,fontSize:13,fontWeight:700,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
