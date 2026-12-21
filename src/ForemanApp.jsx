import { useEffect, useState } from "react";
import { auth, db, signOut, doc, onSnapshot } from "./firebase";
import ForemanCalendar from "./ForemanCalendar";
import ForemanTasks from "./ForemanTasks";

const C = {
  bg: "#0b0e17",
  bgDeep: "#060810",
  bgCard: "#131927",
  text: "#e8ebf2",
  textSub: "#6b7389",
  gold: "#d4a853",
  border: "#1e2638",
  green: "#5fb878",
  orange: "#e08856",
  red: "#e26969",
};

/**
 * 職長モードのメインアプリ
 *
 * props:
 *   user       : Firebase user object
 *   ownerUid   : 親方のUID
 *   foremanInfo: { name, ... }  foremanLink の内容
 */
export default function ForemanApp({ user, ownerUid, foremanInfo }) {
  const [ownerData, setOwnerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("progress"); // progress | calendar | tasks

  useEffect(() => {
    if (!ownerUid) return;
    const unsub = onSnapshot(doc(db, "users", ownerUid, "data", "main"), (snap) => {
      if (snap.exists()) {
        setOwnerData(snap.data());
      }
      setLoading(false);
    }, (err) => {
      console.error(err);
      setLoading(false);
    });
    return unsub;
  }, [ownerUid]);

  // 担当現場を抽出（フォールバック順: foremanLink → 親方データの uid マッチ → inviteCode マッチ）
  let assignedSiteIds = foremanInfo?.assignedSites || [];
  if (assignedSiteIds.length === 0) {
    const byUid = (ownerData?.foremen || []).find(f => f.uid === user.uid);
    if (byUid?.assignedSites?.length) {
      assignedSiteIds = byUid.assignedSites;
    } else if (foremanInfo?.inviteCode) {
      const byCode = (ownerData?.foremen || []).find(f => f.inviteCode === foremanInfo.inviteCode);
      if (byCode?.assignedSites) assignedSiteIds = byCode.assignedSites;
    }
  }
  const myForeman = (ownerData?.foremen || []).find(f => f.uid === user.uid)
    || (ownerData?.foremen || []).find(f => f.inviteCode === foremanInfo?.inviteCode);
  const mySites = (ownerData?.sites || []).filter(s => assignedSiteIds.includes(s.id));

  if (loading) {
    return (
      <div style={{minHeight:"100vh",background:C.bg,color:C.text,display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Noto Sans JP',sans-serif"}}>
        <div style={{textAlign:"center"}}>
          <div style={{fontSize:32,marginBottom:12}}>⏳</div>
          <div style={{fontSize:13,color:C.textSub}}>データを読み込み中...</div>
        </div>
      </div>
    );
  }

  return (
    <div style={{minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP',sans-serif",paddingBottom:80}}>
      {/* ヘッダー */}
      <div style={{position:"sticky",top:0,zIndex:10,background:C.bgDeep+"ee",backdropFilter:"blur(8px)",borderBottom:`1px solid ${C.border}`,padding:"12px 14px",display:"flex",alignItems:"center",gap:10}}>
        <img src="/icon-192.png" alt="山田建装" style={{width:32,height:32,borderRadius:8,display:"block"}}/>
        <div style={{flex:1}}>
          <div style={{fontSize:9,color:C.gold,letterSpacing:2,fontWeight:700}}>山田建装 / 職長モード</div>
          <div style={{fontSize:14,fontWeight:700,color:C.text}}>{foremanInfo?.name || myForeman?.name || "職長"}</div>
        </div>
        <button onClick={()=>signOut(auth)}
          style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:11,padding:"6px 12px",borderRadius:8,cursor:"pointer",fontFamily:"inherit"}}>
          ログアウト
        </button>
      </div>

      {/* タブ切替 */}
      <div style={{display:"flex",padding:"10px 10px 0",gap:6,maxWidth:720,margin:"0 auto"}}>
        <TabBtn active={tab==="progress"} onClick={()=>setTab("progress")}>📊 進捗</TabBtn>
        <TabBtn active={tab==="calendar"} onClick={()=>setTab("calendar")}>📅 カレンダー</TabBtn>
        <TabBtn active={tab==="tasks"} onClick={()=>setTab("tasks")}>📝 今日のタスク</TabBtn>
      </div>

      {/* 中身 */}
      <div style={{padding:"14px",maxWidth:720,margin:"0 auto"}}>
        {mySites.length === 0 && (
          <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"40px 20px",textAlign:"center",color:C.textSub}}>
            <div style={{fontSize:40,marginBottom:12}}>🏗</div>
            <div style={{fontSize:14,marginBottom:4,color:C.text}}>担当現場がまだありません</div>
            <div style={{fontSize:11}}>親方に担当現場を割り当ててもらってください</div>
          </div>
        )}

        {mySites.length > 0 && tab === "progress" && (
          <ProgressView sites={mySites} ownerData={ownerData} />
        )}

        {mySites.length > 0 && tab === "calendar" && (
          <ForemanCalendar sites={mySites} user={user} byRole="foreman" />
        )}

        {mySites.length > 0 && tab === "tasks" && (
          <ForemanTasks sites={mySites} user={user} ownerData={ownerData} byRole="foreman" isOwner={false} />
        )}
      </div>
    </div>
  );
}

function TabBtn({ active, onClick, children }) {
  return (
    <button onClick={onClick}
      style={{flex:1,padding:"10px 8px",background:active?C.bgCard:"transparent",border:`1px solid ${active?C.gold+"60":C.border}`,borderRadius:"10px 10px 0 0",fontSize:12,fontWeight:700,color:active?C.gold:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>
      {children}
    </button>
  );
}

function Placeholder({ title }) {
  return (
    <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
      <div style={{fontSize:28,marginBottom:8}}>🚧</div>
      <div style={{fontSize:13}}>{title}</div>
      <div style={{fontSize:10,marginTop:6}}>次のアップデートで実装予定</div>
    </div>
  );
}

// 定数（親方アプリの App.jsx と揃える）
const TARGET_PROFIT_RATE = 0.30;   // 粗利目標率 30%
const TARGET_LABOR_UNIT = 15000;   // 1人工あたり基準額（円）

// 税抜請負金額から目標人工数を計算（App.jsx の calcTargetDays と同じ式）
function calcTargetDays(contract) {
  const c = +contract || 0;
  if (c <= 0) return 0;
  return Math.round(c * (1 - TARGET_PROFIT_RATE) / TARGET_LABOR_UNIT * 10) / 10;
}

// ─────────────────────────────────────────────────────────
// 進捗ビュー（担当現場ごとの目標人工と消化を表示）
// ─────────────────────────────────────────────────────────
function ProgressView({ sites, ownerData }) {
  const attendance = ownerData?.attendance || {};

  return (
    <div>
      {sites.map(s => {
        // 目標人工: 契約金額 × 70% ÷ 15,000円/人工
        const targetDays = calcTargetDays(s.contract);

        // 消化人工: attendance から該当現場の人工を合計
        // 従業員は hours フィールド、外注は count フィールドに人工数が入っている
        let consumed = 0;
        Object.values(attendance).forEach(day => {
          (day.employees||[]).forEach(r => { if (r.siteId === s.id) consumed += (+r.hours || 0); });
          (day.subcontractors||[]).forEach(r => { if (r.siteId === s.id) consumed += (+r.count || 0); });
        });
        consumed = Math.round(consumed * 10) / 10;

        const remaining = Math.max(0, targetDays - consumed);
        const rate = targetDays > 0 ? Math.min(100, (consumed / targetDays) * 100) : 0;
        const rateColor = rate >= 100 ? C.red : rate >= 85 ? C.orange : C.green;

        return (
          <div key={s.id} style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:16,marginBottom:12}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
              <div style={{fontSize:16,fontWeight:700,color:C.text}}>{s.name}</div>
              <div style={{fontSize:11,color:C.textSub}}>{s.category || "現場"}</div>
            </div>
            {s.address && <div style={{fontSize:11,color:C.textSub,marginBottom:12}}>📍 {s.address}</div>}

            <div style={{background:C.bgDeep,borderRadius:10,padding:12,marginBottom:10}}>
              <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:8}}>
                <div style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700}}>進捗</div>
                <div style={{fontSize:20,fontWeight:800,color:rateColor,fontFamily:"'JetBrains Mono',monospace"}}>
                  {rate.toFixed(0)}<span style={{fontSize:12,marginLeft:2}}>%</span>
                </div>
              </div>
              {/* ゲージ */}
              <div style={{height:10,background:C.border,borderRadius:5,overflow:"hidden"}}>
                <div style={{height:"100%",width:`${rate}%`,background:`linear-gradient(90deg,${rateColor},${rateColor}cc)`,borderRadius:5,transition:"width .3s"}}/>
              </div>
            </div>

            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
              <StatMini label="目標人工" value={targetDays > 0 ? targetDays.toFixed(1) : "-"} suffix="人工" color={C.gold}/>
              <StatMini label="消化" value={consumed.toFixed(1)} suffix="人工" color={C.text}/>
              <StatMini label="残り" value={remaining.toFixed(1)} suffix="人工" color={remaining>0?C.green:C.red}/>
            </div>
          </div>
        );
      })}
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
