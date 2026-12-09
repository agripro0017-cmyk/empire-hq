import React,{useEffect,useState} from "react";
import {collection,query,where,getDocs,doc,updateDoc,addDoc,serverTimestamp} from "firebase/firestore";
import {LogOut,ClipboardList,CheckCircle2,Building2,Send,RefreshCw,BriefcaseBusiness,FileText,Wallet,Users} from "lucide-react";
const roleWork={
 "CFO":[["financial_report","Financial report"],["expense_request","Expense / payment request"],["cash_reconciliation","Cash reconciliation"],["risk_report","Financial risk report"]],
 "COO":[["daily_report","Daily operations report"],["issue_report","Operational issue"],["shift_handover","Shift handover"]],
 "HR Manager":[["hr_update","HR update"],["leave_request","Leave request"],["incident_report","Staff incident report"]],
 "Sales Manager":[["sales_report","Sales report"],["sales_lead","New sales lead"],["customer_followup","Customer follow-up"]],
 "Procurement Officer":[["purchase_request","Purchase request"],["supplier_update","Supplier update"],["stock_request","Stock request"]],
 "Stock Controller":[["stock_count","Stock count"],["stock_request","Stock request"],["damage_report","Damaged / missing stock report"]],
 "Cashier":[["cash_reconciliation","Cash reconciliation"],["sales_report","Daily sales report"],["expense_request","Expense request"]],
 "Marketing Officer":[["campaign_report","Campaign report"],["marketing_lead","Marketing lead"],["content_request","Content / advert request"]],
 "Remote Worker":[["daily_report","Work progress report"],["deliverable","Submit deliverable"],["issue_report","Work issue"]],
 "General Employee":[["daily_report","Daily work report"],["issue_report","Report a problem"],["leave_request","Leave request"]]
};
const fieldMap={
 financial_report:[["period","Reporting period"],["amount","Amount (USD)"],["summary","Summary"]],
 expense_request:[["reference","Supplier / payee"],["amount","Amount requested (USD)"],["summary","Purpose / description"]],
 cash_reconciliation:[["period","Shift / date"],["amount","Cash counted (USD)"],["summary","Expected cash and variance explanation"]],
 risk_report:[["summary","Risk and recommended action"]],
 daily_report:[["period","Date / shift"],["summary","Work completed and results"]],
 issue_report:[["reference","People / item affected"],["summary","Issue and action needed"]],
 shift_handover:[["period","Shift / date"],["summary","Handover notes and outstanding work"]],
 hr_update:[["summary","HR update"]],
 leave_request:[["period","Leave dates"],["summary","Reason and contact details"]],
 incident_report:[["period","Date / time"],["summary","Incident details"]],
 sales_report:[["period","Reporting period"],["amount","Sales total (USD)"],["summary","Customers, sales and follow-ups"]],
 sales_lead:[["reference","Customer / prospect"],["summary","Need, contact details and next step"]],
 customer_followup:[["reference","Customer"],["summary","Discussion and next action"]],
 purchase_request:[["reference","Item / supplier"],["amount","Estimated cost (USD)"],["summary","Quantity, reason and urgency"]],
 supplier_update:[["reference","Supplier"],["summary","Price, availability and delivery update"]],
 stock_request:[["reference","Item / SKU"],["amount","Quantity required"],["summary","Reason / urgency"]],
 stock_count:[["reference","Item / SKU"],["amount","Quantity counted"],["summary","System quantity and variance"]],
 damage_report:[["reference","Item / SKU"],["amount","Quantity affected"],["summary","Damage / loss details"]],
 campaign_report:[["period","Campaign period"],["amount","Spend (USD)"],["summary","Reach, leads and results"]],
 marketing_lead:[["reference","Lead / contact"],["summary","Interest, source and follow-up"]],
 content_request:[["reference","Campaign / channel"],["summary","Content needed and deadline"]],
 deliverable:[["reference","Deliverable name / link"],["summary","Work completed and evidence"]]
};
const blank={businessId:"",period:"",reference:"",amount:"",summary:""};
export default function StaffPortal({user,db,profile,onSignOut}){
 const [tasks,setTasks]=useState([]),[payslips,setPayslips]=useState([]),[employeeProfile,setEmployeeProfile]=useState(null),[work,setWork]=useState([]),[busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[kind,setKind]=useState("");
 const [form,setForm]=useState(blank),base="users/"+profile.ownerUid,role=profile.role||"General Employee",types=roleWork[role]||roleWork["General Employee"],businesses=profile.businessNames||[],activeType=types.find(x=>x[0]===kind)||types[0],fields=fieldMap[kind||types[0][0]]||fieldMap.daily_report;
 async function refresh(){
  setBusy(true);setError("");
  const failures=[];
  await Promise.all([
   (async()=>{try{if(!profile.businessIds?.length){setTasks([]);return;}const snap=await getDocs(query(collection(db,base+"/tasks"),where("assignedUid","==",user.uid),where("businessId","in",profile.businessIds)));setTasks(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.dueDate||"").localeCompare(b.dueDate||"")));}catch(e){setTasks([]);failures.push("Assigned tasks: "+(e.message||"permission denied"));}})(),
   (async()=>{try{const snap=await getDocs(query(collection(db,base+"/employeeProfiles"),where("employeeUid","==",user.uid)));setEmployeeProfile(snap.docs[0]?{id:snap.docs[0].id,...snap.docs[0].data()}:null);}catch(e){setEmployeeProfile(null);failures.push("Employment profile: "+(e.message||"permission denied"));}})(),
   (async()=>{try{const snap=await getDocs(query(collection(db,base+"/payroll"),where("employeeUid","==",user.uid)));setPayslips(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.payDate||"").localeCompare(a.payDate||"")));}catch(e){setPayslips([]);failures.push("Payslips: "+(e.message||"permission denied"));}})(),
   (async()=>{try{const snap=await getDocs(query(collection(db,base+"/staffWork"),where("employeeUid","==",user.uid)));setWork(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0)));}catch(e){setWork([]);failures.push("Work submissions: "+(e.message||"permission denied"));}})()
  ]);
  if(failures.length)setError(failures.join(" | "));
  setBusy(false);
 }
 useEffect(()=>{refresh();},[user.uid,profile.ownerUid]);
 async function updateTask(task,status){
  if(task.status==="Completed"){setError("This task has already been approved. Contact the owner if it needs to be reopened.");return;}
  if(!["In progress","Awaiting approval"].includes(status)){setError("Invalid task status.");return;}
  try{await updateDoc(doc(db,base+"/tasks",task.id),{status,evidence:task.editEvidence??task.evidence??"",updatedAt:serverTimestamp(),...(status==="Awaiting approval"?{submittedAt:serverTimestamp(),reviewReason:"",reviewedAt:null,reviewedBy:""}:{})});setNotice(status==="Awaiting approval"?"Task submitted. It will show as successful only after the owner approves it.":"Progress saved.");await refresh();}catch(e){setError(e.message);}
 }
 async function submitWork(e){
  e.preventDefault();if(!form.businessId){setError("Choose the business this work relates to.");return;}if(!form.summary.trim()){setError("Enter a description or work update.");return;}
  setSaving(true);setError("");setNotice("");
  try{await addDoc(collection(db,base+"/staffWork"),{employeeUid:user.uid,employeeName:profile.name||user.email,employeeEmail:user.email,role,type:kind||types[0][0],typeLabel:activeType[1],businessId:form.businessId,businessName:businesses.find(b=>b.id===form.businessId)?.name||"",period:form.period||"",reference:form.reference||"",amount:Number(form.amount)||0,summary:form.summary.trim(),status:"Submitted",createdAt:serverTimestamp(),updatedAt:serverTimestamp()});setForm({...blank,businessId:form.businessId});setNotice("Submitted successfully. Your manager can review it in the owner workspace.");await refresh();}
  catch(e){setError("Submission failed: "+e.message);}finally{setSaving(false);}
 }
 return <div className="app-shell"><main className="main" style={{marginLeft:0,width:"100%"}}>
 <header className="topbar"><div><p className="eyebrow">EMPIRE HQ · EMPLOYEE WORKSPACE</p><h2>My work dashboard</h2></div><button type="button" className="outline small" onClick={onSignOut}><LogOut size={15}/> Sign out</button></header>
 <div className="content"><div className="welcome-row"><div><h1>Welcome, {profile.name||user.email}</h1><p className="muted">{role} · {user.email}</p></div><span className="period-pill">STAFF ACCESS</span></div>
 <div className="stats-grid"><div className="stat-card"><div className="stat-top">Assigned tasks</div><strong>{tasks.length}</strong><small>Your assigned workload</small></div><div className="stat-card"><div className="stat-top">Approved</div><strong>{tasks.filter(t=>t.status==="Completed").length}</strong><small>Tasks approved by the owner</small></div><div className="stat-card"><div className="stat-top">Work submissions</div><strong>{work.length}</strong><small>Reports and requests sent</small></div><div className="stat-card"><div className="stat-top">Pending review</div><strong>{work.filter(w=>w.status==="Submitted").length}</strong><small>Awaiting manager review</small></div></div>
 {error&&<div className="notice error">{error}</div>}{notice&&<div className="notice">{notice}</div>}
 <section className="panel"><div className="panel-head"><div><h3>My assigned tasks</h3><p className="muted">Update progress and submit completed work for approval.</p></div><button type="button" className="outline" onClick={refresh}><RefreshCw size={15}/> Refresh</button></div>
 {tasks.map(t=><div className="signal task-card" key={t.id}><div style={{flex:1}}><b>{t.title||"Assigned task"}</b><p><Building2 size={13}/> {businesses.find(b=>b.id===t.businessId)?.name||"Assigned business"} · Due: {t.dueDate||"Not set"} · {t.priority||"Normal"}</p>{t.status==="Completed"&&t.approvedAt?<p style={{color:"#16803c",fontWeight:700,display:"flex",alignItems:"center",gap:6}}><CheckCircle2 size={17}/> Success — approved by the owner</p>:<>{t.status==="Completed"&&!t.approvedAt&&<p className="notice error"><b>Not yet approved:</b> This task was marked complete before owner approval was recorded. It is awaiting the owner’s review.</p>}<label>Progress update / completion evidence<textarea rows="2" value={t.editEvidence??t.evidence??""} onChange={e=>setTasks(p=>p.map(x=>x.id===t.id?{...x,editEvidence:e.target.value}:x))}/></label>{t.reviewReason&&<p className="notice error"><b>Owner requested a correction:</b> {t.reviewReason}</p>}{t.status==="Awaiting approval"?<p className="hint">Submitted for owner review. You will see a green tick here only after approval.</p>:<div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}><button type="button" className="outline" onClick={()=>updateTask(t,"In progress")}>Save progress</button><button type="button" className="primary" onClick={()=>updateTask(t,"Awaiting approval")}><CheckCircle2 size={14}/> {t.status==="Needs correction"?"Resubmit for approval":"Submit for approval"}</button></div>}</>}</div><span className="type-pill">{t.status==="Completed"?"Approved":t.status||"Pending"}</span></div>)}
 {!busy&&!tasks.length&&<div className="empty"><ClipboardList/> No tasks assigned yet. You can still submit daily reports and role-related work below.</div>}</section>
 <section className="panel"><div className="panel-head"><div><h3>Submit work / request</h3><p className="muted">Forms are tailored to your assigned job role. Submissions go to the owner for review.</p></div><BriefcaseBusiness/></div>
 <form className="stack" onSubmit={submitWork}><label>Work type<select value={kind||types[0][0]} onChange={e=>{setKind(e.target.value);setForm(blank);}}>{types.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
 <label>Business<select required value={form.businessId} onChange={e=>setForm(p=>({...p,businessId:e.target.value}))}><option value="">Choose business</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 {fields.map(([key,label])=><label key={key}>{label}<input required={key==="summary"} type={key==="amount"?"number":"text"} min={key==="amount"?"0":undefined} step={key==="amount"?"0.01":undefined} value={form[key]} onChange={e=>setForm(p=>({...p,[key]:e.target.value}))}/></label>)}
 <button className="primary" disabled={saving||!businesses.length}><Send size={15}/>{saving?"Submitting…":"Submit to manager"}</button></form>
 {!businesses.length&&<p className="hint">Your account has no assigned business. Ask the owner to update your business access.</p>}</section>
 <section className="panel"><div className="panel-head"><div><h3>My submissions</h3><p className="muted">Reports, requests and updates you have sent.</p></div><FileText/></div>
 {work.length?work.map(w=><div className="signal" key={w.id}><div style={{flex:1}}><b>{w.typeLabel||w.type}</b><p>{w.businessName} · {w.period||"No period"} · {w.createdAt?.toDate?w.createdAt.toDate().toLocaleString():"Just submitted"}</p><p>{w.summary}</p>{w.reference&&<small>Reference: {w.reference}</small>}{w.amount>0&&<p>Amount / quantity: {w.amount}</p>}</div><span className="type-pill">{w.status||"Submitted"}</span></div>):<div className="empty">No submissions yet. Use the form above to send your first report or request.</div>}</section>
 <section className="panel"><div className="panel-head"><h3>My employment profile</h3><Users/></div>{employeeProfile?<div className="stats-grid"><div className="stat-card"><small>Employee number</small><strong>{employeeProfile.employeeNumber||"—"}</strong></div><div className="stat-card"><small>Job title</small><strong>{employeeProfile.role||role}</strong></div><div className="stat-card"><small>Department</small><strong>{employeeProfile.department||"—"}</strong></div><div className="stat-card"><small>Start date</small><strong>{employeeProfile.startDate||"—"}</strong></div><div className="stat-card"><small>Employment status</small><strong>{employeeProfile.status||"—"}</strong></div><div className="stat-card"><small>Expected payday</small><strong>{employeeProfile.payday||"—"}</strong></div><div className="stat-card"><small>Basic salary</small><strong>${Number(employeeProfile.basicSalary||0).toFixed(2)}</strong></div><div className="stat-card"><small>Allowances</small><strong>${Number(employeeProfile.allowances||0).toFixed(2)}</strong></div></div>:<div className="empty">HR has not linked an employment profile yet. You can still use your work dashboard.</div>}</section>
 <section className="panel"><div className="panel-head"><h3>My payslips</h3><Wallet/></div>{payslips.length?payslips.map(p=><div className="signal" key={p.id}><div style={{flex:1}}><b>{p.period||"Pay period"}</b><p>{p.jobTitle||role} · Payday: {p.payDate||"Not set"} · Status: {p.status||"Pending"}</p><p>Gross: ${Number(p.gross||0).toFixed(2)} · Deductions: ${Number(p.deductions||0).toFixed(2)} · Net pay: <b>${Number(p.net||0).toFixed(2)}</b></p>{p.paymentReference&&<small>Reference: {p.paymentReference}</small>}</div><button type="button" className="outline" onClick={()=>window.print()}>Print / save</button></div>):<div className="empty">No payslips linked to your account yet.</div>}</section>
 <section className="panel"><h3>Your access</h3><p>{role} · {businesses.map(b=>b.name).join(", ")}</p><p className="hint">Your account is restricted to your assigned tasks, your own HR/payroll details and your own work submissions. It cannot access the owner's private financial records or other employees' information.</p></section>
 </div></main></div>;
}