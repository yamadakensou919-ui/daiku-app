import { useEffect, useMemo, useState } from "react";
import { db, collection, query, where, onSnapshot } from "./firebase";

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

const EVENT_TYPES = [
  { id: "inspection", label: "立ち会い", color: "#e26969", icon: "🔴", canWork: true  },
  { id: "leave",      label: "抜ける",   color: "#5ba8d4", icon: "🔵", canWork: false },
  { id: "holiday",    label: "休み",     color: "#6b7389", icon: "⚪️", canWork: false },
];

function getEventTypeInfo(id) {
  return EVENT_TYPES.find(t => t.id === id) || null;
}

function getTypes(ev) {
  if (!ev) return [];
  let types = [];
  if (Array.isArray(ev.types) && ev.types.length > 0) types = ev.types;
  else if (ev.type) types = [ev.type];
  return types.filter(t => t !== "onsite" && getEventTypeInfo(t));
}

function dateStrFromDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function todayStr() {
  return dateStrFromDate(new Date());
}

function addDays(dateStr, delta) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + delta);
  return dateStrFromDate(d);
}

function dayLabel(dateStr, today) {
  if (dateStr === today) return "今日";
  if (dateStr === addDays(today, 1)) return "明日";
  if (dateStr === addDays(today, 2)) return "明後日";
  const d = new Date(dateStr);
  return `${d.getMonth()+1}/${d.getDate()}`;
}

function getDow(dateStr) {
  return ["日","月","火","水","木","金","土"][new Date(dateStr).getDay()];
}

/**
 * ホーム画面：今日と近日予定、担当現場の進捗サマリー
 *
 * props:
 *   sites: Array - 担当現場
 *   user: Firebase user
 *   ownerData: 親方データ全体
 */
