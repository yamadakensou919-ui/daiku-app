import { useState, useEffect } from "react";
import { db, doc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } from "./firebase";

// 山田建装 ブランドカラー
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
};

function genInviteCode() {
  // 紛らわしい 0/O, 1/I を除いたコード
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i=0; i<6; i++) out += chars[Math.floor(Math.random()*chars.length)];
  return out;
}

/**
 * 親方画面の「職長管理」タブ
 * - 職長の招待（コード発行）
 * - 既存職長の担当現場変更・削除
 *
 * props:
 *   ownerUid        : 親方のUID
 *   foremen         : 現在の職長配列（親方データの一部）
 *   setForemen(arr) : 配列を更新
 *   sites           : 現場一覧
 *   onToast(msg)    : トースト表示関数
 */
export default function ForemanAdmin({ ownerUid, foremen, setForemen, sites, onToast }) {
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState(null);

  // foremanLink と foremen[] の自動同期
  // 職長が登録完了すると foremanLink/{uid} に記録される。親方データ側の foremen[].uid は
  // Rules の関係で職長が書き込めないため、親方側で foremanLink を走査して uid を反映する。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const q = query(collection(db, "foremanLink"), where("ownerUid", "==", ownerUid));
        const snap = await getDocs(q);
        if (cancelled) return;
        const links = [];
        snap.forEach(d => links.push({ uid: d.id, ...d.data() }));
        if (links.length === 0) return;
        let changed = false;
        const next = (foremen || []).map(f => {
          if (f.uid) return f; // 既に紐付け済み
          const link = links.find(l => l.inviteCode === f.inviteCode);
          if (link) {
            changed = true;
            return { ...f, uid: link.uid, inviteCode: null, activatedAt: link.createdAt || Date.now() };
          }
          return f;
        });
        if (changed) setForemen(next);
      } catch (e) {
        console.warn("foremanLink sync failed:", e);
      }
    })();
    return () => { cancelled = true; };
  }, [ownerUid, foremen.length]); // foremen.length だけに依存（毎回走ると無限ループ）

  const openAdd = () => { setShowAdd(true); setEditingId(null); };

  const saveNewForeman = async (name, assignedSites) => {
    const code = genInviteCode();
    try {
      // invites コレクションに書き込み
      await setDoc(doc(db, "invites", code), {
        ownerUid,
        foremanName: name,
        assignedSites,
        used: false,
        createdAt: Date.now(),
      });

      // 親方データの foremen[] に追加
      const newForeman = {
        id: "f_" + Date.now(),
        uid: null,          // 登録完了したら入る
        name,
        assignedSites,
        inviteCode: code,
        createdAt: Date.now(),
      };
      setForemen([...(foremen || []), newForeman]);
      setShowAdd(false);
      onToast?.(`✓ 招待コード「${code}」を発行しました`);
    } catch (err) {
      console.error(err);
      onToast?.("⚠️ 発行に失敗しました");
    }
  };

  const updateForeman = async (id, patch) => {
    const updated = (foremen||[]).map(f => f.id === id ? { ...f, ...patch } : f);
    setForemen(updated);
    // 担当現場を変更した場合、foremanLink/{uid} も同期
    const f = updated.find(x => x.id === id);
    if (f?.uid && patch.assignedSites) {
      try {
        await updateDoc(doc(db, "foremanLink", f.uid), { assignedSites: patch.assignedSites });
      } catch (e) {
        console.warn("foremanLink update failed:", e);
      }
    }
  };

  const removeForeman = async (f) => {
    if (!window.confirm(`職長「${f.name}」を削除しますか？\n（このアカウントはログインできなくなります）`)) return;
    try {
      // 招待コードがまだ残ってたら削除
      if (f.inviteCode) {
        try { await deleteDoc(doc(db, "invites", f.inviteCode)); } catch(e){}
      }
      // foremanLink からも削除（実際のアカウント連携解除）
      if (f.uid) {
        try { await deleteDoc(doc(db, "foremanLink", f.uid)); } catch(e){}
      }
      setForemen((foremen||[]).filter(x => x.id !== f.id));
      onToast?.(`✓ 職長「${f.name}」を削除しました`);
    } catch (err) {
      console.error(err);
      onToast?.("⚠️ 削除に失敗しました");
    }
  };

  const copyCode = (code) => {
    navigator.clipboard?.writeText(code).then(
      () => onToast?.(`📋 コードをコピーしました: ${code}`),
      () => onToast?.("⚠️ コピーに失敗しました")
    );
  };

  return (
    <div style={{padding:"16px 14px 100px",maxWidth:720,margin:"0 auto"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
        <div>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2}}>職長管理</div>
          <div style={{fontSize:18,fontWeight:800,color:C.text}}>Foremen</div>
        </div>
        <button onClick={openAdd}
          style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:10,padding:"10px 14px",fontSize:13,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>
          ＋ 職長を招待
        </button>
      </div>

      {(!foremen || foremen.length === 0) && !showAdd && (
        <div style={{background:C.bgCard,border:`1px dashed ${C.border}`,borderRadius:14,padding:"32px 20px",textAlign:"center",color:C.textSub}}>
          <div style={{fontSize:32,marginBottom:8}}>👷</div>
          <div style={{fontSize:13,marginBottom:4}}>まだ職長が登録されていません</div>
          <div style={{fontSize:11}}>右上の「＋ 職長を招待」から始めてください</div>
        </div>
      )}

      {showAdd && (
        <AddForemanForm
          sites={sites}
          onSave={saveNewForeman}
          onCancel={()=>setShowAdd(false)}
        />
      )}

      {(foremen || []).map(f => (
        <ForemanRow
          key={f.id}
          foreman={f}
          sites={sites}
          editing={editingId === f.id}
          onEdit={()=>setEditingId(f.id)}
          onCancelEdit={()=>setEditingId(null)}
          onSave={(patch)=>{ updateForeman(f.id, patch); setEditingId(null); onToast?.("✓ 変更を保存しました"); }}
          onRemove={()=>removeForeman(f)}
          onCopyCode={copyCode}
        />
      ))}
    </div>
  );
}

