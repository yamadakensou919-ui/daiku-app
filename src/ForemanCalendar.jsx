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

// 既存データ(type: string) と 新データ(types: array) 両対応
function getTypes(ev) {
  if (!ev) return [];
  if (Array.isArray(ev.types) && ev.types.length > 0) return ev.types;
  if (ev.type) return [ev.type];
  return [];
}

// 複数タイプで作業できる日かを判定（leave / holiday のどれかが含まれると作業不可）
function canWorkWithTypes(types) {
  if (!types || types.length === 0) return true;
  return !types.some(t => {
    const info = getEventTypeInfo(t);
    return info.canWork === false;
  });
}

// 表示用の主色（最初に見つかった非グレーのタイプの色、優先: 立会 > 抜け > 休み > 予定あり）
function getPrimaryColor(types) {
  if (!types || types.length === 0) return null;
  // 優先度順
  const priority = ["inspection", "leave", "holiday", "onsite"];
  for (const p of priority) {
    if (types.includes(p)) return getEventTypeInfo(p).color;
  }
  return getEventTypeInfo(types[0]).color;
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
  const [selectedSiteId, setSelectedSiteId] = useState(sites?.[0]?.id || "");
  const now = new Date();
  const [viewYM, setViewYM] = useState(ymStr(now.getFullYear(), now.getMonth()));
  const [events, setEvents] = useState({});
  const [otherEventsByDate, setOtherEventsByDate] = useState({}); // {date: [{site, ev}]}
  const [selectedDate, setSelectedDate] = useState(null);
  const [loading, setLoading] = useState(true);

  const siteIdsKey = sites.map(s => s.id).join(",");

  // 現場ごとの色マップ（selectedSiteId は含まない、他現場のみ）
  const siteColors = useMemo(() => {
    const map = {};
    sites.filter(s => s.id !== selectedSiteId).forEach((s, i) => {
      map[s.id] = SITE_PALETTE[i % SITE_PALETTE.length];
    });
    return map;
  }, [siteIdsKey, selectedSiteId]);

  useEffect(() => {
    if (!selectedSiteId && sites?.length > 0) setSelectedSiteId(sites[0].id);
  }, [sites]);

  // 選択現場のカレンダー購読
  useEffect(() => {
    if (!selectedSiteId) { setEvents({}); setLoading(false); return; }
    setLoading(true);
    const q = query(collection(db, "siteCalendar"), where("siteId", "==", selectedSiteId));
    const unsub = onSnapshot(q, (snap) => {
      const map = {};
      snap.forEach(d => {
        const data = d.data();
        if (data?.date) map[data.date] = data;
      });
      setEvents(map);
      setLoading(false);
    }, (err) => {
      console.error("calendar sub failed:", err);
      setLoading(false);
    });
    return unsub;
  }, [selectedSiteId]);

  // 他現場のカレンダー購読（ブッキング確認用）
  useEffect(() => {
    const otherSites = sites.filter(s => s.id !== selectedSiteId);
    if (otherSites.length === 0) { setOtherEventsByDate({}); return; }

    const bySite = {}; // siteId -> { site, events }
    const unsubs = otherSites.map(site => {
      bySite[site.id] = { site, events: {} };
      const q = query(collection(db, "siteCalendar"), where("siteId", "==", site.id));
      return onSnapshot(q, (snap) => {
        const siteEvents = {};
        snap.forEach(d => { const data = d.data(); if (data?.date) siteEvents[data.date] = data; });
        bySite[site.id] = { site, events: siteEvents };
        // 平坦化して日付ごとにまとめる
        const byDate = {};
        Object.values(bySite).forEach(({site: s, events: evs}) => {
          Object.values(evs).forEach(ev => {
            if (!byDate[ev.date]) byDate[ev.date] = [];
            byDate[ev.date].push({ site: s, ev });
          });
        });
        setOtherEventsByDate(byDate);
      });
    });
    return () => unsubs.forEach(u => u());
  }, [selectedSiteId, siteIdsKey]);

  const [y, m] = parseYM(viewYM);
  const dim = daysInMonth(y, m);
  const firstDow = new Date(y, m, 1).getDay();
  const today = todayStr();
  const site = sites.find(s => s.id === selectedSiteId);

  // 目標人工
  const targetDays = site ? calcTargetDays(site.contract) : 0;

  // 消化済み人工（attendance から）
  const consumed = useMemo(() => {
    if (!site) return 0;
    const attendance = ownerData?.attendance || {};
    let sum = 0;
    Object.values(attendance).forEach(day => {
      (day.employees||[]).forEach(r => { if (r.siteId === site.id) sum += (+r.hours || 0); });
      (day.subcontractors||[]).forEach(r => { if (r.siteId === site.id) sum += (+r.count || 0); });
    });
    return Math.round(sum * 10) / 10;
  }, [site, ownerData]);

  // カレンダーに計画済みの人工合計（今日以降の未来分のみ）
  const planned = useMemo(() => {
    let sum = 0;
    Object.values(events).forEach(ev => {
      if (ev.date >= today && (+ev.plannedNin) > 0) sum += +ev.plannedNin;
    });
    return Math.round(sum * 10) / 10;
  }, [events, today]);

  const remaining = Math.max(0, targetDays - consumed);
  const unplanned = Math.round((remaining - planned) * 10) / 10;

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

  const saveEvent = async (date, types, note, plannedNin) => {
    if (!selectedSiteId) return;
    if (!types || types.length === 0) {
      // タイプ未選択は削除扱い
      return removeEvent(date);
    }
    const id = `${selectedSiteId}_${date}`;
    const canWork = canWorkWithTypes(types);
    try {
      await setDoc(doc(db, "siteCalendar", id), {
        siteId: selectedSiteId,
        date,
        types,                      // 新フィールド（配列）
        type: types[0],             // 旧フィールドも入れて後方互換
        note: note || "",
        plannedNin: canWork ? (+plannedNin || 0) : 0,
        by: byRole,
        byUid: user?.uid || "",
        updatedAt: Date.now(),
      });
      setSelectedDate(null);
    } catch (e) {
      console.error(e);
      alert("保存に失敗しました: " + (e.message || e.code));
    }
  };

  const removeEvent = async (date) => {
    if (!selectedSiteId) return;
    const id = `${selectedSiteId}_${date}`;
    try {
      await deleteDoc(doc(db, "siteCalendar", id));
      setSelectedDate(null);
    } catch (e) {
      console.error(e);
      alert("削除に失敗しました: " + (e.message || e.code));
    }
  };

  if (!selectedSiteId) {
    return (
      <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
        <div style={{fontSize:28,marginBottom:8}}>🏗</div>
        <div style={{fontSize:13}}>現場を選択してください</div>
      </div>
    );
  }

  return (
    <div>
      {/* 現場セレクター */}
      {sites.length > 1 && (
        <div style={{marginBottom:12}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>現場</label>
          <select value={selectedSiteId} onChange={e=>setSelectedSiteId(e.target.value)}
            style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:14,color:C.text,outline:"none",fontFamily:"inherit"}}>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      )}

      {/* 計画メーター */}
      <PlanMeter
        site={site}
        targetDays={targetDays}
        consumed={consumed}
        planned={planned}
        unplanned={unplanned}
      />

      {/* 月ナビ */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12,background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:12,padding:"8px 10px",gap:8}}>
        <button onClick={()=>changeMonth(-1)}
          style={{background:C.bgDeep,border:`1px solid ${C.border}`,color:C.gold,fontSize:18,fontWeight:700,padding:"8px 14px",borderRadius:9,cursor:"pointer",lineHeight:1,fontFamily:"inherit"}}>‹</button>
        <div style={{flex:1,textAlign:"center"}}>
          <div style={{fontSize:16,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
            {y}年{m+1}月
          </div>
          {ymStr(y, m) !== ymStr(new Date().getFullYear(), new Date().getMonth()) && (
            <button onClick={()=>{ const n = new Date(); setViewYM(ymStr(n.getFullYear(), n.getMonth())); }}
              style={{background:"transparent",border:"none",color:C.gold,fontSize:10,fontWeight:700,padding:"2px 8px",cursor:"pointer",fontFamily:"inherit",marginTop:3,letterSpacing:1}}>
              ↩ 今月へ
            </button>
          )}
        </div>
        <button onClick={()=>changeMonth(1)}
          style={{background:C.bgDeep,border:`1px solid ${C.border}`,color:C.gold,fontSize:18,fontWeight:700,padding:"8px 14px",borderRadius:9,cursor:"pointer",lineHeight:1,fontFamily:"inherit"}}>›</button>
      </div>

      {/* カレンダーグリッド */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:6,marginBottom:12}}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:2,marginBottom:4}}>
          {["日","月","火","水","木","金","土"].map((d,i)=>(
            <div key={d} style={{
              textAlign:"center",
              fontSize:12,
              color:i===0?C.red:i===6?C.blue:C.textSub,
              fontWeight:800,
              padding:"8px 0",
              background:i===0?C.red+"10":i===6?C.blue+"10":"transparent",
              borderRadius:6,
              letterSpacing:1,
            }}>{d}</div>
          ))}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:2}}>
          {grid.map((d, idx) => {
            if (d === null) return <div key={`e${idx}`} style={{aspectRatio:"1",background:"transparent"}}/>;
            const date = dateStr(y, m, d);
            const dow = idx % 7;
            const isToday = date === today;
            const ev = events[date];
            const types = getTypes(ev);
            const primaryColor = getPrimaryColor(types);
            const nin = ev && (+ev.plannedNin > 0) ? +ev.plannedNin : 0;
            const others = otherEventsByDate[date] || [];
            // 週末の薄い背景
            const weekendTint = !primaryColor && !isToday
              ? (dow === 0 ? C.red + "0d" : dow === 6 ? C.blue + "0d" : C.bgDeep)
              : null;
            return (
              <button
                key={date}
                onClick={()=>setSelectedDate(date)}
                style={{
                  minHeight: 92,
                  background: primaryColor
                    ? `linear-gradient(145deg, ${primaryColor}22, ${primaryColor}40)`
                    : isToday ? C.gold + "10" : (weekendTint || C.bgDeep),
                  border: `1px solid ${primaryColor ? primaryColor + "80" : C.border}`,
                  borderRadius: 10,
                  cursor: "pointer",
                  position: "relative",
                  padding: "6px 5px 5px",
                  fontFamily: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "stretch",
                  justifyContent: "flex-start",
                  color: dow === 0 ? C.red : dow === 6 ? C.blue : C.text,
                  overflow: "hidden",
                  gap: 3,
                }}
              >
                {/* 他現場ドット: 右上の角 */}
                {others.length > 0 && (
                  <div style={{position:"absolute",top:6,right:6,display:"flex",gap:2,alignItems:"center"}}>
                    {others.slice(0, 3).map(({ site }) => (
                      <span key={site.id}
                        title={site.name}
                        style={{width:6,height:6,borderRadius:"50%",background:siteColors[site.id] || C.textSub,display:"inline-block"}}/>
                    ))}
                    {others.length > 3 && (
                      <span style={{fontSize:8,color:C.textSub,lineHeight:1,fontWeight:700}}>+{others.length-3}</span>
                    )}
                  </div>
                )}

                {/* 日付: 左上に大きく（iPhoneカレンダー風） */}
                {isToday ? (
                  <div style={{
                    width: 26, height: 26,
                    display:"flex",alignItems:"center",justifyContent:"center",
                    background: C.gold,
                    borderRadius: "50%",
                    fontSize: 14, fontWeight: 800,
                    color: C.bgDeep,
                    fontFamily: "'JetBrains Mono',monospace",
                    marginLeft: 2, marginTop: 1,
                  }}>{d}</div>
                ) : (
                  <div style={{
                    fontSize: 18,
                    fontWeight: 700,
                    lineHeight: 1,
                    fontFamily: "'JetBrains Mono',monospace",
                    textAlign: "left",
                    paddingLeft: 4,
                    paddingTop: 2,
                  }}>{d}</div>
                )}

                {/* タイプアイコン: 中央に大きく */}
                {types.length > 0 && (
                  <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:3,flex:1,lineHeight:1}}>
                    {types.map(t => (
                      <span key={t} style={{fontSize: 18, lineHeight:1}}>{getEventTypeInfo(t).icon}</span>
                    ))}
                  </div>
                )}

                {/* 人工数: 下部バッジ（横いっぱい） */}
                {nin > 0 && (
                  <div style={{
                    fontSize: 12,
                    fontWeight: 800,
                    color: C.gold,
                    background: C.gold + "22",
                    padding: "3px 4px",
                    borderRadius: 5,
                    lineHeight: 1.1,
                    fontFamily: "'JetBrains Mono',monospace",
                    textAlign: "center",
                  }}>
                    {nin}<span style={{fontSize:9,marginLeft:1,fontWeight:600}}>人</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* タイプ凡例 */}
      <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:8}}>
        {EVENT_TYPES.map(t => (
          <div key={t.id} style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:C.textSub,background:C.bgCard,padding:"4px 10px",borderRadius:8,border:`1px solid ${C.border}`}}>
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </div>
        ))}
      </div>

      {/* 他現場凡例（複数現場担当時のみ） */}
      {sites.length > 1 && (
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:12,alignItems:"center"}}>
          <span style={{fontSize:10,color:C.textSub,fontWeight:700,letterSpacing:1}}>他現場:</span>
          {sites.filter(s => s.id !== selectedSiteId).map(s => (
            <div key={s.id} style={{display:"flex",alignItems:"center",gap:4,fontSize:10,color:C.textSub,background:C.bgCard,padding:"3px 8px",borderRadius:6,border:`1px solid ${C.border}`}}>
              <span style={{width:7,height:7,borderRadius:2,background:siteColors[s.id],display:"inline-block"}}/>
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      )}

      {loading && <div style={{textAlign:"center",color:C.textSub,fontSize:11,padding:8}}>⏳ カレンダー読み込み中...</div>}

      {/* 今月の予定メモ一覧 */}
      <MonthEventList events={events} y={y} m={m} today={today} onSelectDate={setSelectedDate} />

      {/* 編集モーダル */}
      {selectedDate && (
        <EventEditor
          date={selectedDate}
          existing={events[selectedDate]}
          onSave={saveEvent}
          onRemove={removeEvent}
          onClose={()=>setSelectedDate(null)}
          suggestedNin={Math.max(0, unplanned)}
          otherSiteEvents={otherEventsByDate[selectedDate] || []}
          siteColors={siteColors}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 計画メーター（目標・消化・計画・未計画）
// ─────────────────────────────────────────────────────────
function PlanMeter({ site, targetDays, consumed, planned, unplanned }) {
  if (!site) return null;
  const total = targetDays || 1;
  const consumedPct = Math.min(100, (consumed / total) * 100);
  const plannedPct = Math.min(100 - consumedPct, (planned / total) * 100);
  const isOver = unplanned < 0;

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:12}}>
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
function MonthEventList({ events, y, m, today, onSelectDate }) {
  const monthPrefix = `${y}-${String(m+1).padStart(2,"0")}-`;
  const monthEvents = Object.values(events)
    .filter(ev => ev.date && ev.date.startsWith(monthPrefix))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
        <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>今月の予定</div>
        <div style={{fontSize:10,color:C.textSub,fontWeight:700}}>
          {monthEvents.length}件
        </div>
      </div>

      {monthEvents.length === 0 ? (
        <div style={{textAlign:"center",padding:"20px 0",color:C.textSub,fontSize:12}}>
          <div style={{fontSize:24,marginBottom:4}}>🗒</div>
          <div>予定はまだありません</div>
          <div style={{fontSize:10,marginTop:4}}>カレンダーの日付をタップして登録できます</div>
        </div>
      ) : (
        monthEvents.map(ev => {
          const types = getTypes(ev);
          const primaryColor = getPrimaryColor(types) || C.textSub;
          const d = new Date(ev.date);
          const dowName = ["日","月","火","水","木","金","土"][d.getDay()];
          const isPast = ev.date < today;
          const isToday = ev.date === today;
          const nin = +ev.plannedNin || 0;
          return (
            <button key={ev.date} onClick={()=>onSelectDate(ev.date)}
              style={{
                width:"100%",
                display:"flex",alignItems:"flex-start",gap:12,
                background: isToday ? primaryColor+"15" : C.bgDeep,
                border: `1px solid ${isToday ? primaryColor+"80" : C.border}`,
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
                <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:4,flexWrap:"wrap"}}>
                  {types.map(t => {
                    const info = getEventTypeInfo(t);
                    return (
                      <span key={t} style={{display:"inline-flex",alignItems:"center",gap:3,background:info.color+"22",color:info.color,fontSize:11,fontWeight:700,padding:"2px 8px",borderRadius:6}}>
                        <span>{info.icon}</span>
                        <span>{info.label}</span>
                      </span>
                    );
                  })}
                  {nin > 0 && (
                    <span style={{fontSize:11,background:C.gold+"22",color:C.gold,fontWeight:800,padding:"2px 8px",borderRadius:6,letterSpacing:0.5,fontFamily:"'JetBrains Mono',monospace"}}>
                      {nin}人工
                    </span>
                  )}
                  {isToday && <span style={{fontSize:9,background:C.gold,color:C.bgDeep,fontWeight:800,padding:"1px 6px",borderRadius:4,letterSpacing:1}}>TODAY</span>}
                </div>
                {ev.note ? (
                  <div style={{fontSize:12,color:C.text,lineHeight:1.5,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>
                    {ev.note}
                  </div>
                ) : (
                  <div style={{fontSize:11,color:C.textSub,fontStyle:"italic"}}>（メモなし）</div>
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
function EventEditor({ date, existing, onSave, onRemove, onClose, suggestedNin = 0, otherSiteEvents = [], siteColors = {} }) {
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
    onSave(date, types, note, num);
  };

  return (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center",padding:0}}>
      <div onClick={e=>e.stopPropagation()}
        style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderBottom:"none",padding:"20px 18px 24px",maxHeight:"85vh",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
          <div>
            <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>日付編集</div>
            <div style={{fontSize:20,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
              {date} ({dowName})
            </div>
          </div>
          <button onClick={onClose}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:14,padding:"6px 12px",borderRadius:8,cursor:"pointer"}}>✕</button>
        </div>

        {/* 他現場の予定（ブッキング確認用） */}
        {otherSiteEvents.length > 0 && (
          <div style={{marginBottom:14,background:C.bgDeep,border:`1px solid ${C.orange}40`,borderLeft:`3px solid ${C.orange}`,borderRadius:10,padding:"10px 12px"}}>
            <div style={{fontSize:10,color:C.orange,letterSpacing:1,fontWeight:700,marginBottom:6}}>
              ⚠ この日の他現場の予定
            </div>
            {otherSiteEvents.map(({ site, ev }, idx) => {
              const otherTypes = getTypes(ev);
              const otherNin = +ev.plannedNin || 0;
              const color = siteColors[site.id] || C.textSub;
              return (
                <div key={idx} style={{display:"flex",alignItems:"flex-start",gap:8,padding:"6px 0",borderTop: idx > 0 ? `1px dashed ${C.border}` : "none"}}>
                  <span style={{width:8,height:8,borderRadius:2,background:color,display:"inline-block",flexShrink:0,marginTop:5}}/>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:12,fontWeight:700,color:C.text,marginBottom:2}}>{site.name}</div>
                    <div style={{display:"flex",alignItems:"center",gap:4,flexWrap:"wrap"}}>
                      {otherTypes.map(t => {
                        const info = getEventTypeInfo(t);
                        return (
                          <span key={t} style={{display:"inline-flex",alignItems:"center",gap:3,background:info.color+"22",color:info.color,fontSize:10,fontWeight:700,padding:"1px 6px",borderRadius:4}}>
                            <span>{info.icon}</span><span>{info.label}</span>
                          </span>
                        );
                      })}
                      {otherNin > 0 && (
                        <span style={{fontSize:10,background:C.gold+"22",color:C.gold,fontWeight:800,padding:"1px 6px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace"}}>
                          {otherNin}人工
                        </span>
                      )}
                    </div>
                    {ev.note && (
                      <div style={{fontSize:10,color:C.textSub,marginTop:3,lineHeight:1.4,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>
                        📝 {ev.note}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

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
                    display:"flex",
                    alignItems:"center",
                    gap:8,
                  }}>
                  <span style={{
                    display:"inline-flex",alignItems:"center",justifyContent:"center",
                    width:18,height:18,borderRadius:4,
                    border:`1.5px solid ${selected?t.color:C.border}`,
                    background: selected ? t.color : "transparent",
                    color: C.bgDeep, fontSize:12, fontWeight:900, lineHeight:1,
                  }}>{selected ? "✓" : ""}</span>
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

        {/* 予定人工数（作業できる組み合わせのみ） */}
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
            {/* クイック選択ボタン */}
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
            <button onClick={()=>onRemove(date)}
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
