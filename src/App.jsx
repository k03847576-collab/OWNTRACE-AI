import React,{useEffect,useRef,useState}from'react';import{Link,Navigate,useLocation,useNavigate}from'react-router-dom';import{Activity,ArrowDownRight,ArrowRight,ArrowUpRight,ArrowUpLeft,ArrowLeft,ArrowUp,ArrowRightLeft,Bell,Box,BriefcaseBusiness,Check,CheckCircle2,ChevronDown,ChevronRight,Clock3,Compass,FileCheck2,FileText,Fingerprint,HeartHandshake,HelpCircle,Home,KeyRound,LayoutDashboard,LockKeyhole,LogIn,LogOut,MapPin,Menu,MessageCircle,Package,Plus,Search,Shield,ShieldCheck,Sparkles,User,Users,Wallet,Watch,X,Inbox,Building2,TriangleAlert,Upload,LoaderCircle}from'lucide-react';
import AdminDashboard from './AdminDashboard.jsx';
import { newOwnershipVerification, OwnershipVerificationChecklist } from './OwnershipVerificationChecklist.jsx';
import CustomerMessages from './CustomerMessages.jsx';
import NotificationCenter from './NotificationCenter.jsx';
import { ImagePreviewDialog, OperationalDashboard, OperationalMatches, OperationalReports } from './OperationalWorkspace.jsx';
import { getAllowedClaimTransitions, getAllowedReportTransitions } from '../shared/workflow-transitions.js';
const API='/api';const initialDemo={name:'Alex Morgan',email:'demo@owntrace.local',role:'user',id:'demo-user'};
async function api(path,options={}){const token=localStorage.getItem('ot-token');const headers={...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{}) ,...options.headers};const r=await fetch(API+path,{...options,headers});const data=await r.json().catch(()=>({}));if(!r.ok){const error=Error(data.error||'Something went wrong');error.status=r.status;throw error}return data}
function UnreadNotificationBadge(){const[count,setCount]=useState(0);useEffect(()=>{let active=true;const refresh=()=>api('/notifications').then(result=>{if(active)setCount((result.notifications||[]).filter(notification=>!notification.read).length)}).catch(()=>{});refresh();window.addEventListener('owntrace-notifications-updated',refresh);return()=>{active=false;window.removeEventListener('owntrace-notifications-updated',refresh)}},[]);return count>0?<span className="side-count" aria-label={`${count} unread notifications`}>{count}</span>:null}
function ReportStatusSelect({status,onChange}){const transitions=getAllowedReportTransitions(status);return <select aria-label="Update report status" value={status} disabled={transitions.length===0} onChange={onChange}><option value={status} disabled>{status}</option>{transitions.map(next=><option key={next} value={next}>{next}</option>)}</select>}
function ClaimStatusSelect({status,onChange}){const transitions=getAllowedClaimTransitions(status);return <select value={status} aria-label="Review ownership claim" disabled={transitions.length===0} onChange={onChange}><option value={status} disabled>{status}</option>{transitions.map(next=><option key={next} value={next}>{next}</option>)}</select>}
const pages=[['Dashboard','/dashboard',LayoutDashboard],['My reports','/reports',FileText],['My assets','/assets',Package],['Potential matches','/matches',Sparkles],['Messages','/messages',MessageCircle],['Notifications','/notifications',Bell]];
function App(){const [user,setUser]=useState(null),[ready,setReady]=useState(false),[menu,setMenu]=useState(false),[navOpen,setNavOpen]=useState(false),loc=useLocation(),nav=useNavigate();useEffect(()=>{api('/auth/me').then(x=>setUser(x.user)).catch(()=>{}).finally(()=>setReady(true))},[]);useEffect(()=>{const onKeyDown=(event)=>{if(event.key==='Escape'){setNavOpen(false);setMenu(false)}};window.addEventListener('keydown',onKeyDown);return()=>window.removeEventListener('keydown',onKeyDown)},[]);const logout=()=>{localStorage.removeItem('ot-token');setUser(null);nav('/')};if(!ready)return <div className="loading"><span className="brand-mark"><Fingerprint/></span>Preparing your spaceâ€¦</div>;return <div className="app"><header className="topbar"><Link className="brand" to="/"><span className="brand-mark"><Fingerprint size={23}/></span><span>OWNTRACE<span className="brand-ai">AI</span><small>From lost to found.</small></span></Link><nav className="mainnav"><a href="/#how">How it works</a><a href="/#features">Features</a><a href="/#organizations">Organizations</a></nav><div className="top-actions">{user?<><Link className="icon-button notif" to="/notifications"><Bell size={19}/><i/></Link><button className="profile-chip" onClick={()=>setMenu(!menu)}><span className="avatar">{user.name[0]}</span><span>{user.name.split(' ')[0]}</span><ChevronDown size={14}/></button>{menu&&<div className="profile-menu"><Link to="/dashboard" onClick={()=>setMenu(false)}><LayoutDashboard/>Dashboard</Link>{user.role==='staff'&&<Link to="/organization" onClick={()=>setMenu(false)}><Building2/>Organization</Link>}{user.role==='admin'&&<Link to="/admin" onClick={()=>setMenu(false)}><Shield/>Admin</Link>}<Link to="/account/security" onClick={()=>setMenu(false)}><LockKeyhole/>Account security</Link><button onClick={logout}><LogOut/>Sign out</button></div>}</>:<><Link className="signin" to="/signin">Sign in</Link><Link className="button button-dark button-small" to="/signup">Get started <ArrowRight size={16}/></Link></>}</div><button className="mobile-menu" type="button" aria-label={navOpen?"Close navigation":"Open navigation"} aria-expanded={navOpen} aria-controls="quick-navigation" onClick={()=>setNavOpen((open)=>!open)}>{navOpen?<X size={20}/>:<Menu size={20}/>}</button><nav id="quick-navigation" className={`quick-navigation ${navOpen?"is-open":""}`} aria-label="Quick navigation"><Link to="/" onClick={()=>setNavOpen(false)}>Home</Link><Link to="/#how" onClick={()=>setNavOpen(false)}>How it works</Link><Link to="/#features" onClick={()=>setNavOpen(false)}>Features</Link><Link to="/#organizations" onClick={()=>setNavOpen(false)}>Organizations</Link>{user&&<><Link to="/dashboard" onClick={()=>setNavOpen(false)}>Dashboard</Link><Link to="/reports" onClick={()=>setNavOpen(false)}>My reports</Link><Link to="/assets" onClick={()=>setNavOpen(false)}>My assets</Link><Link to="/matches" onClick={()=>setNavOpen(false)}>Potential matches</Link><Link to="/notifications" onClick={()=>setNavOpen(false)}>Notifications</Link>{user.role==="staff"&&<Link to="/organization" onClick={()=>setNavOpen(false)}>Organization</Link>}{user.role==="admin"&&<Link to="/admin" onClick={()=>setNavOpen(false)}>Admin dashboard</Link>}<Link to="/account/security" onClick={()=>setNavOpen(false)}>Account security</Link></>}{user?<button type="button" onClick={()=>{setNavOpen(false);logout()}}>Sign out</button>:<><Link to="/signin" onClick={()=>setNavOpen(false)}>Sign in</Link><Link to="/signup" onClick={()=>setNavOpen(false)}>Get started</Link></>}</nav></header>
{user&&<div className={`workspace ${loc.pathname==='/admin'?'workspace-admin':''}`}><aside className="sidebar"><div className="side-section"><div className="side-label">WORKSPACE</div>{pages.map(([title,url,Icon])=><Link key={url} to={url} className={`side-link ${loc.pathname===url?'active':''}`}><Icon size={18}/>{title}{title==='Notifications'&&<UnreadNotificationBadge/>}</Link>)}{user.role==="admin"&&<Link to="/admin" className={`side-link ${loc.pathname==="/admin"?"active":""}`}><Shield size={18}/>Admin Dashboard</Link>}<Link to="/account/security" className={`side-link ${loc.pathname==="/account/security"?"active":""}`}><LockKeyhole size={18}/>Account security</Link></div><div className="side-section"><div className="side-label">ACTIONS</div><Link to="/report/lost" className="side-link"><ArrowUpLeft size={18}/>Report something lost</Link><Link to="/report/found" className="side-link"><ArrowDownRight size={18}/>Report something found</Link></div><div className="sidebar-bottom"><div className="privacy-card"><span><ShieldCheck size={17}/></span><strong>Your details stay private</strong><p>Ownership evidence is only shared with authorized reviewers.</p><Link to="/privacy">Learn about privacy <ArrowRight size={13}/></Link></div><Link to="/help" className="side-link"><HelpCircle size={17}/>Help & support</Link></div></aside><main className={`workspace-content ${loc.pathname==='/admin'?'workspace-content-admin':''}`}><RoutesView user={user} onUser={setUser}/></main></div>}
{!user&&<RoutesView user={user} onUser={setUser}/>}
{!user&&<footer className="footer"><div className="footer-inner"><Link className="brand" to="/"><span className="brand-mark"><Fingerprint size={21}/></span><span>OWNTRACE<span className="brand-ai">AI</span><small>From lost to found.</small></span></Link><span>Built with care by an AI & Data Science student team.</span><Link to="/about">About the project</Link><span>Â© 2026 OWNTRACE AI Â· Student project demo</span></div></footer>}</div>}
function RoutesView({user,onUser}){return <React.Suspense fallback={<div className="loading">Loadingâ€¦</div>}><Routes user={user} onUser={onUser}/></React.Suspense>}
import{Routes as RouterRoutes,Route}from'react-router-dom';
function Routes({user,onUser}){return <RouterRoutes>
  <Route path="/" element={user?(user.role==='admin'?<Navigate to="/admin" replace/>:<OperationalDashboard user={user}/>):<Landing/>}/>
  <Route path="/signin" element={user?(user.role==='admin'?<Navigate to="/admin" replace/>:<Navigate to="/dashboard" replace/>):<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/signup" element={user?(user.role==='admin'?<Navigate to="/admin" replace/>:<Navigate to="/dashboard" replace/>):<Auth mode="signup" onUser={onUser}/>}/>
  <Route path="/auth/google/callback" element={<GoogleOAuthCallback onUser={onUser}/>}/>
  <Route path="/reset-password" element={<ResetPasswordPage/>}/>
  <Route path="/forgot-password" element={<InfoPage title="Reset your password" text="Email delivery is not configured. Ask an administrator to issue a one-time reset code through a verified channel, then enter it here." icon={KeyRound} action={<Link className="button button-light" to="/reset-password">Enter reset code</Link>}/>}/>
  <Route path="/account/security" element={user?<SecurityPage user={user} onUser={onUser}/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/dashboard" element={user?(user.role==='admin'?<Navigate to="/admin" replace/>:<OperationalDashboard user={user}/>):<Landing/>}/>
  <Route path="/reports" element={user?<OperationalReports/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/report/:type" element={user?<ReportForm/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/assets" element={user?<Assets/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/assets/new" element={user?<AssetForm/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/matches" element={user?<OperationalMatches/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/matches/:id" element={user?<OperationalMatches/>:<Auth mode="signin" onUser={onUser}/>}/>
   <Route path="/messages" element={user?.role==="user"?<CustomerMessages/>:user?<InfoPage title="Customer access required" text="Messages are available only to the owner of a report." icon={MessageCircle}/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/notifications" element={user?<NotificationCenter user={user}/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/organization" element={<Org/>}/>
  <Route path="/admin" element={user?.role==="admin"?<Admin/>:user?<InfoPage title="Administrator access required" text="Your account does not have administrator permissions." icon={Shield}/>:<Auth mode="signin" onUser={onUser}/>}/>
  <Route path="/about" element={<InfoPage title="A more thoughtful way to find what matters" text="OWNTRACE AI is a college field project exploring how digital item profiles, transparent matching, and careful human review can bring lost belongings home. AI can suggest a lead; people make the ownership and handover decisions." icon={Fingerprint}/>}/>
  <Route path="/help" element={<InfoPage title="How can we help?" text="For this student project demonstration, use the demo sign-in or create a local account. Email support and external organization connections are not configured." icon={HelpCircle}/>}/>
  <Route path="/privacy" element={<InfoPage title="Your privacy comes first" text="Private identifiers and claim evidence are intended for authorized human review. Public report summaries omit sensitive identifiers. This local demo stores its data on the application server; do not submit real personal documents." icon={LockKeyhole}/>}/>
  <Route path="*" element={<InfoPage title="Page not found" text="That page is not available. Head back to your workspace." icon={Compass}/>}/>
</RouterRoutes>}

function Landing(){return <><section className="hero"><div className="hero-grid"><div className="hero-copy"><div className="eyebrow"><span className="eyebrow-dot"/> A clearer path back to what matters</div><h1>Lost something?<br/><span>Let AI help you</span><br/>find it.</h1><p className="hero-lede">A little more than a lost-and-found box. Create an item profile, discover possible matches, and get your belongings back with people you can trust.</p><div className="hero-buttons"><Link to="/report/lost" className="button button-dark">Report a lost item <ArrowRight size={17}/></Link><Link to="/report/found" className="button button-light">I found something <ArrowDownRight size={17}/></Link></div><div className="hero-trust"><span className="trust-icon"><ShieldCheck size={16}/></span><span>Private by design</span><i>·</i><span>Human reviewed</span><i>·</i><span>Always your call</span></div></div><div className="hero-art"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="floating-tag tag-top"><Sparkles size={15}/><span><b>Possible match</b><small>Campus library · 2 days ago</small></span><span className="tag-check"><Check size={14}/></span></div><div className="hero-item-preview"><div className="hero-item-badge-row"><span className="ot-badge ot-badge-info">BAGS · CAMPUS</span><span className="status status-submitted">Active lead</span></div><div className="hero-item-visual"><BriefcaseBusiness size={40}/><span>AI Visual & Attribute Fingerprint</span></div><div className="hero-item-meta"><h3>Navy Canvas Backpack</h3><p>Distinctive mark: Mountain patch on front zipper pocket</p></div><div className="hero-item-match-pill"><span style={{display:'flex',alignItems:'center',gap:'6px'}}><Sparkles size={14}/> 92% Attribute match</span><span style={{fontSize:'11px',fontWeight:700}}>VERIFIED ID</span></div></div><div className="floating-tag tag-bottom"><span className="match-icon"><HeartHandshake size={17}/></span><span><b>Good news, Alex</b><small>Your claim is ready for review</small></span><ChevronRight size={16}/></div><span className="sparkle s1"><Sparkles size={16}/></span><span className="sparkle s2"><Sparkles size={20}/></span></div></div></section><div className="trust-strip"><div><ShieldCheck size={20}/><span><b>Private by default</b><small>Evidence stays protected</small></span></div><div><Users size={20}/><span><b>People make the call</b><small>AI suggests, humans verify</small></span></div><div><MapPin size={20}/><span><b>Made for your community</b><small>Campus, office, and beyond</small></span></div><div><HeartHandshake size={20}/><span><b>Reunions, thoughtfully</b><small>Safe handovers, step by step</small></span></div></div><section className="section how-section" id="how"><div className="section-head"><span className="eyebrow">A simple path home</span><h2>Five steps. A little more peace of mind.</h2><p>Clear updates for you. Careful handling for your belongings.</p></div><div className="steps"><Step n="01" title="Identify" text="Tell us what makes your item yours, with an optional private profile." icon={Fingerprint}/><Step n="02" title="Trace" text="Share where it went missing or where you found it." icon={Compass}/><Step n="03" title="Match" text="See promising leads explained in plain language." icon={Sparkles}/><Step n="04" title="Verify" text="Share private proof with an authorized reviewer." icon={FileCheck2}/><Step n="05" title="Recover" text="Coordinate a supervised handover and close the loop." icon={HeartHandshake}/></div></section><section className="feature-section" id="features"><div className="feature-layout"><div><span className="eyebrow eyebrow-light">A better way to keep track</span><h2>Small details make<br/>a big difference.</h2><p>Not sure of a serial number? No problem. A familiar scratch, a photo, or the sticker you added can help tell the story.</p><Link className="button button-white" to="/signup">Create your free profile <ArrowRight size={16}/></Link></div><div className="feature-stack"><Feature icon={Fingerprint} title="Your item, your identity" text="Keep useful details together. Sensitive identifiers stay private."/><Feature icon={Sparkles} title="Useful leads, clearly explained" text="Matching looks at words and item details. We show what aligned."/><Feature icon={ShieldCheck} title="Careful by design" text="A promising score is a starting point. People verify every claim."/></div></div></section><section className="section org-section" id="organizations"><div className="section-head"><span className="eyebrow">Made for the places we share</span><h2>One thoughtful system.<br/>Many communities.</h2><p>From the front desk to the security office, give every item a clear next step.</p></div><div className="org-cards"><OrgCard icon={Building2} title="Colleges" text="Connect campus security, libraries, and student services."/><OrgCard icon={BriefcaseBusiness} title="Offices" text="Help teams manage shared spaces and reception hand-ins."/><OrgCard icon={Wallet} title="Malls & venues" text="Coordinate across help desks and authorized collection points."/><OrgCard icon={ArrowRightLeft} title="Transport hubs" text="Keep custody notes and handovers easy to follow."/></div></section><section className="cta-band"><div><span className="eyebrow eyebrow-light">Ready when you are</span><h2>Let's help it find its way back.</h2></div><Link className="button button-white" to="/signup">Get started <ArrowRight size={17}/></Link></section><div className="demo-note"><span><Sparkles size={15}/> Student project demonstration</span> Sample activity is fictional. Matching is heuristic; human review makes every ownership decision.</div></>}
function Step({n,title,text,icon:Icon}){return <div className="step"><div className="step-head"><span>{n}</span><Icon/></div><h3>{title}</h3><p>{text}</p></div>};function Feature({icon:Icon,title,text}){return <div className="feature-card"><div className="feature-icon"><Icon size={20}/></div><div><h3>{title}</h3><p>{text}</p></div><ChevronRight size={17}/></div>};function OrgCard({icon:Icon,title,text}){return <div className="org-card"><Icon size={22}/><h3>{title}</h3><p>{text}</p><ArrowRight size={16}/></div>}

function Dashboard({user}){const [reports,setReports]=useState([]),[matches,setMatches]=useState([]),[error,setError]=useState('');useEffect(()=>{Promise.all([api('/reports'),api('/matches')]).then(([r,m])=>{setReports(r.reports);setMatches(m.matches)}).catch(e=>setError(e.message))},[]);const lost=reports.filter(r=>r.type==='lost'),found=reports.filter(r=>r.type==='found');return <><PageIntro eyebrow="YOUR SPACE" title={`Good morning, ${user.name.split(' ')[0]}.`} sub="Here's the latest on the things you're looking for." action={<Link className="button button-dark" to="/report/lost"><Plus size={17}/> New report</Link>}/>{error&&<Notice text={error}/>}<div className="demo-banner"><span><Sparkles size={16}/><b>Demo workspace</b></span><span>Fictional sample activity · heuristic matching</span><Link to="/matches">See how matching works <ArrowRight size={14}/></Link></div><div className="stats-grid"><Stat icon={ArrowUpLeft} label="Lost reports" value={lost.length} change="Items you're looking for" color="blue"/><Stat icon={Sparkles} label="Potential matches" value={matches.length} change="Worth a closer look" color="violet"/><Stat icon={ArrowDownRight} label="Found reports" value={found.length} change="Items in the community" color="cyan"/><Stat icon={CheckCircle2} label="Reunited" value="—" change="Your story goes here" color="green"/></div><div className="dashboard-grid"><section className="panel activity-panel"><div className="panel-head"><div><h2>Recent reports</h2><p>Your reports, all in one place.</p></div><Link to="/reports" className="text-link">View all <ArrowRight size={15}/></Link></div>{reports.length?<div className="report-list">{reports.slice(0,4).map(r=><ReportRow key={r.id} report={r}/>)}</div>:<Empty icon={Inbox} title="Nothing to show just yet" text="Your reports will appear here." action={<Link className="text-link" to="/report/lost">Create your first report <ArrowRight size={15}/></Link>}/>}</section><section className="panel match-panel"><div className="panel-head"><div><h2>Worth a second look</h2><p>Potential matches, explained.</p></div><Link to="/matches" className="text-link">All matches <ArrowRight size={15}/></Link></div>{matches.slice(0,2).map(m=><MatchPreview key={m.id} match={m}/>)}{!matches.length&&<Empty icon={Sparkles} title="No leads yet" text="We'll show possible matches as reports come in."/>}</section></div><div className="timeline panel"><div className="panel-head"><div><h2>What happens next</h2><p>Each step is reviewed with care.</p></div></div><div className="timeline-steps"><Timeline icon={Fingerprint} title="Report submitted" text="Your item details are saved securely." active/><Timeline icon={Sparkles} title="Possible match" text="A lead may appear as new reports arrive."/><Timeline icon={FileCheck2} title="Ownership review" text="An authorized person reviews your evidence."/><Timeline icon={HeartHandshake} title="Safe handover" text="Agree on a supervised collection." last/></div></div></>}
function Stat({icon:Icon,label,value,change,color}){return <div className="stat-card"><div className={`stat-icon ${color}`}><Icon size={18}/></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-change">{change}</div></div>};function Timeline({icon:Icon,title,text,active,last}){return <div className={`timeline-step ${active?'active':''}`}><div className="timeline-icon"><Icon size={17}/></div>{!last&&<i/>}<b>{title}</b><span>{text}</span></div>}
function GoogleIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
    </svg>
  );
}

function PageIntro({eyebrow,title,sub,action}){return <div className="page-intro"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{sub&&<p>{sub}</p>}</div>{action}</div>};function Notice({text}){return <div className="notice"><TriangleAlert size={17}/>{text}</div>}
function ReportRow({report:r}){return <div className="report-row"><div className={`report-thumb ${r.type}`}><ItemGlyph category={r.category}/></div><div className="report-info"><b>{r.item}</b><span><MapPin size={13}/>{r.location} <i/> {r.ref}</span></div><Status text={r.status}/><span className="report-date">{r.date}</span><ChevronRight size={16} className="row-chevron"/></div>};function Status({text}){return <span className={`status status-${text.toLowerCase().replaceAll(' ','-')}`}>{text}</span>};function ItemGlyph({category}){let I=category==='Electronics'?Watch:category==='Wallets'?Wallet:BriefcaseBusiness;return <I size={24}/>};function Empty({icon:Icon,title,text,action}){return <div className="empty"><span><Icon size={22}/></span><b>{title}</b><p>{text}</p>{action}</div>}
function MatchPreview({match:m}){return <div className="match-preview"><div className="report-thumb found"><ItemGlyph category={m.found.category}/></div><div><b>{m.found.item}</b><p>May align with your {m.lost.item.toLowerCase()}</p><small><MapPin size={11}/> {m.found.location}</small></div><span className="mini-score">{m.strength || 'Possible lead'}</span></div>}

function Auth({mode,onUser}){const signup=mode==='signup',[form,setForm]=useState({name:'',email:'',password:''}),[error,setError]=useState(''),[busy,setBusy]=useState(false),nav=useNavigate(),location=useLocation(),[googleEnabled,setGoogleEnabled]=useState(false);useEffect(()=>{api('/auth/google/config').then(result=>setGoogleEnabled(result.enabled)).catch(()=>{})},[]);const submit=async e=>{e.preventDefault();setBusy(true);setError('');try{const data=await api(`/auth/${signup?'signup':'signin'}`,{method:'POST',body:JSON.stringify(form)});localStorage.setItem('ot-token',data.token);onUser(data.user);nav(data.user?.role==='admin'?'/admin':'/dashboard')}catch(e){setError(e.message)}finally{setBusy(false)}};return <div className="auth-page"><div className="auth-side"><Link className="brand brand-white" to="/"><span className="brand-mark"><Fingerprint/></span><span>OWNTRACE<span className="brand-ai">AI</span><small>From lost to found.</small></span></Link><div className="auth-quote"><div className="auth-quote-mark">“</div><h2>Some things mean a little more. We’ll help you find your way back to them.</h2><span>IDENTIFY · TRACE · MATCH · VERIFY · RECOVER</span></div><div className="auth-side-bottom"><ShieldCheck size={17}/> Private evidence. Thoughtful human review.</div></div><div className="auth-form-wrap"><div className="auth-form"><Link className="back-link" to="/"><ArrowLeft size={15}/> Back home</Link><div className="eyebrow">{signup?'YOUR NEXT CHAPTER':'WELCOME BACK'}</div><h1>{signup?'Create your account':'Good to see you again.'}</h1><p>{signup?'Start keeping track of the things that matter.':'Sign in to pick up where you left off.'}</p>{error&&<Notice text={error}/>}<button type="button" className="button-google" disabled={!googleEnabled||busy} onClick={()=>window.location.assign(`/api/auth/google/start?returnTo=${encodeURIComponent('/dashboard')}`)}><GoogleIcon size={18}/><span>Continue with Google</span></button>{!googleEnabled&&<p className="google-auth-note warning">Google sign-in is waiting for credentials to be added in Render environment. Email & password sign-in is fully active below.</p>}<div className="auth-divider"><span>or continue with email</span></div><form onSubmit={submit}>{signup&&<label>Your name<input required minLength="2" placeholder="Alex Morgan" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>}<label>Email address<input type="email" required placeholder="you@example.com" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label><label>Password<input type="password" minLength="8" required placeholder="At least 8 characters" value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>{!signup&&<div className="forgot"><Link to="/forgot-password">Forgot password?</Link></div>}<button className="button button-dark auth-submit" disabled={busy}>{busy?<LoaderCircle className="spin" size={17}/>:null}{signup?'Create my account':'Sign in'} <ArrowRight size={16}/></button></form><div className="auth-switch">{signup?'Already have an account?':'New to OWNTRACE?'} <Link to={signup?'/signin':'/signup'}>{signup?'Sign in':'Create an account'}</Link></div><div className="demo-login"><span><Sparkles size={15}/> DEMO ACCESS</span><p>Explore the sample workspace with fictional reports.</p><button onClick={async()=>{setBusy(true);try{const d=await api('/auth/signin',{method:'POST',body:JSON.stringify({email:'demo@owntrace.local',password:'demo1234'})});localStorage.setItem('ot-token',d.token);onUser(d.user);nav(d.user?.role==='admin'?'/admin':'/dashboard')}catch(e){setError(e.message)}finally{setBusy(false)}}}>Continue as Alex Morgan <ArrowRight size={14}/></button></div></div></div></div>}

function GoogleOAuthCallback({onUser}) {
  const [message,setMessage]=useState('Completing Google sign-in...');
  const [error,setError]=useState('');
  const navigate=useNavigate();
  const location=useLocation();
  const started=useRef(false);
  useEffect(()=>{
    if(started.current)return;
    started.current=true;
    const params=new URLSearchParams(location.search),code=params.get('code'),providerError=params.get('error');
    if(providerError){setError(providerError==='google_account_link_required'?'This email already has an account. Sign in with your password, then connect Google from Account security.':providerError==='google_link_failed'?'Google could not be linked. Confirm that the verified Google email matches this account.':'Google sign-in did not complete. Please try again.');setMessage('');return}
    if(!code){setError('The Google sign-in code is missing. Please try again.');setMessage('');return}
    api('/auth/google/exchange',{method:'POST',body:JSON.stringify({code})}).then(result=>{
      if(result.linked){onUser(result.user);setMessage('Google account connected.');navigate('/account/security',{replace:true});return}
      localStorage.setItem('ot-token',result.token);onUser(result.user);navigate(result.user?.role==='admin'?'/admin':(result.returnTo||'/dashboard'),{replace:true});
    }).catch(requestError=>{setError(requestError.message);setMessage('')});
  },[location.search,navigate,onUser]);
  return <div className="security-page"><div className="panel security-card"><div className="eyebrow">GOOGLE ACCOUNT</div><h1>{error?'Sign-in could not continue':'One moment'}</h1>{error?<Notice text={error}/>:<p>{message}</p>}{error&&<Link className="button button-dark" to="/signin">Back to sign in</Link>}</div></div>;
}

function SecurityPage({user,onUser}) {
  const [form,setForm]=useState({currentPassword:'',newPassword:'',confirmPassword:''});
  const [error,setError]=useState('');const [message,setMessage]=useState('');const [busy,setBusy]=useState(false);const [googleEnabled,setGoogleEnabled]=useState(false);
  useEffect(()=>{api('/auth/google/config').then(value=>setGoogleEnabled(value.enabled)).catch(()=>{})},[]);
  const submit=async event=>{event.preventDefault();setError('');setMessage('');if(form.newPassword!==form.confirmPassword){setError('New passwords do not match.');return}setBusy(true);try{const result=await api('/account/password',{method:'PATCH',body:JSON.stringify({currentPassword:form.currentPassword,newPassword:form.newPassword})});localStorage.setItem('ot-token',result.token);onUser(result.user);setForm({currentPassword:'',newPassword:'',confirmPassword:''});setMessage('Password changed. Other signed-in sessions have been invalidated.')}catch(requestError){setError(requestError.message)}finally{setBusy(false)}};
  return <div className="security-page"><PageIntro eyebrow="ACCOUNT" title="Account security" sub="Update your sign-in password or connect a verified Google account."/><section className="panel security-card"><div className="security-heading"><span className="modal-icon"><LockKeyhole/></span><div><h2>Change password</h2><p>Use your current password. The new password must be at least 14 characters and include lowercase, uppercase, a number, and a symbol.</p></div></div>{error&&<Notice text={error}/>}{message&&<div className="success-inline"><CheckCircle2 size={17}/>{message}</div>}<form className="security-form" onSubmit={submit}><label>Current password<input type="password" autoComplete="current-password" required value={form.currentPassword} onChange={event=>setForm({...form,currentPassword:event.target.value})}/></label><label>New password<input type="password" autoComplete="new-password" minLength="14" required value={form.newPassword} onChange={event=>setForm({...form,newPassword:event.target.value})}/></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength="14" required value={form.confirmPassword} onChange={event=>setForm({...form,confirmPassword:event.target.value})}/></label><button className="button button-dark" disabled={busy}>{busy?'Updating…':'Change password'}</button></form></section><section className="panel security-card"><div className="security-heading"><span className="modal-icon"><User/></span><div><h2>Google sign-in</h2><p>{user.googleLinked?'A verified Google account is connected to this account.':'Connect Google only when the verified Google email matches your OWNTRACE account email.'}</p></div></div>{user.googleLinked?<div className="success-inline"><CheckCircle2 size={17}/> Google account connected</div>:<button className="button button-light" style={{display:'inline-flex',alignItems:'center',gap:'8px'}} disabled={!googleEnabled} onClick={()=>window.location.assign('/api/auth/google/link/start')}><GoogleIcon size={16}/><span>{googleEnabled?'Connect Google account':'Google sign-in is not configured'}</span></button>}</section></div>;
}

function ResetPasswordPage() {
  const [form,setForm]=useState({token:'',newPassword:'',confirmPassword:''});const [error,setError]=useState('');const [done,setDone]=useState(false);const [busy,setBusy]=useState(false);const navigate=useNavigate();
  const submit=async event=>{event.preventDefault();setError('');if(form.newPassword!==form.confirmPassword){setError('New passwords do not match.');return}setBusy(true);try{await api('/auth/password-reset',{method:'POST',body:JSON.stringify({token:form.token.trim(),newPassword:form.newPassword})});setDone(true)}catch(requestError){setError(requestError.message)}finally{setBusy(false)}};
  if(done)return <div className="security-page"><div className="panel security-card"><div className="eyebrow">PASSWORD UPDATED</div><h1>You can sign in now.</h1><p>Your old sessions were invalidated. Use the new password to access your account.</p><button className="button button-dark" onClick={()=>navigate('/signin')}>Go to sign in</button></div></div>;
  return <div className="security-page"><div className="panel security-card"><div className="eyebrow">ACCOUNT RECOVERY</div><h1>Set a new password</h1><p>Enter the one-time code provided by your administrator. It expires after 30 minutes and can only be used once.</p>{error&&<Notice text={error}/>}<form className="security-form" onSubmit={submit}><label>One-time reset code<input autoComplete="one-time-code" required value={form.token} onChange={event=>setForm({...form,token:event.target.value})}/></label><label>New password<input type="password" autoComplete="new-password" minLength="14" required value={form.newPassword} onChange={event=>setForm({...form,newPassword:event.target.value})}/></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength="14" required value={form.confirmPassword} onChange={event=>setForm({...form,confirmPassword:event.target.value})}/></label><button className="button button-dark" disabled={busy}>{busy?'Saving...':'Set password'}</button></form></div></div>;
}


function Reports(){const [data,setData]=useState([]),[filter,setFilter]=useState('all');useEffect(()=>{api('/reports').then(x=>setData(x.reports)).catch(()=>{})},[]);const rows=data.filter(r=>filter==='all'||r.type===filter);return <><PageIntro eyebrow="YOUR ACTIVITY" title="My reports" sub="Keep an eye on everything youâ€™ve reported." action={<div className="split-actions"><Link className="button button-light" to="/report/found"><ArrowDownRight size={16}/> Found</Link><Link className="button button-dark" to="/report/lost"><Plus size={16}/> Lost item</Link></div>}/><div className="filterbar"><div className="filter-tabs">{['all','lost','found'].map(x=><button onClick={()=>setFilter(x)} className={filter===x?'selected':''} key={x}>{x==='all'?'All reports':x==='lost'?'Lost':'Found'}{x==='all'?` Â· ${data.length}`:''}</button>)}</div><button className="filter-sort"><Search size={15}/> Search reports</button></div><div className="panel reports-panel">{rows.length?rows.map(r=><ReportRow key={r.id} report={r}/>):<Empty icon={Inbox} title="No reports here yet" text="When you report a lost or found item, itâ€™ll appear here." action={<Link className="button button-dark" to="/report/lost">Create a report</Link>}/>}</div></>}

function ReportForm(){const {type}=useLocation().pathname.split('/').slice(-1)[0]==='lost'?{type:'lost'}:{type:'found'};const [form,setForm]=useState({item:'',category:'Electronics',color:'',description:'',location:'',date:new Date().toISOString().slice(0,10),custody:'With finder'}),[files,setFiles]=useState([]),[error,setError]=useState(''),[done,setDone]=useState(null),[busy,setBusy]=useState(false),nav=useNavigate();const lost=type==='lost';const set=(k,v)=>setForm(f=>({...f,[k]:v}));const submit=async e=>{e.preventDefault();setBusy(true);setError('');const body=new FormData();Object.entries({...form,type}).forEach(([k,v])=>body.append(k,v));files.forEach(f=>body.append('images',f));try{const x=await api('/reports',{method:'POST',body});setDone(x.report)}catch(e){setError(e.message)}finally{setBusy(false)}};if(done)return <div className="success-view"><span className="success-icon"><CheckCircle2 size={31}/></span><div className="eyebrow">REPORT RECEIVED</div><h1>Youâ€™ve taken the first step.</h1><p>Your reference number is <b>{done.ref}</b>. Weâ€™ll keep you posted as things move along.</p><div className="success-actions"><Link to="/reports" className="button button-dark">View my reports <ArrowRight size={16}/></Link><button className="button button-light" onClick={()=>nav('/dashboard')}>Back to dashboard</button></div></div>;return <><Link to="/dashboard" className="back-link"><ArrowLeft size={15}/> Dashboard</Link><div className="form-heading"><span className="eyebrow">A FEW DETAILS GO A LONG WAY</span><h1>{lost?'Report something lost':'Report something found'}</h1><p>{lost?'Tell us what youâ€™re looking for. Share only details youâ€™re comfortable sharing.':'Thank you for helping. Keep a unique identifying detail private for verification.'}</p></div><div className="form-layout"><form className="panel form-panel" onSubmit={submit}>{error&&<Notice text={error}/>}<div className="form-section"><h2>About the item</h2><p>Start with what you remember.</p><div className="form-row"><label>Item name *<input required minLength="2" placeholder="e.g. Canvas backpack" value={form.item} onChange={e=>set('item',e.target.value)}/></label><label>Category *<select value={form.category} onChange={e=>set('category',e.target.value)}>{['Electronics','Bags','Wallets','Documents','Jewellery','Clothing','Accessories','Other'].map(x=><option>{x}</option>)}</select></label></div><div className="form-row"><label>Color<input placeholder="e.g. Navy blue" value={form.color} onChange={e=>set('color',e.target.value)}/></label><label>{lost?'When did you last see it?':'When did you find it?'} *<input required type="date" value={form.date} onChange={e=>set('date',e.target.value)}/></label></div><label>Where {lost?'did you last see it?':'did you find it?'} *<input required placeholder="Building, room, or nearby landmark" value={form.location} onChange={e=>set('location',e.target.value)}/></label><label>What else should we know? *<textarea required minLength="8" rows="4" placeholder={lost?'Describe the item and a detail you could verify privatelyâ€¦':'Describe visible features. Keep one unique detail private for ownership checksâ€¦'} value={form.description} onChange={e=>set('description',e.target.value)}/></label></div>{!lost&&<div className="form-section"><h2>Current custody</h2><p>Where is the item now?</p><select value={form.custody} onChange={e=>set('custody',e.target.value)}>{['With finder','Submitted to organization','Submitted to police','Other authorized custody'].map(x=><option>{x}</option>)}</select></div>}<div className="form-section"><h2>Add a photo <span className="optional">OPTIONAL</span></h2><p>Photos help tell the story. Avoid including private documents or peopleâ€™s faces.</p><label className="upload-box"><Upload size={21}/><b>Choose up to 5 photos</b><span>JPG, PNG or WEBP Â· 5 MB each</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,5))}/></label>{files.length>0&&<div className="file-names">{files.map(f=><span key={f.name}>{f.name} <button type="button" onClick={()=>setFiles(files.filter(x=>x!==f))}><X size={13}/></button></span>)}</div>}</div><button className="button button-dark form-submit" disabled={busy}>{busy?<LoaderCircle className="spin" size={17}/>:null}Submit report <ArrowRight size={16}/></button><span className="form-footnote"><LockKeyhole size={13}/> You can update or withdraw your report later.</span></form><aside className="form-aside"><div className="aside-card"><span className="aside-icon"><ShieldCheck/></span><h3>A safer way to reunite</h3><p>We keep identifying details out of public summaries. An authorized person reviews claims before any handover.</p><div className="aside-rule"/><span className="aside-tag"><Check size={14}/> Your contact details stay private</span><span className="aside-tag"><Check size={14}/> You can skip details you donâ€™t know</span></div><div className="aside-card muted"><h3>What makes a good report?</h3><p>Share the place, an approximate date, color, and visible features. Save one unique mark for verification.</p><span className="tip">A scratch, sticker, or repaired corner can make all the difference.</span></div></aside></div></>}

function Matches(){const [matches,setMatches]=useState([]),[error,setError]=useState(''),[claim,setClaim]=useState(null),[note,setNote]=useState(''),[msg,setMsg]=useState('');const refresh=async()=>{const result=await api('/matches');setMatches(result.matches)};useEffect(()=>{refresh().catch(e=>setError(e.message))},[]);const submit=async m=>{setError('');try{await api(`/matches/${m.id}/claim`,{method:'POST',body:JSON.stringify({note})});setMsg('Your request is with an authorized reviewer. Theyâ€™ll follow up with next steps.');setClaim(null);await refresh()}catch(e){setError(e.message);if(e.status===409){setClaim(null);await refresh().catch(refreshError=>setError(refreshError.message))}}};return <><PageIntro eyebrow="A POSSIBLE CONNECTION" title="Potential matches" sub="A useful lead, explained plainly. Similarity alone never proves ownership."/><div className="explain-banner"><span><Sparkles size={18}/></span><div><b>How to read these results</b><p>These are heuristic similarities from report text and item details. No image recognition or embeddings are active in this demo. Missing information isnâ€™t a mismatch.</p></div><span className="demo-pill">DEMO MATCHER</span></div>{error&&<Notice text={error}/>}{msg&&<div className="success-inline"><CheckCircle2 size={18}/>{msg}</div>}<div className="match-results">{matches.length?matches.map(m=><article className="panel match-card" key={m.id}><div className="match-card-top"><div><span className="match-chip"><Sparkles size={13}/>{m.label}</span><span className="match-id">MATCH {m.id.slice(0,8).toUpperCase()}</span></div><div className="score"><strong>{m.strength || 'Possible lead'}</strong><span>rule-based lead</span></div></div><div className="compare"><CompareItem type="YOUR LOST REPORT" report={m.lost}/><div className="compare-link"><ArrowRightLeft size={17}/></div><CompareItem type="COMMUNITY FOUND ITEM" report={m.found}/></div><div className="match-reasons"><b>What may line up</b><div>{m.reasons.map(x=><span key={x}><Check size={13}/>{x}</span>)}</div><p><TriangleAlert size={13}/>{m.limitations}</p>{m.cautions?.length > 0 && <p><TriangleAlert size={13}/>Review notes: {m.cautions.join(' ')}</p>}</div><div className="match-card-bottom"><span><MapPin size={14}/>{m.found.location} <i/> {m.found.date}</span><button className="button button-dark button-small" onClick={()=>{setClaim(m);setNote('')}}>Request a review <ArrowRight size={15}/></button></div></article>):<div className="panel"><Empty icon={Sparkles} title="No possible matches yet" text="As new items are reported, weâ€™ll compare descriptions and item details." action={<Link className="button button-light" to="/report/lost">Review your reports</Link>}/></div>}</div>{claim&&<div className="modal-shade" onClick={()=>setClaim(null)}><div className="modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setClaim(null)}><X size={18}/></button><span className="modal-icon"><ShieldCheck/></span><div className="eyebrow">HUMAN REVIEW</div><h2>Share a detail for the reviewer</h2><p>Keep distinctive identifiers private here. An authorized reviewer will assess your claim and coordinate next steps.</p><label>Private note<textarea rows="4" placeholder="Describe a private mark, original photo, or other evidenceâ€¦" value={note} onChange={e=>setNote(e.target.value)}/></label><button className="button button-dark full" onClick={()=>submit(claim)}>Send for review <ArrowRight size={15}/></button></div></div>}</>}
function CompareItem({type,report:r}){return <div className="compare-item"><span className="compare-label">{type}</span><div className={`compare-photo ${r.type}`}><ItemGlyph category={r.category}/></div><div className="compare-copy"><b>{r.item}</b><span>{r.category}{r.color?` Â· ${r.color}`:''}</span><p>{r.description}</p><span className="compare-loc"><MapPin size={13}/>{r.location}</span></div></div>}

function Assets() {
  const [data, setData] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/assets')
      .then((response) => setData(response.assets || []))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <>
      <PageIntro
        eyebrow="ITEM IDENTITY"
        title="My assets"
        sub="Keep the details that make your belongings unmistakably yours."
        action={
          <Link to="/assets/new" className="button button-dark">
            <Plus size={16} /> Add an item
          </Link>
        }
      />

      <div className="asset-private">
        <LockKeyhole size={16} /> Serial numbers and ownership proof are private to you and authorized reviewers.
      </div>

      {error && <Notice text={error}/>}

      {loading ? <div className="panel"><Empty icon={LoaderCircle} title="Loading your item profiles" text="Your private item details are being retrieved."/></div> : data.length > 0 ? (

        <div className="asset-grid">
          {data.map((asset) => (
            <div className="panel asset-card" key={asset.id}>
              <PrivateAssetImage asset={asset}/>
              <span className="eyebrow">{asset.category}</span>
              <h3>{asset.item}</h3>
              <p>
                {asset.color}
                {asset.brand && ` · ${asset.brand}`}
              </p>
              <span>{asset.description}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="panel">
          <Empty
            icon={Package}
            title="Your item profiles start here"
            text="Add a few details about the things you’d want to get back. No serial number required."
            action={
              <Link to="/assets/new" className="button button-dark">
                <Plus size={16} /> Create an item profile
              </Link>
            }
          />
        </div>
      )}
    </>
  );
}
function PrivateAssetImage({ asset }) {
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(Boolean(asset.image));
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (!asset.image) { setSource(''); setLoading(false); setFailed(false); setPreviewOpen(false); return undefined; }
    let active = true;
    let objectUrl = '';
    setSource('');
    setLoading(true);
    setFailed(false);
    setPreviewOpen(false);
    const token = localStorage.getItem('ot-token');
    fetch(`/api/assets/${encodeURIComponent(asset.id)}/image`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Your private item image is unavailable.');
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (active) { setSource(objectUrl); setLoading(false); }
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (active) { setFailed(true); setLoading(false); } });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [asset.id, asset.image?.contentType, asset.image?.size]);

  return <>
    <div className="asset-art">
      {loading ? <span className="private-image-state"><LoaderCircle className="spin" size={18}/>Loading private photo…</span>
        : source && !failed ? <button className="image-preview-trigger" type="button" onClick={() => setPreviewOpen(true)} aria-label={`Open larger photo of ${asset.item}`}><img src={source} alt={`Private photo of ${asset.item}`} onError={() => setFailed(true)}/></button>
          : failed ? <span className="private-image-state">Private photo unavailable</span> : <ItemGlyph category={asset.category}/>}
    </div>
    {previewOpen && source && <ImagePreviewDialog src={source} alt={`Private photo of ${asset.item}`} onClose={() => setPreviewOpen(false)}/>}
  </>;
}

function AssetForm() {
  const [form, setForm] = useState({ item: '', category: 'Electronics', brand: '', color: '', description: '', privateIdentifier: '' });
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const nav = useNavigate();
  const change = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!image) { setPreview(''); return undefined; }
    const nextPreview = URL.createObjectURL(image);
    setPreview(nextPreview);
    return () => URL.revokeObjectURL(nextPreview);
  }, [image]);

  const chooseImage = (event) => {
    const file = event.target.files?.[0] || null;
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Images must be under 5 MB.');
      event.target.value = '';
      return;
    }
    setError('');
    setImage(file);
  };
  const removeImage = () => {
    setImage(null);
    if (inputRef.current) inputRef.current.value = '';
  };
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const body = new FormData();
    Object.entries(form).forEach(([key, value]) => body.append(key, value));
    if (image) body.append('image', image);
    try {
      await api('/assets', { method: 'POST', body });
      setOk(true);
      window.setTimeout(() => nav('/assets'), 900);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <>
    <Link to="/assets" className="back-link"><ArrowLeft size={15}/> My assets</Link>
    <div className="form-heading"><span className="eyebrow">A DIGITAL IDENTITY FOR YOUR ITEM</span><h1>Create an item profile</h1><p>Include what you know. You can skip any detail you don’t have.</p></div>
    <form className="panel form-panel narrow" onSubmit={submit}>
      {error && <Notice text={error}/>}
      {ok && <div className="success-inline"><CheckCircle2/>Profile and private image saved.</div>}
      <div className="form-section"><h2>Item details</h2><div className="form-row"><label>Item name *<input required value={form.item} placeholder="e.g. Everyday backpack" onChange={(event) => change('item', event.target.value)}/></label><label>Category *<select value={form.category} onChange={(event) => change('category', event.target.value)}>{['Electronics', 'Bags', 'Wallets', 'Documents', 'Jewellery', 'Clothing', 'Accessories', 'Other'].map((category) => <option key={category}>{category}</option>)}</select></label></div><div className="form-row"><label>Brand or model<input value={form.brand} placeholder="If you know it" onChange={(event) => change('brand', event.target.value)}/></label><label>Color<input value={form.color} placeholder="e.g. charcoal grey" onChange={(event) => change('color', event.target.value)}/></label></div><label>Distinctive details<textarea rows="4" value={form.description} placeholder="Stickers, marks, scratches, or unique features" onChange={(event) => change('description', event.target.value)}/></label></div>
      <div className="form-section"><h2>Private item photo <span className="optional">OPTIONAL</span></h2><p>JPEG, PNG, or WebP up to 5 MB. The photo is stored privately and is not published with a report.</p><label className="asset-image-input">Choose image<input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseImage} disabled={busy}/></label>{preview && <div className="asset-image-preview"><img src={preview} alt="Selected item preview"/><div><b>{image.name}</b><small>{Math.ceil(image.size / 1024)} KB</small><button className="text-link" type="button" onClick={removeImage} disabled={busy}>Remove image</button></div></div>}</div>
      <div className="form-section"><h2>Private identifier <span className="optional">OPTIONAL</span></h2><p>This value is never shown publicly. You can skip it; your description may be enough.</p><label>Serial number or IMEI<input value={form.privateIdentifier} placeholder="Stored as a private verification reference" onChange={(event) => change('privateIdentifier', event.target.value)}/></label></div>
      <button className="button button-dark form-submit" disabled={busy}>{busy ? <><LoaderCircle className="spin" size={16}/> Saving…</> : <>Save item profile <ArrowRight size={16}/></>}</button>
      <span className="form-footnote"><LockKeyhole size={13}/> Your selected photo is fetched only through your signed-in account.</span>
    </form>
  </>;
}

function Notifications(){const [items,setItems]=useState([]);useEffect(()=>{api('/notifications').then(x=>setItems(x.notifications)).catch(()=>{})},[]);const mark=async n=>{await api(`/notifications/${n.id}/read`,{method:'POST'});setItems(items.map(x=>x.id===n.id?{...x,read:true}:x))};return <><PageIntro eyebrow="UPDATES" title="Notifications" sub="The helpful little updates that keep things moving." action={<button className="text-link" onClick={async()=>{for(const n of items.filter(x=>!x.read))await mark(n)}}>Mark all as read</button>}/><div className="panel notification-panel">{items.length?items.map(n=><div className={`notification-row ${n.read?'read':''}`} key={n.id} onClick={()=>mark(n)}><span className="notif-icon"><Sparkles size={18}/></span><div><b>{n.title}</b><p>{n.body}</p><span>{new Date(n.date).toLocaleDateString()}</span></div>{!n.read&&<i/>}</div>):<Empty icon={Bell} title="Youâ€™re all caught up" text="When thereâ€™s a new lead or report update, youâ€™ll see it here."/>}</div></>}

function Org(){const [data,setData]=useState(null),[error,setError]=useState(''),[handover,setHandover]=useState(null);const refresh=async()=>{const result=await api('/organization/overview');setData(result)};useEffect(()=>{refresh().catch(e=>setError(e.message))},[]);const status=async(r,s)=>{setError('');try{await api(`/reports/${r.id}/status`,{method:'PATCH',body:JSON.stringify({status:s})});await refresh()}catch(e){setError(e.message);if(e.status===409)await refresh().catch(refreshError=>setError(refreshError.message))}};const deposit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));try{await api(`/reports/${handover.id}/handover`,{method:'POST',body:JSON.stringify(body)});setHandover(null);await refresh()}catch(e){setError(e.message)}};return <><PageIntro eyebrow="AUTHORIZED ORGANIZATION" title="Organization desk" sub="A calm overview of items in your organizationâ€™s care." action={<button className="button button-light" onClick={()=>window.print()}><FileText size={16}/> Print overview</button>}/>{error&&<Notice text={error}/>}{!data?<div className="panel"><Empty icon={Building2} title="Staff access required" text={error||'Sign in with an authorized organization staff account.'}/><p className="demo-creds">Demo access: staff@owntrace.local Â· demo1234</p></div>:<><div className="stats-grid"><Stat icon={Inbox} label="Active reports" value={data.reports.length} change="In your organization" color="blue"/><Stat icon={ArrowDownRight} label="Found items" value={data.reports.filter(r=>r.type==='found').length} change="Currently in custody" color="cyan"/><Stat icon={FileCheck2} label="Claims to review" value={data.claims.length} change="Human review required" color="violet"/><Stat icon={Activity} label="Recent actions" value={data.audits.length} change="In the audit trail" color="green"/></div><section className="panel org-table"><div className="panel-head"><div><h2>Items in your care</h2><p>Update status and keep custody notes current.</p></div></div>{data.reports.map(r=><div className="org-row" key={r.id}><div className="report-thumb"><ItemGlyph category={r.category}/></div><div className="report-info"><b>{r.item}</b><span>{r.ref} <i/> {r.location}</span></div><Status text={r.status}/><ReportStatusSelect status={r.status} onChange={e=>status(r,e.target.value)}/>{r.type==='found'&&<button className="button button-light button-small" onClick={()=>setHandover(r)}><Building2 size={14}/> Record deposit</button>}</div>)}</section><ClaimQueue claims={data.claims} onRefresh={refresh}/></>}{handover&&<div className="modal-shade" onClick={()=>setHandover(null)}><form className="modal" onClick={e=>e.stopPropagation()} onSubmit={deposit}><button type="button" className="modal-close" onClick={()=>setHandover(null)}><X size={18}/></button><span className="modal-icon"><Building2/></span><div className="eyebrow">CUSTODY RECORD</div><h2>Authority deposit</h2><p>Record a handover to an authorized station or authority. This logs the deposit; no police database integration is configured.</p><label>Station or authority name *<input name="authority" required placeholder="Name of station or authority"/></label><label>Receipt reference<input name="reference" placeholder="Acknowledgement or receipt number"/></label><label>Deposit date and time<input name="date" type="datetime-local"/></label><label>Authorized staff notes<textarea name="notes" rows="3" placeholder="Optional notes for the custody record"/></label><button className="button button-dark full">Save custody record <ArrowRight size={15}/></button></form></div>}</>}

