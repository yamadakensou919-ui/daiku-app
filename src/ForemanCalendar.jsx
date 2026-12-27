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

// 他現場のドット色パレット（現場ごとに割り当て）
const SITE_PALETTE = ["#d4a853", "#5ba8d4", "#9b7de8", "#5cc98a", "#e08856", "#d4b853"];

// イベントタイプ定義（通常作業はタイプなしで表現、特別日のみタイプ付与）
const EVENT_TYPES = [
  { id: "inspection", label: "立ち会い",       color: "#e26969", icon: "🔴", canWork: true  },
  { id: "leave",      label: "抜ける",         color: "#5ba8d4", icon: "🔵", canWork: false },
  { id: "holiday",    label: "休み",           color: "#6b7389", icon: "⚪️", canWork: false },
];

function getEventTypeInfo(typeId) {
  return EVENT_TYPES.find(t => t.id === typeId) || null;
}

// 既存データ互換：旧 "onsite" (予定あり) は通常作業扱い（タイプ除去）
function getTypes(ev) {
  if (!ev) return [];
  let types = [];
  if (Array.isArray(ev.types) && ev.types.length > 0) types = ev.types;
  else if (ev.type) types = [ev.type];
  return types.filter(t => t !== "onsite" && getEventTypeInfo(t));
}

// 作業できる日かを判定（leave / holiday のどれかが含まれると作業不可）
function canWorkWithTypes(types) {
  if (!types || types.length === 0) return true;
  return !types.some(t => {
    const info = getEventTypeInfo(t);
    return info && info.canWork === false;
  });
}

