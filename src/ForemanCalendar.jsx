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

// イベントタイプ定義
const EVENT_TYPES = [
  { id: "onsite",     label: "現場インの日",   color: "#5fb878", icon: "🟢" },
  { id: "inspection", label: "立ち会い必須",   color: "#e08856", icon: "🟡" },
  { id: "leave",      label: "現場を抜ける",   color: "#e26969", icon: "🔴" },
  { id: "holiday",    label: "休み",           color: "#6b7389", icon: "⚪️" },
];

function getEventTypeInfo(typeId) {
  return EVENT_TYPES.find(t => t.id === typeId) || EVENT_TYPES[0];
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
 * カレンダーコンポーネント（職長・親方共通）
 *
 * props:
 *   sites: Array - 選択可能な現場（職長は担当現場のみ、親方は全現場）
 *   user: Firebase user
 *   byRole: "owner" | "foreman" - 編集時の記録用
 */
export default function ForemanCalendar({ sites, user, byRole = "foreman" }) {
  const [selectedSiteId, setSelectedSiteId] = useState(sites?.[0]?.id || "");
  const now = new Date();
  const [viewYM, setViewYM] = useState(ymStr(now.getFullYear(), now.getMonth()));
  const [events, setEvents] = useState({});   // {date: {type, note, by, updatedAt}}
  const [selectedDate, setSelectedDate] = useState(null);
  const [loading, setLoading] = useState(true);

  // selectedSiteId の初期化・現場変更
  useEffect(() => {
    if (!selectedSiteId && sites?.length > 0) setSelectedSiteId(sites[0].id);
  }, [sites]);

  // カレンダーイベント購読（選択中の現場）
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

  const [y, m] = parseYM(viewYM);
  const dim = daysInMonth(y, m);
  const firstDow = new Date(y, m, 1).getDay(); // 0=日
  const today = todayStr();

  const grid = useMemo(() => {
    // 42マス（6週×7日）のグリッドを作る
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

  const saveEvent = async (date, type, note) => {
    if (!selectedSiteId) return;
    const id = `${selectedSiteId}_${date}`;
    try {
      await setDoc(doc(db, "siteCalendar", id), {
        siteId: selectedSiteId,
        date,
        type,
        note: note || "",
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
        {/* 曜日ヘッダ */}
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:4,marginBottom:6}}>
          {["日","月","火","水","木","金","土"].map((d,i)=>(
            <div key={d} style={{textAlign:"center",fontSize:10,color:i===0?C.red:i===6?C.blue:C.textSub,fontWeight:700,padding:"4px 0"}}>{d}</div>
          ))}
        </div>
        {/* 日付 */}
        <div style={{display:"grid",gridTemplateColumns:"repeat(7, 1fr)",gap:4}}>
          {grid.map((d, idx) => {
            if (d === null) return <div key={`e${idx}`} style={{aspectRatio:"1",background:"transparent"}}/>;
            const date = dateStr(y, m, d);
            const dow = idx % 7;
            const isToday = date === today;
            const ev = events[date];
            const typeInfo = ev ? getEventTypeInfo(ev.type) : null;
            return (
              <button
                key={date}
                onClick={()=>setSelectedDate(date)}
                style={{
                  aspectRatio:"1",
                  background: ev ? typeInfo.color + "33" : C.bgDeep,
                  border: isToday ? `2px solid ${C.gold}` : `1px solid ${ev ? typeInfo.color + "66" : C.border}`,
                  borderRadius: 8,
                  cursor: "pointer",
                  position: "relative",
                  padding: 2,
                  fontFamily: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  color: dow === 0 ? C.red : dow === 6 ? C.blue : C.text,
                }}
              >
                <div style={{fontSize:13, fontWeight:isToday?800:600, lineHeight:1.2, marginTop:2}}>{d}</div>
                {ev && (
                  <div style={{marginTop:2, fontSize:9, color:typeInfo.color, fontWeight:700, lineHeight:1}}>
                    {typeInfo.icon}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 凡例 */}
      <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:12}}>
        {EVENT_TYPES.map(t => (
          <div key={t.id} style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:C.textSub,background:C.bgCard,padding:"4px 10px",borderRadius:8,border:`1px solid ${C.border}`}}>
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </div>
        ))}
      </div>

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
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 今月の予定メモ一覧
// ─────────────────────────────────────────────────────────
function MonthEventList({ events, y, m, today, onSelectDate }) {
  // 表示月のイベントのみフィルタ＆日付順ソート
  const monthPrefix = `${y}-${String(m+1).padStart(2,"0")}-`;
  const monthEvents = Object.values(events)
    .filter(ev => ev.date && ev.date.startsWith(monthPrefix))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
        <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>今月の予定メモ</div>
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
          const typeInfo = getEventTypeInfo(ev.type);
          const d = new Date(ev.date);
          const dowName = ["日","月","火","水","木","金","土"][d.getDay()];
          const isPast = ev.date < today;
          const isToday = ev.date === today;
          return (
            <button key={ev.date} onClick={()=>onSelectDate(ev.date)}
              style={{
                width:"100%",
                display:"flex",alignItems:"flex-start",gap:12,
                background: isToday ? typeInfo.color+"15" : C.bgDeep,
                border: `1px solid ${isToday ? typeInfo.color+"80" : C.border}`,
                borderRadius:10,
                padding:"10px 12px",
                marginBottom:6,
                cursor:"pointer",
                fontFamily:"inherit",
                textAlign:"left",
                opacity: isPast && !isToday ? 0.55 : 1,
              }}>
              {/* 日付バッジ */}
              <div style={{minWidth:46,textAlign:"center",borderRight:`1px solid ${C.border}`,paddingRight:10}}>
                <div style={{fontSize:9,color:C.textSub,fontWeight:700,letterSpacing:1}}>{d.getMonth()+1}月</div>
                <div style={{fontSize:20,fontWeight:800,color:isToday?C.gold:C.text,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1}}>
                  {d.getDate()}
                </div>
                <div style={{fontSize:9,color:d.getDay()===0?C.red:d.getDay()===6?C.blue:C.textSub,fontWeight:700}}>
                  ({dowName})
                </div>
              </div>
              {/* 内容 */}
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:4}}>
                  <span style={{fontSize:13}}>{typeInfo.icon}</span>
                  <span style={{fontSize:12,color:typeInfo.color,fontWeight:700}}>{typeInfo.label}</span>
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

function EventEditor({ date, existing, onSave, onRemove, onClose }) {
  const [type, setType] = useState(existing?.type || "onsite");
  const [note, setNote] = useState(existing?.note || "");

  const d = new Date(date);
  const dowName = ["日","月","火","水","木","金","土"][d.getDay()];

  return (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center",padding:0}}>
      <div onClick={e=>e.stopPropagation()}
        style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderBottom:"none",padding:"20px 18px 24px",maxHeight:"80vh",overflowY:"auto"}}>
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

        <div style={{marginBottom:14}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>タイプ</label>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
            {EVENT_TYPES.map(t => (
              <button key={t.id} onClick={()=>setType(t.id)}
                style={{
                  background: type===t.id ? t.color+"33" : C.bgDeep,
                  border: `1.5px solid ${type===t.id ? t.color : C.border}`,
                  borderRadius: 10,
                  padding: "10px 8px",
                  fontSize: 13,
                  fontWeight: type===t.id ? 700 : 500,
                  color: type===t.id ? t.color : C.text,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  textAlign: "left",
                }}>
                <span style={{marginRight:6}}>{t.icon}</span>{t.label}
              </button>
            ))}
          </div>
        </div>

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
          <button onClick={()=>onSave(date, type, note)}
            style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",color:C.bgDeep,fontSize:13,fontWeight:700,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
