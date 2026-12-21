import { useState } from "react";
import {
  auth,
  db,
  createUserWithEmailAndPassword,
  doc,
  getDoc,
  setDoc,
  updateDoc,
} from "./firebase";

// 山田建装 ブランドカラー（App.jsx と統一）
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

/**
 * 招待コードで職長アカウント新規作成するフォーム
 * - props.onDone: 登録完了時、ログイン後の処理に戻す（省略可、上位でauth stateを監視していれば不要）
 * - props.onBack: ログイン画面に戻る
 */
export default function ForemanSignup({ onBack }) {
  const [step, setStep] = useState(1);      // 1: コード入力, 2: アカウント情報
  const [code, setCode] = useState("");
  const [inviteData, setInviteData] = useState(null); // { ownerUid, foremanName, assignedSites }
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const verifyCode = async (e) => {
    e.preventDefault();
    setError(""); setLoading(true);
    try {
      const codeUp = code.trim().toUpperCase();
      if (codeUp.length !== 6) { setError("招待コードは6文字です"); setLoading(false); return; }
      const snap = await getDoc(doc(db, "invites", codeUp));
      if (!snap.exists()) {
        setError("招待コードが見つかりません。親方に確認してください");
      } else {
        const data = snap.data();
        if (data.used) {
          setError("この招待コードは既に使われています");
        } else {
          setInviteData({ code: codeUp, ...data });
          setStep(2);
        }
      }
    } catch (err) {
      console.error(err);
      setError("エラーが発生しました: " + (err.message || ""));
    }
    setLoading(false);
  };

  const createAccount = async (e) => {
    e.preventDefault();
    setError(""); setLoading(true);
    try {
      if (password.length < 6) { setError("パスワードは6文字以上にしてください"); setLoading(false); return; }
      if (password !== password2) { setError("パスワードが一致しません"); setLoading(false); return; }

      // 1. Firebase Auth で新規ユーザー作成
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const newUid = cred.user.uid;

      // 2. foremanLink に紐付け情報を書き込み（assignedSites・inviteCode も含める）
      // → 親方画面はこれを購読することで、新規登録された職長を検出できる
      await setDoc(doc(db, "foremanLink", newUid), {
        ownerUid: inviteData.ownerUid,
        name: inviteData.foremanName,
        assignedSites: inviteData.assignedSites || [],
        inviteCode: inviteData.code,
        createdAt: Date.now(),
      });

      // 3. 招待コードを used にマーク（Rules で認証済みなら更新可）
      await updateDoc(doc(db, "invites", inviteData.code), {
        used: true,
        usedBy: newUid,
        usedAt: Date.now(),
      });

      // 4. 親方データの foremen[] 配列から該当エントリを更新（uid を書き込む）
      // → Firestore Rules で職長は親方データに書き込めないので、ここは失敗する想定。
      //    親方側のアプリが foremanLink を監視して自動反映するため、失敗しても問題ない。
      try {
        const ownerSnap = await getDoc(doc(db, "users", inviteData.ownerUid, "data", "main"));
        if (ownerSnap.exists()) {
          const ownerData = ownerSnap.data();
          const foremen = (ownerData.foremen || []).map(f =>
            f.inviteCode === inviteData.code
              ? { ...f, uid: newUid, inviteCode: null, activatedAt: Date.now() }
              : f
          );
          await updateDoc(doc(db, "users", inviteData.ownerUid, "data", "main"), { foremen, updatedAt: Date.now() });
        }
      } catch (e) {
        // Rules で拒否されても OK（foremanLink 経由で親方側が自動同期する）
        console.info("Owner data update skipped by rules (expected):", e.code || e.message);
      }

      // onAuthStateChanged が走って自動的に職長モードへ
    } catch (err) {
      console.error(err);
      let msg = "登録に失敗しました";
      if (err.code === "auth/email-already-in-use") msg = "このメールアドレスは既に使用されています";
      else if (err.code === "auth/invalid-email") msg = "メールアドレスの形式が正しくありません";
      else if (err.code === "auth/weak-password") msg = "パスワードが弱すぎます（6文字以上）";
      else if (err.code === "auth/network-request-failed") msg = "ネットワークエラー";
      else if (err.message) msg += ": " + err.message;
      setError(msg);
    }
    setLoading(false);
  };

  return (
    <div style={{minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP',sans-serif",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{width:"100%",maxWidth:380}}>
        <div style={{textAlign:"center",marginBottom:24}}>
          <img src="/icon-192.png" alt="山田建装" style={{width:64,height:64,borderRadius:16,margin:"0 auto 12px",display:"block"}}/>
          <div style={{fontSize:10,color:C.textSub,letterSpacing:3,textTransform:"uppercase",marginBottom:4}}>山田建装</div>
          <div style={{fontSize:18,fontWeight:800,color:C.text}}>職長アカウント登録</div>
        </div>

        {step === 1 && (
          <form onSubmit={verifyCode} style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"24px 20px"}}>
            <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:16}}>🎫 招待コード</div>
            <div style={{marginBottom:12}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>6文字の招待コード</label>
              <input
                type="text"
                value={code}
                onChange={e=>setCode(e.target.value.toUpperCase())}
                maxLength={6}
                required
                autoFocus
                placeholder="A3K9Q7"
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"14px",fontSize:22,color:C.text,outline:"none",boxSizing:"border-box",textAlign:"center",letterSpacing:6,fontFamily:"'JetBrains Mono',monospace",fontWeight:700}}
              />
            </div>
            {error && (
              <div style={{background:C.redDk,border:`1px solid ${C.red}`,borderRadius:8,padding:"8px 12px",fontSize:12,color:C.red,marginBottom:14}}>⚠️ {error}</div>
            )}
            <button type="submit" disabled={loading}
              style={{width:"100%",background:loading?"#1a2030":`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:12,padding:"14px",fontSize:15,fontWeight:700,color:loading?C.textSub:C.bgDeep,cursor:loading?"default":"pointer",fontFamily:"inherit"}}>
              {loading?"⏳ 確認中...":"確認する"}
            </button>
            <button type="button" onClick={onBack}
              style={{width:"100%",background:"transparent",border:"none",color:C.textSub,fontSize:12,padding:"12px",marginTop:8,cursor:"pointer",fontFamily:"inherit"}}>
              ← ログイン画面に戻る
            </button>
          </form>
        )}

        {step === 2 && inviteData && (
          <form onSubmit={createAccount} style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"24px 20px"}}>
            <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12}}>✓ 招待確認OK</div>
            <div style={{background:C.bgDeep,borderRadius:10,padding:"12px 14px",marginBottom:16,border:`1px solid ${C.border}`}}>
              <div style={{fontSize:10,color:C.textSub,letterSpacing:1,marginBottom:4}}>職長名</div>
              <div style={{fontSize:16,fontWeight:700,color:C.gold}}>{inviteData.foremanName}</div>
            </div>

            <div style={{marginBottom:12}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>メールアドレス</label>
              <input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="email"
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:15,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
            </div>
            <div style={{marginBottom:12}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>パスワード（6文字以上）</label>
              <input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="new-password"
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:15,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
            </div>
            <div style={{marginBottom:16}}>
              <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>パスワード（確認）</label>
              <input type="password" value={password2} onChange={e=>setPassword2(e.target.value)} required autoComplete="new-password"
                style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:15,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
            </div>

            {error && (
              <div style={{background:C.redDk,border:`1px solid ${C.red}`,borderRadius:8,padding:"8px 12px",fontSize:12,color:C.red,marginBottom:14}}>⚠️ {error}</div>
            )}

            <button type="submit" disabled={loading}
              style={{width:"100%",background:loading?"#1a2030":`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:12,padding:"14px",fontSize:15,fontWeight:700,color:loading?C.textSub:C.bgDeep,cursor:loading?"default":"pointer",fontFamily:"inherit"}}>
              {loading?"⏳ 登録中...":"アカウントを作成"}
            </button>
            <button type="button" onClick={()=>{ setStep(1); setError(""); }}
              style={{width:"100%",background:"transparent",border:"none",color:C.textSub,fontSize:12,padding:"12px",marginTop:8,cursor:"pointer",fontFamily:"inherit"}}>
              ← コード入力に戻る
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
