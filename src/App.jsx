import { useState, useMemo, useEffect } from "react";
import { auth, db, signInWithEmailAndPassword, onAuthStateChanged, signOut, doc, setDoc, getDoc, onSnapshot } from "./firebase";
import ForemanSignup from "./ForemanSignup";
import ForemanAdmin from "./ForemanAdmin";
import ForemanApp from "./ForemanApp";
import ForemanCalendar from "./ForemanCalendar";


// ── localStorage helpers ──────────────────────────────────────────────────────
const STORAGE_KEY = "daiku_app_v1";
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch(e) { console.warn("Load failed:", e); }
  return null;
}
function saveState(state) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch(e) { console.warn("Save failed:", e); }
}
function exportData(state) {
  const blob = new Blob([JSON.stringify(state, null, 2)], {type: "application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `daiku_backup_${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
function importData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      try { resolve(JSON.parse(e.target.result)); }
      catch(err) { reject(err); }
    };
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

// ── Firebase cloud sync ───────────────────────────────────────────────────────
let _firebaseSaveTimer = null;
async function saveToCloud(uid, state) {
  if (!uid) return;
  try {
    await setDoc(doc(db, "users", uid, "data", "main"), {
      ...state,
      updatedAt: Date.now(),
    });
  } catch(e) { console.warn("Cloud save failed:", e); }
}
function debouncedSaveToCloud(uid, state) {
  clearTimeout(_firebaseSaveTimer);
  _firebaseSaveTimer = setTimeout(() => saveToCloud(uid, state), 1200);
}
async function loadFromCloud(uid) {
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, "users", uid, "data", "main"));
    return snap.exists() ? snap.data() : null;
  } catch(e) { console.warn("Cloud load failed:", e); return null; }
}
function subscribeCloud(uid, callback) {
  if (!uid) return () => {};
  return onSnapshot(doc(db, "users", uid, "data", "main"), (snap) => {
    if (snap.exists()) callback(snap.data());
  });
}

// ── Auto backup (rolling 7 days) ──────────────────────────────────────────────
const BACKUP_KEY_PREFIX = "daiku_backup_";
const BACKUP_DAYS = 7;

function todayDateStr() { return new Date().toISOString().slice(0,10); }

// Save today's snapshot (overwrite if already saved today) and prune older ones
function autoBackup(state) {
  try {
    const today = todayDateStr();
    localStorage.setItem(BACKUP_KEY_PREFIX + today, JSON.stringify(state));
    // Prune old backups - keep only the last BACKUP_DAYS
    const backups = listBackups();
    if (backups.length > BACKUP_DAYS) {
      backups.slice(0, backups.length - BACKUP_DAYS).forEach(b => {
        localStorage.removeItem(BACKUP_KEY_PREFIX + b.date);
      });
    }
  } catch(e) { console.warn("Auto backup failed:", e); }
}

function listBackups() {
  const list = [];
  for (let i=0; i<localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(BACKUP_KEY_PREFIX)) {
      const date = key.slice(BACKUP_KEY_PREFIX.length);
      const raw = localStorage.getItem(key);
      list.push({ date, size: raw ? raw.length : 0 });
    }
  }
  return list.sort((a,b) => a.date.localeCompare(b.date)); // oldest first
}

function restoreBackup(date) {
  try {
    const raw = localStorage.getItem(BACKUP_KEY_PREFIX + date);
    return raw ? JSON.parse(raw) : null;
  } catch(e) { console.warn("Restore failed:", e); return null; }
}

// ── Formatters ────────────────────────────────────────────────────────────────
const YEN = (n) => (n==null||n===""||isNaN(+n) ? "—" : `¥${(+n).toLocaleString("ja-JP")}`);
const PCT = (n) => (n==null||isNaN(+n) ? "—" : `${(+n*100).toFixed(1)}%`);
const todayStr = () => new Date().toISOString().slice(0,10);
const SUNDAY_BONUS = 0; // 日曜ボーナス廃止（0円）
// 有給休暇。現場ではないので、この id はどの現場にも割り当てられない（freshId が回避する）
const PAID_LEAVE_ID = "__paid_leave__";
const PAID_LEAVE_NAME = "有給";

const TARGET_PROFIT_RATE = 0.30;   // 粗利目標率 30%
const TARGET_LABOR_UNIT = 15000;   // 1人工あたり基準額（円）

// 税抜請負金額から目標人工数を計算（70%を人件費枠とする）
function calcTargetDays(contract) {
  const c = +contract || 0;
  if (c <= 0) return 0;
  return Math.round(c * (1 - TARGET_PROFIT_RATE) / TARGET_LABOR_UNIT * 10) / 10;
}
const COST_KEYS  = ["材料費","外注費","交通費","消耗品","その他"];
const COST_ICONS = ["🪵","👷","🚗","🔧","📦"];
const COST_COLORS= ["#d4a853","#e07b4a","#5ba8d4","#9b7de8","#5cc98a"];

// ── Initial data ──────────────────────────────────────────────────────────────
const initSites = [
  { id:"s1", name:"山田邸リフォーム",  month:"2025-04", contract:980000,  contractTax:1078000, 材料費:210000, 外注費:280000, 交通費:15000, 消耗品:8000, その他:5000 },
  { id:"s2", name:"田中邸新築補助",    month:"2025-05", contract:1450000, contractTax:1595000, 材料費:380000, 外注費:420000, 交通費:22000, 消耗品:12000, その他:8000 },
  { id:"s3", name:"鈴木邸外壁補修",    month:"2025-05", contract:320000,  contractTax:352000,  材料費:85000,  外注費:90000,  交通費:8000,  消耗品:3000,  その他:2000 },
];
const initEmployees = [
  { id:"e1", name:"佐藤 健太", dailyWage:22000, role:"大工" },
  { id:"e2", name:"田中 誠",   dailyWage:18000, role:"大工" },
  { id:"e3", name:"鈴木 博",   dailyWage:20000, role:"職長" },
];
const initSubcontractors = [
  { id:"sc1", company:"東京左官工業", contact:"中村", dailyRate:25000 },
  { id:"sc2", company:"山田電気設備", contact:"山田", dailyRate:30000 },
];
const initAttendance = {
  "2025-05-01": {
    employees:[{empId:"e1",siteId:"s2",hours:1},{empId:"e2",siteId:"s1",hours:1},{empId:"e3",siteId:"s2",hours:1}],
    subcontractors:[{scId:"sc1",siteId:"s2",count:2}],
  },
  "2025-05-02": {
    employees:[{empId:"e1",siteId:"s2",hours:1},{empId:"e2",siteId:"s3",hours:0.5},{empId:"e3",siteId:"s1",hours:1}],
    subcontractors:[{scId:"sc2",siteId:"s1",count:1}],
  },
  "2025-05-04": {
    employees:[{empId:"e1",siteId:"s3",hours:1},{empId:"e2",siteId:"s2",hours:1}],
    subcontractors:[],
  },
};
// ── Cashflow (資金繰り) initial data ──
const initCashflow = {
  startingBalance: "",       // 現在の銀行残高（手入力・¥）
  startingBalanceDate: todayDateStr(), // 残高登録日
  defaultPaymentDay: 25,     // 現場入金のデフォルト日（月末=31、25日など）
  defaultSalaryDay: 25,      // 給与支払いのデフォルト日
  defaultSubconDay: 31,      // 外注費支払いのデフォルト日
  fixedCosts: [              // 固定費リスト
    // {id, name, amount, day, category}
  ],
  sitePaymentOverrides: {},  // siteId → {date: "YYYY-MM-DD"} カスタム入金日
};

