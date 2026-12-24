import {useEffect,useMemo,useState} from "react";
import {AudioLines,ArrowDownToLine,ArrowLeft,ArrowUpRight,Check,ChevronRight,Copy,FileAudio,FileText,FileVideo,History,Languages,Link2,LoaderCircle,Mic2,MoreHorizontal,Plus,Search,Share2,Sparkles,Upload,X} from "lucide-react";
import type {Transcript} from "./types";
import {formatTime,safeTitle,toSrt,downloadText} from "./lib/transcript";
import {downloadWhisperModel,getWhisperModelStatus,isNativeWhisperAvailable,pickLocalMedia,removeLocalMedia,transcribeLocally,type PickedMedia} from "./lib/whisper";

const STORAGE_KEY="transcribely-history-v1";
type View="home"|"history"|"detail";
type InputMode="link"|"upload";
function isStoredTranscript(value:unknown):value is Transcript{if(!value||typeof value!=="object")return false;const item=value as Partial<Transcript>;return typeof item.id==="string"&&typeof item.title==="string"&&typeof item.createdAt==="string"&&Number.isFinite(Date.parse(item.createdAt))&&typeof item.text==="string"&&typeof item.duration==="number"&&Number.isFinite(item.duration)&&(item.source==="upload"||item.source==="shared")&&(item.language===null||typeof item.language==="string")&&Array.isArray(item.segments)&&item.segments.every(segment=>Boolean(segment)&&typeof segment==="object"&&Number.isFinite((segment as {start?:number}).start)&&Number.isFinite((segment as {end?:number}).end)&&typeof (segment as {text?:string}).text==="string");}
function readHistory():Transcript[]{try{const v:unknown=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");return Array.isArray(v)?v.filter(isStoredTranscript):[];}catch{return[];}}

export default function App(){
 const [view,setView]=useState<View>("home"),[mode,setMode]=useState<InputMode>("upload");
 const [history,setHistory]=useState<Transcript[]>(readHistory),[selected,setSelected]=useState<Transcript|null>(null);
 const [query,setQuery]=useState(""),[link,setLink]=useState("");
 const [selectedMedia,setSelectedMedia]=useState<PickedMedia|null>(null);
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[taskLabel,setTaskLabel]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [nativeAvailable,setNativeAvailable]=useState(isNativeWhisperAvailable),[modelReady,setModelReady]=useState(false);

 useEffect(()=>{try{localStorage.setItem(STORAGE_KEY,JSON.stringify(history.slice(0,50)));}catch{setNotice("Device storage is full, so this transcript could not be saved locally. Export a copy to keep it.");}},[history]);
 useEffect(()=>{
  const available=isNativeWhisperAvailable();
  setNativeAvailable(available);
  if(!available){setNotice("On-device transcription needs the iPhone app. The browser preview cannot run the native Whisper model.");return;}
  getWhisperModelStatus().then(status=>setModelReady(status.ready)).catch(()=>setModelReady(false));
 },[]);
 useEffect(()=>{
  const params=new URLSearchParams(window.location.search),shared=params.get("url")||params.get("text")||"";
  if(shared){const match=shared.match(/https?:\/\/[^\s]+/);setLink(match?.[0]||shared);setMode("link");setNotice("TikTok links do not contain the video file. Save the video to Photos or Files, then select it here for offline transcription.");window.history.replaceState({},"",window.location.pathname);}
 },[]);
 const filtered=useMemo(()=>{const term=query.trim().toLowerCase();return term?history.filter(x=>x.title.toLowerCase().includes(term)||x.text.toLowerCase().includes(term)):history;},[history,query]);

 async function chooseMedia(source:"files"|"photos"){
  if(!nativeAvailable){setError("Open the Transcribely iPhone app to use the on-device media picker.");return;}
  setError("");setNotice("");
  try{
   if(selectedMedia)await removeLocalMedia(selectedMedia.filePath);
   const picked=await pickLocalMedia(source);
   setSelectedMedia(picked);
   setNotice("Selected "+picked.fileName+". The file will stay on this iPhone while Whisper processes it.");
  }catch(e){
   const message=e instanceof Error?e.message:"Couldn't open the media picker.";
   if(!message.toLowerCase().includes("cancel"))setError(message);
  }
 }
 async function removeFile(){
  if(selectedMedia)await removeLocalMedia(selectedMedia.filePath).catch(()=>undefined);
  setSelectedMedia(null);setError("");setNotice("");
 }
 async function handleInspect(){
  if(!link.trim()){setError("Paste a TikTok link or choose the saved video from Photos or Files.");return;}
  setNotice("A TikTok link alone does not provide the audio file. Save the video to Photos or Files, then choose it here. Transcribely will process the saved file locally.");
  setError("");
 }
 async function handleTranscribe(){
  if(!selectedMedia||busy)return;
  setError("");setNotice("");setBusy(true);setProgress(5);
  try{
   const status=await getWhisperModelStatus();
   if(!status.ready){
    setTaskLabel("Downloading Whisper Base model");
    setNotice("First-time setup: downloading the on-device Whisper Base model (about 140 MB). It stays on this iPhone and is reused.");
    setProgress(18);
    await downloadWhisperModel();
    setModelReady(true);
   }
   setTaskLabel("Transcribing locally on your iPhone");
   setNotice("Whisper is processing the audio on this device. Longer videos can take a while.");
   setProgress(55);
   const result=await transcribeLocally(selectedMedia.filePath);
   setProgress(100);
   setHistory(h=>[result,...h.filter(x=>x.id!==result.id)].slice(0,50));
   setSelected(result);setView("detail");setSelectedMedia(null);
  }catch(e){setError(e instanceof Error?e.message:"Local transcription failed. Please try again.");}
  finally{setBusy(false);setProgress(0);setTaskLabel("");}
 }
 function openTranscript(item:Transcript){setSelected(item);setTranslated("");setView("detail");}
 async function copyText(text:string){try{await navigator.clipboard.writeText(text);setNotice("Copied to clipboard.");window.setTimeout(()=>setNotice(""),2200);}catch{setError("Clipboard access isn't available. Use the export button instead.");}}
 function shareTranscript(item:Transcript){if(navigator.share)void navigator.share({title:item.title,text:item.text}).catch(()=>undefined);else void copyText(item.text);}

 return <div className="app-shell">
  <aside className="sidebar">
   <div className="brand"><div className="brand-mark"><AudioLines size={21}/></div><div><strong>transcribely</strong><span>VIDEO TO TEXT</span></div></div>
   <button className={"nav-item "+(view==="home"?"active":"")} onClick={()=>{setView("home");setError("");}}><Mic2 size={18}/><span>New transcription</span></button>
   <button className={"nav-item "+(view==="history"?"active":"")} onClick={()=>{setView("history");setError("");}}><History size={18}/><span>My history</span><span className="nav-count">{history.length}</span></button>
   <div className="sidebar-spacer"/>
   <div className="sidebar-card"><div className="sidebar-card-icon"><Sparkles size={16}/></div><strong>Made for the moments worth keeping.</strong><p>Turn a video into text you can search, save, and share.</p></div>
   <div className="profile-row"><div className="avatar">T</div><div><strong>My workspace</strong><span>Saved on this device</span></div><MoreHorizontal size={18} className="muted-icon"/></div>
  </aside>
  <main className="main-area">
   <header className="topbar"><div className="mobile-brand"><div className="brand-mark"><AudioLines size={18}/></div><strong>transcribely</strong></div><div className="breadcrumb"><span>Workspace</span><ChevronRight size={14}/><strong>{view==="history"?"My history":view==="detail"?"Transcript":"New transcription"}</strong></div><div className="topbar-actions"><span className="local-badge"><span className="green-dot"/> {modelReady?"Whisper ready":"On-device AI"}</span></div></header>
   <div className="content-wrap">
    {view==="home"&&<>
     <section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> YOUR WORDS, IN WRITING</div><h1>Every video has<br/><span>a story to tell.</span></h1><p className="welcome-copy">Turn video and audio into timestamped text using AI that runs directly on your iPhone.</p></div><div className="hero-art" aria-hidden="true"><div className="art-glow"/><div className="art-card art-card-back"><span/><span/><span/></div><div className="art-card art-card-front"><div className="sound-wave">{Array.from({length:15},(_,i)=><i key={i} style={{height:(12+(i*17)%32)+"px"}}/>)}</div><div className="art-lines"><b/><b/><b/></div><div className="art-check"><Check size={17}/></div></div><div className="art-floating"><AudioLines size={19}/></div></div></section>
     <section className="workspace-card">
      <div className="section-head"><div><div className="section-kicker">START HERE</div><h2>What would you like to transcribe?</h2></div><span className="step-pill"><span>01</span> INPUT</span></div>
      <div className="mode-tabs" role="tablist" aria-label="Input method"><button className={mode==="upload"?"selected":""} onClick={()=>{setMode("upload");setError("");}}><Upload size={17}/> Choose media</button><button className={mode==="link"?"selected":""} onClick={()=>{setMode("link");setError("");}}><Link2 size={17}/> Paste a TikTok link</button></div>
      {mode==="upload"?<div className={"dropzone "+(selectedMedia?"has-file":"")}>
       <div className="upload-icon">{selectedMedia?<FileAudio size={26}/>:<Upload size={25}/>}</div>
       {selectedMedia?<><strong className="drop-title">{selectedMedia.fileName}</strong><span className="drop-subtitle">{(selectedMedia.sizeBytes/(1024*1024)).toFixed(1)} MB · Ready for on-device transcription</span><button className="text-button" onClick={()=>void removeFile()}><X size={14}/> Remove file</button></>:<><strong className="drop-title">Choose a video or audio file</strong><span className="drop-subtitle">Select a video from Photos or an audio/video file from Files.</span><div className="media-pick-actions"><button className="browse-button" onClick={()=>void chooseMedia("photos")} disabled={!nativeAvailable}><Plus size={16}/> Choose from Photos</button><button className="secondary-button" onClick={()=>void chooseMedia("files")} disabled={!nativeAvailable}><FileAudio size={16}/> Browse Files</button></div><span className="file-types"><FileVideo size={14}/> MP4, MOV, M4V <i/><FileAudio size={14}/> M4A, MP3, WAV, AAC</span></>}
      </div>:<div className="link-panel">
       <label htmlFor="tiktok-link">TikTok video link (optional)</label><div className="link-input-wrap"><Link2 size={18}/><input id="tiktok-link" value={link} onChange={e=>setLink(e.target.value)} placeholder="https://www.tiktok.com/@username/video/..."/>{link&&<button aria-label="Clear link" onClick={()=>setLink("")}><X size={15}/></button>}</div>
       <p className="link-hint">A link is not the video itself. Save a video you have permission to use to Photos or Files, then choose it below. Transcribely will transcribe the saved file locally without an API.</p>
       <div className="media-pick-actions"><button className="browse-button" onClick={()=>void chooseMedia("photos")} disabled={!nativeAvailable}><Plus size={16}/> Choose from Photos</button><button className="secondary-button" onClick={()=>void chooseMedia("files")} disabled={!nativeAvailable}><FileAudio size={16}/> Browse Files</button></div>
      </div>}
      {error&&<div className="feedback error-feedback" role="alert"><X size={16}/>{error}</div>}
      {notice&&<div className="feedback notice-feedback"><Check size={16}/>{notice}</div>}
      {mode==="upload"&&<><div className="submit-row"><div className="privacy-note"><span className="lock-symbol">⌑</span><span>Audio stays on this iPhone. No upload or API key.</span></div><button className="primary-button transcribe-button" disabled={!selectedMedia||busy||!nativeAvailable} onClick={()=>void handleTranscribe()}>{busy?<><LoaderCircle className="spin" size={17}/> {taskLabel||"Working locally..."}</>:<>Transcribe locally <ArrowUpRight size={17}/></>}</button></div>{busy&&<div className="progress-track"><div className="progress-fill" style={{width:progress+"%"}}/></div>}</>}
     </section>
     <section className="how-row"><div className="how-title"><span>HOW IT WORKS</span><strong>Three simple steps</strong></div><div className="how-step"><span className="how-number">01</span><div><strong>Choose your video</strong><p>Upload from your device then save a TikTok video to Photos or Files.</p></div></div><div className="how-step"><span className="how-number">02</span><div><strong>Let AI listen</strong><p>Whisper runs on your iPhone and creates timestamps.</p></div></div><div className="how-step"><span className="how-number">03</span><div><strong>Keep the good parts</strong><p>Copy, search, and export your locally saved transcript.</p></div></div></section>
     <HistorySection items={history.slice(0,3)} onOpen={openTranscript} onViewAll={()=>setView("history")}/>
    </>}
    {view==="history"&&<section className="history-page"><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> YOUR LIBRARY</div><h1>My history<span>.</span></h1><p>All your transcripts, saved on this device.</p></div><button className="primary-button new-button" onClick={()=>setView("home")}><Plus size={17}/> New transcript</button></div><div className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search transcripts or text..."/><span>{filtered.length} saved</span></div><HistorySection items={filtered} onOpen={openTranscript} emptyTitle={query?"No matches found":"Your history is empty"} emptyText={query?"Try another word or video title.":"Your finished transcripts will show up here."}/></section>}
    {view==="detail"&&selected&&<section className="detail-page">
     <button className="back-link" onClick={()=>setView("history")}><ArrowLeft size={16}/> Back to history</button>
     <div className="detail-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> TRANSCRIPT</div><h1>{selected.title}<span>.</span></h1><p>Created {new Date(selected.createdAt).toLocaleString()} · {formatTime(selected.duration)} · {selected.language||"Language detected"}</p></div><div className="detail-actions"><button className="secondary-button" onClick={()=>void copyText(selected.text)}><Copy size={16}/> Copy</button><button className="primary-button" onClick={()=>downloadText(safeTitle(selected.title)+".txt",selected.text)}><ArrowDownToLine size={16}/> Export TXT</button></div></div>
     <div className="transcript-layout"><div className="transcript-card"><div className="transcript-card-head"><div><AudioLines size={17}/><strong>Full transcript</strong></div><span>{selected.segments.length} segments</span></div><div className="segment-list">{selected.segments.length?selected.segments.map((s,i)=><div className="segment" key={selected.id+"-"+i}><span className="segment-time">{formatTime(s.start)}</span><p>{s.text}</p></div>):<p className="plain-transcript">{selected.text}</p>}</div><div className="transcript-footer"><button className="text-button" onClick={()=>void copyText(selected.text)}><Copy size={15}/> Copy text</button><button className="text-button" onClick={()=>downloadText(safeTitle(selected.title)+".srt",toSrt(selected.segments))}><FileText size={15}/> Download SRT</button></div></div>
      <aside className="tools-card"><div className="tools-card-head"><Sparkles size={17}/><strong>Transcript tools</strong></div><div className="tool-option"><div className="tool-icon"><Languages size={17}/></div><div><strong>Offline translation</strong><span>Local translation is a separate follow-up feature. This version focuses on private, on-device transcription.</span></div></div><div className="tool-divider"/><div className="tool-option"><div className="tool-icon"><Share2 size={17}/></div><div><strong>Share transcript</strong><span>Send the text to another app.</span></div></div><button className="wide-secondary" onClick={()=>shareTranscript(selected)}>Share transcript <ArrowUpRight size={15}/></button><div className="tool-divider"/><div className="privacy-mini"><span className="green-dot"/> Saved only on this iPhone</div>
      </aside></div>{error&&<div className="feedback error-feedback"><X size={16}/>{error}</div>}{notice&&<div className="feedback notice-feedback"><Check size={16}/>{notice}</div>}
    </section>}
   </div>
   <footer className="footer"><span>TRANSCRIBELY <i>•</i> VERSION 0.1</span><span>Built for the videos you want to remember.</span></footer>
  </main>
  <nav className="mobile-nav"><button className={view==="home"?"active":""} onClick={()=>setView("home")}><Plus size={19}/><span>New</span></button><button className={view==="history"||view==="detail"?"active":""} onClick={()=>setView("history")}><History size={19}/><span>History</span></button></nav>
 </div>;
}

function HistorySection({items,onOpen,onViewAll,emptyTitle="Nothing here yet",emptyText="Start a transcription and it will appear here."}:{items:Transcript[];onOpen:(item:Transcript)=>void;onViewAll?:()=>void;emptyTitle?:string;emptyText?:string}){
 return <section className="recent-section"><div className="recent-heading"><div><div className="section-kicker">YOUR LIBRARY</div><h2>Recent transcripts</h2></div>{onViewAll&&items.length>0&&<button className="view-all" onClick={onViewAll}>View all <ArrowUpRight size={15}/></button>}</div>
 {items.length?<div className="recent-list">{items.map(item=><button className="recent-item" key={item.id} onClick={()=>onOpen(item)}><div className="recent-file-icon"><FileText size={19}/></div><div className="recent-info"><strong>{item.title}</strong><span>{new Date(item.createdAt).toLocaleDateString()} · {formatTime(item.duration)} · {item.language||"Unknown language"}</span><p>{item.text.slice(0,105)}{item.text.length>105?"…":""}</p></div><div className="recent-meta"><span className="saved-dot"/><span>Saved</span><ChevronRight size={17}/></div></button>)}</div>:<div className="empty-state"><div className="empty-icon"><FileText size={23}/></div><strong>{emptyTitle}</strong><p>{emptyText}</p></div>}
 </section>;
}
