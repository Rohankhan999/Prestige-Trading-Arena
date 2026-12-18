"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import DrawdownChart from "@/components/drawdown-chart";
import {
  Alert, Avatar, Button, Card, Col, ConfigProvider, Divider, Form, Input, InputNumber,
  Drawer, Layout, Menu, Modal, Progress, Row, Select, Space, Statistic, Table, Tag, Tooltip, Typography, message,
} from "antd";
import type { MenuProps, TableColumnsType } from "antd";
import {
  AppstoreOutlined, CalendarOutlined, CheckCircleOutlined, DeleteOutlined, DollarOutlined, EditOutlined, GiftOutlined, KeyOutlined, LineChartOutlined,
  LogoutOutlined, MenuOutlined, PlusOutlined, SafetyOutlined, SettingOutlined, StopOutlined, TeamOutlined, TrophyOutlined, UserOutlined,
  WalletOutlined, WifiOutlined,
} from "@ant-design/icons";

const { Sider, Header, Content } = Layout;
const { Title, Text, Paragraph } = Typography;
const money = (n:number) => new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(n||0));
const riskColor = (pct:number, limit:number) => pct >= limit ? "#ff7875" : pct >= limit * 0.7 ? "#e3c274" : "#27c6b7";
const agoText = (v?:string|Date|null) => { if(!v) return "Never"; const m = Math.max(0, Math.round((Date.now()-new Date(v).getTime())/60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m/60)} h ${m%60} min ago`; };
const reasonText = (r?:string|null) => (r||"").split(",").filter(Boolean).map(x => x === "DAILY_DRAWDOWN" ? "daily drawdown limit" : x === "TRAILING_MAX_DRAWDOWN" ? "maximum drawdown limit" : x.toLowerCase()).join(" and ");
type Role = "ADMIN" | "MANAGER" | "PARTICIPANT";
type Props = { role:Role; userName:string; username:string; data?:any; participantData?:any; staleMs?:number };

function Brand(){return <div className="pta-brand"><div className="pta-mark">P</div><div><b>PRESTIGE</b><span>TRADING ARENA</span></div></div>}
const POS_COLOR="#27c6b7"; const NEG_COLOR="#ff6b6b";
const pnlColor=(v:any)=>{const n=Number(v||0);return n>0?POS_COLOR:n<0?NEG_COLOR:"#91a6a4";};
const signedMoney=(v:any)=>{const n=Number(v||0);return `${n>0?"+":n<0?"-":""}${money(Math.abs(n))}`;};
function Pnl({value,strong=true}:{value:any;strong?:boolean}){return <Text strong={strong} style={{color:pnlColor(value)}}>{signedMoney(value)}</Text>}
function SideTag({side}:{side:string}){return <Tag className={side==="BUY"?"pta-side pta-side-buy":"pta-side pta-side-sell"}>{side}</Tag>}
const STATUS_TONE:Record<string,string>={CONNECTED:"ok",ACTIVE:"ok",QUALIFIED:"ok",PAID:"ok",COMPLETED:"info",DRAFT:"warn",UNPAID:"warn",PENDING:"warn",STALE:"warn","AWAITING DATA":"warn",DATA_UNAVAILABLE:"bad",DISQUALIFIED:"bad",CANCELLED:"bad",INACTIVE:"muted","NOT LINKED":"muted"};
function StatusTag({status,label,style}:{status:string;label?:string;style?:React.CSSProperties}){const tone=STATUS_TONE[status]||"muted";return <Tag className={`pta-tag pta-tag-${tone}`} style={style}>{label||String(status).replace(/_/g," ")}</Tag>}
function Metric({label,value,icon,sub,color}:{label:string;value:string|number;icon:React.ReactNode;sub?:string;color?:string}){return <Card className="pta-metric" variant="borderless"><div className="pta-metric-top"><span>{label}</span><span className="pta-metric-icon">{icon}</span></div><div className="pta-metric-value" style={color?{color}:undefined}>{value}</div>{sub&&<Text className="pta-muted">{sub}</Text>}</Card>}
function Empty({title,detail}:{title:string;detail:string}){return <div style={{padding:"36px 18px",textAlign:"center"}}><Title level={5}>{title}</Title><Text className="pta-muted">{detail}</Text></div>}

export default function ArenaWorkspace({role,userName,username,data,participantData,staleMs=300_000}:Props){
 const isStaleSync = (v?:string|Date|null) => !v || Date.now()-new Date(v).getTime() > staleMs;
 const router=useRouter(); const [msg,contextHolder]=message.useMessage(); const [modal,modalHolder]=Modal.useModal();
 const [active,setActive]=useState("overview"); const [collapsed,setCollapsed]=useState(false); const [mobileNavOpen,setMobileNavOpen]=useState(false);
 const [userOpen,setUserOpen]=useState(false); const [competitionOpen,setCompetitionOpen]=useState(false); const [managerOpen,setManagerOpen]=useState(false); const [managerTarget,setManagerTarget]=useState<any>(null); const [managerUsers,setManagerUsers]=useState<string[]>([]); const [newManager,setNewManager]=useState({name:"",username:"",password:""});
 const [saving,setSaving]=useState(false); const [syncing,setSyncing]=useState(false); const [search,setSearch]=useState("");
 const [manageCompetition,setManageCompetition]=useState<any>(null); const [selectedParticipants,setSelectedParticipants]=useState<string[]>([]); const [payOverride,setPayOverride]=useState<Record<string,string>>({}); const [payBusy,setPayBusy]=useState<string|null>(null);
 const [newUser,setNewUser]=useState({name:"",username:"",password:"",role:"PARTICIPANT",mt5Login:"",mt5Server:"",mt5InvestorPassword:"",accountType:"DEMO"});
 const [newComp,setNewComp]=useState({name:"",startAt:"",endAt:"",startingBalance:1000,entryFee:30,dailyDdPct:15,maxDdPct:30,leverage:1000});
 const isParticipant=role==="PARTICIPANT";
 const users=data?.users||[]; const competitions=data?.competitions||[]; const payments=data?.payments||[]; const accounts=data?.accounts||[]; const managers=data?.managers||[]; const counts=data?.counts||{}; const liveManage=manageCompetition?(competitions.find((c:any)=>c.id===manageCompetition.id)||manageCompetition):null;;
 const filteredUsers=useMemo(()=>users.filter((u:any)=>(u.name+" "+u.username+" "+(u.account?.accountLogin||"")).toLowerCase().includes(search.toLowerCase())),[users,search]);
 const navItems:MenuProps["items"]=isParticipant?[
  {key:"overview",icon:<AppstoreOutlined/>,label:"My Dashboard"},
  {key:"history",icon:<LineChartOutlined/>,label:"My Performance"},
  {key:"leaderboard",icon:<TrophyOutlined/>,label:"Leaderboard"},
  {key:"drawdown",icon:<SafetyOutlined/>,label:"Drawdown (DD / Max DD)"},
 ]:[
  {key:"overview",icon:<AppstoreOutlined/>,label:"Overview"},
  {key:"competitions",icon:<TrophyOutlined/>,label:"Competitions"},
  {key:"participants",icon:<TeamOutlined/>,label:"Participants"},
  {key:"managers",icon:<UserOutlined/>,label:"Managers"},
  {key:"payments",icon:<WalletOutlined/>,label:"Payments"},
  {key:"mt5",icon:<WifiOutlined/>,label:"XM MT5 Monitor"},
  {key:"alerts",icon:<SettingOutlined/>,label:"Alerts"},
 ];
 const titleMap:Record<string,string>={overview:isParticipant?"My Dashboard":"Admin Control Center",competitions:"Competition Management",participants:"Participant Management",managers:"Manager Accounts",payments:"Payment Management",mt5:"XM MT5 Monitoring",alerts:"Admin Alerts",history:"My Performance",leaderboard:"Leaderboard",drawdown:"Drawdown Monitor"};
 async function refresh(){router.refresh();}
 useEffect(()=>{setPayOverride({});},[data?.competitions]);
 useEffect(()=>{if((role==="ADMIN"&&active==="mt5")||role==="PARTICIPANT"||role==="MANAGER"){const timer=setInterval(()=>router.refresh(),15000);return()=>clearInterval(timer);}},[active,role,router]);
 async function logout(){await fetch("/api/auth/logout",{method:"POST"});window.location.href="/login";}
 async function addUser(){
  setSaving(true);try{const r=await fetch("/api/admin/users",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(newUser)});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not create user");msg.success("User created successfully.");setUserOpen(false);setNewUser({name:"",username:"",password:"",role:"PARTICIPANT",mt5Login:"",mt5Server:"",mt5InvestorPassword:"",accountType:"DEMO"});await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}
 }
 async function addCompetition(){
  setSaving(true);try{const r=await fetch("/api/admin/competitions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(newComp)});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not create competition");msg.success("Competition draft saved to database.");setCompetitionOpen(false);setNewComp({name:"",startAt:"",endAt:"",startingBalance:1000,entryFee:30,dailyDdPct:15,maxDdPct:30,leverage:1000});await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}
 }
 async function changeCompetitionStatus(id:string,status:string){
  setSaving(true);try{const r=await fetch(`/api/admin/competitions/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Competition status update failed");msg.success(`Competition status changed to ${status}.`);await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}
 }
 async function assignParticipants(){
  if(!manageCompetition||!selectedParticipants.length)return;
  setSaving(true);try{const r=await fetch(`/api/admin/competitions/${manageCompetition.id}/participants`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userIds:selectedParticipants})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not add participants");msg.success(`${d.added} participant(s) registered.`);setManageCompetition(null);setSelectedParticipants([]);await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}
 }
 async function changeRegistrationPayment(competitionId:string,userId:string,paymentStatus:string){
  const key=`${competitionId}:${userId}`;
  setPayBusy(key);setPayOverride(o=>({...o,[key]:paymentStatus}));
  try{
   const r=await fetch(`/api/admin/competitions/${competitionId}/participants`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId,paymentStatus})});
   const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not update registration payment");
   msg.success("Payment status updated.");router.refresh();
  }catch(e:any){
   setPayOverride(o=>{const n={...o};delete n[key];return n;});msg.error(e.message);
  }finally{setPayBusy(null);}
 }
 async function removeCompetitionParticipant(competitionId:string,userId:string){
  try{const r=await fetch(`/api/admin/competitions/${competitionId}/participants`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not remove participant");msg.success("Participant removed from this competition. History retained.");await refresh();}catch(e:any){msg.error(e.message);}
 }
 async function changePayment(id:string,status:string){try{const r=await fetch(`/api/admin/payments/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Payment update failed");msg.success("Payment status updated.");await refresh();}catch(e:any){msg.error(e.message);}}
 async function createManager(){setSaving(true);try{const r=await fetch("/api/admin/managers",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(newManager)});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not create manager");msg.success("Manager account created. Share the temporary password securely.");setManagerOpen(false);setNewManager({name:"",username:"",password:""});await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}}
 async function saveManagerAssignments(){if(!managerTarget)return;setSaving(true);try{const r=await fetch(`/api/admin/managers/${managerTarget.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({userIds:managerUsers})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not assign participants");msg.success(`${d.assigned} participant(s) assigned to manager.`);setManagerTarget(null);setManagerUsers([]);await refresh();}catch(e:any){msg.error(e.message);}finally{setSaving(false);}}
 async function syncMt5(){setSyncing(true);try{const r=await fetch("/api/admin/mt5/sync",{method:"POST"});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not connect to MT5 bridge");if(d.failed?.length){msg.warning({content:`${d.registered} of ${d.total} account(s) ready. Failed: ${d.failed.map((f:any)=>`${f.login} (${f.error})`).join("; ")}. The bridge retries failed accounts automatically every minute.`,duration:12});}else if(d.queued){msg.info(`${d.registered} ready, ${d.queued} queued for terminal setup. Check Last Sync and Alerts for results.`);}else{msg.success(`${d.registered} XM demo account(s) registered with bridge.`);}await refresh();}catch(e:any){msg.error(e.message);}finally{setSyncing(false);}}
 async function resolveAlert(id:string){try{const r=await fetch(`/api/admin/alerts/${id}`,{method:"PATCH"});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not resolve alert");msg.success("Alert resolved.");await refresh();}catch(e:any){msg.error(e.message);}}
 const [resetParticipant,setResetParticipant]=useState<{id:string;name:string}|null>(null);
 const [resetCode,setResetCode]=useState("");
 const [resetLoading,setResetLoading]=useState(false);
 const [editTarget,setEditTarget]=useState<any>(null);
 const [editForm,setEditForm]=useState({name:"",username:"",mt5Login:"",mt5Server:"",mt5InvestorPassword:"",password:""});
 function openEdit(u:any){setEditTarget(u);setEditForm({name:u.name||"",username:u.username||"",mt5Login:u.account?.accountLogin||"",mt5Server:u.account?.server||"",mt5InvestorPassword:"",password:""});}
 async function saveEdit(){
  if(!editTarget)return;
  const u=editTarget;const body:Record<string,string>={};
  if(editForm.name.trim()!==u.name)body.name=editForm.name.trim();
  if(editForm.username.trim()!==u.username)body.username=editForm.username.trim();
  if(editForm.mt5Login.trim()!==(u.account?.accountLogin||""))body.mt5Login=editForm.mt5Login.trim();
  if(editForm.mt5Server.trim()!==(u.account?.server||""))body.mt5Server=editForm.mt5Server.trim();
  if(editForm.mt5InvestorPassword)body.mt5InvestorPassword=editForm.mt5InvestorPassword;
  if(editForm.password)body.password=editForm.password;
  if(!Object.keys(body).length){msg.info("Nothing was changed.");return;}
  setSaving(true);
  try{
   const r=await fetch(`/api/admin/users/${u.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save changes");
   msg.success(d.needsBridgeSync?"Saved. Now open XM MT5 Monitoring and press Sync all accounts to bridge.":"Saved.");
   setEditTarget(null);await refresh();
  }catch(e:any){msg.error(e.message);}finally{setSaving(false);}
 }
 function removeParticipant(u:any,permanent:boolean){
  modal.confirm({
   centered:true,
   title:permanent?`Erase ${u.name} permanently?`:`Deactivate ${u.name}?`,
   content:permanent?"This erases the login, MT5 account and payment record. It only works if the participant has no competition or trade history.":"The participant can no longer log in and is removed from bridge sync. All history is kept. You can re-activate them later.",
   okText:permanent?"Erase":"Deactivate",okButtonProps:{danger:true},
   async onOk(){
    try{
     const r=await fetch(`/api/admin/users/${u.id}${permanent?"?permanent=1":""}`,{method:"DELETE"});
     const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not remove participant");
     msg.success(permanent?"Participant erased.":"Participant deactivated. Press Sync all accounts to bridge to stop polling their account.");
     await refresh();
    }catch(e:any){msg.error(e.message);}
   },
  });
 }
 async function reactivateParticipant(u:any){
  try{
   const r=await fetch(`/api/admin/users/${u.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({active:true})});
   const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not re-activate");
   msg.success("Participant re-activated. Press Sync all accounts to bridge.");await refresh();
  }catch(e:any){msg.error(e.message);}
 }

 async function generateResetCode(){
  if(!resetParticipant)return;
  setResetLoading(true);
  try{
   const response=await fetch("/api/admin/password-reset",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({userId:resetParticipant.id}),
   });
   const data=await response.json();
   if(!response.ok)throw new Error(data.error||"Could not generate reset code.");
   setResetCode(data.code);
  }catch(error){
   msg.error(error instanceof Error?error.message:"Could not generate reset code.");
  }finally{
   setResetLoading(false);
  }
 }

 const participantColumns:TableColumnsType<any>=[
  {title:"PARTICIPANT",dataIndex:"name",render:(_:any,u:any)=><Space><Avatar style={{background:"#173e3b",color:"#79e2d9"}}>{u.name?.slice(0,1)||"P"}</Avatar><span><b>{u.name}</b>{!u.active&&<StatusTag status="INACTIVE" style={{marginLeft:6}}/>}<br/><Text className="pta-muted">@{u.username}</Text></span></Space>},
  {title:"XM LOGIN / SERVER",render:(_:any,u:any)=><span>{u.account?.accountLogin||"—"}<br/><Text className="pta-muted">{u.account?.server||"Server not set"}</Text></span>},
  {title:"BALANCE",render:(_:any,u:any)=>money(u.account?.balance||0)},
  {title:"EQUITY",render:(_:any,u:any)=>money(u.account?.equity||0)},
  {title:"OPEN POSITIONS",render:(_:any,u:any)=>u.account?.openPositions||0},
  {title:"MT5 STATUS",render:(_:any,u:any)=><StatusTag status={u.account?.status||"NOT LINKED"}/>},
  {title:"PAYMENT",render:(_:any,u:any)=><StatusTag status={u.payment?.status||"UNPAID"}/>},
  {title:"ACTIONS",width:180,render:(_:any,u:any)=><Space size={2} style={{flexWrap:"nowrap"}}><Tooltip title="Edit details"><Button size="small" type="text" aria-label="Edit participant" icon={<EditOutlined/>} onClick={()=>openEdit(u)}/></Tooltip><Tooltip title="Reset login password"><Button size="small" type="text" aria-label="Reset password" icon={<KeyOutlined/>} disabled={!u.active} onClick={()=>{setResetCode("");setResetParticipant({id:u.id,name:u.name});}}/></Tooltip>{u.active?<Tooltip title="Deactivate"><Button size="small" type="text" danger aria-label="Deactivate participant" icon={<StopOutlined/>} onClick={()=>removeParticipant(u,false)}/></Tooltip>:<Tooltip title="Re-activate"><Button size="small" type="text" aria-label="Re-activate participant" icon={<CheckCircleOutlined/>} onClick={()=>reactivateParticipant(u)}/></Tooltip>}<Tooltip title="Erase permanently"><Button size="small" type="text" danger aria-label="Erase participant" icon={<DeleteOutlined/>} onClick={()=>removeParticipant(u,true)}/></Tooltip></Space>},
 ];
 const competitionColumns:TableColumnsType<any>=[
  {title:"COMPETITION",dataIndex:"name",render:(v:string)=><b>{v}</b>},
  {title:"STATUS",dataIndex:"status",render:(v:string)=><StatusTag status={v}/>},
  {title:"START",dataIndex:"startAt",render:(v:string|null)=>v?new Date(v).toLocaleDateString():"Not scheduled"},
  {title:"END",dataIndex:"endAt",render:(v:string|null)=>v?new Date(v).toLocaleDateString():"Not scheduled"},
  {title:"START BALANCE",dataIndex:"startingBalance",render:(v:number)=>money(v)},
  {title:"LEVERAGE",dataIndex:"leverage",render:(v:number)=>`1:${v}`},
  {title:"ENTRY FEE",dataIndex:"entryFee",render:(v:number)=>money(v)},
  {title:"PARTICIPANTS",render:(_:any,c:any)=>(c.participants||[]).length},
  {title:"ACTIONS",width:210,render:(_:any,c:any)=><Space wrap><Button size="small" onClick={()=>{setManageCompetition(c);setSelectedParticipants([]);}}>Manage members</Button>{c.status==="DRAFT"&&<Button size="small" type="primary" loading={saving} onClick={()=>changeCompetitionStatus(c.id,"ACTIVE")}>Activate</Button>}{c.status==="ACTIVE"&&<Button size="small" onClick={()=>changeCompetitionStatus(c.id,"COMPLETED")}>Complete</Button>}{(c.status==="DRAFT"||c.status==="ACTIVE")&&<Button size="small" danger onClick={()=>changeCompetitionStatus(c.id,"CANCELLED")}>Cancel</Button>}</Space>},
 ];
 const paymentColumns:TableColumnsType<any>=[
  {title:"PARTICIPANT",render:(_:any,p:any)=><span><b>{p.user?.name||"—"}</b><br/><Text className="pta-muted">@{p.user?.username||""}</Text></span>},
  {title:"AMOUNT",dataIndex:"amount",render:(v:number)=>money(v)},
  {title:"STATUS",dataIndex:"status",render:(v:string)=><StatusTag status={v}/>},
  {title:"PAID AT",dataIndex:"paidAt",render:(v:string|null)=>v?new Date(v).toLocaleString():"—"},
  {title:"ACTION",render:(_:any,p:any)=><Button size="small" disabled={!p.id} onClick={()=>changePayment(p.id,p.status==="PAID"?"UNPAID":"PAID")}>{p.status==="PAID"?"Mark unpaid":"Mark paid"}</Button>},
 ];
 function renderAdmin(){
  if(active==="overview")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">PLATFORM CONTROL</Text><Title level={2}>Arena at a glance.</Title><Paragraph className="pta-muted">Live database records only. No illustrative or sample performance is displayed.</Paragraph></div><Button type="primary" icon={<PlusOutlined/>} onClick={()=>setCompetitionOpen(true)}>Create competition</Button></div><Row gutter={[16,16]}><Col xs={12} xl={6}><Metric label="COMPETITIONS" value={counts.competitions||0} icon={<TrophyOutlined/>} sub={`${counts.activeCompetitions||0} active`}/></Col><Col xs={12} xl={6}><Metric label="PARTICIPANTS" value={counts.participants||0} icon={<TeamOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="CONNECTED MT5" value={counts.connectedAccounts||0} icon={<WifiOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="PAYMENTS PAID" value={counts.paid||0} icon={<DollarOutlined/>} sub={`${counts.unpaid||0} unpaid`}/></Col></Row><Row gutter={[16,16]} className="pta-section-row"><Col span={24}><Card className="pta-panel" title="Recent competitions" extra={<Button type="link" onClick={()=>setActive("competitions")}>View all</Button>}>{competitions.length?<Table rowKey="id" dataSource={competitions.slice(0,5)} columns={competitionColumns} pagination={false} scroll={{x:1040}}/>:<Empty title="No competitions created" detail="Create your first competition when you are ready. No demo competitions are loaded."/>}</Card></Col></Row></>;
  if(active==="competitions")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">COMPETITION CONTROL</Text><Title level={2}>Competitions.</Title><Paragraph className="pta-muted">Create and manage your real competition records.</Paragraph></div><Button type="primary" icon={<PlusOutlined/>} onClick={()=>setCompetitionOpen(true)}>Create competition</Button></div><Card className="pta-panel">{competitions.length?<Table rowKey="id" dataSource={competitions} columns={competitionColumns} pagination={{pageSize:10}} scroll={{x:1040}}/>:<Empty title="Your competition list is empty" detail="New competitions will appear here after you create them."/>}</Card></>;
  if(active==="participants")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">MEMBER MANAGEMENT</Text><Title level={2}>Participants.</Title><Paragraph className="pta-muted">Create participant logins and register XM Demo login, server and investor password. Passwords are encrypted at rest and never displayed again.</Paragraph></div><Button type="primary" icon={<PlusOutlined/>} onClick={()=>setUserOpen(true)}>Add participant</Button></div><Input.Search placeholder="Search participant, username or MT5 login" allowClear onChange={e=>setSearch(e.target.value)} className="pta-filter-row"/><Card className="pta-panel">{filteredUsers.length?<Table rowKey="id" dataSource={filteredUsers} columns={participantColumns} pagination={{pageSize:10}} scroll={{x:900}}/>:<Empty title="No participants added yet" detail="Use Add participant to create your first real participant account."/>}</Card></>;
  if(active==="managers")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">ACCESS CONTROL</Text><Title level={2}>Managers.</Title><Paragraph className="pta-muted">Create manager logins and assign specific participants. Managers can only view their assigned participants.</Paragraph></div><Button type="primary" icon={<PlusOutlined/>} onClick={()=>setManagerOpen(true)}>Create manager</Button></div><Card className="pta-panel">{managers.length?<Table rowKey="id" dataSource={managers} columns={[{title:"MANAGER",dataIndex:"name"},{title:"USERNAME",dataIndex:"username"},{title:"ASSIGNED",render:(_:any,m:any)=>(m.participants||[]).length},{title:"CREATED",dataIndex:"createdAt",render:(v:string)=>new Date(v).toLocaleDateString()},{title:"ACTIONS",render:(_:any,m:any)=><Button size="small" onClick={()=>{setManagerTarget(m);setManagerUsers((m.participants||[]).map((u:any)=>u.id));}}>Manage assignments</Button>}]} scroll={{x:650}}/>:<Empty title="No managers added" detail="Create a manager login to delegate participant monitoring."/>}</Card></>;
  if(active==="payments")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">OFFLINE COLLECTION TRACKER</Text><Title level={2}>Payments.</Title><Paragraph className="pta-muted">Record offline payment status. No online payment gateway is connected.</Paragraph></div></div><Row gutter={[16,16]}><Col xs={12} xl={6}><Metric label="PAID" value={counts.paid||0} icon={<DollarOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="UNPAID" value={counts.unpaid||0} icon={<WalletOutlined/>}/></Col></Row><Card className="pta-panel pta-section-row">{payments.length?<Table rowKey="id" dataSource={payments} columns={paymentColumns} pagination={{pageSize:10}} scroll={{x:850}}/>:<Empty title="No payment records" detail="Payment records will be created when participants are added."/>}</Card></>;
  if(active==="alerts")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">SYSTEM HEALTH</Text><Title level={2}>Admin alerts.</Title><Paragraph className="pta-muted">Drawdown breaches and bridge connection errors requiring review.</Paragraph></div></div><Card className="pta-panel">{(data?.alerts||[]).length?<Table rowKey="id" dataSource={data.alerts} columns={[{title:"TYPE",dataIndex:"type"},{title:"MESSAGE",dataIndex:"message"},{title:"TIME",dataIndex:"createdAt",render:(v:string)=>new Date(v).toLocaleString()},{title:"ACTION",render:(_:any,a:any)=><Button size="small" onClick={()=>resolveAlert(a.id)}>Resolve</Button>}]} pagination={{pageSize:10}} scroll={{x:700}}/>:<Empty title="No unresolved alerts" detail="System alerts will appear here if a risk limit is breached or MT5 polling fails."/>}</Card></>;
  if(active==="mt5")return <><div className="pta-section-title"><div><Text className="pta-eyebrow">BROKER CONNECTIVITY</Text><Title level={2}>XM MT5 monitoring.</Title><Paragraph className="pta-muted">Read-only polling of registered XM Demo accounts, each in its own isolated terminal. Data refreshes every 15 seconds while this screen is open.</Paragraph></div><Button type="primary" icon={<WifiOutlined/>} loading={syncing} onClick={syncMt5}>Sync all accounts to bridge</Button></div><Alert type="info" showIcon message="Bridge requirement" description="Keep the Windows Uvicorn bridge running on a Windows PC/VPS with XM MT5 installed. After adding accounts or restarting the bridge, use Sync all accounts. Each account runs in its own isolated terminal, so one failing account does not affect the others. Failed accounts are retried automatically and reported in Alerts."/><Row gutter={[16,16]} className="pta-section-row"><Col xs={12} xl={6}><Metric label="CONNECTED" value={counts.connectedAccounts||0} icon={<WifiOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="DATA UNAVAILABLE" value={counts.unavailableAccounts||0} icon={<SettingOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="TOTAL EQUITY" value={money(accounts.reduce((n:number,a:any)=>n+Number(a.equity||0),0))} icon={<LineChartOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="OPEN POSITIONS" value={accounts.reduce((n:number,a:any)=>n+Number(a.openPositions||0),0)} icon={<WalletOutlined/>}/></Col></Row><Card className="pta-panel pta-section-row">{accounts.length?<Table rowKey="id" dataSource={accounts} columns={[{title:"PARTICIPANT",render:(_:any,a:any)=><b>{a.user?.name||"—"}</b>},{title:"MT5 LOGIN / SERVER",render:(_:any,a:any)=><span>{a.accountLogin}<br/><Text className="pta-muted">{a.server||"—"}</Text></span>},{title:"BALANCE",dataIndex:"balance",render:(v:number)=>money(v)},{title:"EQUITY",dataIndex:"equity",render:(v:number)=>money(v)},{title:"FLOATING P/L",dataIndex:"floatingPnl",render:(v:number)=><Pnl value={v}/>},{title:"MARGIN / FREE",render:(_:any,a:any)=><span>{money(a.margin)} / {money(a.freeMargin)}</span>},{title:"OPEN POSITIONS",dataIndex:"openPositions"},{title:"LEVERAGE",render:(_:any,a:any)=>a.leverage?`1:${a.leverage}`:"—"},{title:"DRAWDOWN",render:(_:any,a:any)=>{const dl=Number(a.limits?.dailyDdPct||15),ml=Number(a.limits?.maxDdPct||30),d=Number(a.dailyDdPct||0),m=Number(a.maxDdPct||0);return <span><span style={{color:riskColor(d,dl)}}>{d.toFixed(2)}% / {dl}% daily</span><br/><span style={{color:riskColor(m,ml)}}>{m.toFixed(2)}% / {ml}% max</span></span>;}},{title:"LAST SYNC",dataIndex:"lastSyncAt",render:(v:string|null)=><span suppressHydrationWarning>{agoText(v)}<br/><Text className="pta-muted">{v?new Date(v).toLocaleString():"—"}</Text></span>},{title:"STATUS",dataIndex:"status",render:(v:string,a:any)=>{const stale=v==="CONNECTED"&&isStaleSync(a.lastSyncAt);return <span><StatusTag status={stale?"STALE":v}/>{a.limits&&a.qualification&&a.qualification!=="DATA_UNAVAILABLE"?<StatusTag status={a.qualification}/>:null}</span>;}}]} expandable={{expandedRowRender:(a:any)=><Table size="small" rowKey="ticket" pagination={false} dataSource={a.positions||[]} columns={[{title:"TICKET",dataIndex:"ticket"},{title:"SYMBOL",dataIndex:"symbol"},{title:"SIDE",dataIndex:"side"},{title:"VOLUME",dataIndex:"volume"},{title:"OPEN PRICE",dataIndex:"openPrice"},{title:"CURRENT PRICE",dataIndex:"currentPrice"},{title:"FLOATING P/L",dataIndex:"profit",render:(v:number)=><Pnl value={v}/>},{title:"OPENED",dataIndex:"openedAt",render:(v:string)=>new Date(v).toLocaleString()}]}/>}} pagination={{pageSize:10}} scroll={{x:1200}}/>:<Empty title="No MT5 accounts registered" detail="Add participants with XM Demo login, exact server and investor password."/>}</Card></>;
  return null;
 }
 function renderParticipant(){
  const a=participantData?.account;
  const entry=participantData?.entry;
  const p=participantData?.payment;
  const trades=participantData?.trades||[];
  const closedTrades=trades.filter((t:any)=>t.closedAt);
  const wins=closedTrades.filter((t:any)=>Number(t.profit)>0);
  const losses=closedTrades.filter((t:any)=>Number(t.profit)<0);
  const breakeven=closedTrades.filter((t:any)=>Number(t.profit)===0);
  const netProfit=closedTrades.reduce((sum:number,t:any)=>sum+Number(t.profit||0),0);
  const averageWin=wins.length?wins.reduce((sum:number,t:any)=>sum+Number(t.profit),0)/wins.length:0;
  const averageLoss=losses.length?losses.reduce((sum:number,t:any)=>sum+Number(t.profit),0)/losses.length:0;
  const bestTrade=closedTrades.length?Math.max(...closedTrades.map((t:any)=>Number(t.profit||0))):0;
  const worstTrade=closedTrades.length?Math.min(...closedTrades.map((t:any)=>Number(t.profit||0))):0;
  const winRate=closedTrades.length?(wins.length/closedTrades.length)*100:0;
  const symbolStats=Object.values(closedTrades.reduce((acc:any,t:any)=>{
    const symbol=t.symbol||"Unknown";
    if(!acc[symbol])acc[symbol]={symbol,trades:0,wins:0,net:0};
    acc[symbol].trades++;
    if(Number(t.profit)>0)acc[symbol].wins++;
    acc[symbol].net+=Number(t.profit||0);
    return acc;
  },{})).sort((a:any,b:any)=>b.net-a.net);

  if(active==="history")return <>
   <div className="pta-section-title">
    <div>
     <Text className="pta-eyebrow">TRADING RECORD</Text>
     <Title level={2}>My Performance.</Title>
     <Paragraph className="pta-muted">Your verified MT5 closed trade history.</Paragraph>
    </div>
   </div>
   <Row gutter={[16,16]} className="pta-section-row">
    <Col xs={12} xl={6}><Metric label="TOTAL TRADES" value={closedTrades.length} icon={<LineChartOutlined/>} sub={`${breakeven.length} breakeven`}/></Col>
    <Col xs={12} xl={6}><Metric label="WIN RATE" value={`${winRate.toFixed(1)}%`} icon={<TrophyOutlined/>} sub={`${wins.length} wins / ${losses.length} losses`}/></Col>
    <Col xs={12} xl={6}><Metric label="NET PROFIT / LOSS" color={pnlColor(netProfit)} value={signedMoney(netProfit)} icon={<DollarOutlined/>} sub="All received closed trades"/></Col>
    <Col xs={12} xl={6}><Metric label="AVERAGE WIN" color={Number(averageWin)?POS_COLOR:undefined} value={money(averageWin)} icon={<GiftOutlined/>}/></Col>
    <Col xs={12} xl={6}><Metric label="AVERAGE LOSS" color={Number(averageLoss)?NEG_COLOR:undefined} value={money(averageLoss)} icon={<WalletOutlined/>}/></Col>
    <Col xs={12} xl={6}><Metric label="BEST TRADE" color={pnlColor(bestTrade)} value={money(bestTrade)} icon={<TrophyOutlined/>}/></Col>
    <Col xs={12} xl={6}><Metric label="WORST TRADE" color={pnlColor(worstTrade)} value={money(worstTrade)} icon={<LineChartOutlined/>}/></Col>
    <Col xs={12} xl={6}><Metric label="WIN / LOSS" value={`${wins.length} / ${losses.length}`} icon={<AppstoreOutlined/>}/></Col>
   </Row>
   <Card className="pta-panel pta-section-row" title="Symbol-wise Performance">
    {symbolStats.length?<Table
     rowKey="symbol"
     dataSource={symbolStats}
     scroll={{x:620}}
     pagination={false}
     columns={[
      {title:"SYMBOL",dataIndex:"symbol"},
      {title:"TRADES",dataIndex:"trades"},
      {title:"WINS",dataIndex:"wins"},
      {title:"WIN RATE",render:(_:any,s:any)=>`${s.trades?(s.wins/s.trades*100).toFixed(1):"0.0"}%`},
      {title:"NET P/L",dataIndex:"net",render:(v:number)=><Text strong style={{color:Number(v)>=0?"#27c6b7":"#ff7875"}}>{money(v)}</Text>}
     ]}
    />:<Empty title="No symbol data" detail="Symbol performance will appear after closed trades are received."/>}
   </Card>
   <Alert type="info" showIcon message="Closed trade history" description="Showing all available closed trades received from your connected XM MT5 demo account."/>
   <Card className="pta-panel pta-section-row" title="Closed Trades">
    {trades.length?<Table
     rowKey="id"
     dataSource={trades}
     columns={[
      {title:"TICKET",dataIndex:"ticket"},
      {title:"SYMBOL",dataIndex:"symbol"},
      {title:"SIDE",dataIndex:"side",render:(v:string)=><SideTag side={v}/>},
      {title:"VOLUME",dataIndex:"volume",render:(v:number)=>Number(v).toFixed(2)},
      {title:"ENTRY",dataIndex:"openPrice",render:(v:number)=>Number(v).toFixed(5)},
      {title:"EXIT",dataIndex:"closePrice",render:(v:number)=>Number(v).toFixed(5)},
      {title:"NET P/L",dataIndex:"profit",render:(v:number)=><Text strong style={{color:Number(v)>=0?"#27c6b7":"#ff7875"}}>{money(v)}</Text>},
      {title:"OPENED",dataIndex:"openedAt",render:(v:string)=>new Date(v).toLocaleString()},
      {title:"CLOSED",dataIndex:"closedAt",render:(v:string)=>new Date(v).toLocaleString()}
     ]}
     pagination={{pageSize:10,showSizeChanger:true}}
     scroll={{x:1100}}
    />:<Empty title="No closed trades received" detail="Your matched closed MT5 trades will appear here after synchronization."/>}
   </Card>
  </>;

  if(active==="leaderboard"){
   const lb=participantData?.leaderboard;
   const rows=lb?.rows||[];
   const me=rows.find((r:any)=>r.isMe);
   return <>
    <div className="pta-section-title">
     <div>
      <Text className="pta-eyebrow">LIVE STANDINGS</Text>
      <Title level={2}>Leaderboard.</Title>
      <Paragraph className="pta-muted">{lb?.competition?`${lb.competition.name} · ranked by return from your verified starting equity. Disqualified accounts and accounts with delayed MT5 data are not ranked. Updates every 15 seconds.`:"There is no active competition at the moment."}</Paragraph>
     </div>
    </div>
    <Row gutter={[16,16]} className="pta-section-row">
     <Col xs={12} xl={6}><Metric label="YOUR RANK" value={me?`#${me.rank}`:"—"} icon={<TrophyOutlined/>} sub={rows.length?`of ${rows.length} ranked`:undefined}/></Col>
     <Col xs={12} xl={6}><Metric label="YOUR RETURN" color={me?pnlColor(me.returnPct):undefined} value={me?`${Number(me.returnPct).toFixed(2)}%`:"—"} icon={<LineChartOutlined/>}/></Col>
     <Col xs={12} xl={6}><Metric label="PRIZE POSITION" value={me&&me.prize?money(me.prize):"—"} icon={<GiftOutlined/>} sub="Top 3 receive prizes"/></Col>
    </Row>
    {lb?.competition&&entry&&!me?<Alert type="info" showIcon className="pta-alert" message="You are not ranked right now" description="You appear on the leaderboard once your MT5 data is up to date and your account is still qualified."/>:null}
    <Card className="pta-panel pta-section-row" title="Standings">
     {rows.length?<Table
      rowKey="rank"
      dataSource={rows}
      pagination={false}
      scroll={{x:520}}
      rowClassName={(r:any)=>r.isMe?"pta-me-row":""}
      columns={[
       {title:"RANK",dataIndex:"rank",width:90,render:(v:number)=><Text strong>#{v}</Text>},
       {title:"TRADER",dataIndex:"name",render:(v:string,r:any)=><span><b>{v}</b>{r.isMe?<Tag color="cyan" style={{marginLeft:8}}>YOU</Tag>:null}</span>},
       {title:"RETURN",dataIndex:"returnPct",render:(v:number)=><Text strong style={{color:Number(v)>=0?"#27c6b7":"#ff7875"}}>{Number(v)>=0?"+":""}{Number(v).toFixed(2)}%</Text>},
       {title:"PRIZE",dataIndex:"prize",render:(v:number|null)=>v?money(v):"—"}
      ]}
     />:<Empty title="No ranked participants yet" detail="Rankings appear once the competition is active and participants have fresh MT5 data."/>}
    </Card>
   </>;
  }

  if(active==="drawdown"){
   const dailyLimit=Number(entry?.dailyDdPct||0);
   const maxLimit=Number(entry?.maxDdPct||0);
   const daily=Number(a?.dailyDdPct||0);
   const maxDd=Number(a?.maxDdPct||0);
   const equity=Number(a?.equity||0);
   const dayStart=Number(a?.dayStartEquity||0);
   const peak=Number(a?.peakEquity||0);
   const dailyFloor=dayStart*(1-dailyLimit/100);
   const maxFloor=peak*(1-maxLimit/100);
   const dailyRoom=Math.max(0,equity-dailyFloor);
   const maxRoom=Math.max(0,equity-maxFloor);
   const closer=dailyRoom<=maxRoom?"daily":"maximum";
   return <>
    <div className="pta-section-title">
     <div>
      <Text className="pta-eyebrow">RISK CONTROL</Text>
      <Title level={2}>Drawdown monitor.</Title>
      <Paragraph className="pta-muted">Daily and maximum drawdown are measured on equity (balance plus floating profit/loss) and checked every time your MT5 data updates. Reaching a limit means disqualification.</Paragraph>
     </div>
    </div>
    {!entry?<Card className="pta-panel"><Empty title="Drawdown monitoring is not active" detail="It starts once you are registered in an active competition."/></Card>:<>
     {entry.qualification==="DISQUALIFIED"?<Alert type="error" showIcon className="pta-alert" message="You have been disqualified" description={`Your equity reached the ${reasonText(entry.disqualificationReason)||"drawdown limit"}.`}/>:null}
     {entry.status==="ACTIVE"&&a?.lastSyncAt&&isStaleSync(a.lastSyncAt)?<Alert type="warning" showIcon className="pta-alert" message="Your MT5 data is delayed" description={`Last update ${agoText(a.lastSyncAt)}. This is a connection issue on our side, not a penalty. Your drawdown is checked as soon as data resumes.`}/>:null}
     <Card className="pta-panel pta-section-row" title="Equity vs drawdown floors">
      {(participantData?.snapshots||[]).length>=2?<DrawdownChart points={participantData.snapshots} peak={peak} dayStart={dayStart} dailyLimit={dailyLimit} maxLimit={maxLimit}/>:<Empty title="Chart is warming up" detail="The equity line appears after a few minutes of live MT5 data."/>}
     </Card>
     <Row gutter={[16,16]} className="pta-section-row">
      <Col xs={12} xl={6}><Metric label="DAILY DRAWDOWN" color={riskColor(daily,dailyLimit)} value={`${daily.toFixed(2)}%`} icon={<SafetyOutlined/>} sub={`limit ${dailyLimit}%`}/></Col>
      <Col xs={12} xl={6}><Metric label="MAX DRAWDOWN" color={riskColor(maxDd,maxLimit)} value={`${maxDd.toFixed(2)}%`} icon={<SafetyOutlined/>} sub={`limit ${maxLimit}%`}/></Col>
      <Col xs={12} xl={6}><Metric label="EQUITY" value={money(equity)} icon={<LineChartOutlined/>}/></Col>
      <Col xs={12} xl={6}><Metric label="ROOM BEFORE BREACH" value={money(Math.min(dailyRoom,maxRoom))} icon={<WalletOutlined/>} sub={`${closer} drawdown is closer`}/></Col>
     </Row>
     <Row gutter={[16,16]} className="pta-section-row">
      <Col xs={24} lg={12}>
       <Card className="pta-panel" title="Daily drawdown">
        <div className="pta-rule"><span>Used today (PKT day)</span><b style={{color:riskColor(daily,dailyLimit)}}>{daily.toFixed(2)}% / {dailyLimit}%</b></div>
        <Progress percent={dailyLimit?Math.min(100,daily/dailyLimit*100):0} showInfo={false} strokeColor={riskColor(daily,dailyLimit)} trailColor="#1c2a2c"/>
        <Divider/>
        <div className="pta-health-row"><span>Day-start equity (00:00 PKT)</span><b>{money(dayStart)}</b></div>
        <div className="pta-health-row"><span>Equity floor today</span><b>{money(dailyFloor)}</b></div>
        <div className="pta-health-row"><span>Room before breach</span><b style={{color:riskColor(daily,dailyLimit)}}>{money(dailyRoom)}</b></div>
       </Card>
      </Col>
      <Col xs={24} lg={12}>
       <Card className="pta-panel" title="Maximum drawdown (trailing)">
        <div className="pta-rule"><span>Down from peak equity</span><b style={{color:riskColor(maxDd,maxLimit)}}>{maxDd.toFixed(2)}% / {maxLimit}%</b></div>
        <Progress percent={maxLimit?Math.min(100,maxDd/maxLimit*100):0} showInfo={false} strokeColor={riskColor(maxDd,maxLimit)} trailColor="#1c2a2c"/>
        <Divider/>
        <div className="pta-health-row"><span>Peak equity</span><b>{money(peak)}</b></div>
        <div className="pta-health-row"><span>Equity floor (follows your peak up)</span><b>{money(maxFloor)}</b></div>
        <div className="pta-health-row"><span>Room before breach</span><b style={{color:riskColor(maxDd,maxLimit)}}>{money(maxRoom)}</b></div>
       </Card>
      </Col>
     </Row>
     <Alert type="info" showIcon message="How it works" description={`Daily drawdown restarts at 00:00 Pakistan time from that moment's equity. Maximum drawdown trails your highest equity, so every new peak raises the floor. Your competition started from ${money(Number(entry.startingEquity||0))}. Limits: daily ${dailyLimit}%, maximum ${maxLimit}%.`}/>
    </>}
   </>;
  }

  return <><div className="pta-section-title"><div><Text className="pta-eyebrow">PARTICIPANT TERMINAL</Text><Title level={2}>Welcome, {userName}.</Title><Paragraph className="pta-muted">Your private trading performance and account synchronization status.</Paragraph></div></div>{!a||a.status!=="CONNECTED"?<Alert type="info" showIcon message="MT5 data is not available yet" description="Your account will show verified performance after the administrator registers your MT5 login and the monitoring bridge sends its first snapshot."/>:null}<Row gutter={[16,16]} className="pta-section-row"><Col xs={12} xl={6}><Metric label="BALANCE" value={money(a?.balance||0)} icon={<WalletOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="EQUITY" value={money(a?.equity||0)} icon={<LineChartOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="FLOATING P/L" color={pnlColor(a?.floatingPnl)} value={signedMoney(a?.floatingPnl||0)} icon={<DollarOutlined/>}/></Col><Col xs={12} xl={6}><Metric label="PAYMENT" value={p?.status||"PENDING"} icon={<GiftOutlined/>}/></Col></Row>{entry?<Card className="pta-panel pta-section-row" title="Risk monitor" extra={<StatusTag status={entry.qualification==="DATA_UNAVAILABLE"?"AWAITING DATA":entry.qualification}/>}>
  {entry.qualification==="DISQUALIFIED"?<Alert type="error" showIcon className="pta-alert" message="You have been disqualified" description={`Your equity reached the ${reasonText(entry.disqualificationReason)||"drawdown limit"}.`}/>:null}
  {entry.status==="ACTIVE"&&a?.lastSyncAt&&isStaleSync(a.lastSyncAt)?<Alert type="warning" showIcon className="pta-alert" message="Your MT5 data is delayed" description={`Last update ${agoText(a.lastSyncAt)}. This is a connection issue on our side, not a penalty. Your drawdown continues to be checked as soon as data resumes.`}/>:null}
  <Row gutter={[24,12]}>
   <Col xs={24} md={12}><div className="pta-rule"><span>Daily drawdown (equity)</span><b style={{color:riskColor(Number(a?.dailyDdPct||0),Number(entry.dailyDdPct))}}>{Number(a?.dailyDdPct||0).toFixed(2)}% / {Number(entry.dailyDdPct)}%</b></div><Progress percent={Math.min(100,Number(a?.dailyDdPct||0)/Number(entry.dailyDdPct)*100)} showInfo={false} strokeColor={riskColor(Number(a?.dailyDdPct||0),Number(entry.dailyDdPct))} trailColor="#1c2a2c"/></Col>
   <Col xs={24} md={12}><div className="pta-rule"><span>Maximum drawdown from peak equity</span><b style={{color:riskColor(Number(a?.maxDdPct||0),Number(entry.maxDdPct))}}>{Number(a?.maxDdPct||0).toFixed(2)}% / {Number(entry.maxDdPct)}%</b></div><Progress percent={Math.min(100,Number(a?.maxDdPct||0)/Number(entry.maxDdPct)*100)} showInfo={false} strokeColor={riskColor(Number(a?.maxDdPct||0),Number(entry.maxDdPct))} trailColor="#1c2a2c"/></Col>
  </Row>
  <Divider/>
  <div className="pta-health-row"><span>Competition</span><b>{entry.name} · {entry.status}</b></div>
  {entry.endAt?<div className="pta-health-row"><span>{entry.status==="ACTIVE"?"Ends":"Ended"}</span><b suppressHydrationWarning>{new Date(entry.endAt).toLocaleString()}</b></div>:null}
  <div className="pta-health-row"><span>Last MT5 update</span><b suppressHydrationWarning>{agoText(a?.lastSyncAt)}</b></div>
  {entry.status==="COMPLETED"?<div className="pta-health-row"><span>Final result</span><b>{entry.rank?`Rank #${entry.rank}`:"Not ranked"}{entry.returnPct!=null?` · ${Number(entry.returnPct).toFixed(2)}%`:""}{entry.prize?` · Prize ${money(entry.prize)}`:""}</b></div>:null}
 </Card>:null}<Card className="pta-panel pta-section-row" title="Account status"><DescriptionsCompat account={a}/></Card><Card className="pta-panel pta-section-row" title="Live open positions">{a?.positions?.length?<Table rowKey="ticket" dataSource={a.positions} columns={[{title:"SYMBOL",dataIndex:"symbol"},{title:"SIDE",dataIndex:"side"},{title:"VOLUME",dataIndex:"volume"},{title:"OPEN PRICE",dataIndex:"openPrice"},{title:"CURRENT PRICE",dataIndex:"currentPrice"},{title:"FLOATING P/L",dataIndex:"profit",render:(v:number)=><Pnl value={v}/>}]} pagination={false} scroll={{x:650}}/>:<Empty title="No open positions" detail="Open positions will appear here after the next MT5 synchronization."/>}</Card></>}
 return <ConfigProvider theme={{token:{colorLink:"#6bded3",colorPrimary:"#1bb5a8",colorBgBase:"#0b1113",colorBgContainer:"#111a1c",colorBgElevated:"#162224",colorText:"#edf6f5",colorTextSecondary:"#91a6a4",colorBorder:"#263638",colorTextPlaceholder:"#7f9697",borderRadius:12},components:{Button:{primaryColor:"#061b19"},Menu:{darkItemBg:"transparent",darkSubMenuItemBg:"transparent",darkItemSelectedBg:"#173c39",darkItemSelectedColor:"#71ded4"},Table:{headerBg:"#142022",rowHoverBg:"#172426",borderColor:"#263638"},Card:{colorBgContainer:"#111a1c"},Layout:{siderBg:"#0b1113",headerBg:"#0b1113",bodyBg:"#0b1113"}}}}>
 {contextHolder}{modalHolder}<Layout className="pta-layout"><Sider width={252} collapsedWidth={78} collapsed={collapsed} trigger={null} className="pta-sider"><div className="pta-side-brand"><Brand/><Button type="text" className="pta-collapse" onClick={()=>setCollapsed(!collapsed)}>{collapsed?"»":"«"}</Button></div><div className="pta-role-label">{isParticipant?"PARTICIPANT AREA":"ADMINISTRATION"}</div><Menu theme="dark" mode="inline" selectedKeys={[active]} items={navItems} onClick={({key})=>setActive(key)} className="pta-menu"/><div className="pta-sider-bottom"><div className="pta-side-status">● {collapsed?"":"DATABASE CONNECTED"}</div><div className="pta-user-mini"><Avatar style={{background:"#174641",color:"#8be6dc"}} icon={<UserOutlined/>}/>{!collapsed&&<div><b>{userName}</b><small>{role}</small></div>}</div></div></Sider><Layout className="pta-main-layout"><Header className="pta-header"><Button className="pta-mobile-menu" type="text" icon={<MenuOutlined/>} aria-label="Open navigation menu" onClick={()=>setMobileNavOpen(true)}/><div className="pta-breadcrumb"><Text className="pta-muted">Prestige</Text><span>/</span><b title={titleMap[active]}>{titleMap[active]}</b></div><Space><Tag color="success">{role}</Tag><Button type="text" icon={<LogoutOutlined/>} onClick={logout}>Sign out</Button></Space></Header><Drawer title={<Brand/>} placement="left" width={280} open={mobileNavOpen} onClose={()=>setMobileNavOpen(false)} className="pta-drawer" styles={{body:{padding:0,background:"#0b1113"},header:{background:"#0b1113",borderBottom:"1px solid #203033"}}}><div className="pta-role-label">{isParticipant?"PARTICIPANT AREA":"ADMINISTRATION"}</div><Menu theme="dark" mode="inline" selectedKeys={[active]} items={navItems} onClick={({key})=>{setActive(key);setMobileNavOpen(false);}} className="pta-menu"/><div className="pta-sider-bottom"><div className="pta-side-status">DATABASE CONNECTED</div><div className="pta-user-mini"><Avatar style={{background:"#174641",color:"#8be6dc"}} icon={<UserOutlined/>}/><div><b>{userName}</b><small>{role}</small></div></div></div></Drawer><Content className="pta-content"><div key={active} className="pta-view">{isParticipant?renderParticipant():renderAdmin()}</div></Content><div className="pta-footer"><span>PRESTIGE TRADING ARENA</span><span>DATABASE CONNECTED · LIVE DATA ONLY</span></div></Layout></Layout>
 <Modal title="Add participant / user" open={userOpen} onCancel={()=>setUserOpen(false)} onOk={addUser} confirmLoading={saving} okText="Create account"><Form layout="vertical"><Form.Item label="Full name" required><Input value={newUser.name} onChange={e=>setNewUser({...newUser,name:e.target.value})}/></Form.Item><Form.Item label="Username" required><Input value={newUser.username} onChange={e=>setNewUser({...newUser,username:e.target.value})}/></Form.Item><Form.Item label="Temporary password (minimum 12 characters)" required><Input.Password value={newUser.password} onChange={e=>setNewUser({...newUser,password:e.target.value})}/></Form.Item><Form.Item label="Account type"><Input value="Participant" disabled/></Form.Item>{newUser.role==="PARTICIPANT"&&<><Form.Item label="XM MT5 account type"><Select value={newUser.accountType} options={[{value:"DEMO",label:"XM Demo (required)"}]} disabled/></Form.Item><Form.Item label="XM MT5 login ID" required><Input value={newUser.mt5Login} onChange={e=>setNewUser({...newUser,mt5Login:e.target.value})} placeholder="Numeric demo account login"/></Form.Item><Form.Item label="XM MT5 server" required><Input value={newUser.mt5Server} onChange={e=>setNewUser({...newUser,mt5Server:e.target.value})} placeholder="Exact server name shown in MT5"/></Form.Item><Form.Item label="MT5 investor password" required><Input.Password autoComplete="new-password" value={newUser.mt5InvestorPassword} onChange={e=>setNewUser({...newUser,mt5InvestorPassword:e.target.value})} placeholder="Read-only investor password"/></Form.Item><Alert type="warning" showIcon message="Only XM Demo accounts are accepted. Credentials are encrypted in the database; never share them in chat."/></>}</Form></Modal>
 <Modal title="Create manager account" open={managerOpen} onCancel={()=>setManagerOpen(false)} onOk={createManager} confirmLoading={saving} okText="Create manager"><Form layout="vertical"><Form.Item label="Full name" required><Input value={newManager.name} onChange={e=>setNewManager({...newManager,name:e.target.value})}/></Form.Item><Form.Item label="Username" required><Input value={newManager.username} onChange={e=>setNewManager({...newManager,username:e.target.value})}/></Form.Item><Form.Item label="Temporary password (minimum 12 characters)" required><Input.Password value={newManager.password} onChange={e=>setNewManager({...newManager,password:e.target.value})}/></Form.Item><Alert type="info" message="Managers must change their temporary password at first login. They can only access participants assigned to them."/></Form></Modal>
 <Modal title={`Assign participants — ${managerTarget?.name||"Manager"}`} open={!!managerTarget} onCancel={()=>{setManagerTarget(null);setManagerUsers([]);}} onOk={saveManagerAssignments} confirmLoading={saving} okText="Save assignments"><Form layout="vertical"><Form.Item label="Assigned participants"><Select mode="multiple" showSearch optionFilterProp="label" value={managerUsers} onChange={setManagerUsers} options={users.map((u:any)=>({value:u.id,label:`${u.name} (@${u.username})`}))}/></Form.Item></Form><Alert type="warning" message="Saving replaces this manager's current participant assignments. Each participant can be assigned to one manager."/></Modal>
 <Modal className="pta-modal" open={!!resetParticipant} title={`Reset password for ${resetParticipant?.name??"participant"}`}
   onCancel={()=>{setResetParticipant(null);setResetCode("");}} closable={!resetLoading} maskClosable={!resetLoading}
   cancelButtonProps={{disabled:resetLoading}} keyboard={!resetLoading}
   onOk={resetCode?undefined:generateResetCode} okText="Generate code" confirmLoading={resetLoading}
   footer={resetCode?<Button onClick={()=>{setResetParticipant(null);setResetCode("");}}>Done</Button>:undefined}>
   {resetCode ? <><Paragraph>Share this code privately with the verified participant. It expires in 30 minutes and works once.</Paragraph>
     <Paragraph copyable={{text:resetCode}} code>{resetCode}</Paragraph></> :
     <Paragraph>Verify the participant’s identity before sharing a reset code. Generating a code invalidates any previous code for this participant.</Paragraph>}
 </Modal>
 <Modal title={`Edit participant — ${editTarget?.name||""}`} open={!!editTarget} onCancel={()=>setEditTarget(null)} onOk={saveEdit} confirmLoading={saving} okText="Save changes"><Form layout="vertical"><Form.Item label="Full name"><Input value={editForm.name} onChange={e=>setEditForm({...editForm,name:e.target.value})}/></Form.Item><Form.Item label="Username"><Input value={editForm.username} onChange={e=>setEditForm({...editForm,username:e.target.value})}/></Form.Item><Form.Item label="XM MT5 login ID"><Input value={editForm.mt5Login} onChange={e=>setEditForm({...editForm,mt5Login:e.target.value})}/></Form.Item><Form.Item label="XM MT5 server"><Input value={editForm.mt5Server} onChange={e=>setEditForm({...editForm,mt5Server:e.target.value})} placeholder="Exact server name shown in MT5"/></Form.Item><Form.Item label="MT5 investor password (leave blank to keep the current one)"><Input.Password autoComplete="new-password" value={editForm.mt5InvestorPassword} onChange={e=>setEditForm({...editForm,mt5InvestorPassword:e.target.value})}/></Form.Item><Form.Item label="New temporary login password (optional, minimum 12 characters)"><Input.Password autoComplete="new-password" value={editForm.password} onChange={e=>setEditForm({...editForm,password:e.target.value})}/></Form.Item><Alert type="info" showIcon message="After changing the MT5 login, server or investor password, press Sync all accounts to bridge in XM MT5 Monitoring. The MT5 login cannot be changed while the participant is in an active competition."/></Form></Modal>
 <Modal title="Create competition" open={competitionOpen} onCancel={()=>setCompetitionOpen(false)} onOk={addCompetition} confirmLoading={saving} okText="Create draft"><Form layout="vertical"><Form.Item label="Competition name" required><Input value={newComp.name} onChange={e=>setNewComp({...newComp,name:e.target.value})}/></Form.Item><Row gutter={12}><Col span={12}><Form.Item label="Start date"><Input type="datetime-local" value={newComp.startAt} onChange={e=>setNewComp({...newComp,startAt:e.target.value})}/></Form.Item></Col><Col span={12}><Form.Item label="End date"><Input type="datetime-local" value={newComp.endAt} onChange={e=>setNewComp({...newComp,endAt:e.target.value})}/></Form.Item></Col></Row><Row gutter={12}><Col span={12}><Form.Item label="Starting balance"><InputNumber min={1} value={newComp.startingBalance} onChange={v=>setNewComp({...newComp,startingBalance:Number(v||1000)})} style={{width:"100%"}}/></Form.Item></Col><Col span={12}><Form.Item label="Entry fee"><InputNumber min={0} value={newComp.entryFee} onChange={v=>setNewComp({...newComp,entryFee:Number(v||0)})} style={{width:"100%"}}/></Form.Item></Col><Col span={12}><Form.Item label="Daily drawdown %"><InputNumber min={0.1} max={100} value={newComp.dailyDdPct} onChange={v=>setNewComp({...newComp,dailyDdPct:Number(v||15)})} style={{width:"100%"}}/></Form.Item></Col><Col span={12}><Form.Item label="Trailing max drawdown %"><InputNumber min={0.1} max={100} value={newComp.maxDdPct} onChange={v=>setNewComp({...newComp,maxDdPct:Number(v||30)})} style={{width:"100%"}}/></Form.Item></Col><Col span={12}><Form.Item label="Required leverage"><InputNumber min={1} max={2000} value={newComp.leverage} onChange={v=>setNewComp({...newComp,leverage:Number(v||1000)})} style={{width:"100%"}}/></Form.Item></Col></Row><Alert type="info" message="New competitions are saved as DRAFT. No sample entries or prizes are preloaded."/></Form></Modal>
 <Modal title={`Manage participants — ${liveManage?.name||"Competition"}`} open={!!manageCompetition} onCancel={()=>{setManageCompetition(null);setSelectedParticipants([]);}} onOk={assignParticipants} confirmLoading={saving} okText="Add selected" width="min(760px, calc(100vw - 24px))" centered styles={{body:{maxHeight:"70vh",overflowY:"auto",overflowX:"hidden"}}} className="pta-manage-modal">
  {liveManage&&<>
   <Alert type="info" showIcon message={`${(liveManage.participants||[]).length} participant(s) currently registered. Existing registrations are not duplicated.`} style={{marginBottom:16}}/>
   <Form layout="vertical"><Form.Item label="Select participants to add"><Select style={{width:"100%"}} mode="multiple" showSearch optionFilterProp="label" placeholder="Choose participants" value={selectedParticipants} onChange={setSelectedParticipants} options={users.filter((u:any)=>!(liveManage.participants||[]).some((p:any)=>p.user.id===u.id)).map((u:any)=>({value:u.id,label:`${u.name} (@${u.username})`}))}/></Form.Item></Form>
   <Divider orientation="left">Registered participants</Divider>
   {(liveManage.participants||[]).length?<Table size="small" rowKey={(p:any)=>p.user.id} pagination={false} scroll={{x:640}} dataSource={liveManage.participants} columns={[
    {title:"NAME",render:(_:any,p:any)=><span><b>{p.user.name}</b><br/><Text className="pta-muted">@{p.user.username}</Text></span>},
    {title:"MT5 LOGIN / SERVER",render:(_:any,p:any)=><span>{p.user.account?.accountLogin||"Not added"}<br/><Text className="pta-muted">{p.user.account?.server||"—"}</Text></span>},
    {title:"ENTRY FEE",render:(_:any,p:any)=>money(p.entryFee||0)},
    {title:"PAYMENT",render:(_:any,p:any)=>{const st=payOverride[`${liveManage.id}:${p.user.id}`]||((p.paymentStatus==="PAID"||p.user?.payment?.status==="PAID")?"PAID":"UNPAID");return <StatusTag status={st}/>;}},
    {title:"ACTION",render:(_:any,p:any)=>{const key=`${liveManage.id}:${p.user.id}`;const st=payOverride[key]||((p.paymentStatus==="PAID"||p.user?.payment?.status==="PAID")?"PAID":"UNPAID");return <Space wrap size={6}><Button size="small" loading={payBusy===key} onClick={()=>changeRegistrationPayment(liveManage.id,p.user.id,st==="PAID"?"UNPAID":"PAID")}>{st==="PAID"?"Mark unpaid":"Mark paid"}</Button><Button size="small" danger onClick={()=>removeCompetitionParticipant(liveManage.id,p.user.id)}>Remove</Button></Space>;}}
   ]}/>:<Empty title="No participants registered" detail="Select participants above and add them to this competition."/>}
  </>}
 </Modal>
 </ConfigProvider>;
}
function DescriptionsCompat({account}:{account:any}){return <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:16}}><div><Text className="pta-muted">Broker</Text><br/><b>{account?.broker||"XM"}</b></div><div><Text className="pta-muted">Platform</Text><br/><b>{account?.platform||"MT5"}</b></div><div><Text className="pta-muted">Account login</Text><br/><b>{account?.accountLogin&&account.accountLogin!=="PENDING"?account.accountLogin:"Not registered"}</b></div><div><Text className="pta-muted">Last sync</Text><br/><b>{account?.lastSyncAt?new Date(account.lastSyncAt).toLocaleString():"Never"}</b></div><div><Text className="pta-muted">Margin / Free margin</Text><br/><b>{money(account?.margin||0)} / {money(account?.freeMargin||0)}</b></div><div><Text className="pta-muted">Leverage</Text><br/><b>{account?.leverage?`1:${account.leverage}`:"—"}</b></div><div><Text className="pta-muted">Open positions</Text><br/><b>{account?.openPositions||0}</b></div></div>}