// Unique ID generator - never collides even after page reload
function uid(prefix) {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2,7)}`;
}
// Every id that attendance history still references. A newly created site /
// employee / subcontractor must avoid these, otherwise it inherits the records
// of an older (often already deleted) entry that happened to use the same id.
function idsInAttendance(attendance) {
  const sites=new Set(), emps=new Set(), scs=new Set();
  Object.values(attendance||{}).forEach(day=>{
    (day.employees||[]).forEach(r=>{ if(r.siteId)sites.add(r.siteId); if(r.empId)emps.add(r.empId); });
    (day.subcontractors||[]).forEach(r=>{ if(r.siteId)sites.add(r.siteId); if(r.scId)scs.add(r.scId); });
  });
  return {sites,emps,scs};
}
function freshId(prefix, taken) {
  let id=uid(prefix);
  while(taken && taken.has(id)) id=uid(prefix);
  return id;
}

// ── Calc helpers ──────────────────────────────────────────────────────────────
function calcLaborBySite(siteId,attendance,employees,subcontractors) {
  let empWage=0, scCost=0, empDays=0, scDays=0;
  const workDates=new Set();
  Object.entries(attendance).forEach(([date,day])=>{
    (day.employees||[]).forEach(r=>{
      if(r.siteId===siteId){
        const e=employees.find(x=>x.id===r.empId);
        if(e)empWage+=e.dailyWage*r.hours;
        empDays+=r.hours; // 人工数（0.5 or 1）
        workDates.add(date);
      }
    });
    (day.subcontractors||[]).forEach(r=>{
      if(r.siteId===siteId){
        const s=subcontractors.find(x=>x.id===r.scId);
        if(s)scCost+=s.dailyRate*r.count;
        scDays+=r.count;
        workDates.add(date);
      }
    });
  });
  return {empWage,scCost,empDays,scDays,totalDays:empDays+scDays,workDays:workDates.size,total:empWage+scCost};
}
function calcSite(s,laborCost=0) {
  const manualCost=COST_KEYS.reduce((a,k)=>a+(+s[k]||0),0);
  const totalCost=manualCost+laborCost;
  const gross=(+s.contract||0)-totalCost;
  const rate=s.contract?gross/+s.contract:0;
  return {totalCost,gross,rate};
}
function getMonthDays(ym) {
  if(!ym)return[];
  const [y,m]=ym.split("-").map(Number);
  return Array.from({length:new Date(y,m,0).getDate()},(_,i)=>`${ym}-${String(i+1).padStart(2,"0")}`);
}
function getDow(d){return["日","月","火","水","木","金","土"][new Date(d).getDay()];}

// ── 資金繰り計算ロジック ──
function monthStr(y, m) {
  // y=year, m=month (1-12). Normalize.
  const d = new Date(y, m-1, 1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
}
function addMonths(ym, delta) {
  const [y,m]=ym.split("-").map(Number);
  const d = new Date(y, m-1 + delta, 1);
  return monthStr(d.getFullYear(), d.getMonth()+1);
}
function clampDayToMonth(ym, day) {
  const [y,m]=ym.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const d = Math.min(Math.max(1, +day||1), lastDay);
  return `${ym}-${String(d).padStart(2,"0")}`;
}

/**
 * 月別の収支予測を計算。
 * @returns {Array} [{month, income[], expense[], incomeTotal, expenseTotal, net}]
 */
function calcMonthlyCashflow({ monthsAhead, sites, employees, subcontractors, attendance, cashflow }) {
  const now = new Date();
  const startYM = monthStr(now.getFullYear(), now.getMonth()+1);
  const results = [];

  for (let i = 0; i < monthsAhead; i++) {
    const ym = addMonths(startYM, i);
    const income = [];
    const expense = [];

    // ── 収入: 現場の入金予定 ──
    sites.forEach(site => {
      const payments = Array.isArray(site.payments) ? site.payments : [];
      if (payments.length > 0) {
        // 複数回払い: 各入金を個別に計上（paid=trueは除外＝入金済み）
        payments.forEach((p, pi) => {
          if (p.paid) return;
          if (!p.date || !p.amount) return;
          if (p.date.slice(0,7) !== ym) return;
          income.push({
            id: `site-${site.id}-p${p.id||pi}`,
            date: p.date,
            name: site.name,
            type: p.label || "現場入金",
            amount: +p.amount,
            auto: true,
            refId: site.id,
          });
        });
      } else {
        // 旧データ互換: payments未設定の場合、完了月の設定日に税込金額を一括計上
        if (!site.month) return;
        const override = (cashflow.sitePaymentOverrides||{})[site.id];
        let payDate;
        if (override && override.date) {
          payDate = override.date;
        } else {
          payDate = clampDayToMonth(site.month, cashflow.defaultPaymentDay || 25);
        }
        if (payDate.slice(0,7) === ym) {
          const amount = +site.contractTax || Math.round((+site.contract||0) * 1.1);
          if (amount > 0) {
            income.push({
              id: `site-${site.id}`,
              date: payDate,
              name: site.name,
              type: "現場入金（税込・一括）",
              amount,
              auto: true,
              refId: site.id,
            });
          }
        }
      }
    });

    // ── 支出: 給与（従業員ごと、月末ごとに集計） ──
    const daysInMonth = getMonthDays(ym);
    employees.forEach(emp => {
      let total = 0;
      daysInMonth.forEach(d => {
        const rec = ((attendance[d]||{}).employees||[]).find(r => r.empId === emp.id);
        if (rec && rec.siteId) {
          total += emp.dailyWage * rec.hours;
        }
      });
      if (total > 0) {
        expense.push({
          id: `salary-${emp.id}-${ym}`,
          date: clampDayToMonth(ym, cashflow.defaultSalaryDay || 25),
          name: emp.name,
          type: "給与",
          amount: total,
          auto: true,
        });
      }
    });

    // ── 支出: 外注費（外注先ごと） ──
    subcontractors.forEach(sc => {
      let total = 0;
      daysInMonth.forEach(d => {
        const rec = ((attendance[d]||{}).subcontractors||[]).find(r => r.scId === sc.id);
        if (rec && rec.siteId && rec.count > 0) {
          total += sc.dailyRate * rec.count;
        }
      });
      if (total > 0) {
        expense.push({
          id: `subcon-${sc.id}-${ym}`,
          date: clampDayToMonth(ym, cashflow.defaultSubconDay || 31),
          name: sc.company,
          type: "外注費",
          amount: total,
          auto: true,
        });
      }
    });

    // ── 支出: 固定費 ──
    (cashflow.fixedCosts||[]).forEach(fc => {
      if (+fc.amount > 0) {
        expense.push({
          id: `fixed-${fc.id}-${ym}`,
          date: clampDayToMonth(ym, fc.day || 27),
          name: fc.name,
          type: fc.category || "固定費",
          amount: +fc.amount,
          fixed: true,
        });
      }
    });

    // Sort by date
    income.sort((a,b) => a.date.localeCompare(b.date));
    expense.sort((a,b) => a.date.localeCompare(b.date));

    const incomeTotal = income.reduce((a,x)=>a+x.amount, 0);
    const expenseTotal = expense.reduce((a,x)=>a+x.amount, 0);

    // ── 最大ケース計算（従業員が日曜以外休まず全日出勤したと仮定） ──
    // 月の「非日曜」日数を数える
    const nonSundayDays = daysInMonth.filter(d => new Date(d).getDay() !== 0).length;
    // 全従業員の日給合計
    const totalDailyWage = employees.reduce((a,e) => a + (+e.dailyWage||0), 0);
    // 最大給与支出（日曜以外・全員・全日働いた場合）
    const maxSalaryExpense = nonSundayDays * totalDailyWage;
    // 実際の給与支出（既入力の出勤から集計済み）
    const actualSalaryExpense = expense
      .filter(e => e.type === "給与")
      .reduce((a,x) => a + x.amount, 0);
    // 外注と固定費は既存の値をそのまま使う
    const subconAndFixed = expenseTotal - actualSalaryExpense;
    const maxExpenseTotal = maxSalaryExpense + subconAndFixed;

    results.push({
      month: ym,
      income, expense, incomeTotal, expenseTotal,
      net: incomeTotal - expenseTotal,
      // 最大ケース（上限予測）
      maxSalaryExpense, actualSalaryExpense, maxExpenseTotal,
      maxNet: incomeTotal - maxExpenseTotal,
      nonSundayDays, totalDailyWage,
    });
  }

  // Cumulative balance（通常予測）
  let balance = +cashflow.startingBalance || 0;
  results.forEach(r => {
    r.startBalance = balance;
    balance += r.net;
    r.endBalance = balance;
  });
  // Cumulative balance（最大ケース）
  let maxBalance = +cashflow.startingBalance || 0;
  results.forEach(r => {
    r.maxStartBalance = maxBalance;
    maxBalance += r.maxNet;
    r.maxEndBalance = maxBalance;
  });

  return results;
}

// ── HTML-based PDF (browser print) — supports full Japanese ──────────────────
function openPrintWindow(html, title) {
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) { alert("ポップアップがブロックされました。ブラウザの設定でこのサイトのポップアップを許可してください。"); return; }

  // ツールバー（画面上部に固定・印刷時は非表示）を <body> の直後に注入
  const toolbarHtml = `
    <div class="no-print toolbar-fixed">
      <button onclick="window.close()" class="tb-btn tb-close">← 閉じる</button>
      <div class="tb-title">${title || "プレビュー"}</div>
      <button onclick="window.print()" class="tb-btn tb-print">🖨 印刷 / PDF保存</button>
    </div>
    <div class="no-print toolbar-spacer"></div>
  `;
  const extraCss = `
    <style>
      .toolbar-fixed {
        position: fixed; top: 0; left: 0; right: 0; z-index: 9999;
        background: linear-gradient(180deg, #0b0e17, #111827);
        border-bottom: 2px solid #d4a853;
        padding: 12px 16px;
        display: flex; align-items: center; gap: 12px;
        font-family: 'Noto Sans JP', sans-serif;
      }
      .tb-btn {
        background: linear-gradient(135deg, #d4a853, #b8882a);
        color: #0b0e17; border: none; border-radius: 10px;
        padding: 12px 18px; font-size: 15px; font-weight: 800;
        cursor: pointer; font-family: inherit; white-space: nowrap;
        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      }
      .tb-btn:active { transform: translateY(1px); }
      .tb-close {
        background: #1e2a3d; color: #fff; border: 1px solid #334155;
      }
      .tb-title {
        flex: 1; color: #f5f7fa; font-weight: 700; font-size: 14px;
        text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .toolbar-spacer { height: 72px; }
      @media print {
        .no-print { display: none !important; }
      }
    </style>
  `;

  // <head> 末尾に extraCss を、<body> 開始直後に toolbarHtml を注入
  let patched = html;
  if (patched.includes("</head>")) {
    patched = patched.replace("</head>", extraCss + "</head>");
  } else {
    patched = extraCss + patched;
  }
  if (patched.includes("<body>")) {
    patched = patched.replace("<body>", "<body>" + toolbarHtml);
  } else {
    patched = toolbarHtml + patched;
  }

  w.document.write(patched);
  w.document.close();
  w.focus();
  // 自動印刷は残すが、閉じるとツールバー付きの画面が残るので戻れる
  setTimeout(() => { try { w.print(); } catch(e) {} }, 500);
}

const PRINT_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;800&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Noto Sans JP', sans-serif; color: #1a1a1a; background: #fff; padding: 32px 40px; line-height: 1.5; }
  .accent-bar { height: 4px; background: linear-gradient(90deg, #d4a853, #b8882a); margin-bottom: 20px; border-radius: 2px; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 8px; }
  .label-tag { font-size: 10px; letter-spacing: 3px; color: #b8882a; font-weight: 700; }
  .title { font-size: 28px; font-weight: 800; margin-bottom: 4px; letter-spacing: -0.5px; }
  .subtitle { font-size: 13px; color: #666; margin-bottom: 18px; }
  .divider-gold { height: 1px; background: linear-gradient(90deg, transparent, #d4a853, transparent); margin: 16px 0; }
  .divider { height: 1px; background: #e5e5e5; margin: 12px 0; }
  .section-title { font-size: 11px; letter-spacing: 2px; color: #b8882a; font-weight: 700; margin: 24px 0 12px; text-transform: uppercase; }
  .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
  .row .label { color: #666; }
  .row .value { font-weight: 700; color: #1a1a1a; }
  .row-bold { padding: 12px 0; border-bottom: 2px solid #d4a853; }
  .row-bold .label { font-size: 14px; color: #1a1a1a; font-weight: 700; }
  .row-bold .value { font-size: 18px; color: #b8882a; }
  .row-grand { background: linear-gradient(135deg, #fef8e8, #fdf3d5); border: 2px solid #d4a853; border-radius: 10px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; margin-top: 16px; }
  .row-grand .label { font-size: 14px; font-weight: 700; }
  .row-grand .value { font-size: 26px; font-weight: 800; color: #b8882a; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  th { background: #f8f5ed; color: #b8882a; padding: 10px 8px; text-align: left; font-weight: 700; font-size: 11px; letter-spacing: 1px; border-bottom: 2px solid #d4a853; }
  td { padding: 10px 8px; border-bottom: 1px solid #f0f0f0; }
  tr.sun td { background: #fef2f2; color: #c92a2a; }
  .num { text-align: right; font-feature-settings: "tnum"; }
  .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e5e5e5; font-size: 10px; color: #999; text-align: center; }
  .stats { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; margin: 16px 0; }
  .stat { background: #f8f9fb; border: 1px solid #e5e5e5; border-radius: 8px; padding: 12px; text-align: center; }
  .stat-label { font-size: 10px; color: #666; letter-spacing: 1px; margin-bottom: 4px; }
  .stat-value { font-size: 15px; font-weight: 800; color: #1a1a1a; }
  .stat-value.green { color: #2c8a4f; }
  .stat-value.orange { color: #c97a4a; }
  .stat-value.red { color: #c92a2a; }
  @media print {
    body { padding: 16mm 18mm; }
    @page { size: A4; margin: 0; }
  }
`;

const YEN_PRINT = (n) => `¥${(+n||0).toLocaleString("ja-JP")}`;

async function downloadPayslipPDF(emp, month, baseWage, sundayBonus, sundayDays, siteAllowance, grandTotal, detail, paidDays = 0, paidWage = 0) {
  const rows = detail.map(d => {
    if (d.rest) {
      return `<tr style="opacity:0.55">
        <td><b>${d.date.slice(5)}</b></td>
        <td><b>${d.dow}</b></td>
        <td style="font-style:italic;color:#888">休み</td>
        <td style="color:#888">—</td>
        <td class="num" style="color:#888">—</td>
      </tr>`;
    }
    return `<tr>
      <td><b>${d.date.slice(5)}</b></td>
      <td><b>${d.dow}</b></td>
      <td>${d.site}</td>
      <td>${d.paid?"有給":(d.hours===1?"全日":"半日")}${d.bonus>0?` <span style="color:#c92a2a;font-size:10px">+${YEN_PRINT(d.bonus)}</span>`:""}</td>
      <td class="num"><b>${YEN_PRINT(d.wage+d.bonus)}</b></td>
    </tr>`;
  }).join("");

  const html = `
    <!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8">
    <title>給与明細_${emp.name}_${month}</title>
    <style>${PRINT_CSS}</style></head><body>
    <div class="accent-bar"></div>
    <div class="header">
      <div>
        <div class="label-tag">PAYSLIP</div>
        <div class="title">${emp.name}</div>
        <div class="subtitle">${emp.role} ・ ${month.replace("-","年")}月分</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#666">
        発行日: ${todayStr()}<br>
        日給単価: ${YEN_PRINT(emp.dailyWage)}<br>
        出勤日数: ${detail.filter(d=>!d.paid).reduce((a,d)=>a+d.hours,0)}日${paidDays>0?`<br>有給取得: ${paidDays}日`:""}
      </div>
    </div>

    <div class="section-title">支給内訳</div>
    <div class="row"><span class="label">基本給</span><span class="value">${YEN_PRINT(baseWage)}</span></div>
    ${paidWage>0?`<div class="row"><span class="label">有給休暇（${paidDays}日 × ${YEN_PRINT(emp.dailyWage)}）</span><span class="value" style="color:#b8882a">+${YEN_PRINT(paidWage)}</span></div>`:""}
    ${sundayBonus>0?`<div class="row"><span class="label">休日出勤手当（日曜${sundayDays}日 × ¥1,000）</span><span class="value" style="color:#c92a2a">+${YEN_PRINT(sundayBonus)}</span></div>`:""}
    ${+siteAllowance>0?`<div class="row"><span class="label">現場手当</span><span class="value" style="color:#b8882a">+${YEN_PRINT(+siteAllowance)}</span></div>`:""}

    <div class="row-grand">
      <span class="label">支給合計</span>
      <span class="value">${YEN_PRINT(grandTotal)}</span>
    </div>

    <div class="section-title">出勤明細 (${detail.filter(d=>!d.rest).length}件)</div>
    <table>
      <thead><tr><th>日付</th><th>曜</th><th>現場名</th><th>区分</th><th class="num">金額</th></tr></thead>
      <tbody>${rows||'<tr><td colspan="5" style="text-align:center;color:#999;padding:24px">出勤記録なし</td></tr>'}</tbody>
    </table>

    <div class="footer">この書類は ${todayStr()} に発行されました</div>
    </body></html>
  `;
  openPrintWindow(html, `給与明細_${emp.name}_${month}`);
}

async function downloadSitePDF(site, labor, totalCost, gross, rate) {
  const gc = gross>=0 ? "green" : "red";
  const taxInc = site.contractTax || Math.round((+site.contract||0)*1.1);
  const tax = taxInc - (+site.contract||0);

  const costRows = [
    [`人件費（従業員 ${labor.empDays||0}人工）`, labor.empWage, "#2a6db8"],
    [`人件費（外注 ${labor.scDays||0}人工）`,   labor.scCost,  "#c97a4a"],
    ...COST_KEYS.map(k => [k, +site[k]||0, "#444"]),
  ].filter(([,v]) => v > 0);

  const costRowsHtml = costRows.map(([lbl,val,color]) =>
    `<div class="row"><span class="label" style="color:${color}">${lbl}</span><span class="value">${YEN_PRINT(val)}</span></div>`
  ).join("");

  const html = `
    <!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8">
    <title>現場報告書_${site.name}_${site.month}</title>
    <style>${PRINT_CSS}</style></head><body>
    <div class="accent-bar"></div>
    <div class="header">
      <div>
        <div class="label-tag">SITE REPORT</div>
        <div class="title">${site.name}</div>
        <div class="subtitle">完了年月: ${site.month}</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#666">発行日: ${todayStr()}</div>
    </div>

    <div class="stats">
      <div class="stat"><div class="stat-label">経費合計</div><div class="stat-value orange">${YEN_PRINT(totalCost)}</div></div>
      <div class="stat"><div class="stat-label">粗利益</div><div class="stat-value ${gc}">${YEN_PRINT(gross)}</div></div>
      <div class="stat"><div class="stat-label">粗利率</div><div class="stat-value ${gc}">${(rate*100).toFixed(1)}%</div></div>
    </div>

    ${(labor.totalDays||0)>0?`
    <div class="section-title">人 工 数</div>
    <div class="stats">
      <div class="stat"><div class="stat-label">延べ人工</div><div class="stat-value">${labor.totalDays}人工</div></div>
      <div class="stat"><div class="stat-label">自社</div><div class="stat-value" style="color:#2a6db8">${labor.empDays}人工</div></div>
      <div class="stat"><div class="stat-label">外注</div><div class="stat-value orange">${labor.scDays}人工</div></div>
    </div>
    <div style="text-align:center;font-size:11px;color:#666;margin-top:-8px;margin-bottom:16px">稼働日数: ${labor.workDays}日</div>
    `:""}

    ${(() => {
      const targetDays = calcTargetDays(site.contract);
      if (targetDays === 0) return "";
      const actualDays = labor.totalDays || 0;
      const over = actualDays > targetDays;
      const diff = Math.round((actualDays - targetDays)*10)/10;
      const diffColor = over ? "#c92a2a" : "#2c8a4f";
      return `
        <div class="section-title">🎯 目標人工数（粗利30%確保）</div>
        <div class="stats">
          <div class="stat"><div class="stat-label">目標</div><div class="stat-value" style="color:#b8882a">${targetDays}人工</div></div>
          <div class="stat"><div class="stat-label">実績</div><div class="stat-value" style="color:${diffColor}">${actualDays}人工</div></div>
          <div class="stat"><div class="stat-label">${over?"超過":"残り"}</div><div class="stat-value" style="color:${diffColor}">${over?"+"+diff:Math.round((targetDays-actualDays)*10)/10}人工</div></div>
        </div>
        <div style="text-align:center;font-size:11px;color:#666;margin-top:-8px;margin-bottom:16px">計算: 税抜 ${YEN_PRINT(+site.contract||0)} × 70% ÷ ${YEN_PRINT(TARGET_LABOR_UNIT)}/人工</div>
      `;
    })()}

    <div class="section-title">売 上</div>
    <div class="row"><span class="label">請負金額（税抜）</span><span class="value">${YEN_PRINT(site.contract)}</span></div>
    <div class="row"><span class="label">請負金額（税込）</span><span class="value">${YEN_PRINT(taxInc)}</span></div>
    <div class="row"><span class="label">消費税額</span><span class="value">${YEN_PRINT(tax)}</span></div>

    <div class="section-title">直 接 経 費</div>
    ${costRowsHtml || '<div class="row"><span class="label">経費の入力なし</span><span class="value">—</span></div>'}
    <div class="row row-bold"><span class="label">直接経費 合計</span><span class="value">${YEN_PRINT(totalCost)}</span></div>

    <div class="row-grand" style="margin-top:24px;${gross<0?'background:linear-gradient(135deg,#fef2f2,#fee);border-color:#c92a2a':''}">
      <div>
        <div style="font-size:11px;color:#666;letter-spacing:2px;margin-bottom:4px">粗 利 益</div>
        <div style="font-size:28px;font-weight:800;color:${gross>=0?'#2c8a4f':'#c92a2a'}">${YEN_PRINT(gross)}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:11px;color:#666;letter-spacing:2px;margin-bottom:4px">粗 利 率</div>
        <div style="font-size:24px;font-weight:800;color:${gross>=0?'#2c8a4f':'#c92a2a'}">${(rate*100).toFixed(1)}%</div>
      </div>
    </div>

    <div class="footer">この書類は ${todayStr()} に発行されました</div>
    </body></html>
  `;
  openPrintWindow(html, `現場報告書_${site.name}_${site.month}`);
}

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg:      "#0b0e17",
  bgCard:  "#111827",
  bgDeep:  "#080b12",
  border:  "#1e2a3d",
  borderHi:"#d4a853",
  gold:    "#d4a853",
  goldLt:  "#f0c96a",
  text:    "#e8eaf0",
  textSub: "#94a3b8",
  textDim: "#5d6b85",
  green:   "#5cc98a",
  greenDk: "#1a3d2a",
  red:     "#e05c5c",
  redDk:   "#3d1a1a",
  blue:    "#5ba8d4",
  orange:  "#e07b4a",
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;800&family=JetBrains+Mono:wght@500;700;800&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: ${C.bg}; }
  input, select, button { font-family: inherit; }
  select option { background: #111827; }
  ::-webkit-scrollbar { width: 4px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #1e2a3d; border-radius: 2px; }
  input[type=date]::-webkit-calendar-picker-indicator,
  input[type=month]::-webkit-calendar-picker-indicator { filter: invert(0.5); }
  @keyframes fadeUp { from { opacity:0; transform:translateY(12px); } to { opacity:1; transform:translateY(0); } }
  @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.5; } }
  .card-anim { animation: fadeUp 0.3s ease both; }
`;

// ── Shared UI ─────────────────────────────────────────────────────────────────
const s = {
  card: { background:C.bgCard, border:`1px solid ${C.border}`, borderRadius:16, padding:"16px 18px", marginBottom:12 },
  label: { fontSize:10, color:C.textSub, letterSpacing:1.5, textTransform:"uppercase", fontWeight:700, marginBottom:6, display:"block" },
  input: { width:"100%", background:C.bgDeep, border:`1px solid ${C.border}`, borderRadius:10, padding:"12px 14px", fontSize:15, color:C.text, outline:"none", transition:"border 0.2s" },
  select: { width:"100%", background:C.bgDeep, border:`1px solid ${C.border}`, borderRadius:10, padding:"12px 14px", fontSize:14, color:C.text, outline:"none" },
  btnPrimary: { width:"100%", background:`linear-gradient(135deg, ${C.gold}, #b8882a)`, border:"none", borderRadius:12, padding:"14px", fontSize:15, fontWeight:700, color:C.bgDeep, cursor:"pointer", letterSpacing:0.5 },
  btnGhost: { width:"100%", background:"transparent", border:`1px solid ${C.border}`, borderRadius:12, padding:"13px", fontSize:14, fontWeight:600, color:C.textSub, cursor:"pointer" },
  btnDanger: { width:"100%", background:"transparent", border:`1px solid ${C.red}`, borderRadius:12, padding:"13px", fontSize:14, fontWeight:600, color:C.red, cursor:"pointer" },
};

function GlowDot({color}) {
  return <span style={{width:6,height:6,borderRadius:"50%",background:color,display:"inline-block",boxShadow:`0 0 8px ${color}`,flexShrink:0}}/>;
}

function Tag({children,color="#d4a853"}) {
  return <span style={{fontSize:10,fontWeight:700,color,background:color+"20",borderRadius:6,padding:"2px 8px",letterSpacing:0.5}}>{children}</span>;
}

function Divider({gold}) {
  return <div style={{height:1,background:gold?`linear-gradient(90deg,transparent,${C.gold},transparent)`:`linear-gradient(90deg,transparent,${C.border},transparent)`,margin:"12px 0"}}/>;
}

function StatBox({label,value,color=C.text,sub}) {
  return (
    <div style={{background:C.bgDeep,borderRadius:12,padding:"10px 12px",border:`1px solid ${C.border}`}}>
      <div style={{fontSize:10,color:C.textSub,letterSpacing:0.5,fontWeight:600,marginBottom:5}}>{label}</div>
      <div style={{fontSize:sub?15:17,fontWeight:700,color,fontFamily:"'JetBrains Mono',monospace",lineHeight:1.1,letterSpacing:-0.5}}>{value}</div>
    </div>
  );
}

function RateBar({rate}) {
  const p=Math.max(0,Math.min(1,+rate));
  const color=p>=0.3?C.green:p>=0.2?C.gold:p>=0.1?C.orange:C.red;
  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}>
        <span style={{fontSize:10,color:C.textSub,letterSpacing:1}}>粗利率</span>
        <span style={{fontSize:13,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace"}}>{PCT(rate)}</span>
      </div>
      <div style={{height:4,background:C.bgDeep,borderRadius:99,overflow:"hidden"}}>
        <div style={{height:"100%",width:`${p*100}%`,background:`linear-gradient(90deg,${color}88,${color})`,borderRadius:99,transition:"width 0.6s cubic-bezier(.4,0,.2,1)"}}/>
      </div>
    </div>
  );
}

function FInput({label,value,onChange,num,type,hint}) {
  const [focus,setFocus]=useState(false);
  return (
    <div style={{marginBottom:12}}>
      <label style={s.label}>{label}</label>
      <input type={type||(num?"number":"text")} inputMode={num?"numeric":undefined}
        value={value} onChange={e=>onChange(e.target.value)} placeholder={num?"0":""}
        onFocus={()=>setFocus(true)} onBlur={()=>setFocus(false)}
        style={{...s.input,borderColor:focus?C.gold:C.border}}/>
      {hint&&<div style={{fontSize:10,color:C.textSub,marginTop:4}}>{hint}</div>}
    </div>
  );
}

function FSelect({label,value,onChange,children}) {
  return (
    <div style={{marginBottom:12}}>
      <label style={s.label}>{label}</label>
      <select value={value} onChange={e=>onChange(e.target.value)} style={s.select}>{children}</select>
    </div>
  );
}

function BackHeader({title,onClose,right}) {
  return (
    <div style={{position:"sticky",top:0,background:C.bg,zIndex:20,padding:"14px 18px 12px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:12}}>
      <button onClick={onClose} style={{background:C.bgCard,border:`1px solid ${C.border}`,color:C.textSub,borderRadius:8,padding:"6px 12px",fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>← 戻る</button>
      <span style={{fontSize:16,fontWeight:800,color:C.text,flex:1,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5}}>{title}</span>
      {right}
    </div>
  );
}

function PdfButton({onClick,saving}) {
  return (
    <button onClick={onClick} disabled={saving}
      style={{width:"100%",background:saving?"#1a2030":`linear-gradient(135deg,${C.green},#3a9966)`,border:"none",borderRadius:12,padding:"13px",fontSize:14,fontWeight:700,color:saving?C.textSub:"#0a1a10",cursor:saving?"default":"pointer",marginBottom:10,display:"flex",alignItems:"center",justifyContent:"center",gap:8,transition:"all 0.2s",opacity:saving?0.7:1,fontFamily:"inherit"}}>
      {saving?"⏳ 生成中…":"📄 PDFで保存"}
    </button>
  );
}

function TabBar({tabs,active,onChange}) {
  return (
    <div style={{display:"flex",background:C.bgCard,borderTop:`1px solid ${C.border}`}}>
      {tabs.map(([key,icon,label])=>{
        const isActive=active===key;
        return (
          <button key={key} onClick={()=>onChange(key)}
            style={{flex:1,padding:"10px 4px 8px",border:"none",background:"transparent",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:4,position:"relative",transition:"all 0.2s"}}>
            {isActive&&<div style={{position:"absolute",top:0,left:"25%",right:"25%",height:2,background:`linear-gradient(90deg,transparent,${C.gold},transparent)`,borderRadius:"0 0 2px 2px"}}/>}
            <span style={{fontSize:20,filter:isActive?"none":"grayscale(1) opacity(0.4)",transition:"filter 0.2s"}}>{icon}</span>
            <span style={{fontSize:9,fontWeight:700,color:isActive?C.gold:C.textDim,letterSpacing:1,textTransform:"uppercase",transition:"color 0.2s"}}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// SITES TAB
// ══════════════════════════════════════════════════════════════════════════════
function SitesTab({sites,setSites,attendance,employees,subcontractors}) {
  const [editing,setEditing]=useState(null);
  const save=(f)=>{
    if(!f.id){
      const taken=new Set([...sites.map(x=>x.id),...idsInAttendance(attendance).sites]);
      setSites(s=>[...s,{...f,id:freshId("s",taken)}]);
    } else setSites(s=>s.map(x=>x.id===f.id?f:x));
    setEditing(null);
  };
  const del=(id)=>{if(window.confirm("この現場を削除しますか？")){setSites(s=>s.filter(x=>x.id!==id));setEditing(null);}};
  if(editing!==null)return <SiteForm site={editing} onSave={save} onDelete={del} onClose={()=>setEditing(null)} attendance={attendance} employees={employees} subcontractors={subcontractors}/>;
  return (
    <div style={{padding:"16px 16px 90px"}}>
      {sites.length===0&&(
        <div style={{textAlign:"center",padding:"60px 0"}}>
          <div style={{fontSize:52,marginBottom:12}}>🏗</div>
          <div style={{color:C.textSub,fontSize:14}}>現場がありません</div>
        </div>
      )}
      {sites.map((s,i)=>(
        <div key={s.id} className="card-anim" style={{animationDelay:`${i*0.05}s`}}>
          <SiteCard site={s} onEdit={setEditing} attendance={attendance} employees={employees} subcontractors={subcontractors}/>
        </div>
      ))}
      <button onClick={()=>setEditing({})}
        style={{position:"fixed",bottom:80,right:18,width:54,height:54,borderRadius:"50%",background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",color:C.bgDeep,fontSize:24,cursor:"pointer",zIndex:30,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:`0 4px 20px ${C.gold}50`,fontWeight:700}}>+</button>
    </div>
  );
}

function SiteCard({site,onEdit,attendance,employees,subcontractors}) {
  const labor=calcLaborBySite(site.id,attendance,employees,subcontractors);
  const {totalCost,gross,rate}=calcSite(site,labor.total);
  const gc=gross>=0?C.green:C.red;
  const taxInc=site.contractTax||Math.round((+site.contract||0)*1.1);
  return (
    <div onClick={()=>onEdit(site)}
      style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:18,padding:"18px",marginBottom:12,cursor:"pointer",position:"relative",overflow:"hidden",transition:"border-color 0.2s"}}
      onMouseEnter={e=>e.currentTarget.style.borderColor=C.gold}
      onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
      <div style={{position:"absolute",top:0,right:0,width:80,height:80,background:`radial-gradient(${gc}15,transparent 70%)`,pointerEvents:"none"}}/>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:14}}>
        <div>
          <div style={{fontSize:15,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.3,marginBottom:4}}>{site.name}</div>
          <Tag>{site.month}</Tag>
        </div>
        <div style={{textAlign:"right"}}>
          <div style={{fontSize:11,color:C.textSub,marginBottom:2}}>税込</div>
          <div style={{fontSize:16,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(taxInc)}</div>
          <div style={{fontSize:10,color:C.textSub}}>税抜 {YEN(site.contract)}</div>
        </div>
      </div>
      {labor.total>0&&(
        <div style={{display:"flex",gap:8,marginBottom:14,flexWrap:"wrap"}}>
          {labor.empDays>0&&<div style={{display:"flex",alignItems:"center",gap:5,background:C.bgDeep,borderRadius:8,padding:"4px 10px",border:`1px solid ${C.border}`}}><GlowDot color={C.blue}/><span style={{fontSize:10,color:C.textSub}}>自社 {labor.empDays}人工 · {YEN(labor.empWage)}</span></div>}
          {labor.scDays>0&&<div style={{display:"flex",alignItems:"center",gap:5,background:C.bgDeep,borderRadius:8,padding:"4px 10px",border:`1px solid ${C.border}`}}><GlowDot color={C.orange}/><span style={{fontSize:10,color:C.textSub}}>外注 {labor.scDays}人工 · {YEN(labor.scCost)}</span></div>}
        </div>
      )}
      {(() => {
        const pays = Array.isArray(site.payments) ? site.payments : [];
        if (pays.length === 0) return null;
        const paid = pays.filter(p => p.paid).reduce((a,p)=>a+(+p.amount||0),0);
        const remain = pays.filter(p => !p.paid).reduce((a,p)=>a+(+p.amount||0),0);
        const total = paid + remain;
        const pct = total>0 ? paid/total : 0;
        return (
          <div style={{marginBottom:14}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}>
              <span style={{fontSize:10,color:C.textSub,letterSpacing:1}}>💵 入金 {pays.filter(p=>p.paid).length}/{pays.length}件</span>
              <span style={{fontSize:11,fontWeight:700,color:C.green,fontFamily:"'JetBrains Mono',monospace"}}>
                済 {YEN(paid)} / 残 {YEN(remain)}
              </span>
            </div>
            <div style={{height:4,background:C.bgDeep,borderRadius:99,overflow:"hidden"}}>
              <div style={{height:"100%",width:`${pct*100}%`,background:`linear-gradient(90deg,${C.green}88,${C.green})`,borderRadius:99,transition:"width 0.6s"}}/>
            </div>
          </div>
        );
      })()}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:14}}>
        <StatBox label="経費合計" value={YEN(totalCost)} color={C.orange}/>
        <StatBox label="粗利益" value={YEN(gross)} color={gc}/>
      </div>
      {(() => {
        const targetDays = calcTargetDays(site.contract);
        if (targetDays === 0) return <RateBar rate={rate}/>;
        const actualDays = labor.totalDays || 0;
        const progress = targetDays > 0 ? actualDays / targetDays : 0;
        const remaining = Math.max(0, Math.round((targetDays - actualDays)*10)/10);
        const over = actualDays > targetDays;
        const progColor = over ? C.red : progress >= 0.8 ? C.orange : C.green;
        return (
          <>
            <div style={{marginBottom:10}}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}>
                <span style={{fontSize:10,color:C.textSub,letterSpacing:1}}>人工 {actualDays}/{targetDays}</span>
                <span style={{fontSize:11,fontWeight:800,color:progColor,fontFamily:"'JetBrains Mono',monospace"}}>
                  {over ? `超過 +${Math.round((actualDays-targetDays)*10)/10}人工` : `残り ${remaining}人工`}
                </span>
              </div>
              <div style={{height:4,background:C.bgDeep,borderRadius:99,overflow:"hidden"}}>
                <div style={{height:"100%",width:`${Math.min(100,progress*100)}%`,background:`linear-gradient(90deg,${progColor}88,${progColor})`,borderRadius:99,transition:"width 0.6s cubic-bezier(.4,0,.2,1)"}}/>
              </div>
            </div>
            <RateBar rate={rate}/>
          </>
        );
      })()}
    </div>
  );
}

// ── 入金予定エディタ（複数回払い対応） ──
function PaymentsEditor({ payments, contractTax, contract, month, onChange }) {
  const sum = payments.reduce((a,p)=>a+(+p.amount||0), 0);
  const expectedTotal = +contractTax || Math.round((+contract||0)*1.1);
  const remaining = expectedTotal - sum;

  const addPayment = (preset) => {
    const base = month ? `${month}-15` : todayStr();
    const next = [...payments, {
      id: uid("pay"),
      date: base,
      amount: preset?.amount || "",
      label: preset?.label || `${payments.length+1}回目`,
      paid: false,
    }];
    onChange(next);
  };

  const updatePayment = (idx, key, value) => {
    const next = [...payments];
    next[idx] = {...next[idx], [key]: value};
    onChange(next);
  };

  const removePayment = (idx) => {
    if (!window.confirm("この入金予定を削除しますか？")) return;
    onChange(payments.filter((_,i)=>i!==idx));
  };

  // 件数指定で空の入金枠を複数まとめて追加（金額は手入力）
  const createEmptySlots = (n) => {
    const m = month || todayStr().slice(0,7);
    const labels2 = ["前金", "完了金"];
    const labels3 = ["着手金", "中間金", "完了金"];
    const labels4 = ["着手金", "1回目中間金", "2回目中間金", "完了金"];
    const labelsFor = (i, total) => {
      if (total === 2) return labels2[i];
      if (total === 3) return labels3[i];
      if (total === 4) return labels4[i];
      if (i === 0) return "着手金";
      if (i === total - 1) return "完了金";
      return `${i}回目`;
    };
    const next = Array.from({length:n}, (_, i) => ({
      id: uid("pay"),
      date: `${addMonths(m, i)}-15`,
      amount: "",
      label: labelsFor(i, n),
      paid: false,
    }));
    onChange(next);
  };

  return (
    <div style={{...s.card, borderColor: payments.length > 0 ? C.green+"60" : C.border}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
        <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1}}>💵 入金予定（出来高払い対応）</div>
        <Tag color={payments.length>0?C.green:C.textSub}>{payments.length}件</Tag>
      </div>

      {payments.length === 0 && (
        <div style={{background:C.bgDeep,borderRadius:10,padding:"14px",fontSize:12,color:C.textSub,lineHeight:1.6,marginBottom:12,border:`1px dashed ${C.border}`}}>
          未設定の場合は、完了月の全体設定日に <b style={{color:C.text}}>税込金額が一括</b> で入金予定に計上されます。<br/>
          出来高払いの場合は下のボタンで分割入金を登録してください。
        </div>
      )}

      {payments.map((p, i) => (
        <div key={p.id} style={{background:C.bgDeep,border:`1px solid ${p.paid?C.green+"60":C.border}`,borderRadius:12,padding:"12px 14px",marginBottom:10}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <input value={p.label||""} onChange={e=>updatePayment(i,"label",e.target.value)}
              placeholder={`${i+1}回目`}
              style={{flex:1,background:"transparent",border:"none",color:C.text,fontSize:13,fontWeight:700,outline:"none",fontFamily:"inherit"}}/>
            <button onClick={()=>removePayment(i)}
              style={{background:"transparent",border:"none",color:C.red,fontSize:16,cursor:"pointer",padding:"2px 6px"}}>🗑</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:10}}>
            <div>
              <label style={{fontSize:9,color:C.textSub,letterSpacing:0.5,fontWeight:700,marginBottom:4,display:"block"}}>入金予定日</label>
              <input type="date" value={p.date||""} onChange={e=>updatePayment(i,"date",e.target.value)}
                style={{width:"100%",background:C.bg,border:`1px solid ${C.border}`,borderRadius:8,padding:"9px 10px",fontSize:13,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
            </div>
            <div>
              <label style={{fontSize:9,color:C.textSub,letterSpacing:0.5,fontWeight:700,marginBottom:4,display:"block"}}>金額（円）</label>
              <input type="number" inputMode="numeric" value={p.amount||""} onChange={e=>updatePayment(i,"amount",e.target.value)}
                placeholder="0"
                style={{width:"100%",background:C.bg,border:`1px solid ${C.border}`,borderRadius:8,padding:"9px 10px",fontSize:13,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
            </div>
          </div>
          <label style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer",fontSize:11,color:p.paid?C.green:C.textSub,fontWeight:600}}>
            <input type="checkbox" checked={!!p.paid} onChange={e=>updatePayment(i,"paid",e.target.checked)}
              style={{width:16,height:16,accentColor:C.green,cursor:"pointer"}}/>
            {p.paid ? "✓ 入金済み（資金繰りから除外）" : "入金済みにする"}
          </label>
        </div>
      ))}

      <button onClick={()=>addPayment()}
        style={{width:"100%",background:"transparent",border:`1.5px dashed ${C.gold}`,borderRadius:10,padding:"11px",fontSize:13,fontWeight:700,color:C.gold,cursor:"pointer",marginBottom:10,fontFamily:"inherit"}}>
        ＋ 入金予定を追加
      </button>

      {payments.length === 0 && (
        <>
          <div style={{fontSize:10,color:C.textSub,letterSpacing:1,marginBottom:6,fontWeight:700,textAlign:"center"}}>またはまとめて作成</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:8,marginBottom:8}}>
            {[2,3,4,5].map(n => (
              <button key={n} onClick={()=>createEmptySlots(n)}
                style={{background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 6px",fontSize:11,fontWeight:700,color:C.gold,cursor:"pointer",fontFamily:"inherit",display:"flex",flexDirection:"column",alignItems:"center",gap:2}}
                onMouseEnter={e=>e.currentTarget.style.borderColor=C.gold}
                onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
                <span style={{fontSize:14}}>{n}</span>
                <span style={{fontSize:9,color:C.textSub,fontWeight:500}}>回分</span>
              </button>
            ))}
          </div>
          <div style={{fontSize:10,color:C.textDim,textAlign:"center",marginBottom:8,lineHeight:1.5}}>
            日付は1ヶ月ずつずらして登録・金額は後から手入力
          </div>
        </>
      )}

      {payments.length > 0 && expectedTotal > 0 && (
        <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 14px",marginTop:4,border:`1px solid ${C.border}`}}>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:C.textSub,marginBottom:4}}>
            <span>入金予定合計</span>
            <span style={{color:C.text,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(sum)}</span>
          </div>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:C.textSub,marginBottom:4}}>
            <span>税込請負金額</span>
            <span style={{color:C.text,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(expectedTotal)}</span>
          </div>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:12,fontWeight:700,marginTop:6,paddingTop:6,borderTop:`1px solid ${C.border}`}}>
            <span style={{color:Math.abs(remaining)<1?C.green:C.orange}}>
              {Math.abs(remaining)<1?"✓ 一致":remaining>0?"残り":"超過"}
            </span>
            <span style={{color:Math.abs(remaining)<1?C.green:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>
              {Math.abs(remaining)<1?YEN(0):YEN(Math.abs(remaining))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function SiteForm({site,onSave,onDelete,onClose,attendance,employees,subcontractors}) {
  const isNew=!site.id;
  const [f,setF]=useState({name:"",month:todayStr().slice(0,7),contract:"",contractTax:"",材料費:"",外注費:"",交通費:"",消耗品:"",その他:"",payments:[],...site});
  const [saving,setSaving]=useState(false);
  const set=k=>v=>setF(p=>({...p,[k]:v}));
  const labor=site.id?calcLaborBySite(site.id,attendance,employees,subcontractors):{empWage:0,scCost:0,total:0};
  const {totalCost,gross,rate}=calcSite(f,labor.total);
  const gc=gross>=0?C.green:C.red;

  return (
    <div style={{minHeight:"100vh",background:C.bg,fontFamily:"'Noto Sans JP',sans-serif"}}>
      <BackHeader title={isNew?"新規現場":"現場編集"} onClose={onClose}/>
      <div style={{padding:"16px 16px 100px"}}>
        {/* Live KPI */}
        <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${C.border}`,borderRadius:16,padding:"16px",marginBottom:16}}>
          <div style={{fontSize:10,color:C.gold,letterSpacing:1.5,fontWeight:700,marginBottom:12}}>LIVE PREVIEW</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10}}>
            <StatBox label="経費計" value={YEN(totalCost)} color={C.orange} sub/>
            <StatBox label="粗利益" value={YEN(gross)} color={gc} sub/>
            <StatBox label="粗利率" value={PCT(rate)} color={gc} sub/>
          </div>
        </div>

        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>📍 現場情報</div>
          <FInput label="現場名・物件名" value={f.name} onChange={set("name")}/>
          <FInput label="完了年月" value={f.month} onChange={set("month")} type="month"/>
        </div>

        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>💴 売上</div>
          <FInput label="請負金額（税抜）" value={f.contract} num
            onChange={v=>{set("contract")(v);set("contractTax")(v?String(Math.round(+v*1.1)):"");}}/>
          <FInput label="請負金額（税込）" value={f.contractTax} onChange={set("contractTax")} num
            hint={f.contract?`消費税: ${YEN(Math.round((+f.contractTax||0)-(+f.contract||0)))}`:undefined}/>
        </div>

        {/* 入金予定（複数回対応・出来高払い） */}
        <PaymentsEditor
          payments={f.payments||[]}
          contractTax={f.contractTax}
          contract={f.contract}
          month={f.month}
          onChange={v=>set("payments")(v)}
        />

        {/* 目標人工数（粗利30%確保のため） */}
        {(() => {
          const targetDays = calcTargetDays(f.contract);
          if (!f.contract || targetDays === 0) return null;
          const actualDays = labor.totalDays || 0;
          const remaining = Math.round((targetDays - actualDays)*10)/10;
          const over = actualDays > targetDays;
          const progress = actualDays / targetDays;
          const progColor = over ? C.red : progress >= 0.8 ? C.orange : C.green;
          const budgetAmount = Math.round((+f.contract||0) * (1 - TARGET_PROFIT_RATE));
          return (
            <div style={{...s.card,borderColor:C.gold+"60",background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1}}>🎯 目標人工数</div>
                <Tag color={C.gold}>粗利30%確保</Tag>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:12}}>
                <StatBox label="目標" value={`${targetDays}人工`} color={C.gold} sub/>
                <StatBox label="実績" value={`${actualDays}人工`} color={progColor} sub/>
                <StatBox label={over?"超過":"残り"} value={`${over?"+"+Math.round((actualDays-targetDays)*10)/10:remaining}人工`} color={progColor} sub/>
              </div>
              <div style={{height:6,background:C.bgDeep,borderRadius:99,overflow:"hidden",marginBottom:10}}>
                <div style={{height:"100%",width:`${Math.min(100,progress*100)}%`,background:`linear-gradient(90deg,${progColor}88,${progColor})`,borderRadius:99,transition:"width 0.6s"}}/>
              </div>
              <div style={{fontSize:10,color:C.textSub,lineHeight:1.6,background:C.bgDeep,borderRadius:8,padding:"8px 12px",border:`1px solid ${C.border}`}}>
                計算式: 税抜 {YEN(+f.contract)} × 70% ÷ 15,000円/人工<br/>
                人件費枠: {YEN(budgetAmount)} ・ 目標粗利: {YEN(Math.round((+f.contract||0) * TARGET_PROFIT_RATE))}
              </div>
              {over && (
                <div style={{marginTop:10,background:C.redDk,border:`1px solid ${C.red}`,borderRadius:8,padding:"8px 12px",fontSize:11,color:C.red,fontWeight:700}}>
                  ⚠️ 目標人工数を超過しています。粗利30%を下回る可能性があります。
                </div>
              )}
            </div>
          );
        })()}

        <div style={{...s.card,borderColor:labor.total>0?C.blue:C.border}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
            <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1}}>👷 人件費</div>
            <Tag color={C.blue}>自動集計</Tag>
          </div>
          {labor.total===0
            ?<div style={{color:C.textDim,fontSize:12,padding:"8px 0"}}>出勤タブで入力すると自動反映されます</div>
            :<>
              {/* Person-day summary row */}
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:12}}>
                <StatBox label="延べ人工" value={`${labor.totalDays}人工`} color={C.gold} sub/>
                <StatBox label="自社" value={`${labor.empDays}人工`} color={C.blue} sub/>
                <StatBox label="外注" value={`${labor.scDays}人工`} color={C.orange} sub/>
              </div>
              <div style={{background:C.bgDeep,borderRadius:8,padding:"6px 12px",marginBottom:10,fontSize:10,color:C.textSub,textAlign:"center",border:`1px solid ${C.border}`}}>稼働日数: {labor.workDays}日</div>
              <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
                <div style={{display:"flex",alignItems:"center",gap:8}}><GlowDot color={C.blue}/><span style={{fontSize:13,color:C.textSub}}>従業員 ({labor.empDays}人工)</span></div>
                <span style={{fontSize:13,fontWeight:700,color:C.blue}}>{YEN(labor.empWage)}</span>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
                <div style={{display:"flex",alignItems:"center",gap:8}}><GlowDot color={C.orange}/><span style={{fontSize:13,color:C.textSub}}>外注 ({labor.scDays}人工)</span></div>
                <span style={{fontSize:13,fontWeight:700,color:C.orange}}>{YEN(labor.scCost)}</span>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",padding:"10px 0 2px"}}>
                <span style={{fontSize:14,fontWeight:700,color:C.text}}>合計</span>
                <span style={{fontSize:16,fontWeight:800,color:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(labor.total)}</span>
              </div>
            </>
          }
        </div>

        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>📋 直接経費（手動）</div>
          {COST_KEYS.map((k,i)=><FInput key={k} label={`${COST_ICONS[i]} ${k}`} value={f[k]} onChange={set(k)} num/>)}
        </div>

        <button onClick={()=>onSave(f)} style={s.btnPrimary}>{isNew?"✚ 現場を登録して戻る":"💾 保存して戻る"}</button>
        <div style={{height:8}}/>
        <button onClick={onClose} style={{width:"100%",background:"transparent",border:`1px solid ${C.border}`,borderRadius:12,padding:"13px",fontSize:14,fontWeight:600,color:C.textSub,cursor:"pointer",marginBottom:8,fontFamily:"inherit"}}>← キャンセルして戻る</button>
        {!isNew&&<PdfButton onClick={async()=>{setSaving(true);try{await downloadSitePDF(f,labor,totalCost,gross,rate);}catch(e){alert(e.message);}setSaving(false);}} saving={saving}/>}
        {!isNew&&<button onClick={()=>onDelete(site.id)} style={s.btnDanger}>🗑 削除</button>}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// ATTENDANCE TAB
// ══════════════════════════════════════════════════════════════════════════════
function AttendanceTab({sites,employees,subcontractors,attendance,setAttendance}) {
  const [selDate,setSelDate]=useState(todayStr());
  const dayData=attendance[selDate]||{employees:[],subcontractors:[]};
  const empRecs=dayData.employees||[];
  const scRecs=dayData.subcontractors||[];
  const dow=["日","月","火","水","木","金","土"][new Date(selDate).getDay()];
  const isSun=new Date(selDate).getDay()===0;
  const isSat=new Date(selDate).getDay()===6;

  const setEmpRec=(empId,siteId,hours)=>{
    setAttendance(prev=>{
      const day=prev[selDate]||{employees:[],subcontractors:[]};
      let emps=[...(day.employees||[])];
      const idx=emps.findIndex(r=>r.empId===empId);
      const siteName=siteId===PAID_LEAVE_ID?PAID_LEAVE_NAME:(siteId?(sites.find(s=>s.id===siteId)?.name||""):"");
      if(!siteId)emps=emps.filter(r=>r.empId!==empId);
      else if(idx>=0)emps[idx]={empId,siteId,siteName,hours};
      else emps.push({empId,siteId,siteName,hours});
      return {...prev,[selDate]:{...day,employees:emps}};
    });
  };
  const setScRec=(scId,siteId,count)=>{
    setAttendance(prev=>{
      const day=prev[selDate]||{employees:[],subcontractors:[]};
      let scs=[...(day.subcontractors||[])];
      const idx=scs.findIndex(r=>r.scId===scId);
      const siteName=siteId===PAID_LEAVE_ID?PAID_LEAVE_NAME:(siteId?(sites.find(s=>s.id===siteId)?.name||""):"");
      if(!siteId||count<=0)scs=scs.filter(r=>r.scId!==scId);
      else if(idx>=0)scs[idx]={scId,siteId,siteName,count};
      else scs.push({scId,siteId,siteName,count});
      return {...prev,[selDate]:{...day,subcontractors:scs}};
    });
  };

  return (
    <div style={{padding:"16px 16px 90px"}}>
      {/* Date picker */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 18px",marginBottom:18,display:"flex",alignItems:"center",gap:14}}>
        <div style={{fontSize:28}}>📅</div>
        <div style={{flex:1}}>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1.5,marginBottom:4}}>出勤日</div>
          <input type="date" value={selDate} onChange={e=>setSelDate(e.target.value)}
            style={{background:"transparent",border:"none",color:C.text,fontSize:17,fontWeight:800,outline:"none",width:"100%",fontFamily:"'JetBrains Mono',monospace"}}/>
        </div>
        <div style={{background:isSun?C.redDk:isSat?"#1a1a30":C.greenDk,border:`1px solid ${isSun?C.red:isSat?"#6060c0":C.green}`,borderRadius:10,padding:"6px 12px",textAlign:"center"}}>
          <div style={{fontSize:16,fontWeight:800,color:isSun?C.red:isSat?"#a0a0f0":C.green,fontFamily:"'JetBrains Mono',monospace"}}>{dow}</div>
        </div>
      </div>

      {/* Employees */}
      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.blue}/> 自社従業員
      </div>
      {employees.map((emp,i)=>{
        const rec=empRecs.find(r=>r.empId===emp.id)||{siteId:"",hours:1};
        const isPaid=rec.siteId===PAID_LEAVE_ID;
        const isOut=!!rec.siteId&&!isPaid;
        const filled=!!rec.siteId;
        return (
          <div key={emp.id} className="card-anim" style={{...s.card,borderColor:isPaid?C.gold:isOut?C.blue:C.border,animationDelay:`${i*0.05}s`}}>
            <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:filled?14:0}}>
              <div style={{width:42,height:42,borderRadius:12,background:`linear-gradient(135deg,${C.blue}30,${C.blue}10)`,border:`1px solid ${C.blue}50`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,fontWeight:800,color:C.blue,flexShrink:0,fontFamily:"'JetBrains Mono',monospace"}}>{emp.name[0]}</div>
              <div style={{flex:1}}>
                <div style={{fontSize:15,fontWeight:700,color:C.text}}>{emp.name}</div>
                <div style={{fontSize:11,color:C.textSub}}>{emp.role} · {YEN(emp.dailyWage)}/日{isSun && SUNDAY_BONUS>0?` (+¥${SUNDAY_BONUS})`:""}</div>
              </div>
              {isOut&&<Tag color={C.green}>出勤済</Tag>}
              {isPaid&&<Tag color={C.gold}>有給</Tag>}
            </div>
            {filled&&<Divider/>}
            <FSelect label="" value={rec.siteId} onChange={v=>setEmpRec(emp.id,v,v===PAID_LEAVE_ID?1:(rec.hours||1))}>
              <option value="">— 休み / 未入力 —</option>
              <option value={PAID_LEAVE_ID}>有給（全日）</option>
              {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </FSelect>
            {isPaid&&(
              <div style={{background:C.bgDeep,borderRadius:10,padding:"12px 14px",border:`1px solid ${C.gold}40`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <span style={{fontSize:12,color:C.textSub}}>有給（全日・日給満額）</span>
                <span style={{fontSize:16,fontWeight:800,color:C.gold,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(emp.dailyWage)}</span>
              </div>
            )}
            {isOut&&(
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginTop:-4}}>
                {[[1,"全日"],[0.5,"半日"]].map(([h,label])=>(
                  <button key={h} onClick={()=>setEmpRec(emp.id,rec.siteId,h)}
                    style={{background:rec.hours===h?`${C.blue}20`:"transparent",border:`1.5px solid ${rec.hours===h?C.blue:C.border}`,borderRadius:10,padding:"10px",fontSize:13,fontWeight:700,color:rec.hours===h?C.blue:C.textSub,cursor:"pointer",transition:"all 0.2s",fontFamily:"inherit"}}>
                    {label}
                    <div style={{fontSize:11,fontWeight:400,marginTop:2}}>{YEN(emp.dailyWage*h+(isSun?SUNDAY_BONUS*h:0))}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Subcontractors */}
      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,margin:"18px 0 12px",display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.orange}/> 外注先
      </div>
      {subcontractors.length===0&&<div style={{color:C.textDim,fontSize:13,textAlign:"center",padding:"16px 0"}}>外注先が未登録です（スタッフタブで追加）</div>}
      {subcontractors.map((sc,i)=>{
        const rec=scRecs.find(r=>r.scId===sc.id)||{siteId:"",count:0};
        const isActive=rec.siteId&&rec.count>0;
        return (
          <div key={sc.id} className="card-anim" style={{...s.card,borderColor:isActive?C.orange:C.border,animationDelay:`${i*0.05}s`}}>
            <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:14}}>
              <div style={{width:42,height:42,borderRadius:12,background:`${C.orange}20`,border:`1px solid ${C.orange}50`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>🏢</div>
              <div style={{flex:1}}>
                <div style={{fontSize:15,fontWeight:700,color:C.text}}>{sc.company}</div>
                <div style={{fontSize:11,color:C.textSub}}>担当: {sc.contact} · {YEN(sc.dailyRate)}/人</div>
              </div>
              {isActive&&<Tag color={C.orange}>入力済</Tag>}
            </div>
            <FSelect label="" value={rec.siteId} onChange={v=>setScRec(sc.id,v,rec.count||1)}>
              <option value="">— 未入力 —</option>
              {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </FSelect>
            {rec.siteId&&(
              <div>
                <div style={{fontSize:10,color:C.textSub,letterSpacing:1,marginBottom:10}}>人数</div>
                <div style={{display:"flex",alignItems:"center",gap:16}}>
                  <button onClick={()=>setScRec(sc.id,rec.siteId,Math.max(0,(rec.count||0)-1))}
                    style={{width:46,height:46,borderRadius:12,background:C.bgDeep,border:`1px solid ${C.border}`,color:C.text,fontSize:22,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"inherit",transition:"border-color 0.2s"}}
                    onMouseEnter={e=>e.currentTarget.style.borderColor=C.orange}
                    onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>−</button>
                  <div style={{flex:1,textAlign:"center"}}>
                    <div style={{fontSize:36,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace",lineHeight:1}}>{rec.count||0}</div>
                    <div style={{fontSize:10,color:C.textSub}}>人</div>
                  </div>
                  <button onClick={()=>setScRec(sc.id,rec.siteId,(rec.count||0)+1)}
                    style={{width:46,height:46,borderRadius:12,background:`linear-gradient(135deg,${C.orange},#c05a30)`,border:"none",color:"#1a0a00",fontSize:22,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"inherit"}}>＋</button>
                </div>
                {rec.count>0&&(
                  <div style={{marginTop:12,background:C.bgDeep,borderRadius:10,padding:"10px 14px",display:"flex",justifyContent:"space-between",alignItems:"center",border:`1px solid ${C.border}`}}>
                    <span style={{fontSize:11,color:C.textSub}}>本日の外注費</span>
                    <span style={{fontSize:16,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(sc.dailyRate*rec.count)}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// PAYROLL TAB
// ══════════════════════════════════════════════════════════════════════════════
function PayrollTab({employees,subcontractors,sites,attendance}) {
  const [selMonth,setSelMonth]=useState(todayStr().slice(0,7));
  const [viewing,setViewing]=useState(null);
  const [viewingSc,setViewingSc]=useState(null);
  const days=getMonthDays(selMonth);

  const empSummaries=useMemo(()=>employees.map(emp=>{
    let totalDays=0,baseWage=0,sundayBonus=0,paidDays=0,paidWage=0;const detail=[];
    days.forEach(d=>{
      const rec=((attendance[d]||{}).employees||[]).find(r=>r.empId===emp.id);
      const isSun=new Date(d).getDay()===0;
      if(rec&&rec.siteId===PAID_LEAVE_ID){
        const wage=emp.dailyWage*(rec.hours||1);
        paidDays+=(rec.hours||1);paidWage+=wage;
        detail.push({date:d,dow:getDow(d),site:PAID_LEAVE_NAME,hours:rec.hours||1,wage,isSun:false,bonus:0,paid:true});
      } else if(rec&&rec.siteId){
        const site=sites.find(s=>s.id===rec.siteId);
        const siteName=site?.name || rec.siteName || "(削除された現場)";
        const wage=emp.dailyWage*rec.hours;const bonus=isSun?SUNDAY_BONUS*rec.hours:0;
        totalDays+=rec.hours;baseWage+=wage;sundayBonus+=bonus;
        detail.push({date:d,dow:getDow(d),site:siteName,hours:rec.hours,wage,isSun,bonus,deleted:!site});
      } else {
        // 休みの日も明細に表示
        detail.push({date:d,dow:getDow(d),site:"休み",hours:0,wage:0,isSun,bonus:0,rest:true});
      }
    });
    return {emp,totalDays,baseWage,sundayBonus,paidDays,paidWage,totalWage:baseWage+sundayBonus+paidWage,detail};
  }),[employees,sites,attendance,selMonth]);

  const scSummaries=useMemo(()=>subcontractors.map(sc=>{
    let totalCount=0,totalCost=0;const detail=[];
    days.forEach(d=>{
      const rec=((attendance[d]||{}).subcontractors||[]).find(r=>r.scId===sc.id);
      if(rec&&rec.siteId&&rec.count>0){
        const site=sites.find(s=>s.id===rec.siteId);
        const siteName=site?.name || rec.siteName || "(削除された現場)";
        const cost=sc.dailyRate*rec.count;
        totalCount+=rec.count;totalCost+=cost;
        detail.push({date:d,dow:getDow(d),site:siteName,count:rec.count,cost,deleted:!site});
      }
    });
    return {sc,totalCount,totalCost,detail};
  }),[subcontractors,sites,attendance,selMonth]);

  if(viewing)return <PayslipView summary={empSummaries.find(x=>x.emp.id===viewing)} month={selMonth} onClose={()=>setViewing(null)}/>;
  if(viewingSc)return <ScInvoiceView summary={scSummaries.find(x=>x.sc.id===viewingSc)} month={selMonth} onClose={()=>setViewingSc(null)}/>;

  const totalEmpWage=empSummaries.reduce((a,x)=>a+x.totalWage,0);
  const totalScCost=scSummaries.reduce((a,x)=>a+x.totalCost,0);

  return (
    <div style={{padding:"16px 16px 90px"}}>
      {/* Month selector */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 18px",marginBottom:18,display:"flex",alignItems:"center",gap:14}}>
        <div style={{fontSize:28}}>📆</div>
        <div style={{flex:1}}>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1.5,marginBottom:4}}>対象月</div>
          <input type="month" value={selMonth} onChange={e=>setSelMonth(e.target.value)}
            style={{background:"transparent",border:"none",color:C.text,fontSize:17,fontWeight:800,outline:"none",fontFamily:"'JetBrains Mono',monospace"}}/>
        </div>
      </div>

      {/* Total summary */}
      <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${C.gold}40`,borderRadius:16,padding:"16px 18px",marginBottom:18}}>
        <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1.5,marginBottom:12}}>MONTHLY TOTAL</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
          <StatBox label="従業員 給与" value={YEN(totalEmpWage)} color={C.green} sub/>
          <StatBox label="外注費" value={YEN(totalScCost)} color={C.orange} sub/>
        </div>
        <Divider gold/>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:13,color:C.textSub}}>人件費 合計</span>
          <span style={{fontSize:22,fontWeight:800,color:C.gold,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(totalEmpWage+totalScCost)}</span>
        </div>
      </div>

      {/* Employee list */}
      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.green}/> 従業員 給与サマリー
      </div>
      {empSummaries.map(({emp,totalDays,sundayBonus,paidDays,paidWage,totalWage,detail},i)=>(
        <div key={emp.id} onClick={()=>setViewing(emp.id)} className="card-anim"
          style={{...s.card,cursor:"pointer",animationDelay:`${i*0.05}s`,transition:"border-color 0.2s"}}
          onMouseEnter={e=>e.currentTarget.style.borderColor=C.green}
          onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
          <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
            <div style={{width:44,height:44,borderRadius:12,background:`${C.green}15`,border:`1px solid ${C.green}40`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,fontWeight:800,color:C.green,fontFamily:"'JetBrains Mono',monospace"}}>{emp.name[0]}</div>
            <div style={{flex:1}}>
              <div style={{fontSize:15,fontWeight:700,color:C.text}}>{emp.name}</div>
              <div style={{fontSize:11,color:C.textSub}}>{emp.role}</div>
            </div>
            <div style={{textAlign:"right"}}>
              <div style={{fontSize:11,color:C.textSub}}>支給額</div>
              <div style={{fontSize:18,fontWeight:800,color:C.green,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(totalWage)}</div>
            </div>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            <StatBox label="出勤日数" value={`${totalDays}日`} sub/>
            <StatBox label="日給" value={YEN(emp.dailyWage)} sub/>
            <StatBox label="明細" value={`${detail.filter(d=>!d.rest).length}件`} sub/>
          </div>
          {sundayBonus>0&&<div style={{marginTop:10,background:C.redDk,borderRadius:8,padding:"6px 12px",fontSize:11,color:C.red,display:"flex",alignItems:"center",gap:6}}><GlowDot color={C.red}/>日曜出勤 {detail.filter(d=>d.isSun).length}日 · +{YEN(sundayBonus)}</div>}
          {paidDays>0&&<div style={{marginTop:10,background:C.bgDeep,borderRadius:8,padding:"6px 12px",fontSize:11,color:C.gold,display:"flex",alignItems:"center",gap:6,border:`1px solid ${C.gold}30`}}><GlowDot color={C.gold}/>有給 {paidDays}日 · +{YEN(paidWage)}</div>}
          {totalDays===0&&paidDays===0&&<div style={{marginTop:8,fontSize:11,color:C.textDim,textAlign:"center"}}>この月の出勤記録なし</div>}
          <div style={{textAlign:"right",marginTop:8,fontSize:10,color:C.textDim}}>明細を見る →</div>
        </div>
      ))}

      {/* SC list */}
      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,margin:"18px 0 12px",display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.orange}/> 外注先 支払サマリー
      </div>
      {scSummaries.map(({sc,totalCount,totalCost,detail},i)=>(
        <div key={sc.id} onClick={()=>setViewingSc(sc.id)} className="card-anim"
          style={{...s.card,cursor:"pointer",animationDelay:`${i*0.05}s`,transition:"border-color 0.2s"}}
          onMouseEnter={e=>e.currentTarget.style.borderColor=C.orange}
          onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
          <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
            <div style={{width:44,height:44,borderRadius:12,background:`${C.orange}15`,border:`1px solid ${C.orange}40`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>🏢</div>
            <div style={{flex:1}}>
              <div style={{fontSize:15,fontWeight:700,color:C.text}}>{sc.company}</div>
              <div style={{fontSize:11,color:C.textSub}}>担当: {sc.contact}</div>
            </div>
            <div style={{textAlign:"right"}}>
              <div style={{fontSize:11,color:C.textSub}}>支払額</div>
              <div style={{fontSize:18,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(totalCost)}</div>
            </div>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            <StatBox label="延べ人数" value={`${totalCount}人`} sub/>
            <StatBox label="単価/人" value={YEN(sc.dailyRate)} sub/>
            <StatBox label="稼働日" value={`${detail.length}日`} sub/>
          </div>
          {totalCount===0&&<div style={{marginTop:8,fontSize:11,color:C.textDim,textAlign:"center"}}>この月の稼働記録なし</div>}
          <div style={{textAlign:"right",marginTop:8,fontSize:10,color:C.textDim}}>明細を見る →</div>
        </div>
      ))}
    </div>
  );
}

// ── 給与明細書 ────────────────────────────────────────────────────────────────
function PayslipView({summary,month,onClose}) {
  const {emp,totalDays,baseWage,sundayBonus,paidDays,paidWage,totalWage,detail}=summary;
  const [siteAllowance,setSiteAllowance]=useState("");
  const [saving,setSaving]=useState(false);
  const grandTotal=totalWage+(+siteAllowance||0);
  const sundayDays=detail.filter(d=>d.isSun).length;

  return (
    <div style={{minHeight:"100vh",background:C.bg,fontFamily:"'Noto Sans JP',sans-serif"}}>
      <BackHeader title="給与明細書" onClose={onClose}
        right={<PdfButton onClick={async()=>{setSaving(true);try{await downloadPayslipPDF(emp,month,baseWage,sundayBonus,sundayDays,siteAllowance,grandTotal,detail,paidDays,paidWage);}catch(e){alert(e.message);}setSaving(false);}} saving={saving}/>}/>
      <div style={{padding:"16px 16px 100px"}}>
        {/* Hero */}
        <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${C.gold}40`,borderRadius:20,padding:"22px 20px",marginBottom:16,position:"relative",overflow:"hidden"}}>
          <div style={{position:"absolute",top:-30,right:-30,width:120,height:120,background:`${C.gold}08`,borderRadius:"50%",border:`1px solid ${C.gold}15`}}/>
          <div style={{position:"absolute",top:10,right:18,fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2}}>PAYSLIP</div>
          <div style={{fontSize:22,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",marginBottom:4}}>{emp.name}</div>
          <div style={{fontSize:12,color:C.textSub,marginBottom:14}}>{emp.role} · {month.replace("-","年")}月分</div>
          <Divider gold/>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:13,color:C.textSub}}>支給合計</span>
            <span style={{fontSize:28,fontWeight:800,color:C.green,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(grandTotal)}</span>
          </div>
        </div>

        {/* Breakdown */}
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>支給内訳</div>
          <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
            <span style={{fontSize:13,color:C.textSub}}>出勤日数</span><span style={{fontSize:13,color:C.text,fontWeight:700}}>{totalDays}日</span>
          </div>
          {paidDays>0&&(
            <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
              <span style={{fontSize:13,color:C.textSub}}>有給取得日数</span><span style={{fontSize:13,color:C.gold,fontWeight:700}}>{paidDays}日</span>
            </div>
          )}
          <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
            <span style={{fontSize:13,color:C.textSub}}>日給単価</span><span style={{fontSize:13,color:C.text,fontWeight:700}}>{YEN(emp.dailyWage)}</span>
          </div>
          <Divider/>
          <div style={{display:"flex",justifyContent:"space-between",padding:"6px 0"}}>
            <span style={{fontSize:14,fontWeight:700,color:C.text}}>基本給</span>
            <span style={{fontSize:15,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(baseWage)}</span>
          </div>
          {paidDays>0&&(
            <div style={{display:"flex",justifyContent:"space-between",padding:"6px 0",alignItems:"center"}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <GlowDot color={C.gold}/>
                <span style={{fontSize:12,color:C.textSub}}>有給休暇（{paidDays}日×{YEN(emp.dailyWage)}）</span>
              </div>
              <span style={{fontSize:13,fontWeight:700,color:C.gold}}>+{YEN(paidWage)}</span>
            </div>
          )}
          {sundayBonus>0&&(
            <div style={{display:"flex",justifyContent:"space-between",padding:"6px 0",alignItems:"center"}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <GlowDot color={C.red}/>
                <span style={{fontSize:12,color:C.textSub}}>休日出勤手当（日曜{sundayDays}日×¥1,000）</span>
              </div>
              <span style={{fontSize:13,fontWeight:700,color:C.red}}>+{YEN(sundayBonus)}</span>
            </div>
          )}
          <div style={{marginTop:10}}>
            <div style={{fontSize:10,color:C.gold,letterSpacing:1,fontWeight:700,marginBottom:8}}>🏗 現場手当（手入力）</div>
            <div style={{display:"flex",alignItems:"center",gap:8,background:C.bgDeep,borderRadius:10,padding:"2px 14px 2px 14px",border:`1px solid ${C.border}`}}>
              <span style={{color:C.textSub,fontSize:14}}>¥</span>
              <input type="number" inputMode="numeric" value={siteAllowance} onChange={e=>setSiteAllowance(e.target.value)} placeholder="0"
                style={{flex:1,background:"transparent",border:"none",color:C.text,fontSize:16,fontWeight:700,outline:"none",padding:"10px 0",fontFamily:"'JetBrains Mono',monospace"}}/>
            </div>
          </div>
          <Divider gold/>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:15,fontWeight:800,color:C.text}}>支給合計</span>
            <span style={{fontSize:24,fontWeight:800,color:C.green,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(grandTotal)}</span>
          </div>
        </div>

        {/* Detail */}
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>出勤明細 ({detail.filter(d=>!d.rest).length}件 / 休み {detail.filter(d=>d.rest).length}日)</div>
          {detail.length===0&&<div style={{color:C.textDim,fontSize:13}}>出勤記録がありません</div>}
          {detail.map((d,i)=>(
            <div key={i} style={{display:"flex",alignItems:"center",padding:"10px 0",borderBottom:i<detail.length-1?`1px solid ${C.border}`:"none",gap:12,opacity:d.rest?0.55:1}}>
              <div style={{background:d.isSun?C.redDk:C.bgDeep,borderRadius:10,padding:"6px 10px",textAlign:"center",minWidth:46,border:`1px solid ${d.isSun?C.red+"40":C.border}`}}>
                <div style={{fontSize:10,color:C.textSub}}>{d.date.slice(5)}</div>
                <div style={{fontSize:13,fontWeight:800,color:d.isSun?C.red:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{d.dow}</div>
              </div>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:d.rest?C.textSub:C.text,fontWeight:600,fontStyle:d.rest?"italic":"normal"}}>{d.site}</div>
                {!d.rest && (
                  <div style={{display:"flex",gap:6,alignItems:"center",marginTop:2}}>
                    <span style={{fontSize:10,color:C.textSub}}>{d.hours===1?"全日":"半日"}</span>
                    {d.isSun && d.bonus>0 && <Tag color={C.red}>+{YEN(d.bonus)}</Tag>}
                  </div>
                )}
              </div>
              <div style={{fontSize:14,fontWeight:800,color:d.rest?C.textSub:C.green,fontFamily:"'JetBrains Mono',monospace"}}>{d.rest?"—":YEN(d.wage+d.bonus)}</div>
            </div>
          ))}
        </div>

        {/* By site */}
        {detail.length>0&&(()=>{
          const by={};detail.filter(d=>!d.rest).forEach(d=>{by[d.site]=(by[d.site]||0)+d.wage+d.bonus;});
          return (
            <div style={s.card}>
              <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>現場別 人件費</div>
              {Object.entries(by).map(([name,wage])=>(
                <div key={name} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
                  <div style={{display:"flex",alignItems:"center",gap:8}}><GlowDot color={C.orange}/><span style={{fontSize:13,color:C.textSub}}>{name}</span></div>
                  <span style={{fontSize:13,fontWeight:700,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(wage)}</span>
                </div>
              ))}
            </div>
          );
        })()}
      </div>
    </div>
  );
}

// ── 外注費明細 ────────────────────────────────────────────────────────────────
function ScInvoiceView({summary,month,onClose}) {
  const {sc,totalCount,totalCost,detail}=summary;
  return (
    <div style={{minHeight:"100vh",background:C.bg,fontFamily:"'Noto Sans JP',sans-serif"}}>
      <BackHeader title="外注費明細" onClose={onClose}/>
      <div style={{padding:"16px 16px 100px"}}>
        <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${C.orange}40`,borderRadius:20,padding:"22px 20px",marginBottom:16,position:"relative",overflow:"hidden"}}>
          <div style={{position:"absolute",top:10,right:18,fontSize:10,color:C.orange,fontWeight:700,letterSpacing:2}}>SUBCONTRACT</div>
          <div style={{fontSize:22,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",marginBottom:4}}>{sc.company}</div>
          <div style={{fontSize:12,color:C.textSub,marginBottom:14}}>担当: {sc.contact} · {month.replace("-","年")}月分</div>
          <Divider/>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:13,color:C.textSub}}>支払合計</span>
            <span style={{fontSize:28,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(totalCost)}</span>
          </div>
        </div>
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>支払内訳</div>
          <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
            <span style={{fontSize:13,color:C.textSub}}>日当単価（1人）</span><span style={{fontSize:13,fontWeight:700,color:C.text}}>{YEN(sc.dailyRate)}</span>
          </div>
          <div style={{display:"flex",justifyContent:"space-between",padding:"8px 0"}}>
            <span style={{fontSize:13,color:C.textSub}}>延べ稼働人数</span><span style={{fontSize:13,fontWeight:700,color:C.text}}>{totalCount}人</span>
          </div>
        </div>
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>稼働明細 ({detail.length}日)</div>
          {detail.length===0&&<div style={{color:C.textDim,fontSize:13}}>稼働記録がありません</div>}
          {detail.map((d,i)=>(
            <div key={i} style={{display:"flex",alignItems:"center",padding:"10px 0",borderBottom:i<detail.length-1?`1px solid ${C.border}`:"none",gap:12}}>
              <div style={{background:C.bgDeep,borderRadius:10,padding:"6px 10px",textAlign:"center",minWidth:46,border:`1px solid ${C.border}`}}>
                <div style={{fontSize:10,color:C.textSub}}>{d.date.slice(5)}</div>
                <div style={{fontSize:13,fontWeight:800,color:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{d.dow}</div>
              </div>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:C.text,fontWeight:600}}>{d.site}</div>
                <div style={{fontSize:11,color:C.textSub,marginTop:2}}>{d.count}人</div>
              </div>
              <div style={{fontSize:14,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(d.cost)}</div>
            </div>
          ))}
        </div>

        {/* 下部の閉じるボタン */}
        <div style={{marginTop:20}}>
          <button onClick={onClose} style={{width:"100%",background:`linear-gradient(135deg,${C.orange},#b05a30)`,border:"none",borderRadius:12,padding:"14px",fontSize:15,fontWeight:700,color:"#fff",cursor:"pointer",letterSpacing:0.5,fontFamily:"inherit"}}>
            ← 給与一覧に戻る
          </button>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// STAFF TAB
// ══════════════════════════════════════════════════════════════════════════════
function EmployeesTab({employees,setEmployees,subcontractors,setSubcontractors,attendance}) {
  const [editing,setEditing]=useState(null);
  const [editingSc,setEditingSc]=useState(null);
  const saveEmp=(f)=>{
    if(!f.id){
      const taken=new Set([...employees.map(x=>x.id),...idsInAttendance(attendance).emps]);
      setEmployees(e=>[...e,{...f,id:freshId("e",taken)}]);
    } else setEmployees(e=>e.map(x=>x.id===f.id?f:x));
    setEditing(null);
  };
  const delEmp=(id)=>{if(window.confirm("削除しますか？")){setEmployees(e=>e.filter(x=>x.id!==id));setEditing(null);}};
  const saveSc=(f)=>{
    if(!f.id){
      const taken=new Set([...subcontractors.map(x=>x.id),...idsInAttendance(attendance).scs]);
      setSubcontractors(s=>[...s,{...f,id:freshId("sc",taken)}]);
    } else setSubcontractors(s=>s.map(x=>x.id===f.id?f:x));
    setEditingSc(null);
  };
  const delSc=(id)=>{if(window.confirm("削除しますか？")){setSubcontractors(s=>s.filter(x=>x.id!==id));setEditingSc(null);}};
  if(editing)return <EmpForm emp={editing} onSave={saveEmp} onDelete={delEmp} onClose={()=>setEditing(null)}/>;
  if(editingSc)return <ScForm sc={editingSc} onSave={saveSc} onDelete={delSc} onClose={()=>setEditingSc(null)}/>;

  return (
    <div style={{padding:"16px 16px 90px"}}>
      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.blue}/> 自社従業員
      </div>
      {employees.map((emp,i)=>(
        <div key={emp.id} onClick={()=>setEditing(emp)} className="card-anim"
          style={{...s.card,cursor:"pointer",display:"flex",alignItems:"center",gap:14,animationDelay:`${i*0.05}s`,transition:"border-color 0.2s"}}
          onMouseEnter={e=>e.currentTarget.style.borderColor=C.blue}
          onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
          <div style={{width:46,height:46,borderRadius:13,background:`${C.blue}15`,border:`1px solid ${C.blue}40`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:19,fontWeight:800,color:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{emp.name[0]}</div>
          <div style={{flex:1}}>
            <div style={{fontSize:15,fontWeight:700,color:C.text}}>{emp.name}</div>
            <div style={{fontSize:11,color:C.textSub,marginTop:2}}>{emp.role}</div>
          </div>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:10,color:C.textSub,marginBottom:2}}>日給</div>
            <div style={{fontSize:16,fontWeight:800,color:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(emp.dailyWage)}</div>
          </div>
        </div>
      ))}
      <button onClick={()=>setEditing({})}
        style={{width:"100%",background:"transparent",border:`1.5px dashed ${C.blue}60`,borderRadius:14,padding:"13px",fontSize:13,color:C.blue,cursor:"pointer",marginBottom:24,fontFamily:"inherit",fontWeight:700,transition:"all 0.2s"}}
        onMouseEnter={e=>e.currentTarget.style.borderColor=C.blue}
        onMouseLeave={e=>e.currentTarget.style.borderColor=`${C.blue}60`}>＋ 従業員を追加</button>

      <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
        <GlowDot color={C.orange}/> 外注先
      </div>
      {subcontractors.map((sc,i)=>(
        <div key={sc.id} onClick={()=>setEditingSc(sc)} className="card-anim"
          style={{...s.card,cursor:"pointer",display:"flex",alignItems:"center",gap:14,animationDelay:`${i*0.05}s`,transition:"border-color 0.2s"}}
          onMouseEnter={e=>e.currentTarget.style.borderColor=C.orange}
          onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
          <div style={{width:46,height:46,borderRadius:13,background:`${C.orange}15`,border:`1px solid ${C.orange}40`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>🏢</div>
          <div style={{flex:1}}>
            <div style={{fontSize:15,fontWeight:700,color:C.text}}>{sc.company}</div>
            <div style={{fontSize:11,color:C.textSub,marginTop:2}}>担当: {sc.contact}</div>
          </div>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:10,color:C.textSub,marginBottom:2}}>単価/人</div>
            <div style={{fontSize:16,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(sc.dailyRate)}</div>
          </div>
        </div>
      ))}
      <button onClick={()=>setEditingSc({})}
        style={{width:"100%",background:"transparent",border:`1.5px dashed ${C.orange}60`,borderRadius:14,padding:"13px",fontSize:13,color:C.orange,cursor:"pointer",fontFamily:"inherit",fontWeight:700,transition:"all 0.2s"}}
        onMouseEnter={e=>e.currentTarget.style.borderColor=C.orange}
        onMouseLeave={e=>e.currentTarget.style.borderColor=`${C.orange}60`}>＋ 外注先を追加</button>
    </div>
  );
}

function EmpForm({emp,onSave,onDelete,onClose}) {
  const isNew=!emp.id;
  const [f,setF]=useState({name:"",role:"大工",dailyWage:"",...emp});
  const set=k=>v=>setF(p=>({...p,[k]:v}));
  return (
    <div style={{minHeight:"100vh",background:C.bg,fontFamily:"'Noto Sans JP',sans-serif"}}>
      <BackHeader title={isNew?"新規従業員":"従業員編集"} onClose={onClose}/>
      <div style={{padding:"16px 16px 100px"}}>
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>基本情報</div>
          <FInput label="氏名" value={f.name} onChange={set("name")}/>
          <FSelect label="役職・職種" value={f.role} onChange={set("role")}>
            {["大工","職長","外注","見習い","その他"].map(r=><option key={r}>{r}</option>)}
          </FSelect>
          <FInput label="日給（円）" value={f.dailyWage} onChange={set("dailyWage")} num/>
        </div>
        <button onClick={()=>onSave(f)} style={s.btnPrimary}>{isNew?"✚ 登録して戻る":"💾 保存して戻る"}</button>
        <div style={{height:8}}/>
        <button onClick={onClose} style={{width:"100%",background:"transparent",border:`1px solid ${C.border}`,borderRadius:12,padding:"13px",fontSize:14,fontWeight:600,color:C.textSub,cursor:"pointer",marginBottom:8,fontFamily:"inherit"}}>← キャンセルして戻る</button>
        {!isNew&&<button onClick={()=>onDelete(emp.id)} style={s.btnDanger}>🗑 削除</button>}
      </div>
    </div>
  );
}

function ScForm({sc,onSave,onDelete,onClose}) {
  const isNew=!sc.id;
  const [f,setF]=useState({company:"",contact:"",dailyRate:"",...sc});
  const set=k=>v=>setF(p=>({...p,[k]:v}));
  return (
    <div style={{minHeight:"100vh",background:C.bg,fontFamily:"'Noto Sans JP',sans-serif"}}>
      <BackHeader title={isNew?"新規外注先":"外注先編集"} onClose={onClose}/>
      <div style={{padding:"16px 16px 100px"}}>
        <div style={s.card}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:14}}>外注先情報</div>
          <FInput label="会社名" value={f.company} onChange={set("company")}/>
          <FInput label="担当者名" value={f.contact} onChange={set("contact")}/>
          <FInput label="日当単価（1人あたり・円）" value={f.dailyRate} onChange={set("dailyRate")} num/>
          {+f.dailyRate>0&&(
            <div style={{background:C.bgDeep,borderRadius:10,padding:"12px 14px",marginTop:4,border:`1px solid ${C.border}`}}>
              <div style={{fontSize:10,color:C.textSub,letterSpacing:1,marginBottom:8}}>人数別 概算コスト</div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:8}}>
                {[1,2,3,5].map(n=>(
                  <div key={n} style={{textAlign:"center"}}>
                    <div style={{fontSize:10,color:C.textSub,marginBottom:3}}>{n}人</div>
                    <div style={{fontSize:13,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(+f.dailyRate*n)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <button onClick={()=>onSave(f)} style={{...s.btnPrimary,background:`linear-gradient(135deg,${C.orange},#b05a30)`}}>{isNew?"✚ 登録して戻る":"💾 保存して戻る"}</button>
        <div style={{height:8}}/>
        <button onClick={onClose} style={{width:"100%",background:"transparent",border:`1px solid ${C.border}`,borderRadius:12,padding:"13px",fontSize:14,fontWeight:600,color:C.textSub,cursor:"pointer",marginBottom:8,fontFamily:"inherit"}}>← キャンセルして戻る</button>
        {!isNew&&<button onClick={()=>onDelete(sc.id)} style={s.btnDanger}>🗑 削除</button>}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// CASHFLOW TAB
// ══════════════════════════════════════════════════════════════════════════════
function CashflowTab({ sites, employees, subcontractors, attendance, cashflow, setCashflow }) {
  const [selMonth, setSelMonth] = useState(todayStr().slice(0,7));
  const [showSettings, setShowSettings] = useState(false);
  const [showFixed, setShowFixed] = useState(false);

  // Compute 6 months of cashflow starting from current month
  const forecast = useMemo(() => calcMonthlyCashflow({
    monthsAhead: 6, sites, employees, subcontractors, attendance, cashflow
  }), [sites, employees, subcontractors, attendance, cashflow]);

  // Find selected month data (may not exist if user picks a month outside range)
  const current = forecast.find(f => f.month === selMonth) || forecast[0];
  const idx = forecast.findIndex(f => f.month === selMonth);
  const canPrev = idx > 0;
  const canNext = idx >= 0 && idx < forecast.length - 1;

  const hasBalance = !!cashflow.startingBalance;

  return (
    <div style={{padding:"16px 16px 100px"}}>
      {/* Month selector */}
      <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 18px",marginBottom:18,display:"flex",alignItems:"center",gap:14}}>
        <div style={{fontSize:28}}>📆</div>
        <div style={{flex:1}}>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1.5,marginBottom:4}}>対象月</div>
          <input type="month" value={selMonth} onChange={e=>setSelMonth(e.target.value)}
            style={{background:"transparent",border:"none",color:C.text,fontSize:17,fontWeight:800,outline:"none",fontFamily:"'JetBrains Mono',monospace"}}/>
        </div>
        <div style={{display:"flex",gap:6}}>
          <button onClick={()=>canPrev&&setSelMonth(forecast[idx-1].month)} disabled={!canPrev}
            style={{width:32,height:32,borderRadius:8,background:C.bgDeep,border:`1px solid ${C.border}`,color:canPrev?C.gold:C.textDim,fontSize:16,cursor:canPrev?"pointer":"default",fontFamily:"inherit"}}>‹</button>
          <button onClick={()=>canNext&&setSelMonth(forecast[idx+1].month)} disabled={!canNext}
            style={{width:32,height:32,borderRadius:8,background:C.bgDeep,border:`1px solid ${C.border}`,color:canNext?C.gold:C.textDim,fontSize:16,cursor:canNext?"pointer":"default",fontFamily:"inherit"}}>›</button>
        </div>
      </div>

      {!hasBalance && (
        <div onClick={()=>setShowSettings(true)} style={{background:`linear-gradient(135deg,${C.gold}20,${C.bgDeep})`,border:`1.5px dashed ${C.gold}`,borderRadius:14,padding:"14px 16px",marginBottom:14,cursor:"pointer",display:"flex",alignItems:"center",gap:12}}>
          <div style={{fontSize:28}}>💡</div>
          <div style={{flex:1}}>
            <div style={{fontSize:13,color:C.gold,fontWeight:800,marginBottom:3}}>最初に銀行残高を登録</div>
            <div style={{fontSize:11,color:C.textSub}}>残高を入れると、月末残高が自動計算されます</div>
          </div>
          <div style={{color:C.gold,fontSize:18}}>›</div>
        </div>
      )}

      {/* 現在の銀行残高 ─ メイン残高表示（ユーザーが一番見たい数字） ─ */}
      {hasBalance && (
        <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${C.gold}60`,borderRadius:18,padding:"20px 22px",marginBottom:14,position:"relative",overflow:"hidden"}}>
          <div style={{position:"absolute",top:-30,right:-30,width:120,height:120,background:`radial-gradient(${C.gold}22,transparent 70%)`,pointerEvents:"none"}}/>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:6}}>
            <div style={{fontSize:10,color:C.gold,letterSpacing:2,fontWeight:700}}>💰 現在の銀行残高</div>
            <button onClick={()=>setShowSettings(true)}
              style={{background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:8,padding:"4px 10px",fontSize:10,fontWeight:700,color:C.gold,cursor:"pointer",fontFamily:"inherit"}}>
              編集
            </button>
          </div>
          <div style={{fontSize:30,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-1,lineHeight:1,marginBottom:4}}>{YEN(+cashflow.startingBalance)}</div>
          <div style={{fontSize:11,color:C.textSub}}>
            基準日: {cashflow.startingBalanceDate || "未設定"}
          </div>
        </div>
      )}

      {/* Balance forecast card ─ 最大ケース（保守的予測）をメインに ─ */}
      {current && hasBalance && (
        <div style={{background:`linear-gradient(135deg,${C.bgCard},${C.bgDeep})`,border:`1px solid ${current.maxEndBalance>=0?C.orange+"66":C.red}`,borderRadius:18,padding:"20px 22px",marginBottom:18,position:"relative",overflow:"hidden"}}>
          <div style={{position:"absolute",top:-40,right:-40,width:140,height:140,background:`radial-gradient(${current.maxEndBalance>=0?C.orange:C.red}22,transparent 70%)`}}/>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
            <div style={{fontSize:10,color:C.orange,letterSpacing:2,fontWeight:700}}>⚠ 月末残高（最大ケース）</div>
            <Tag color={C.orange}>フル稼働想定</Tag>
          </div>
          <div style={{fontSize:32,fontWeight:800,color:current.maxEndBalance>=0?C.text:C.red,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-1,lineHeight:1,marginBottom:4}}>{YEN(current.maxEndBalance)}</div>
          <div style={{fontSize:11,color:C.textSub}}>{current.month.replace("-","年")}月末時点・日曜以外全日稼働</div>
          <div style={{display:"inline-block",background:current.maxNet>=0?C.greenDk:C.redDk,color:current.maxNet>=0?C.green:C.red,fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:99,marginTop:10}}>
            {current.maxNet>=0?"↑":"↓"} 当月差引 {current.maxNet>=0?"+":""}{YEN(current.maxNet)}
          </div>
          {/* 通常予測（出勤入力ベース）をサブ表示 */}
          <div style={{marginTop:14,paddingTop:12,borderTop:`1px dashed ${C.border}`}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
              <div style={{fontSize:10,color:C.gold,letterSpacing:1.5,fontWeight:700}}>参考：通常予測</div>
              <Tag color={C.gold}>出勤実績ベース</Tag>
            </div>
            <div style={{fontSize:18,fontWeight:800,color:current.endBalance>=0?C.text:C.red,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5,lineHeight:1.2}}>
              {YEN(current.endBalance)}
            </div>
            <div style={{fontSize:10,color:C.textSub,marginTop:2}}>
              通常: 当月差引 {current.net>=0?"+":""}{YEN(current.net)}
            </div>
          </div>
        </div>
      )}

      {/* In/Out summary: 収入 + 支出（最大ケースをメイン） */}
      {current && (
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:14}}>
          <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:"14px 16px"}}>
            <div style={{fontSize:10,color:C.green,fontWeight:700,letterSpacing:1.5,marginBottom:8,display:"flex",alignItems:"center",gap:6}}>▲ 収入見込</div>
            <div style={{fontSize:20,fontWeight:800,color:C.green,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5,marginBottom:4}}>{YEN(current.incomeTotal)}</div>
            <div style={{fontSize:10,color:C.textSub}}>{current.income.length}件の入金予定</div>
          </div>
          <div style={{background:`linear-gradient(135deg,#2a1a00,${C.bgDeep})`,border:`1px solid ${C.orange}`,borderRadius:14,padding:"14px 16px"}}>
            <div style={{fontSize:10,color:C.orange,fontWeight:700,letterSpacing:1.5,marginBottom:8,display:"flex",alignItems:"center",gap:6}}>⚠ 支出見込（最大）</div>
            <div style={{fontSize:20,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5,marginBottom:4}}>{YEN(current.maxExpenseTotal||current.expenseTotal)}</div>
            <div style={{fontSize:10,color:C.textSub}}>フル稼働＋固定費</div>
          </div>
        </div>
      )}

      {/* 支出詳細カード（内訳＋通常予測） */}
      {current && current.totalDailyWage > 0 && (
        <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:"14px 16px",marginBottom:18}}>
          <div style={{fontSize:10,color:C.orange,fontWeight:700,letterSpacing:1.5,marginBottom:10}}>支出の内訳</div>
          {/* 最大ケースの計算根拠 */}
          <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 12px",marginBottom:10,border:`1px solid ${C.border}`}}>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:C.textSub,marginBottom:4}}>
              <span>人件費上限</span>
              <span style={{color:C.text,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(current.maxSalaryExpense)}</span>
            </div>
            <div style={{fontSize:10,color:C.textDim,marginBottom:6,paddingLeft:4}}>
              = {current.nonSundayDays}日（日曜以外）× 全員日給 {YEN(current.totalDailyWage)}
            </div>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:C.textSub,paddingTop:6,borderTop:`1px solid ${C.border}`}}>
              <span>外注費 + 固定費</span>
              <span style={{color:C.text,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(current.maxExpenseTotal - current.maxSalaryExpense)}</span>
            </div>
          </div>
          {/* 通常予測を比較で */}
          <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 12px",border:`1px solid ${C.border}`}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
              <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1}}>参考：通常予測</div>
              <Tag color={C.gold}>出勤実績ベース</Tag>
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline"}}>
              <span style={{fontSize:11,color:C.textSub}}>支出合計</span>
              <span style={{fontSize:16,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(current.expenseTotal)}</span>
            </div>
            {current.maxExpenseTotal > current.expenseTotal && (
              <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:C.textDim,marginTop:4,paddingTop:6,borderTop:`1px dashed ${C.border}`}}>
                <span>最大との差（余裕）</span>
                <span style={{fontFamily:"'JetBrains Mono',monospace",color:C.green}}>−{YEN(current.maxExpenseTotal - current.expenseTotal)}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Shortage warning ─ 最大ケースをメイン判定に ─ */}
      {hasBalance && forecast.some(f => f.maxEndBalance < 0) && (
        <div style={{background:`linear-gradient(135deg,${C.redDk},#2d0a0a)`,border:`1px solid ${C.red}`,borderRadius:12,padding:"12px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:10}}>
          <div style={{fontSize:22}}>⚠️</div>
          <div style={{flex:1}}>
            <div style={{fontSize:13,color:C.red,fontWeight:800,marginBottom:3}}>資金ショートの恐れ（最大ケース）</div>
            <div style={{fontSize:11,color:C.textSub}}>
              フル稼働想定で {forecast.find(f => f.maxEndBalance < 0).month.replace("-","年")}月にマイナス到達
              {forecast.some(f => f.endBalance < 0) && " ・通常予測でもショート"}
            </div>
          </div>
        </div>
      )}
      {/* 50万円未満の警告（最大ケース基準） */}
      {hasBalance && current && !forecast.some(f => f.maxEndBalance < 0) && current.maxEndBalance >= 0 && current.maxEndBalance < 500000 && (
        <div style={{background:`linear-gradient(135deg,#2a1a00,${C.bgDeep})`,border:`1px solid ${C.orange}`,borderRadius:12,padding:"12px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:10}}>
          <div style={{fontSize:22}}>⚠️</div>
          <div style={{fontSize:12,color:C.orange,fontWeight:700,lineHeight:1.4}}>
            最大ケース残高が50万円を下回る見込み
          </div>
        </div>
      )}
      {/* 順調表示（最大ケース基準） */}
      {hasBalance && current && current.maxEndBalance >= 500000 && !forecast.some(f => f.maxEndBalance < 0) && (
        <div style={{background:`linear-gradient(135deg,${C.greenDk},#052e16)`,border:`1px solid ${C.green}`,borderRadius:12,padding:"12px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:10}}>
          <div style={{fontSize:22}}>✓</div>
          <div style={{fontSize:12,color:C.green,fontWeight:700,lineHeight:1.4}}>
            最大ケースでも資金繰りは安全圏です
          </div>
        </div>
      )}

      {/* 6-month forecast chart */}
      {hasBalance && (
        <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"16px 18px",marginBottom:18}}>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1.5,marginBottom:14,display:"flex",alignItems:"center",justifyContent:"space-between"}}>
            <span>📊 6ヶ月先までの残高推移</span>
            <span style={{fontSize:9,color:C.textSub,fontWeight:500}}>単位: 万円</span>
          </div>
          {(() => {
            const maxAbs = Math.max(1, ...forecast.map(f => Math.max(Math.abs(f.endBalance), Math.abs(f.maxEndBalance||0))));
            return (
              <>
                <div style={{display:"flex",gap:8,alignItems:"flex-end",height:140,padding:"0 4px"}}>
                  {forecast.map(f => {
                    const vMax = f.maxEndBalance||0;
                    const hMax = Math.max(4, Math.abs(vMax) / maxAbs * 110);
                    const hNorm = Math.max(4, Math.abs(f.endBalance) / maxAbs * 110);
                    const negMax = vMax < 0;
                    const warnMax = vMax >= 0 && vMax < 500000;
                    const [bgA, bgB] = negMax ? [C.red, "#c92a2a"] : warnMax ? [C.orange, "#c25a2a"] : [C.green, "#2c8a4f"];
                    const isSel = f.month === selMonth;
                    return (
                      <div key={f.month} onClick={()=>setSelMonth(f.month)} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:4,cursor:"pointer"}}>
                        <div style={{fontSize:9,color:isSel?C.gold:C.text,fontWeight:700,fontFamily:"'JetBrains Mono',monospace"}}>{Math.round(vMax/10000)}</div>
                        <div style={{width:"100%",height:120,position:"relative",display:"flex",alignItems:"flex-end"}}>
                          {/* 最大ケース（メインバー） */}
                          <div style={{width:"100%",height:hMax,background:`linear-gradient(180deg,${bgA},${bgB})`,borderRadius:"4px 4px 0 0",opacity:isSel?1:0.75,transition:"opacity 0.2s",position:"relative",zIndex:2}}/>
                          {/* 通常予測の到達ラインマーカー（金色点線） */}
                          {f.endBalance !== vMax && (
                            <div style={{position:"absolute",left:0,right:0,bottom:hNorm-1,height:0,borderTop:`2px dashed ${C.gold}`,opacity:0.9,zIndex:3,pointerEvents:"none"}}/>
                          )}
                        </div>
                        <div style={{fontSize:9,color:isSel?C.gold:C.textSub,fontFamily:"'JetBrains Mono',monospace",fontWeight:isSel?700:500}}>{f.month.split("-")[1]}月</div>
                      </div>
                    );
                  })}
                </div>
                <div style={{display:"flex",gap:12,justifyContent:"center",marginTop:10,fontSize:9,color:C.textSub,flexWrap:"wrap"}}>
                  <div style={{display:"flex",alignItems:"center",gap:4}}><div style={{width:12,height:8,background:C.orange,borderRadius:2}}/>最大ケース(メイン)</div>
                  <div style={{display:"flex",alignItems:"center",gap:4}}><div style={{width:12,borderTop:`2px dashed ${C.gold}`}}/>通常予測</div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* Income list */}
      {current && current.income.length > 0 && (
        <>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
            <GlowDot color={C.green}/> 今月の入金予定
          </div>
          {current.income.map(it => <CashflowItem key={it.id} item={it} kind="in"/>)}
        </>
      )}

      {/* Expense list */}
      {current && current.expense.length > 0 && (
        <>
          <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:2,margin:"18px 0 12px",display:"flex",alignItems:"center",gap:8}}>
            <GlowDot color={C.orange}/> 今月の支出予定
          </div>
          {current.expense.map(it => <CashflowItem key={it.id} item={it} kind="out"/>)}
        </>
      )}

      {/* Action buttons */}
      <div style={{marginTop:24,display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <button onClick={()=>setShowSettings(true)}
          style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:12,padding:"12px",fontSize:13,fontWeight:700,color:C.gold,cursor:"pointer",fontFamily:"inherit"}}>
          💰 残高設定
        </button>
        <button onClick={()=>setShowFixed(true)}
          style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:12,padding:"12px",fontSize:13,fontWeight:700,color:C.blue,cursor:"pointer",fontFamily:"inherit"}}>
          📋 固定費 ({(cashflow.fixedCosts||[]).length})
        </button>
      </div>

      {showSettings && <CashflowSettings cashflow={cashflow} setCashflow={setCashflow} onClose={()=>setShowSettings(false)}/>}
      {showFixed && <FixedCostsEditor cashflow={cashflow} setCashflow={setCashflow} onClose={()=>setShowFixed(false)}/>}
    </div>
  );
}

function CashflowItem({ item, kind }) {
  const color = kind === "in" ? C.green : C.orange;
  return (
    <div style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:14,padding:"12px 14px",marginBottom:8,display:"flex",alignItems:"center",gap:12}}>
      <div style={{background:C.bgDeep,borderRadius:8,padding:"5px 8px",textAlign:"center",minWidth:46,border:`1px solid ${C.border}`}}>
        <div style={{fontSize:10,color:C.textSub}}>{item.date.slice(5)}</div>
        <div style={{fontSize:12,fontWeight:800,color:C.blue,fontFamily:"'JetBrains Mono',monospace"}}>{getDow(item.date)}</div>
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:13,fontWeight:700,color:C.text,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
          <span style={{overflow:"hidden",textOverflow:"ellipsis"}}>{item.name}</span>
          {item.auto && <Tag color={C.gold}>自動</Tag>}
          {item.fixed && <Tag color={C.blue}>固定</Tag>}
        </div>
        <div style={{fontSize:10,color:C.textSub,marginTop:2}}>{item.type}</div>
      </div>
      <div style={{fontSize:15,fontWeight:800,color,fontFamily:"'JetBrains Mono',monospace",whiteSpace:"nowrap"}}>{kind==="in"?"+":"-"}{YEN(item.amount)}</div>
    </div>
  );
}

function CashflowSettings({ cashflow, setCashflow, onClose }) {
  const [f, setF] = useState({...cashflow});
  const set = k => v => setF(p => ({...p, [k]: v}));

  const save = () => {
    setCashflow({...f});
    onClose();
  };

  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.bgCard,border:`1px solid ${C.gold}40`,borderRadius:18,padding:"22px 20px",width:"100%",maxWidth:400,maxHeight:"90vh",overflow:"auto"}}>
        <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:6}}>SETTINGS</div>
        <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:16,fontFamily:"'JetBrains Mono',monospace"}}>💰 残高・支払日</div>

        <FInput label="現在の銀行残高（円）" value={f.startingBalance} onChange={set("startingBalance")} num hint="メインの口座残高を入力してください"/>
        <FInput label="残高登録日" value={f.startingBalanceDate} onChange={set("startingBalanceDate")} type="date"/>
        <div style={{height:8}}/>
        <div style={{fontSize:10,color:C.textSub,letterSpacing:1,fontWeight:700,marginBottom:10,textTransform:"uppercase"}}>デフォルト支払日</div>
        <FInput label="現場入金日（月の何日に入金されるか）" value={f.defaultPaymentDay} onChange={set("defaultPaymentDay")} num hint="例: 25 → 毎月25日に入金"/>
        <FInput label="給与支払日" value={f.defaultSalaryDay} onChange={set("defaultSalaryDay")} num/>
        <FInput label="外注費支払日" value={f.defaultSubconDay} onChange={set("defaultSubconDay")} num hint="31=月末"/>

        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:16}}>
          <button onClick={onClose} style={{background:"transparent",border:`1px solid ${C.border}`,borderRadius:11,padding:"12px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>キャンセル</button>
          <button onClick={save} style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:11,padding:"12px",fontSize:13,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>保存</button>
        </div>
      </div>
    </div>
  );
}

function FixedCostsEditor({ cashflow, setCashflow, onClose }) {
  const [costs, setCosts] = useState([...(cashflow.fixedCosts||[])]);
  const [editing, setEditing] = useState(null);

  const save = () => {
    setCashflow({...cashflow, fixedCosts: costs});
    onClose();
  };

  const addNew = () => setEditing({id: uid("fc"), name: "", amount: "", day: 27, category: "固定費"});
  const saveItem = (item) => {
    const idx = costs.findIndex(c => c.id === item.id);
    if (idx >= 0) {
      const next = [...costs]; next[idx] = item; setCosts(next);
    } else {
      setCosts([...costs, item]);
    }
    setEditing(null);
  };
  const deleteItem = (id) => {
    if (window.confirm("削除しますか？")) {
      setCosts(costs.filter(c => c.id !== id));
      setEditing(null);
    }
  };

  if (editing) return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:110,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{background:C.bgCard,border:`1px solid ${C.gold}40`,borderRadius:18,padding:"22px 20px",width:"100%",maxWidth:400}}>
        <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:6}}>FIXED COST</div>
        <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:16,fontFamily:"'JetBrains Mono',monospace"}}>固定費を編集</div>

        <FInput label="名前（例: 事務所家賃）" value={editing.name} onChange={v=>setEditing({...editing,name:v})}/>
        <FInput label="月額（円）" value={editing.amount} onChange={v=>setEditing({...editing,amount:v})} num/>
        <FInput label="支払日（1〜31、31=月末）" value={editing.day} onChange={v=>setEditing({...editing,day:v})} num/>
        <div style={{marginBottom:10}}>
          <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>カテゴリ</label>
          <select value={editing.category} onChange={e=>setEditing({...editing,category:e.target.value})}
            style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:14,color:C.text,outline:"none"}}>
            {["固定費","家賃","光熱費","通信費","リース","保険","税金","その他"].map(c=><option key={c}>{c}</option>)}
          </select>
        </div>

        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:10}}>
          <button onClick={()=>setEditing(null)} style={{background:"transparent",border:`1px solid ${C.border}`,borderRadius:11,padding:"12px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>キャンセル</button>
          <button onClick={()=>saveItem(editing)} style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:11,padding:"12px",fontSize:13,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>保存</button>
        </div>
        {costs.find(c => c.id === editing.id) && (
          <button onClick={()=>deleteItem(editing.id)} style={{width:"100%",marginTop:10,background:"transparent",border:`1px solid ${C.red}`,borderRadius:11,padding:"11px",fontSize:12,fontWeight:600,color:C.red,cursor:"pointer",fontFamily:"inherit"}}>🗑 この項目を削除</button>
        )}
      </div>
    </div>
  );

  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.bgCard,border:`1px solid ${C.gold}40`,borderRadius:18,padding:"22px 20px",width:"100%",maxWidth:400,maxHeight:"85vh",overflow:"auto"}}>
        <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:6}}>FIXED COSTS</div>
        <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:6,fontFamily:"'JetBrains Mono',monospace"}}>📋 固定費リスト</div>
        <div style={{fontSize:11,color:C.textSub,marginBottom:16,lineHeight:1.5}}>家賃・リース・保険など毎月決まった支出を登録</div>

        {costs.length === 0 && (
          <div style={{background:C.bgDeep,borderRadius:10,padding:"20px",textAlign:"center",color:C.textSub,fontSize:12,border:`1px dashed ${C.border}`,marginBottom:12}}>
            まだ登録されていません
          </div>
        )}

        {costs.map(c => (
          <button key={c.id} onClick={()=>setEditing(c)}
            style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:11,padding:"12px 14px",marginBottom:8,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"space-between",fontFamily:"inherit",textAlign:"left"}}>
            <div>
              <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:3}}>{c.name || "(名称未入力)"}</div>
              <div style={{fontSize:10,color:C.textSub}}>{c.category} · 毎月{c.day}日</div>
            </div>
            <div style={{fontSize:15,fontWeight:800,color:C.orange,fontFamily:"'JetBrains Mono',monospace"}}>{YEN(c.amount)}</div>
          </button>
        ))}

        <button onClick={addNew} style={{width:"100%",background:"transparent",border:`1.5px dashed ${C.gold}`,borderRadius:12,padding:"12px",fontSize:13,fontWeight:700,color:C.gold,cursor:"pointer",marginTop:4,fontFamily:"inherit"}}>＋ 固定費を追加</button>

        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:16}}>
          <button onClick={onClose} style={{background:"transparent",border:`1px solid ${C.border}`,borderRadius:11,padding:"12px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>キャンセル</button>
          <button onClick={save} style={{background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:11,padding:"12px",fontSize:13,fontWeight:700,color:C.bgDeep,cursor:"pointer",fontFamily:"inherit"}}>保存</button>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// LOGIN SCREEN
// ══════════════════════════════════════════════════════════════════════════════
function LoginScreen({ onLogin, onOpenSignup }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLogin = async (e) => {
    e.preventDefault();
    setError(""); setLoading(true);
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      onLogin(result.user);
    } catch(err) {
      let msg = "ログインに失敗しました";
      if (err.code === "auth/invalid-credential") msg = "メールアドレスまたはパスワードが違います";
      else if (err.code === "auth/invalid-email") msg = "メールアドレスの形式が正しくありません";
      else if (err.code === "auth/network-request-failed") msg = "ネットワークエラー。接続を確認してください";
      setError(msg);
    }
    setLoading(false);
  };

  return (
    <div style={{minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP',sans-serif",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{width:"100%",maxWidth:380}}>
        <div style={{textAlign:"center",marginBottom:32}}>
          <img src="/icon-192.png" alt="山田建装" style={{width:72,height:72,borderRadius:18,margin:"0 auto 16px",display:"block",boxShadow:`0 4px 20px ${C.gold}30`}}/>
          <div style={{fontSize:10,color:C.textSub,letterSpacing:3,textTransform:"uppercase",marginBottom:4}}>山田建装</div>
          <div style={{fontSize:22,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5}}>現場 & 給与 管理</div>
        </div>

        <form onSubmit={handleLogin} style={{background:C.bgCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"24px 20px"}}>
          <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:16}}>🔐 ログイン</div>

          <div style={{marginBottom:12}}>
            <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>メールアドレス</label>
            <input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="email"
              style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:15,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
          </div>

          <div style={{marginBottom:16}}>
            <label style={{fontSize:10,color:C.textSub,letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:6,display:"block"}}>パスワード</label>
            <input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password"
              style={{width:"100%",background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:15,color:C.text,outline:"none",boxSizing:"border-box",fontFamily:"inherit"}}/>
          </div>

          {error && (
            <div style={{background:C.redDk,border:`1px solid ${C.red}`,borderRadius:8,padding:"8px 12px",fontSize:12,color:C.red,marginBottom:14}}>⚠️ {error}</div>
          )}

          <button type="submit" disabled={loading}
            style={{width:"100%",background:loading?"#1a2030":`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:12,padding:"14px",fontSize:15,fontWeight:700,color:loading?C.textSub:C.bgDeep,cursor:loading?"default":"pointer",letterSpacing:0.5,fontFamily:"inherit",opacity:loading?0.7:1}}>
            {loading?"⏳ ログイン中...":"ログイン"}
          </button>

          <div style={{marginTop:16,fontSize:11,color:C.textSub,textAlign:"center",lineHeight:1.6}}>
            Firebase認証でクラウド同期<br/>
            複数端末で同じデータが使えます
          </div>
        </form>

        <button type="button" onClick={onOpenSignup}
          style={{width:"100%",marginTop:14,background:"transparent",border:`1px solid ${C.border}`,borderRadius:12,padding:"12px",fontSize:13,fontWeight:600,color:C.gold,cursor:"pointer",fontFamily:"inherit"}}>
          🎫 招待コードで職長アカウント登録
        </button>
      </div>
    </div>
  );
}

// ── Sync status badge ─────────────────────────────────────────────────────────
function SyncBadge({ status }) {
  const config = {
    idle:    { color: C.textSub, label: "オフライン", icon: "○" },
    syncing: { color: C.gold,    label: "同期中",     icon: "⟳" },
    synced:  { color: C.green,   label: "同期済み",   icon: "●" },
    error:   { color: C.red,     label: "エラー",     icon: "!" },
  }[status] || {color:C.textSub,label:"",icon:"○"};
  return (
    <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:5,background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:8,padding:"4px 9px"}}>
      <span style={{color:config.color,fontSize:11,lineHeight:1,animation:status==="syncing"?"pulse 1s infinite":"none"}}>{config.icon}</span>
      <span style={{fontSize:9,color:config.color,fontWeight:700,letterSpacing:0.5}}>{config.label}</span>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// ROOT
// ══════════════════════════════════════════════════════════════════════════════
// ── PC判定（画面幅900px以上でPC用レイアウト） ──
function useIsDesktop(minWidth = 900) {
  const query = `(min-width: ${minWidth}px)`;
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
    return () => { mq.removeEventListener ? mq.removeEventListener("change", onChange) : mq.removeListener(onChange); };
  }, [query]);
  return isDesktop;
}

// ── PC用サイドバー ──
function SideNav({ tabs, active, onChange, syncStatus, onOpenMenu }) {
  return (
    <div style={{position:"fixed",top:0,left:0,bottom:0,width:220,background:C.bgCard,borderRight:`1px solid ${C.border}`,display:"flex",flexDirection:"column",zIndex:40}}>
      <div style={{padding:"20px 18px 18px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:10}}>
        <img src="/icon-192.png" alt="山田建装" style={{width:34,height:34,borderRadius:9,flexShrink:0,display:"block"}}/>
        <div>
          <div style={{fontSize:9,color:C.textSub,letterSpacing:3,lineHeight:1}}>山田建装</div>
          <div style={{fontSize:16,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5,lineHeight:1.3}}>現場 & 給与 管理</div>
        </div>
      </div>
      <div style={{padding:"14px 10px",display:"flex",flexDirection:"column",gap:4,flex:1}}>
        {tabs.map(([key,icon,label])=>{
          const isActive = active===key;
          return (
            <button key={key} onClick={()=>onChange(key)}
              style={{display:"flex",alignItems:"center",gap:12,padding:"12px 14px",borderRadius:10,border:"none",cursor:"pointer",textAlign:"left",
                background:isActive?C.bgDeep:"transparent",boxShadow:isActive?`inset 3px 0 0 ${C.gold}`:"none",transition:"background 0.15s"}}>
              <span style={{fontSize:20,filter:isActive?"none":"grayscale(1) opacity(0.5)"}}>{icon}</span>
              <span style={{fontSize:14,fontWeight:700,color:isActive?C.gold:C.textSub}}>{label}</span>
            </button>
          );
        })}
      </div>
      <div style={{padding:"14px 14px 18px",borderTop:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:8}}>
        <SyncBadge status={syncStatus} />
        <button onClick={onOpenMenu} style={{background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"7px 10px",color:C.gold,fontSize:13,fontWeight:700,cursor:"pointer",lineHeight:1,display:"flex",alignItems:"center",gap:6}}>⚙ 設定</button>
      </div>
    </div>
  );
}

export default function App() {
  const isDesktop = useIsDesktop();
  // ── Auth state ──
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState("idle"); // "idle" | "syncing" | "synced" | "error"
  const [roleInfo, setRoleInfo] = useState(null); // null=判定中 | { role: "owner" } | { role: "foreman", ownerUid, foremanInfo }
  const [showSignup, setShowSignup] = useState(false);

  const [tab,setTab]=useState("attendance");
  const saved = loadState();
  const [sites,setSites]=useState(saved?.sites || initSites);
  const [employees,setEmployees]=useState(saved?.employees || initEmployees);
  const [subcontractors,setSubcontractors]=useState(saved?.subcontractors || initSubcontractors);
  const [attendance,setAttendance]=useState(saved?.attendance || initAttendance);
  const [cashflow,setCashflow]=useState(saved?.cashflow || initCashflow);
  const [foremen,setForemen]=useState(saved?.foremen || []);
  const [calendar,setCalendar]=useState(saved?.calendar || {});
  const [dailyTasks,setDailyTasks]=useState(saved?.dailyTasks || {});
  const [showMenu,setShowMenu]=useState(false);
  const [showBackups,setShowBackups]=useState(false);
  const [toast,setToast]=useState("");
  const [backupList,setBackupList]=useState([]);
  const [initialSyncDone, setInitialSyncDone] = useState(false);

  // Monitor auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthLoading(false);
      if (!u) { setRoleInfo(null); return; }
      // ロール判定: foremanLink/{uid} があれば職長、なければ親方
      (async () => {
        try {
          const linkSnap = await getDoc(doc(db, "foremanLink", u.uid));
          if (linkSnap.exists()) {
            const link = linkSnap.data();
            setRoleInfo({ role: "foreman", ownerUid: link.ownerUid, foremanInfo: link });
          } else {
            setRoleInfo({ role: "owner" });
          }
        } catch (e) {
          console.warn("Role detection failed:", e);
          setRoleInfo({ role: "owner" }); // fallback
        }
      })();
    });
    return unsub;
  }, []);

  // On login: initial pull + subscribe to realtime updates
  // 職長モード時は親方データを別途購読するので、ここは親方モード時のみ動作
  useEffect(() => {
    if (!user) { setInitialSyncDone(false); return; }
    if (roleInfo?.role === "foreman") return; // 職長は ForemanApp 内で親方データを購読
    let cancelled = false;
    (async () => {
      setSyncStatus("syncing");
      const cloudData = await loadFromCloud(user.uid);
      if (cancelled) return;
      if (cloudData) {
        // Cloud data exists → use it (overrides local)
        if (cloudData.sites) setSites(cloudData.sites);
        if (cloudData.employees) setEmployees(cloudData.employees);
        if (cloudData.subcontractors) setSubcontractors(cloudData.subcontractors);
        if (cloudData.attendance) setAttendance(cloudData.attendance);
        if (cloudData.cashflow) setCashflow(cloudData.cashflow);
        if (cloudData.foremen) setForemen(cloudData.foremen);
        if (cloudData.calendar) setCalendar(cloudData.calendar);
        if (cloudData.dailyTasks) setDailyTasks(cloudData.dailyTasks);
      } else {
        // No cloud data yet → push current local data
        await saveToCloud(user.uid, {sites,employees,subcontractors,attendance,cashflow,foremen,calendar,dailyTasks});
      }
      setSyncStatus("synced");
      setInitialSyncDone(true);
    })();
    // Subscribe to realtime updates from other devices
    const unsub = subscribeCloud(user.uid, (cloudData) => {
      if (!cloudData || cancelled) return;
      // Only apply if the update came from another device (i.e. the data differs)
      const localTS = (loadState() || {}).updatedAt || 0;
      if ((cloudData.updatedAt || 0) > localTS + 500) {
        if (cloudData.sites) setSites(cloudData.sites);
        if (cloudData.employees) setEmployees(cloudData.employees);
        if (cloudData.subcontractors) setSubcontractors(cloudData.subcontractors);
        if (cloudData.attendance) setAttendance(cloudData.attendance);
        if (cloudData.cashflow) setCashflow(cloudData.cashflow);
        if (cloudData.foremen) setForemen(cloudData.foremen);
        if (cloudData.calendar) setCalendar(cloudData.calendar);
        if (cloudData.dailyTasks) setDailyTasks(cloudData.dailyTasks);
      }
    });
    return () => { cancelled = true; unsub(); };
  }, [user, roleInfo]);

  // Auto-save on any change + daily rolling backup + cloud sync
  useEffect(()=>{
    if (roleInfo?.role === "foreman") return; // 職長モード時はローカル保存しない
    const state = {sites,employees,subcontractors,attendance,cashflow,foremen,calendar,dailyTasks,updatedAt:Date.now()};
    saveState(state);
    autoBackup(state);
    if (user && initialSyncDone) {
      setSyncStatus("syncing");
      debouncedSaveToCloud(user.uid, state);
      setTimeout(()=>setSyncStatus("synced"), 1500);
    }
  },[sites,employees,subcontractors,attendance,cashflow,foremen,calendar,dailyTasks]);

  // One-time integrity check on startup: repair duplicate IDs left behind by an
  // older version of the app (the first entry keeps its history, later duplicates
  // get a brand-new id so they start empty instead of showing someone else's data).
  useEffect(()=>{
    const used=idsInAttendance(attendance);
    const fix=(list,setter,prefix,reserved)=>{
      const seen=new Set(); let changed=false;
      const next=(list||[]).map(item=>{
        if(item.id && !seen.has(item.id)){ seen.add(item.id); return item; }
        changed=true;
        const id=freshId(prefix,new Set([...seen,...reserved]));
        seen.add(id);
        return {...item,id};
      });
      if(changed) setter(next);
      return changed;
    };
    const a=fix(sites,setSites,"s",used.sites);
    const b=fix(employees,setEmployees,"e",used.emps);
    const c=fix(subcontractors,setSubcontractors,"sc",used.scs);
    if(a||b||c) setTimeout(()=>showToast("⚠️ 重複していたIDを修正しました"),400);
  },[]);

  // Auto-backfill siteName snapshots into attendance records whenever sites list is up-to-date.
  // This ensures the site name is preserved even if the site is later deleted.
  useEffect(()=>{
    let changed = false;
    const next = {};
    Object.entries(attendance).forEach(([date, day])=>{
      const emps = (day.employees||[]).map(r=>{
        if (r.siteId === PAID_LEAVE_ID) {
          if (r.siteName !== PAID_LEAVE_NAME) { changed = true; return {...r, siteName: PAID_LEAVE_NAME}; }
          return r;
        }
        const site = sites.find(s=>s.id===r.siteId);
        if (site && r.siteName !== site.name) { changed = true; return {...r, siteName: site.name}; }
        if (!site && !r.siteName) { changed = true; return {...r, siteName: "(不明な現場)"}; }
        return r;
      });
      const scs = (day.subcontractors||[]).map(r=>{
        const site = sites.find(s=>s.id===r.siteId);
        if (site && r.siteName !== site.name) { changed = true; return {...r, siteName: site.name}; }
        if (!site && !r.siteName) { changed = true; return {...r, siteName: "(不明な現場)"}; }
        return r;
      });
      next[date] = {...day, employees: emps, subcontractors: scs};
    });
    if (changed) setAttendance(next);
  },[sites]);

  const showToast = (msg) => { setToast(msg); setTimeout(()=>setToast(""), 2500); };

  const handleExport = () => { exportData({sites,employees,subcontractors,attendance}); showToast("📥 バックアップを保存しました"); setShowMenu(false); };
  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await importData(file);
      if (data.sites) setSites(data.sites);
      if (data.employees) setEmployees(data.employees);
      if (data.subcontractors) setSubcontractors(data.subcontractors);
      if (data.attendance) setAttendance(data.attendance);
      if (data.cashflow) setCashflow(data.cashflow);
      showToast("✅ データを復元しました");
    } catch(err) { alert("読み込み失敗: "+err.message); }
    setShowMenu(false);
  };
  const handleReset = () => {
    if (window.confirm("全データを初期状態に戻します。よろしいですか？")) {
      setSites(initSites); setEmployees(initEmployees);
      setSubcontractors(initSubcontractors); setAttendance(initAttendance);
      setCashflow(initCashflow);
      showToast("🔄 初期データに戻しました");
      setShowMenu(false);
    }
  };
  const openBackups = () => {
    setBackupList(listBackups().reverse()); // newest first
    setShowBackups(true);
    setShowMenu(false);
  };
  const handleRestoreBackup = (date) => {
    if (!window.confirm(`${date} のバックアップに戻します。現在のデータは上書きされます。よろしいですか？`)) return;
    const data = restoreBackup(date);
    if (!data) { alert("バックアップの読み込みに失敗しました"); return; }
    if (data.sites) setSites(data.sites);
    if (data.employees) setEmployees(data.employees);
    if (data.subcontractors) setSubcontractors(data.subcontractors);
    if (data.attendance) setAttendance(data.attendance);
    if (data.cashflow) setCashflow(data.cashflow);
    showToast(`✅ ${date} のバックアップに戻しました`);
    setShowBackups(false);
  };

  const tabs=[["attendance","🗓","出勤"],["payroll","💴","給与"],["sites","🏗","現場"],["cashflow","💰","資金繰り"],["employees","👷","スタッフ"],["foremen","🎫","職長"],["calendar","📅","予定"]];

  const handleLogout = async () => {
    if (!window.confirm("ログアウトしますか？")) return;
    try { await signOut(auth); setShowMenu(false); showToast("👋 ログアウトしました"); }
    catch(e) { alert("ログアウト失敗: " + e.message); }
  };

  // ── Not logged in → show login screen ──
  if (authLoading) {
    return (
      <>
        <style>{css}</style>
        <div style={{minHeight:"100vh",background:C.bg,display:"flex",alignItems:"center",justifyContent:"center",color:C.textSub,fontSize:14,fontFamily:"'Noto Sans JP',sans-serif"}}>
          <div>読み込み中...</div>
        </div>
      </>
    );
  }
  if (!user) {
    return (
      <>
        <style>{css}</style>
        {showSignup
          ? <ForemanSignup onBack={()=>setShowSignup(false)} />
          : <LoginScreen onLogin={(u) => setUser(u)} onOpenSignup={()=>setShowSignup(true)} />
        }
      </>
    );
  }

  // 職長モード
  if (roleInfo?.role === "foreman") {
    return (
      <>
        <style>{css}</style>
        <ForemanApp user={user} ownerUid={roleInfo.ownerUid} foremanInfo={roleInfo.foremanInfo} />
      </>
    );
  }

  // ロール判定中
  if (!roleInfo) {
    return (
      <>
        <style>{css}</style>
        <div style={{minHeight:"100vh",background:C.bg,color:C.text,display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Noto Sans JP',sans-serif"}}>
          <div style={{textAlign:"center"}}>
            <div style={{fontSize:32,marginBottom:12}}>⏳</div>
            <div style={{fontSize:13,color:C.textSub}}>ロール判定中...</div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <style>{css}</style>
      {isDesktop && <SideNav tabs={tabs} active={tab} onChange={setTab} syncStatus={syncStatus} onOpenMenu={()=>setShowMenu(true)} />}
      <div style={isDesktop
        ? {minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP','Hiragino Sans',sans-serif",marginLeft:220,position:"relative"}
        : {minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Noto Sans JP','Hiragino Sans',sans-serif",maxWidth:480,margin:"0 auto",position:"relative"}}>
        <div style={isDesktop?{maxWidth:1000,margin:"0 auto",position:"relative"}:{}}>
        {/* Header（スマホのみ。PCはサイドバーに表示） */}
        {!isDesktop && <div style={{background:C.bgCard,borderBottom:`1px solid ${C.border}`,padding:"14px 20px 12px",position:"sticky",top:0,zIndex:40}}>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <img src="/icon-192.png" alt="山田建装" style={{width:32,height:32,borderRadius:8,display:"block"}}/>
            <div>
              <div style={{fontSize:9,color:C.textSub,letterSpacing:3,textTransform:"uppercase",lineHeight:1}}>山田建装</div>
              <div style={{fontSize:17,fontWeight:800,color:C.text,fontFamily:"'JetBrains Mono',monospace",letterSpacing:-0.5,lineHeight:1.2}}>現場 & 給与 管理</div>
            </div>
            <SyncBadge status={syncStatus} />
            <button onClick={()=>setShowMenu(true)} style={{marginLeft:8,background:C.bgDeep,border:`1px solid ${C.border}`,borderRadius:10,padding:"8px 10px",color:C.gold,fontSize:18,cursor:"pointer",lineHeight:1}}>⚙</button>
          </div>
        </div>}

        {/* Content */}
        <div style={{paddingBottom:isDesktop?40:70,paddingTop:isDesktop?12:0}}>
          {tab==="attendance"&&<AttendanceTab sites={sites} employees={employees} subcontractors={subcontractors} attendance={attendance} setAttendance={setAttendance}/>}
          {tab==="payroll"&&<PayrollTab employees={employees} subcontractors={subcontractors} sites={sites} attendance={attendance}/>}
          {tab==="sites"&&<SitesTab sites={sites} setSites={setSites} attendance={attendance} employees={employees} subcontractors={subcontractors}/>}
          {tab==="cashflow"&&<CashflowTab sites={sites} employees={employees} subcontractors={subcontractors} attendance={attendance} cashflow={cashflow} setCashflow={setCashflow}/>}
          {tab==="employees"&&<EmployeesTab employees={employees} setEmployees={setEmployees} subcontractors={subcontractors} setSubcontractors={setSubcontractors} attendance={attendance}/>}
          {tab==="foremen"&&<ForemanAdmin ownerUid={user.uid} foremen={foremen} setForemen={setForemen} sites={sites} onToast={showToast}/>}
          {tab==="calendar"&&<div style={{padding:"10px 6px 100px",maxWidth:720,margin:"0 auto"}}><ForemanCalendar sites={sites} user={user} ownerData={{sites,employees,subcontractors,attendance,cashflow,foremen,calendar,dailyTasks}} byRole="owner"/></div>}
        </div>

        </div>

        {/* Bottom nav（スマホのみ） */}
        {!isDesktop && <div style={{position:"fixed",bottom:0,left:"50%",transform:"translateX(-50%)",width:"100%",maxWidth:480,zIndex:40}}>
          <TabBar tabs={tabs} active={tab} onChange={setTab}/>
        </div>}

        {/* Settings menu */}
        {showMenu && (
          <div onClick={()=>setShowMenu(false)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
            <div onClick={e=>e.stopPropagation()} style={{background:C.bgCard,border:`1px solid ${C.gold}40`,borderRadius:18,padding:"22px 20px",width:"100%",maxWidth:380}}>
              <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:6}}>SETTINGS</div>
              <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:16,fontFamily:"'JetBrains Mono',monospace"}}>データ管理</div>

              <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 14px",marginBottom:14,border:`1px solid ${C.border}`}}>
                <div style={{fontSize:10,color:C.green,letterSpacing:1,marginBottom:3}}>● 自動保存中</div>
                <div style={{fontSize:11,color:C.textSub}}>データはこの端末に保存されています</div>
              </div>

              <button onClick={handleExport} style={{width:"100%",background:`linear-gradient(135deg,${C.gold},#b8882a)`,border:"none",borderRadius:11,padding:"12px",fontSize:14,fontWeight:700,color:C.bgDeep,cursor:"pointer",marginBottom:10,fontFamily:"inherit"}}>📥 バックアップ書き出し</button>

              <label style={{width:"100%",display:"block",background:"transparent",border:`1.5px solid ${C.border}`,borderRadius:11,padding:"12px",fontSize:14,fontWeight:600,color:C.textSub,cursor:"pointer",marginBottom:10,textAlign:"center",fontFamily:"inherit"}}>
                📤 バックアップから復元
                <input type="file" accept=".json" onChange={handleImport} style={{display:"none"}}/>
              </label>

              <button onClick={openBackups} style={{width:"100%",background:"transparent",border:`1.5px solid ${C.gold}`,borderRadius:11,padding:"12px",fontSize:14,fontWeight:700,color:C.gold,cursor:"pointer",marginBottom:10,fontFamily:"inherit"}}>🕒 自動バックアップから復元</button>

              <div style={{background:C.bgDeep,borderRadius:10,padding:"10px 14px",marginBottom:10,border:`1px solid ${C.border}`,fontSize:11,color:C.textSub}}>
                👤 ログイン中: <span style={{color:C.text,fontWeight:700}}>{user?.email}</span>
              </div>
              <button onClick={handleLogout} style={{width:"100%",background:"transparent",border:`1px solid ${C.textSub}`,borderRadius:11,padding:"11px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",marginBottom:10,fontFamily:"inherit"}}>🚪 ログアウト</button>

              <button onClick={handleReset} style={{width:"100%",background:"transparent",border:`1px solid ${C.red}`,borderRadius:11,padding:"11px",fontSize:13,fontWeight:600,color:C.red,cursor:"pointer",marginBottom:14,fontFamily:"inherit"}}>🗑 全データを初期化</button>

              <div style={{borderTop:`1px solid ${C.border}`,paddingTop:14,marginTop:4}}>
                <div style={{fontSize:10,color:C.gold,fontWeight:700,letterSpacing:1,marginBottom:8}}>📱 ホーム画面に追加</div>
                <div style={{fontSize:11,color:C.textSub,lineHeight:1.7}}>
                  <b style={{color:C.text}}>iPhone:</b> 共有 <span style={{color:C.gold}}>⬆️</span> → 「ホーム画面に追加」<br/>
                  <b style={{color:C.text}}>Android:</b> メニュー <span style={{color:C.gold}}>⋮</span> → 「ホーム画面に追加」
                </div>
              </div>

              <button onClick={()=>setShowMenu(false)} style={{width:"100%",marginTop:16,background:"transparent",border:`1px solid ${C.border}`,borderRadius:11,padding:"11px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>閉じる</button>
            </div>
          </div>
        )}

        {/* Backup list modal */}
        {showBackups && (
          <div onClick={()=>setShowBackups(false)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
            <div onClick={e=>e.stopPropagation()} style={{background:C.bgCard,border:`1px solid ${C.gold}40`,borderRadius:18,padding:"22px 20px",width:"100%",maxWidth:380,maxHeight:"80vh",overflow:"auto"}}>
              <div style={{fontSize:11,color:C.gold,fontWeight:700,letterSpacing:2,marginBottom:6}}>AUTO BACKUP</div>
              <div style={{fontSize:18,fontWeight:800,color:C.text,marginBottom:6,fontFamily:"'JetBrains Mono',monospace"}}>直近1週間の履歴</div>
              <div style={{fontSize:11,color:C.textSub,marginBottom:16,lineHeight:1.6}}>日次で自動保存されます。復元したい日付をタップしてください。</div>

              {backupList.length === 0 && (
                <div style={{background:C.bgDeep,borderRadius:10,padding:"16px",textAlign:"center",color:C.textSub,fontSize:12,border:`1px dashed ${C.border}`}}>
                  まだバックアップがありません<br/>（明日以降に順次たまります）
                </div>
              )}

              {backupList.map((b, i) => (
                <button key={b.date} onClick={()=>handleRestoreBackup(b.date)}
                  style={{width:"100%",background:C.bgDeep,border:`1px solid ${i===0?C.gold+"60":C.border}`,borderRadius:11,padding:"12px 14px",marginBottom:8,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"space-between",fontFamily:"inherit",transition:"border-color 0.2s"}}
                  onMouseEnter={e=>e.currentTarget.style.borderColor=C.gold}
                  onMouseLeave={e=>e.currentTarget.style.borderColor=i===0?C.gold+"60":C.border}>
                  <div style={{textAlign:"left"}}>
                    <div style={{fontSize:14,fontWeight:700,color:C.text,fontFamily:"'JetBrains Mono',monospace"}}>{b.date}</div>
                    <div style={{fontSize:10,color:C.textSub,marginTop:2}}>{i===0?"🕒 最新":"過去のスナップショット"} · {(b.size/1024).toFixed(1)} KB</div>
                  </div>
                  <div style={{color:C.gold,fontSize:16}}>↺</div>
                </button>
              ))}

              <button onClick={()=>setShowBackups(false)} style={{width:"100%",marginTop:12,background:"transparent",border:`1px solid ${C.border}`,borderRadius:11,padding:"11px",fontSize:13,fontWeight:600,color:C.textSub,cursor:"pointer",fontFamily:"inherit"}}>閉じる</button>
            </div>
          </div>
        )}

        {/* Toast */}
        {toast && (
          <div style={{position:"fixed",bottom:90,left:"50%",transform:"translateX(-50%)",background:C.bgCard,border:`1px solid ${C.gold}`,borderRadius:12,padding:"12px 20px",fontSize:13,fontWeight:700,color:C.text,zIndex:200,boxShadow:`0 6px 24px rgba(0,0,0,0.5)`,animation:"fadeUp 0.3s ease"}}>{toast}</div>
        )}
      </div>
    </>
  );
}
