import { useEffect, useState } from "react";
import { auth, db, signOut, doc, onSnapshot } from "./firebase";
import ForemanCalendar from "./ForemanCalendar";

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
 * 職長モードのメインアプリ（カレンダー1画面に統合）
 *
 * props:
 *   user       : Firebase user object
 *   ownerUid   : 親方のUID
 *   foremanInfo: { name, ... }  foremanLink の内容
 */
export default function ForemanApp({ user, ownerUid, foremanInfo }) {
  const [ownerData, setOwnerData] = useState(null);
  const [loading, setLoading] = useState(true);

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
    <div style={{minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP',sans-serif",paddingBottom:40}}>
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

      {/* 中身（カレンダー1画面、計画メーター＋予定全部ここに） */}
      <div style={{padding:"10px 6px",maxWidth:720,margin:"0 auto"}}>
        {mySites.length === 0 ? (
          <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"40px 20px",textAlign:"center",color:C.textSub,margin:"0 8px"}}>
            <div style={{fontSize:40,marginBottom:12}}>🏗</div>
            <div style={{fontSize:14,marginBottom:4,color:C.text}}>担当現場がまだありません</div>
            <div style={{fontSize:11}}>親方に担当現場を割り当ててもらってください</div>
          </div>
        ) : (
          <ForemanCalendar sites={mySites} user={user} ownerData={ownerData} byRole="foreman" />
        )}
      </div>
    </div>
  );
}