function AddForemanForm({ sites, onSave, onCancel }) {
  const [name, setName] = useState("");
  const [picks, setPicks] = useState([]); // site IDs

  const togglePick = (sid) => {
    setPicks(prev => prev.includes(sid) ? prev.filter(x=>x!==sid) : [...prev, sid]);
  };

  const save = () => {
    if (!name.trim()) return alert("職長名を入力してください");
    onSave(name.trim(), picks);
  };

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.gold}50`,borderRadius:14,padding:16,marginBottom:14}}>
      <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12}}>＋ 新しい職長</div>

      <div style={{marginBottom:12}}>
        <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>職長名</label>
        <input type="text" value={name} onChange={e=>setName(e.target.value)} placeholder="山田 太郎"
          style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:14,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
      </div>

      <div style={{marginBottom:14}}>
        <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:8,display:"block"}}>担当現場（複数選択可）</label>
        {(!sites || sites.length === 0) ? (
          <div style={{fontSize:12,color:C.textSub,padding:"8px 0"}}>先に現場を登録してください</div>
        ) : sites.map(s => (
          <label key={s.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",background:picks.includes(s.id)?C.bgDeep:"transparent",border:`1px solid ${picks.includes(s.id)?C.gold+"60":C.border}`,borderRadius:9,marginBottom:6,cursor:"pointer"}}>
            <input type="checkbox" checked={picks.includes(s.id)} onChange={()=>togglePick(s.id)}
              style={{width:16,height:16,accentColor:C.gold}}/>
            <span style={{fontSize:13,color:C.text}}>{s.name}</span>
          </label>
        ))}
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <button onClick={onCancel}
          style={{background:"transparent",border:`1px solid ${C.border}`,borderRadius:10,padding:"11px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>
          キャンセル
        </button>
        <button onClick={save}
          style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:10,padding:"11px",fontSize:13,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>
          コードを発行
        </button>
      </div>
    </div>
  );
}

function ForemanRow({ foreman, sites, editing, onEdit, onCancelEdit, onSave, onRemove, onCopyCode }) {
  const [picks, setPicks] = useState(foreman.assignedSites || []);
  const togglePick = (sid) => {
    setPicks(prev => prev.includes(sid) ? prev.filter(x=>x!==sid) : [...prev, sid]);
  };
  const activated = !!foreman.uid;

  const assignedNames = (foreman.assignedSites || [])
    .map(sid => sites.find(s=>s.id===sid)?.name || "(削除済)")
    .join(" / ");

  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:10}}>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
        <div style={{width:36,height:36,borderRadius:10,background:activated?C.green+"22":C.bgDeep,border:`1px solid ${activated?C.green:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16}}>
          {activated ? "👷" : "🎫"}
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:15,fontWeight:700,color:C.text}}>{foreman.name}</div>
          <div style={{fontSize:10,color:activated?C.green:C.gold,fontWeight:600,letterSpacing:1}}>
            {activated ? "● 登録済み" : "○ 招待コード発行済み（未登録）"}
          </div>
        </div>
        {!editing && (
          <button onClick={onRemove}
            style={{background:"transparent",border:`1px solid ${C.red}40`,color:C.red,fontSize:11,padding:"6px 10px",borderRadius:8,cursor:"pointer",fontFamily:"inherit"}}>
            削除
          </button>
        )}
      </div>

      {!activated && foreman.inviteCode && (
        <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 12px",marginBottom:10,border:`1px dashed ${C.gold}40`}}>
          <div style={{fontSize:9,color:C.textSub,letterSpacing:1,marginBottom:4}}>招待コード（職長に伝えてください）</div>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
            <div style={{fontSize:22,fontWeight:800,color:C.gold,letterSpacing:4,fontFamily:"'JetBrains Mono',monospace"}}>
              {foreman.inviteCode}
            </div>
            <button onClick={()=>onCopyCode(foreman.inviteCode)}
              style={{background:C.gold+"22",border:`1px solid ${C.gold}80`,color:C.gold,fontSize:11,fontWeight:700,padding:"6px 12px",borderRadius:8,cursor:"pointer",fontFamily:"inherit"}}>
              📋 コピー
            </button>
          </div>
        </div>
      )}

      {editing ? (
        <div>
          <div style={{fontSize:10,color:C.textSub,letterSpacing:1,marginBottom:8,fontWeight:700}}>担当現場</div>
          {(sites||[]).map(s => (
            <label key={s.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",background:picks.includes(s.id)?C.bgDeep:"transparent",border:`1px solid ${picks.includes(s.id)?C.gold+"60":C.border}`,borderRadius:9,marginBottom:6,cursor:"pointer"}}>
              <input type="checkbox" checked={picks.includes(s.id)} onChange={()=>togglePick(s.id)}
                style={{width:16,height:16,accentColor:C.gold}}/>
              <span style={{fontSize:13,color:C.text}}>{s.name}</span>
            </label>
          ))}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:10}}>
            <button onClick={onCancelEdit}
              style={{background:"transparent",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px",fontSize:12,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>
              キャンセル
            </button>
            <button onClick={()=>onSave({ assignedSites: picks })}
              style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:10,padding:"10px",fontSize:12,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>
              保存
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div style={{fontSize:11,color:C.textSub,marginBottom:4}}>担当現場</div>
          <div style={{fontSize:13,color:C.text,marginBottom:8}}>{assignedNames || <span style={{color:C.textSub}}>未割当</span>}</div>
          <button onClick={onEdit}
            style={{background:"transparent",border:`1px solid ${C.border}`,color:C.textSub,fontSize:11,padding:"6px 12px",borderRadius:8,cursor:"pointer",fontFamily:"inherit"}}>
            担当現場を変更
          </button>
        </div>
      )}
    </div>
  );
}