export default function ForemanHome({ sites, user, ownerData }) {
  const [eventsBySite, setEventsBySite] = useState({});
  const siteIdsKey = sites.map(s => s.id).join(",");

  // 全現場のイベントを購読
  useEffect(() => {
    if (!sites || sites.length === 0) { setEventsBySite({}); return; }
    const unsubs = sites.map(site => {
      const q = query(collection(db, "siteCalendar"), where("siteId", "==", site.id));
      return onSnapshot(q, (snap) => {
        const map = {};
        snap.forEach(d => { const data = d.data(); if (data?.date) map[data.date] = data; });
        setEventsBySite(prev => ({ ...prev, [site.id]: map }));
      }, (err) => console.warn("home sub failed:", err));
    });
    return () => unsubs.forEach(u => u());
  }, [siteIdsKey]);

  const today = todayStr();

  // 今日〜4日間の予定
  const upcomingDates = useMemo(() => {
    const arr = [];
    for (let i = 0; i < 5; i++) arr.push(addDays(today, i));
    return arr;
  }, [today]);

  if (!sites || sites.length === 0) {
    return (
      <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"40px 20px",textAlign:"center",color:C.textSub}}>
        <div style={{fontSize:40,marginBottom:12}}>🏗</div>
        <div style={{fontSize:14,marginBottom:4,color:C.text}}>担当現場がまだありません</div>
        <div style={{fontSize:11}}>親方に担当現場を割り当ててもらってください</div>
      </div>
    );
  }

  return (
    <div>
      {/* 近日予定 */}
      <div style={{marginBottom:16}}>
        {upcomingDates.map((date, idx) => (
          <DayCard
            key={date}
            date={date}
            sites={sites}
            eventsBySite={eventsBySite}
            today={today}
            isPrimary={idx === 0}
          />
        ))}
      </div>

      {/* 担当現場の進捗 */}
      <div style={{marginTop:20,marginBottom:10}}>
        <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700,padding:"0 4px 8px"}}>
          担当現場の進捗
        </div>
      </div>
      {sites.map(site => (
        <SiteProgress
          key={site.id}
          site={site}
          events={eventsBySite[site.id] || {}}
          ownerData={ownerData}
          today={today}
        />
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 1日分カード
// ─────────────────────────────────────────────────────────
function DayCard({ date, sites, eventsBySite, today, isPrimary }) {
  const label = dayLabel(date, today);
  const dow = getDow(date);
  const isToday = date === today;

  // この日の全現場の予定
  const siteEvents = sites.map(site => {
    const ev = eventsBySite[site.id]?.[date] || null;
    const types = getTypes(ev);
    const nin = ev ? (+ev.plannedNin || 0) : 0;
    return { site, ev, types, nin };
  });

  const hasAnyEvent = siteEvents.some(x => x.ev);
  const totalNin = siteEvents.reduce((s, x) => s + x.nin, 0);
  const hasInspection = siteEvents.some(x => x.types.includes("inspection"));

  // メインカード以外で予定なしなら表示を控えめに
  if (!isPrimary && !hasAnyEvent) {
    return (
      <div style={{
        background: C.bgCard,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: "8px 12px",
        marginBottom: 6,
        display: "flex",
        alignItems: "center",
        gap: 10,
        opacity: 0.6,
      }}>
        <div style={{minWidth:50,fontSize:11,color:C.textSub,fontWeight:700}}>
          {label} <span style={{fontSize:10,color:C.textSub}}>({dow})</span>
        </div>
        <div style={{fontSize:11,color:C.textSub,flex:1}}>予定なし</div>
      </div>
    );
  }

  return (
    <div style={{
      background: isPrimary ? `linear-gradient(135deg, ${C.gold}10, ${C.bgCard})` : C.bgCard,
      border: `1px solid ${isPrimary ? C.gold + "60" : C.border}`,
      borderRadius: 12,
      padding: isPrimary ? "14px 14px 12px" : "10px 12px",
      marginBottom: 8,
    }}>
      {/* ヘッダー */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom: isPrimary ? 10 : 6}}>
        <div style={{display:"flex",alignItems:"baseline",gap:8}}>
          <div style={{fontSize: isPrimary ? 18 : 14, fontWeight: 800, color: isPrimary ? C.gold : C.text}}>
            {label}
          </div>
          <div style={{fontSize: isPrimary ? 12 : 11, color:C.textSub, fontFamily:"'JetBrains Mono',monospace"}}>
            {date.slice(5).replace("-","/")} ({dow})
          </div>
        </div>
        {totalNin > 0 && (
          <div style={{
            fontSize: isPrimary ? 13 : 11,
            fontWeight: 800,
            color: C.gold,
            background: C.gold + "22",
            padding: "3px 10px",
            borderRadius: 6,
            fontFamily: "'JetBrains Mono',monospace",
          }}>
            計 {totalNin.toFixed(1)}人
          </div>
        )}
      </div>

      {hasInspection && isPrimary && (
        <div style={{fontSize:11,color:C.red,fontWeight:700,marginBottom:8,background:C.redDk,padding:"4px 10px",borderRadius:6,display:"inline-block"}}>
          ⚠ 立ち会いあり
        </div>
      )}

      {/* 現場別の予定 */}
      <div style={{display:"flex",flexDirection:"column",gap:6}}>
        {siteEvents.map(({ site, ev, types, nin }) => (
          <SiteDayRow key={site.id} site={site} ev={ev} types={types} nin={nin} isPrimary={isPrimary} />
        ))}
      </div>
    </div>
  );
}

function SiteDayRow({ site, ev, types, nin, isPrimary }) {
  const hasType = types.length > 0;
  const primaryType = hasType ? getEventTypeInfo(types[0]) : null;
  const borderColor = primaryType ? primaryType.color : (nin > 0 ? C.gold : C.textSub);

  if (!ev) {
    // 予定なし
    return (
      <div style={{
        display:"flex",alignItems:"center",gap:10,
        padding: isPrimary ? "8px 10px" : "6px 10px",
        background: C.bgDeep,
        borderLeft: `3px solid ${C.border}`,
        borderRadius: 6,
      }}>
        <div style={{fontSize: isPrimary ? 13 : 12, fontWeight:600, color:C.textSub, flex:1}}>{site.name}</div>
        <div style={{fontSize:10,color:C.textSub,fontStyle:"italic"}}>予定なし</div>
      </div>
    );
  }

  return (
    <div style={{
      padding: isPrimary ? "10px 12px" : "7px 10px",
      background: C.bgDeep,
      borderLeft: `3px solid ${borderColor}`,
      borderRadius: 6,
    }}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom: ev.note ? 4 : 0, flexWrap:"wrap"}}>
        <div style={{fontSize: isPrimary ? 14 : 13, fontWeight:700, color:C.text, flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>
          {site.name}
        </div>
        {types.map(t => {
          const info = getEventTypeInfo(t);
          if (!info) return null;
          return (
            <span key={t} style={{
              display:"inline-flex",alignItems:"center",gap:3,
              background: info.color+"22",
              color: info.color,
              fontSize: isPrimary ? 11 : 10,
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: 5,
            }}>
              <span>{info.icon}</span><span>{info.label}</span>
            </span>
          );
        })}
        {nin > 0 && (
          <span style={{
            fontSize: isPrimary ? 13 : 12,
            fontWeight: 800,
            color: C.gold,
            background: C.gold + "22",
            padding: "2px 8px",
            borderRadius: 5,
            fontFamily: "'JetBrains Mono',monospace",
          }}>
            {nin}人
          </span>
        )}
      </div>
      {ev.note && (
        <div style={{fontSize: isPrimary ? 12 : 11, color:C.textSub, lineHeight:1.5, whiteSpace:"pre-wrap", wordBreak:"break-word"}}>
          📝 {ev.note}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 現場別進捗
// ─────────────────────────────────────────────────────────
function SiteProgress({ site, events, ownerData, today }) {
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
  const rate = targetDays > 0 ? ((consumed / targetDays) * 100) : 0;

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:12,padding:12,marginBottom:8}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:6}}>
        <div style={{fontSize:14,fontWeight:700,color:C.text}}>{site.name}</div>
        <div style={{fontSize:14,fontWeight:800,color:rate>=85?C.red:C.green,fontFamily:"'JetBrains Mono',monospace"}}>
          {rate.toFixed(0)}<span style={{fontSize:10,color:C.textSub,marginLeft:2}}>%</span>
        </div>
      </div>

      <div style={{height:8,background:C.border,borderRadius:4,overflow:"hidden",display:"flex",marginBottom:8}}>
        <div style={{width:`${consumedPct}%`,background:`linear-gradient(90deg,${C.green},${C.green}cc)`,transition:"width .3s"}}/>
        <div style={{width:`${plannedPct}%`,background:`linear-gradient(90deg,${C.gold}aa,${C.gold}55)`,transition:"width .3s"}}/>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6}}>
        <MiniStat label="目標" value={targetDays > 0 ? targetDays.toFixed(0) : "-"} color={C.text}/>
        <MiniStat label="消化" value={consumed.toFixed(1)} color={C.green}/>
        <MiniStat label="計画" value={planned.toFixed(1)} color={C.gold}/>
        <MiniStat label={isOver ? "超過" : "未計画"} value={Math.abs(unplanned).toFixed(1)} color={isOver ? C.red : unplanned > 0 ? C.orange : C.textSub}/>
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }) {
  return (
    <div style={{background:C.bgDeep,borderRadius:6,padding:"5px 2px",textAlign:"center",border:`1px solid ${C.border}`}}>
      <div style={{fontSize:9,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:1}}>{label}</div>
      <div style={{fontSize:12,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
        {value}<span style={{fontSize:8,color:C.textSub,marginLeft:1}}>人</span>
      </div>
    </div>
  );
}
