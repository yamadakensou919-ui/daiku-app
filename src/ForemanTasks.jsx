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

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function addDays(date, delta) {
  const d = new Date(date);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function getDow(date) {
  return ["日","月","火","水","木","金","土"][new Date(date).getDay()];
}

/**
 * 日別タスクビュー
 *
 * props:
 *   sites: Array - 担当現場
 *   user: Firebase user
 *   ownerData: 親方データ
 *   byRole: "owner" | "foreman"
 *   isOwner: 親方モードかどうか（編集可能）
 */
export default function ForemanTasks({ sites, user, ownerData, byRole = "foreman", isOwner = false }) {
  const [selectedSiteId, setSelectedSiteId] = useState(sites?.[0]?.id || "");
  const [calendarEvents, setCalendarEvents] = useState({});
  const [overrides, setOverrides] = useState({});
  const [editingDate, setEditingDate] = useState(null);
  const [editVal, setEditVal] = useState("");
  const [editNote, setEditNote] = useState("");

  useEffect(() => {
    if (!selectedSiteId && sites?.length > 0) setSelectedSiteId(sites[0].id);
  }, [sites]);

  // カレンダー購読（休みの日などを除外するため）
  useEffect(() => {
    if (!selectedSiteId) { setCalendarEvents({}); return; }
    const q1 = query(collection(db, "siteCalendar"), where("siteId", "==", selectedSiteId));
    const unsub1 = onSnapshot(q1, (snap) => {
      const map = {};
      snap.forEach(d => { const data = d.data(); if (data?.date) map[data.date] = data; });
      setCalendarEvents(map);
    });
    const q2 = query(collection(db, "siteDailyTasks"), where("siteId", "==", selectedSiteId));
    const unsub2 = onSnapshot(q2, (snap) => {
      const map = {};
      snap.forEach(d => { const data = d.data(); if (data?.date) map[data.date] = data; });
      setOverrides(map);
    });
    return () => { unsub1(); unsub2(); };
  }, [selectedSiteId]);

  const site = sites.find(s => s.id === selectedSiteId);
  const today = todayStr();

  // 消化済み人工を計算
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

  // 残り目標人工
  const targetDays = site ? calcTargetDays(site.contract) : 0;
  const remaining = Math.max(0, targetDays - consumed);

  // 稼働可能な日のリスト（今日から30日間）
  const next30Days = useMemo(() => {
    const list = [];
    for (let i = 0; i < 30; i++) list.push(addDays(today, i));
    return list;
  }, [today]);

  // 残り稼働日数（leave / holiday を除く）
  const workableDays = useMemo(() => {
    return next30Days.filter(date => {
      const ev = calendarEvents[date];
      if (!ev) return true;
      return ev.type !== "leave" && ev.type !== "holiday";
    });
  }, [next30Days, calendarEvents]);

  // 自動算出: 1日あたりの必要人工
  const autoPerDay = workableDays.length > 0 ? Math.round((remaining / workableDays.length) * 10) / 10 : 0;

  const getRequiredForDay = (date) => {
    const o = overrides[date];
    if (o && typeof o.overrideNingen === "number") return o.overrideNingen;
    const ev = calendarEvents[date];
    if (ev && (ev.type === "leave" || ev.type === "holiday")) return 0;
    return autoPerDay;
  };

  const openEdit = (date) => {
    setEditingDate(date);
    const o = overrides[date];
    setEditVal(o && typeof o.overrideNingen === "number" ? String(o.overrideNingen) : "");
    setEditNote(o?.note || "");
  };

  const saveOverride = async () => {
    if (!selectedSiteId || !editingDate) return;
    const id = `${selectedSiteId}_${editingDate}`;
    try {
      const num = editVal.trim() === "" ? null : parseFloat(editVal);
      if (num === null) {
        // 上書き削除
        await deleteDoc(doc(db, "siteDailyTasks", id));
      } else {
        await setDoc(doc(db, "siteDailyTasks", id), {
          siteId: selectedSiteId,
          date: editingDate,
          overrideNingen: num,
          note: editNote,
          by: byRole,
          byUid: user?.uid || "",
          updatedAt: Date.now(),
        });
      }
      setEditingDate(null);
    } catch (e) {
      console.error(e);
      alert("保存に失敗しました: " + (e.message || e.code));
    }
  };

  if (!selectedSiteId) {
    return (
      <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
        <div style={{fontSize:28,marginBottom:8}}>📝</div>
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

      {/* サマリーカード */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:12}}>
        <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700,marginBottom:4}}>自動算出</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:10}}>
          <StatMini label="残り" value={remaining.toFixed(1)} suffix="人工" color={C.gold}/>
          <StatMini label="稼働日" value={workableDays.length} suffix="日" color={C.text}/>
          <StatMini label="1日あたり" value={autoPerDay.toFixed(1)} suffix="人工" color={C.green}/>
        </div>
        <div style={{fontSize:10,color:C.textSub,lineHeight:1.5}}>
          残り人工 ÷ 稼働可能日数（今日〜30日間、立会/抜け除外）で算出
        </div>
      </div>

      {/* 今日のタスク */}
      <div style={{background:`linear-gradient(135deg,${C.gold}15,${C.gold}05)`,border:`1.5px solid ${C.gold}60`,borderRadius:14,padding:16,marginBottom:12}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
          <div>
            <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>今日のタスク</div>
            <div style={{fontSize:16,fontWeight:700,color:C.text}}>{today} ({getDow(today)})</div>
          </div>
          {isOwner && (
            <button onClick={()=>openEdit(today)}
              style={{background:C.gold+"22",border:`1px solid ${C.gold}80`,color:C.gold,fontSize:11,fontWeight:700,padding:"6px 12px",borderRadius:8,cursor:"pointer",fontFamily:"inherit"}}>
              修正
            </button>
          )}
        </div>
        <div style={{display:"flex",alignItems:"baseline",gap:6}}>
          <span style={{fontSize:32,fontWeight:800,color:C.gold,fontFamily:"'JetBrains Mono',monospace"}}>
            {getRequiredForDay(today).toFixed(1)}
          </span>
          <span style={{fontSize:14,color:C.textSub}}>人工</span>
          {overrides[today] && (
            <span style={{fontSize:10,color:C.orange,marginLeft:8,background:C.orange+"22",padding:"2px 8px",borderRadius:4,fontWeight:700}}>親方修正</span>
          )}
        </div>
        {(overrides[today]?.note || calendarEvents[today]?.note) && (
          <div style={{marginTop:8,fontSize:12,color:C.textSub,background:C.bgDeep,padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`}}>
            📝 {overrides[today]?.note || calendarEvents[today]?.note}
          </div>
        )}
      </div>

      {/* 今後7日間 */}
      <div style={{fontSize:10,color:C.textSub,letterSpacing:2,fontWeight:700,marginBottom:6,paddingLeft:4}}>
        今後7日間
      </div>
      {next30Days.slice(1, 8).map(date => {
        const req = getRequiredForDay(date);
        const ev = calendarEvents[date];
        const o = overrides[date];
        const isWorkable = !ev || (ev.type !== "leave" && ev.type !== "holiday");
        return (
          <div key={date}
            style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",marginBottom:6,display:"flex",alignItems:"center",gap:10}}>
            <div style={{flex:1}}>
              <div style={{fontSize:13,fontWeight:700,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>
                {date.slice(5)} <span style={{fontSize:10,color:C.textSub,marginLeft:4}}>({getDow(date)})</span>
              </div>
              {ev && <div style={{fontSize:10,color:C.orange,marginTop:2}}>{ev.type === "inspection" ? "🟡 立会" : ev.type === "leave" ? "🔴 抜ける" : ev.type === "holiday" ? "⚪️ 休み" : "🟢 現場イン"}{ev.note && ` · ${ev.note}`}</div>}
            </div>
            <div style={{textAlign:"right"}}>
              <div style={{fontSize:15,fontWeight:800,color:isWorkable?C.text:C.textSub,fontFamily:"'JetBrains Mono',monospace"}}>
                {req.toFixed(1)}<span style={{fontSize:9,color:C.textSub,marginLeft:2}}>人工</span>
              </div>
              {o && <div style={{fontSize:9,color:C.orange,fontWeight:700}}>親方修正</div>}
            </div>
            {isOwner && (
              <button onClick={()=>openEdit(date)}
                style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:10,padding:"4px 8px",borderRadius:6,cursor:"pointer",fontFamily:"inherit"}}>
                修正
              </button>
            )}
          </div>
        );
      })}

      {/* 編集モーダル */}
      {editingDate && (
        <div onClick={()=>setEditingDate(null)}
          style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
          <div onClick={e=>e.stopPropagation()}
            style={{width:"100%",maxWidth:500,background:C.bgCard,borderRadius:"18px 18px 0 0",border:`1px solid ${C.border}`,borderBottom:"none",padding:"20px 18px 24px"}}>
            <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>1日の目標人工を修正</div>
            <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:14,fontFamily:"'JetBrains Mono',monospace"}}>{editingDate} ({getDow(editingDate)})</div>

            <div style={{marginBottom:12}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>目標人工（空欄で自動算出に戻す）</label>
              <input type="number" step="0.5" min="0" value={editVal} onChange={e=>setEditVal(e.target.value)}
                placeholder={autoPerDay.toFixed(1)}
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px",fontSize:18,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"'JetBrains Mono',monospace",textAlign:"center",fontWeight:700}}/>
            </div>

            <div style={{marginBottom:14}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:6,display:"block"}}>メモ（任意）</label>
              <textarea value={editNote} onChange={e=>setEditNote(e.target.value)} rows={2}
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:13,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit",resize:"vertical"}}/>
            </div>

            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              <button onClick={()=>setEditingDate(null)}
                style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:13,fontWeight:600,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
                キャンセル
              </button>
              <button onClick={saveOverride}
                style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",color:C.bgDeep,fontSize:13,fontWeight:700,padding:"12px",borderRadius:10,cursor:"pointer",fontFamily:"inherit"}}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatMini({ label, value, suffix, color }) {
  return (
    <div style={{background:C.bgDeep,borderRadius:8,padding:"8px 10px",textAlign:"center",border:`1px solid ${C.border}`}}>
      <div style={{fontSize:9,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:3}}>{label}</div>
      <div style={{fontSize:14,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace"}}>
        {value}<span style={{fontSize:9,marginLeft:2,color:C.textSub}}>{suffix}</span>
      </div>
    </div>
  );
}
