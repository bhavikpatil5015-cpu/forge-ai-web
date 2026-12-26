"use client";
import { useEffect, useRef, useState } from "react";
import { AlpineDiskStore } from "@/lib/linux-engine/disk";
import { backupDisk, consentDrive, DriveAppData, loadDriveIdentity, restoreDisk } from "@/lib/linux-engine/drive-backup";

export default function LinuxDriveBackup({userId,projectId,onClose}:{userId:string;projectId:string;onClose:()=>void}){
  const clientId=process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID;
  const [ready,setReady]=useState(false),[connected,setConnected]=useState(false),[busy,setBusy]=useState(false),[transferring,setTransferring]=useState(false),[status,setStatus]=useState("");
  const token=useRef(""),password=useRef<HTMLInputElement>(null),job=useRef<AbortController|null>(null);
  useEffect(()=>{
    let active=true;
    if(clientId)void loadDriveIdentity().then(()=>{if(active)setReady(true);},e=>{if(active)setStatus(String(e));});
    return ()=>{active=false;token.current="";job.current?.abort();};
  },[clientId]);
  async function connect(){
    setBusy(true);
    try{token.current=await consentDrive(clientId!);setConnected(true);setStatus("Drive connected for this session.");}
    catch(e){setStatus(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function transfer(restore:boolean){
    if(!token.current||!password.current)return;
    if(restore&&!window.confirm("Restore the saved Alpine root for this project? This replaces its local root checkpoint, not IDE files."))return;
    const phrase=password.current.value;password.current.value="";
    const controller=new AbortController();job.current=controller;setBusy(true);setTransferring(true);setStatus(restore?"Restoring encrypted checkpoint…":"Encrypting and backing up checkpoint…");
    try{
      const store=new AlpineDiskStore(userId,projectId),drive=new DriveAppData(token.current,controller.signal);
      if(restore){const size=await restoreDisk(store,drive,userId,projectId,phrase,controller.signal);setStatus("Restored "+size+" bytes. Start Linux, then alpine setup.");}
      else {const r=await backupDisk(store,drive,userId,projectId,phrase,controller.signal);setStatus("Backup saved. "+r.uploaded+" uploaded, "+r.reused+" reused chunks.");}
    }catch(e){setStatus(e instanceof Error?e.message:String(e));}
    finally{job.current=null;setBusy(false);setTransferring(false);}
  }
  return <div style={{padding:8,fontSize:12,display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",borderBottom:"1px solid var(--ide-border)"}}>
    <strong>Alpine root backup</strong>
    <span>Optional encrypted Google Drive app data. IDE files sync separately. Keep your recovery passphrase; lost passphrases cannot be recovered.</span>
    {!clientId?<span>Unavailable: configure Google OAuth client ID.</span>:<>
      <button disabled={!ready||busy} onClick={()=>void connect()} type="button">{connected?"Reconnect Drive":"Connect Drive"}</button>
      {connected&&<><input ref={password} type="password" autoComplete="new-password" placeholder="Recovery passphrase (16+ characters)" disabled={busy} aria-label="Recovery passphrase"/>
        <button type="button" disabled={busy} onClick={()=>void transfer(false)}>Back up</button>
        <button type="button" disabled={busy} onClick={()=>void transfer(true)}>Restore latest</button></>}
    </>}
    {transferring&&<button type="button" onClick={()=>job.current?.abort()}>Cancel transfer</button>}
    <button disabled={busy} type="button" onClick={onClose}>Close</button>
    <span role="status">{status}</span>
  </div>;
}