function Admin(){return <AdminDashboard/>}
function InfoPage({title,text,icon:Icon,action}){return <div className="info-page"><span className="info-icon"><Icon size={25}/></span><span className="eyebrow">OWNTRACE AI</span><h1>{title}</h1><p>{text}</p>{action}<Link to="/" className="button button-dark">Back home <ArrowRight size={16}/></Link></div>}
export default App;
function ClaimQueue({ claims = [], onRefresh }) {
  const [rows, setRows] = useState(claims);
  const [error, setError] = useState('');
  const [openClaim, setOpenClaim] = useState('');
  const [verificationByClaim, setVerificationByClaim] = useState({});
  const [saving, setSaving] = useState('');
  useEffect(() => setRows(claims), [claims]);
  const verificationFor = (id) => verificationByClaim[id] || newOwnershipVerification();
  const updateVerification = (id, verification) => setVerificationByClaim((current) => ({ ...current, [id]: verification }));
  const review = async (claim, status) => {
    const verification = verificationFor(claim.id);
    if (status === 'Approved for Collection' && !window.confirm('Confirm that you personally completed the ownership checklist. This approves collection only; it does not mark the item recovered.')) return;
    setError(''); setSaving(claim.id);
    try {
      await api(`/claims/${claim.id}`, { method: 'PATCH', body: JSON.stringify({ status, verification }) });
      setVerificationByClaim((current) => { const next = { ...current }; delete next[claim.id]; return next; });
      setOpenClaim(''); await onRefresh();
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.status === 409) await onRefresh().catch((refreshError) => setError(refreshError.message));
    } finally { setSaving(''); }
  };
  return <section className="panel org-table claim-queue"><div className="panel-head"><div><h2>Ownership review queue</h2><p>Every decision requires an authorized human reviewer. A possible match, customer message, or image never proves ownership by itself.</p></div></div>{error && <Notice text={error}/>} {rows.length ? rows.map((claim) => {
    const transitions = getAllowedClaimTransitions(claim.status);
    const open = openClaim === claim.id;
    const verification = verificationFor(claim.id);
    const lastActivity = claim.activity?.at(-1);
    return <div className="claim-review-card" key={claim.id}><div className="org-row claim-row"><div className="report-thumb"><ShieldCheck size={19}/></div><div className="report-info"><b>Claim {claim.id} · {claim.status}</b><span><strong>Claimant:</strong> {claim.claimant?.name || 'Unavailable'} · ID {claim.claimant?.id || 'Unavailable'}</span><span>{claim.lostReport?.item || 'Lost report'} ({claim.lostReport?.ref || claim.lostId}) → {claim.foundReport?.item || 'Found report'} ({claim.foundReport?.ref || claim.foundId})</span><span>Submitted {new Date(claim.createdAt).toLocaleDateString()}{lastActivity?.at ? ` · Latest activity ${lastActivity.status} on ${new Date(lastActivity.at).toLocaleDateString()}` : ''}</span></div>{transitions.length > 0 && <button className="button button-light button-small" type="button" onClick={() => setOpenClaim(open ? '' : claim.id)} disabled={saving === claim.id}>{open ? 'Hide review' : 'Review claim'}</button>}</div>{open && <div className="claim-review-details"><OwnershipVerificationChecklist value={verification} onChange={(next) => updateVerification(claim.id, next)} approving={transitions.includes('Approved for Collection')} disabled={saving === claim.id}/><div className="split-actions">{transitions.map((status) => <button className={status === 'Approved for Collection' ? 'button button-dark button-small' : 'button button-light button-small'} type="button" key={status} onClick={() => review(claim, status)} disabled={saving === claim.id}>{saving === claim.id ? 'Saving…' : status === 'Approved for Collection' ? 'Approve for collection' : status === 'Rejected' ? 'Reject claim' : 'Mark disputed'}</button>)}</div></div>}</div>;
  }) : <Empty icon={FileCheck2} title="No claims waiting for review" text="New ownership requests will appear here."/>}</section>;
}