// 表示用の主色（優先: 立会 > 抜け > 休み）
function getPrimaryColor(types) {
  if (!types || types.length === 0) return null;
  const priority = ["inspection", "leave", "holiday"];
  for (const p of priority) {
    if (types.includes(p)) return getEventTypeInfo(p).color;
  }
  return null;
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
 * カレンダー兼計画立案ビュー
 *
 * props:
 *   sites: Array - 選択可能な現場
 *   user: Firebase user
 *   ownerData: 親方データ全体（attendance 参照のため）
 *   byRole: "owner" | "foreman"
 */
export default function ForemanCalendar({ sites, user, ownerData, byRole = "foreman" }) {
  const now = new Date();
  const [viewYM, setViewYM] = useState(ymStr(now.getFullYear(), now.getMonth()));
  const [eventsBySite, setEventsBySite] = useState({}); // {siteId: {date: event}}
  const [selectedDate, setSelectedDate] = useState(null);
  const [editing, setEditing] = useState(null); // { siteId, date }
  const [loading, setLoading] = useState(true);

  const siteIdsKey = sites.map(s => s.id).join(",");

  // 現場ごとの色マップ
  const siteColors = useMemo(() => {
    const map = {};
    sites.forEach((s, i) => {
      map[s.id] = SITE_PALETTE[i % SITE_PALETTE.length];
    });
    return map;
  }, [siteIdsKey]);

  // 全現場のカレンダーを一元購読
  useEffect(() => {
    if (sites.length === 0) { setEventsBySite({}); setLoading(false); return; }
    setLoading(true);
    const unsubs = sites.map(site => {
      const q = query(collection(db, "siteCalendar"), where("siteId", "==", site.id));
      return onSnapshot(q, (snap) => {
        const map = {};
        snap.forEach(d => { const data = d.data(); if (data?.date) map[data.date] = data; });
        setEventsBySite(prev => ({ ...prev, [site.id]: map }));
        setLoading(false);
      }, (err) => {
        console.error("calendar sub failed:", err);
        setLoading(false);
      });
    });
    return () => unsubs.forEach(u => u());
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

  const saveEvent = async (siteId, date, types, note, plannedNin) => {
    if (!siteId) return;
    const safeTypes = Array.isArray(types) ? types : [];
    const nin = +plannedNin || 0;
    if (safeTypes.length === 0 && nin <= 0) {
      return removeEvent(siteId, date);
    }
    const id = `${siteId}_${date}`;
    const canWork = canWorkWithTypes(safeTypes);
    try {
      const payload = {
        siteId,
        date,
        types: safeTypes,
        note: note || "",
        plannedNin: canWork ? nin : 0,
        by: byRole,
        byUid: user?.uid || "",
        updatedAt: Date.now(),
      };
      if (safeTypes.length > 0) payload.type = safeTypes[0];
      await setDoc(doc(db, "siteCalendar", id), payload);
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

  if (sites.length === 0) {
    return (
      <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
        <div style={{fontSize:28,marginBottom:8}}>🏗</div>
        <div style={{fontSize:13}}>担当現場がありません</div>
      </div>
    );
  }

  return (
    <div>
      {/* 計画メーター（全担当現場） */}
      {sites.map(s => (
        <PlanMeter
          key={s.id}
          site={s}
          siteColor={siteColors[s.id]}
          ownerData={ownerData}
          events={eventsBySite[s.id] || {}}
          today={today}
        />
      ))}

      {/* 月切替ピル式ナビ */}
      <MonthPillNav viewYM={viewYM} setViewYM={setViewYM} />

      {/* カレンダーグリッド（Googleカレンダー風） */}
      <div style={{background:C.bgDeep,marginBottom:12,marginLeft:-6,marginRight:-6,borderTop:`1px solid ${C.border}`,borderBottom:`1px solid ${C.border}`}}>
        {/* 曜日ヘッダ */}
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)"}}>
          {["日","月","火","水","木","金","土"].map((d,i)=>(
            <div key={d} style={{
              textAlign:"center",
              fontSize:11,
              color:i===0?C.red:i===6?C.blue:C.textSub,
              fontWeight:600,
              padding:"8px 0 6px",
              letterSpacing:1,
            }}>{d}</div>
          ))}
        </div>
        {/* 日付グリッド（細いグレー格子線で区切る） */}
        <div style={{
          display:"grid",
          gridTemplateColumns:"repeat(7, 1fr)",
          background:C.border,
          gap:"1px",
          borderTop:`1px solid ${C.border}`,
        }}>
          {grid.map((d, idx) => {
            if (d === null) return <div key={`e${idx}`} style={{minHeight:95,background:C.bgDeep}}/>;
            const date = dateStr(y, m, d);
            const dow = idx % 7;
            const isToday = date === today;

            // この日に予定がある全現場（選択中・他現場を区別せず一覧）
            const dayEntries = sites.map(s => {
              const siteEv = eventsBySite[s.id]?.[date];
              if (!siteEv) return null;
              const t = getTypes(siteEv);
              const n = +siteEv.plannedNin || 0;
              if (t.length === 0 && n === 0) return null;
              return { site: s, ev: siteEv, types: t, nin: n };
            }).filter(Boolean);

            const maxBadges = 3;

            return (
              <button
                key={date}
                onClick={()=>setSelectedDate(date)}
                style={{
                  minHeight: 95,
                  background: C.bgDeep,
                  border: "none",
                  padding: "4px 2px 2px",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "stretch",
                  justifyContent: "flex-start",
                  overflow: "hidden",
                  gap: 1.5,
                  textAlign:"left",
                }}
              >
                {/* 日付: 上部中央、今日はゴールド丸囲い */}
                <div style={{textAlign:"center",marginBottom:2}}>
                  {isToday ? (
                    <span style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 22, height: 22,
                      background: C.gold,
                      color: C.bgDeep,
                      borderRadius: "50%",
                      fontSize: 12,
                      fontWeight: 800,
                      lineHeight: 1,
                      fontFamily: "'JetBrains Mono',monospace",
                    }}>{d}</span>
                  ) : (
                    <span style={{
                      fontSize: 12,
                      fontWeight: 500,
                      color: dow === 0 ? C.red : dow === 6 ? C.blue : C.text,
                      fontFamily: "'JetBrains Mono',monospace",
                      lineHeight: 1,
                    }}>{d}</span>
                  )}
                </div>

                {/* 全現場の予定バッジ（現場ごとの色分け、全部均等） */}
                {dayEntries.slice(0, maxBadges).map(({ site, types, nin }) => {
                  const sc = siteColors[site.id] || C.textSub;
                  let label = "";
                  if (types.includes("holiday")) label = "休み";
                  else if (types.includes("leave")) label = "抜け";
                  else if (types.includes("inspection")) label = `立${nin > 0 ? "・" + nin + "人" : ""}`;
                  else if (nin > 0) label = `${nin}人`;
                  const prefix = sites.length > 1 ? site.name.slice(0, 1) + " " : "";
                  return (
                    <div key={site.id} style={{
                      background: sc + "40",
                      color: sc,
                      fontSize: 9,
                      fontWeight: 700,
                      padding: "1px 4px",
                      borderRadius: 3,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      textAlign: "left",
                      lineHeight: 1.25,
                    }}>{prefix}{label}</div>
                  );
                })}
                {dayEntries.length > maxBadges && (
                  <div style={{fontSize:8,color:C.textSub,fontWeight:600,paddingLeft:4}}>+{dayEntries.length-maxBadges}件</div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 凡例（現場色） */}
      {sites.length > 1 && (
        <div style={{display:"flex",flexWrap:"wrap",gap:5,marginBottom:10,padding:"0 4px"}}>
          <span style={{fontSize:10,color:C.textSub,fontWeight:700,letterSpacing:1,alignSelf:"center"}}>現場:</span>
          {sites.map(s => {
            const sc = siteColors[s.id];
            return (
              <div key={s.id} style={{
                display:"flex",alignItems:"center",gap:4,
                fontSize:10,
                color:sc,
                background:sc+"22",
                padding:"3px 8px",
                borderRadius:4,
                fontWeight:700,
              }}>
                <span style={{width:6,height:6,borderRadius:"50%",background:sc,display:"inline-block"}}/>
                <span>{s.name.slice(0,1)} {s.name}</span>
              </div>
            );
          })}
        </div>
      )}
      {/* タイプ凡例 */}
      <div style={{display:"flex",flexWrap:"wrap",gap:5,marginBottom:12,padding:"0 4px"}}>
        <span style={{fontSize:10,color:C.textSub,fontWeight:700,letterSpacing:1,alignSelf:"center"}}>記号:</span>
        <div style={{fontSize:10,color:C.textSub,background:C.bgCard,padding:"3px 8px",borderRadius:4,fontWeight:600}}>
          <b style={{color:C.text}}>3人</b>=予定人工 /
          <b style={{color:C.text}}>立</b>=立会 /
          <b style={{color:C.text}}>抜</b>=抜け /
          <b style={{color:C.text}}>休</b>=休み
        </div>
      </div>

      {loading && <div style={{textAlign:"center",color:C.textSub,fontSize:11,padding:8}}>⏳ カレンダー読み込み中...</div>}

      {/* 今月の予定メモ一覧 */}
      <MonthEventList
        sites={sites}
        siteColors={siteColors}
        eventsBySite={eventsBySite}
        y={y} m={m} today={today}
        onSelectDate={setSelectedDate}
      />

      {/* 日付タップ時: 現場選択ピッカー */}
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
// 日付タップ時の現場選択ピッカー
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
                      if (!info) return null;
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
// 月切替ピル式ナビ（Googleカレンダー風、横スクロール）
// ─────────────────────────────────────────────────────────
function MonthPillNav({ viewYM, setViewYM }) {
  const [y, m] = parseYM(viewYM);
  const now = new Date();
  const currentY = now.getFullYear();
  const currentM = now.getMonth();

  // 今月を左端に、未来月を右に並べる（計13ヶ月分）
  const months = useMemo(() => {
    const list = [];
    for (let i = 0; i <= 12; i++) {
      const d = new Date(currentY, currentM + i, 1);
      list.push({
        key: ymStr(d.getFullYear(), d.getMonth()),
        y: d.getFullYear(),
        m: d.getMonth(),
      });
    }
    return list;
  }, [currentY, currentM]);

  // 選択中の月を中央に見えるように、初期スクロール
  const scrollRef = useState(null);

  return (
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10,padding:"4px 2px"}}>
      {/* 年月見出し */}
      <div style={{fontSize:20,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",flexShrink:0,paddingLeft:4}}>
        {m+1}月
        {y !== currentY && <span style={{fontSize:12,color:C.textSub,marginLeft:4,fontWeight:600}}>{y}</span>}
      </div>
      {/* 月ピル（年の境界には年マーカーを挟む） */}
      <div style={{
        flex:1,
        display:"flex",
        gap:6,
        overflowX:"auto",
        paddingBottom:4,
        scrollbarWidth:"none",
        msOverflowStyle:"none",
      }}>
        {months.map(({ key, y: py, m: pm }, idx) => {
          const active = key === viewYM;
          const isCurrentMonth = py === currentY && pm === currentM;
          const showYearMarker = idx > 0 && months[idx-1].y !== py;
          return (
            <span key={key} style={{display:"flex",gap:6,flexShrink:0}}>
              {showYearMarker && (
                <div style={{
                  flexShrink: 0,
                  padding: "6px 14px",
                  borderRadius: 18,
                  background: "transparent",
                  border: `1px solid ${C.border}`,
                  color: C.textSub,
                  fontSize: 12,
                  fontWeight: 600,
                  fontFamily: "'JetBrains Mono',monospace",
                  letterSpacing: 1,
                  lineHeight: 1.2,
                }}>{py}</div>
              )}
              <button onClick={()=>setViewYM(key)}
                style={{
                  flexShrink: 0,
                  padding: "6px 14px",
                  borderRadius: 18,
                  background: active ? C.blue : "transparent",
                  border: `1px solid ${active ? C.blue : C.border}`,
                  color: active ? "#fff" : isCurrentMonth ? C.gold : C.text,
                  fontSize: 12,
                  fontWeight: active ? 700 : 500,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                  lineHeight: 1.2,
                }}>
                {pm+1}月
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 計画メーター（自己完結、現場ごと）
// ─────────────────────────────────────────────────────────
function PlanMeter({ site, siteColor, ownerData, events, today }) {
  if (!site) return null;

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
    <div style={{
      background: C.bgCard,
      border: `1px solid ${C.border}`,
      borderLeft: `4px solid ${siteColor || C.gold}`,
      borderRadius: 12,
      padding: 14,
      marginBottom: 10,
    }}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
        <div style={{fontSize:16,fontWeight:700,color:C.text}}>{site.name}</div>
        <div style={{fontSize:10,color:C.textSub}}>{site.category || "現場"}</div>
      </div>
      {site.address && <div style={{fontSize:11,color:C.textSub,marginBottom:10}}>📍 {site.address}</div>}

      {/* 進捗バー（消化+計画+未計画の積み上げ） */}
      <div style={{height:14,background:C.border,borderRadius:7,overflow:"hidden",display:"flex",marginBottom:10,marginTop:4}}>
        <div style={{width:`${consumedPct}%`,background:`linear-gradient(90deg,${C.green},${C.green}cc)`,transition:"width .3s"}}/>
        <div style={{width:`${plannedPct}%`,background:`linear-gradient(90deg,${C.gold}aa,${C.gold}55)`,transition:"width .3s"}}/>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6}}>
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
    <div style={{background:C.bgDeep,borderRadius:8,padding:"8px 4px",textAlign:"center",border:`1px solid ${C.border}`}}>
      <div style={{fontSize:9,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:2}}>{label}</div>
      <div style={{fontSize:14,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
        {value}
        <span style={{fontSize:8,color:C.textSub,marginLeft:1}}>人</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 今月の予定メモ一覧
// ─────────────────────────────────────────────────────────
function MonthEventList({ sites, siteColors, eventsBySite, y, m, today, onSelectDate }) {
  const monthPrefix = `${y}-${String(m+1).padStart(2,"0")}-`;
  // 全現場の予定を平坦化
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
        allEvents.map(({ date, site, ev }, idx) => {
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
                <div style={{fontSize:9,color:d.getDay()===0?C.red:d.getDay()===6?C.blue:C.textSub,fontWeight:700}}>({dowName})</div>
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
                    if (!info) return null;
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
  const [types, setTypes] = useState(() => getTypes(existing));
  const [note, setNote] = useState(existing?.note || "");
  const [ninStr, setNinStr] = useState(() => {
    if (existing && typeof existing.plannedNin === "number" && existing.plannedNin > 0) return String(existing.plannedNin);
    return "";
  });

  const canWork = canWorkWithTypes(types);
  const nonWorkLabel = types
    .map(t => getEventTypeInfo(t))
    .filter(info => info && !info.canWork)
    .map(info => info.label)
    .join(" / ");

  const d = new Date(date);
  const dowName = ["日","月","火","水","木","金","土"][d.getDay()];

  const toggleType = (id) => {
    setTypes(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleSave = () => {
    const num = canWork ? (parseFloat(ninStr) || 0) : 0;
    if (types.length === 0 && num === 0) {
      if (existing) {
        onRemove();
      } else {
        onClose();
      }
      return;
    }
    onSave(types, note, num);
  };

  return (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.85)",zIndex:110,display:"flex",alignItems:"flex-end",justifyContent:"center",padding:0}}>
      <div onClick={e=>e.stopPropagation()}
        style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderTop:`4px solid ${siteColor || C.gold}`,padding:"20px 18px 24px",maxHeight:"85vh",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
          <div>
            <div style={{fontSize:11,color:siteColor || C.gold,letterSpacing:1,fontWeight:700,marginBottom:2}}>{siteName}</div>
            <div style={{fontSize:20,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
              {date} ({dowName})
            </div>
          </div>
          <button onClick={onClose}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:14,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>✕</button>
        </div>

        {/* 予定人工数（作業できる日のみ入力） */}
        {canWork && (
          <div style={{marginBottom:16}}>
            <label style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700,marginBottom:8,display:"block"}}>
              👷 予定人工（通常作業）
            </label>
            <div style={{display:"flex",alignItems:"center",gap:8}}>
              <input type="number" step="0.5" min="0" value={ninStr} onChange={e=>setNinStr(e.target.value)}
                placeholder="0"
                style={{flex:1,background:C.bgDeep,border:`1.5px solid ${C.gold}40`,borderRadius:10,padding:"14px",fontSize:28,color:C.gold,outline:"none",boxSizing:"border-box",fontFamily:"'JetBrains Mono',monospace",textAlign:"center",fontWeight:800}}/>
              <span style={{fontSize:14,color:C.textSub,fontWeight:700}}>人工</span>
            </div>
            <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}>
              {[0.5, 1, 2, 3, 4, 5].map(n => (
                <button key={n} onClick={()=>setNinStr(String(n))}
                  style={{flex:1,background:ninStr===String(n)?C.gold+"33":C.bgDeep,border:`1px solid ${ninStr===String(n)?C.gold+"80":C.border}`,color:ninStr===String(n)?C.gold:C.textSub,fontSize:13,fontWeight:700,padding:"8px",borderRadius:8,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace"}}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {!canWork && (
          <div style={{marginBottom:16,background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:12,color:C.textSub,textAlign:"center"}}>
            🚫 {nonWorkLabel} の日は作業なし（0人工）
          </div>
        )}

        {/* 特別な日の切替（オプション） */}
        <div style={{marginBottom:14}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>
            特別な日の場合（任意）
          </label>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:6}}>
            {EVENT_TYPES.map(t => {
              const selected = types.includes(t.id);
              return (
                <button key={t.id} onClick={()=>toggleType(t.id)}
                  style={{
                    background: selected ? t.color+"33" : C.bgDeep,
                    border: `1.5px solid ${selected ? t.color : C.border}`,
                    borderRadius: 10,
                    padding: "10px 6px",
                    fontSize: 12,
                    fontWeight: selected ? 700 : 500,
                    color: selected ? t.color : C.textSub,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    textAlign: "center",
                    display:"flex",
                    flexDirection:"column",
                    alignItems:"center",
                    gap:3,
                  }}>
                  <span style={{fontSize:18,lineHeight:1}}>{t.icon}</span>
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{marginBottom:16}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>メモ（任意）</label>
          <textarea value={note} onChange={e=>setNote(e.target.value)} rows={3}
            placeholder={types.includes("inspection") ? "例: 10:00 基礎屋さん立ち会い" : "例: 応援で田中さん1人追加"}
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
