/** Optional browser-only encrypted Drive appData backup. No refresh token,
 * client secret, server proxy, or guest access to Google credentials. */
import { AlpineDiskStore, DISK_CHUNK_BYTES, MAX_DISK_BYTES } from "./disk.ts";
import { computeSha256Hex } from "./assets.ts";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id";
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), x=>x.toString(16).padStart(2,"0")).join("");
type Entry = { id: string; name: string; createdTime?: string };
type BackupManifest = { version: 1; bytes: number; chunks: { name: string; sha: string; bytes: number }[] };
const safeId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(id);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export async function deriveBackupKeys(userId: string, projectId: string, password: string) {
  if(password.length<16 || password.length>1024) throw new Error("Use a recovery passphrase of at least 16 characters.");
  const scope = JSON.stringify(["orivelo-drive-v1",userId,projectId]);
  const salt=await crypto.subtle.digest("SHA-256",enc.encode(scope));
  const base=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:600_000,hash:"SHA-256"},base,512);
  const key=await crypto.subtle.importKey("raw",bits.slice(0,32),"AES-GCM",false,["encrypt","decrypt"]);
  const mac=await crypto.subtle.importKey("raw",bits.slice(32),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  new Uint8Array(bits).fill(0);
  const name=async(value:string)=>hex(await crypto.subtle.sign("HMAC",mac,enc.encode(value)));
  return {key,name,prefix:"orivelo-v1-"+(await name(scope)).slice(0,40)};
}
export async function seal(key: CryptoKey, name: string, data: ArrayBuffer): Promise<ArrayBuffer> {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(name)},key,data);
  const packed=new Uint8Array(12+encrypted.byteLength); packed.set(iv);packed.set(new Uint8Array(encrypted),12);return packed.buffer;
}
export async function unseal(key: CryptoKey, name: string, data: ArrayBuffer): Promise<ArrayBuffer> {
  if(data.byteLength<28 || data.byteLength>DISK_CHUNK_BYTES+28) throw new Error("Invalid encrypted backup chunk.");
  return crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:enc.encode(name)},key,data.slice(12));
}
export class DriveAppData {
  private readonly token: string;
  private readonly signal?: AbortSignal;
  constructor(token: string, signal?: AbortSignal) { if(!token) throw new Error("Connect Google Drive first.");this.token=token;this.signal=signal; }
  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const u=new URL(url);
    if(u.origin!=="https://www.googleapis.com" || (!u.pathname.startsWith("/drive/v3/")&&!u.pathname.startsWith("/upload/drive/v3/"))) throw new Error("Unexpected Google API URL.");
    const signal=this.signal ? AbortSignal.any([this.signal,AbortSignal.timeout(45_000)]):AbortSignal.timeout(45_000);
    // Google resumable PUT uses HTTP 308 without a Location redirect. A fetch
    // in redirect:error mode rejects that status before exposing the Range.
    // Fetch strips Authorization on cross-origin redirects; reject any final
    // redirected response rather than treating it as a successful upload.
    const response=await fetch(url,{...init,signal,credentials:"omit",redirect:init.method==="PUT"?"follow":"error",headers:{...init.headers,Authorization:"Bearer "+this.token}});
    if(response.redirected)throw new Error("Unexpected Google API redirect.");
    return response;
  }
  private check(r: Response) {
    if(r.status===401) throw new Error("Google Drive authorization expired. Reconnect and retry; completed chunks are retained.");
    if(r.status===403 || r.status===429) throw new Error("Google Drive storage/access quota or rate limit reached. Retry later or free storage; the local checkpoint is unchanged.");
    if(!r.ok) throw new Error("Google Drive request failed ("+r.status+").");
  }
  async list(prefix: string): Promise<Entry[]> {
    if(!/^orivelo-v1-[a-f0-9]{40}$/.test(prefix)) throw new Error("Invalid backup scope.");
    const all: Entry[]=[];let pageToken="";
    for(let i=0;i<8;i++){
      const p=new URLSearchParams({spaces:"appDataFolder",q:"trashed = false and name contains '"+prefix+"'",fields:"nextPageToken,files(id,name,createdTime)",pageSize:"100",orderBy:"createdTime desc"});
      if(pageToken)p.set("pageToken",pageToken);
      const r=await this.request(API+"/files?"+p);this.check(r);
      const body=await r.json();
      if(!Array.isArray(body.files))throw new Error("Invalid Drive listing.");
      for(const f of body.files) if(safeId(f.id)&&typeof f.name==="string"&&f.name.startsWith(prefix+"-"))all.push(f);
      if(!body.nextPageToken)return all;
      pageToken=body.nextPageToken;
    }
    throw new Error("Backup listing limit reached. Manage old backups before continuing.");
  }
  async download(id:string, max:number):Promise<ArrayBuffer> {
    if(!safeId(id))throw new Error("Invalid backup file ID.");
    const r=await this.request(API+"/files/"+id+"?alt=media");this.check(r);
    if(!r.body)throw new Error("Missing Drive download.");
    const reader=r.body.getReader();const out=new Uint8Array(max);let size=0;
    try {while(true){const {done,value}=await reader.read();if(done)break;if(size+value.byteLength>max)throw new Error("Oversized backup file.");out.set(value,size);size+=value.byteLength;}}
    finally {await reader.cancel().catch(()=>undefined);reader.releaseLock();}
    return out.buffer.slice(0,size);
  }
  async upload(name:string,data:ArrayBuffer):Promise<void> {
    if(!/^orivelo-v1-[a-f0-9]{40}-(?:c-[a-f0-9]{64}|m-[a-f0-9-]{36})$/.test(name)||data.byteLength>DISK_CHUNK_BYTES+28||data.byteLength<28)throw new Error("Invalid upload.");
    const initial=await this.request(UPLOAD,{method:"POST",headers:{"Content-Type":"application/json","X-Upload-Content-Type":"application/octet-stream","X-Upload-Content-Length":String(data.byteLength)},body:JSON.stringify({name,parents:["appDataFolder"]})});
    this.check(initial);
    const location=initial.headers.get("Location");if(!location)throw new Error("Drive resumable session unavailable.");
    const session=new URL(location);
    if(session.origin!=="https://www.googleapis.com" || !session.pathname.startsWith("/upload/drive/v3/"))throw new Error("Unexpected Google upload session URL.");
    let offset=0;
    for(let retries=0;retries<5;){
      this.signal?.throwIfAborted();
      const end=Math.min(offset+1024*1024,data.byteLength);
      let result:Response|undefined;
      try {result=await this.request(location,{method:"PUT",headers:{"Content-Type":"application/octet-stream","Content-Range":"bytes "+offset+"-"+(end-1)+"/"+data.byteLength},body:data.slice(offset,end)});}catch{this.signal?.throwIfAborted();}
      if(result?.ok)return;
      if(!result || result.status===429 || result.status>=500){
        retries++; await sleep(500*2**(retries-1));
        try {result=await this.request(location,{method:"PUT",headers:{"Content-Range":"bytes */"+data.byteLength},body:new ArrayBuffer(0)});}catch{continue;}
        if(result.ok)return;
        if(result.status===429||result.status>=500)continue;
      }
      if(result?.status!==308){if(result)this.check(result);throw new Error("Upload interrupted. Retry backup to reuse completed chunks.");}
      const range=result.headers.get("Range");
      const match=range && /^bytes=0-(\d+)$/.exec(range);
      const next=match?Number(match[1])+1:0;
      if(!Number.isSafeInteger(next)||next<offset||next>=data.byteLength)throw new Error("Invalid resumable upload offset.");
      if(next===offset)retries++; else retries=0;
      offset=next;
    }
    throw new Error("Drive upload interrupted. Retry to reuse completed chunks.");
  }
}
type DrivePort = Pick<DriveAppData,"list"|"upload"|"download">;
export async function backupDisk(store: AlpineDiskStore, drive: DrivePort, user:string,project:string,password:string,signal?:AbortSignal) {
  const snapshot=await store.snapshot();if(!snapshot)throw new Error("Save an Alpine checkpoint first.");
  const keys=await deriveBackupKeys(user,project,password);
  const existing=await drive.list(keys.prefix), names=new Set(existing.map(x=>x.name));
  const manifest:BackupManifest={version:1,bytes:snapshot.bytes,chunks:[]};
  let uploaded=0;
  for await(const data of snapshot.chunks()){
    signal?.throwIfAborted();
    const sha=await computeSha256Hex(data), name=keys.prefix+"-c-"+await keys.name(sha);
    if(!names.has(name)){await drive.upload(name,await seal(keys.key,name,data));names.add(name);uploaded++;}
    manifest.chunks.push({sha,name,bytes:data.byteLength});
  }
  const name=keys.prefix+"-m-"+crypto.randomUUID();
  // Commit manifest last. Interrupted backup cannot replace a valid backup.
  await drive.upload(name,await seal(keys.key,name,enc.encode(JSON.stringify(manifest)).buffer));
  return {bytes:manifest.bytes,uploaded,reused:manifest.chunks.length-uploaded};
}
export async function restoreDisk(store: AlpineDiskStore,drive:DrivePort,user:string,project:string,password:string,signal?:AbortSignal) {
  const keys=await deriveBackupKeys(user,project,password);
  const entries=await drive.list(keys.prefix);
  const latest=entries.find(e=>e.name.startsWith(keys.prefix+"-m-"));
  if(!latest)throw new Error("No checkpoint for this account, project and recovery passphrase.");
  const m=JSON.parse(dec.decode(await unseal(keys.key,latest.name,await drive.download(latest.id,64*1024)))) as BackupManifest;
  if(m.version!==1 || !Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>MAX_DISK_BYTES||!Array.isArray(m.chunks)||m.chunks.length!==Math.ceil(m.bytes/DISK_CHUNK_BYTES))throw new Error("Invalid backup manifest.");
  for(let i=0;i<m.chunks.length;i++){
    const c=m.chunks[i];if(!/^[a-f0-9]{64}$/.test(c.sha)||c.bytes!==Math.min(DISK_CHUNK_BYTES,m.bytes-i*DISK_CHUNK_BYTES)||c.name!==keys.prefix+"-c-"+await keys.name(c.sha))throw new Error("Invalid backup chunk metadata.");
  }
  // Read only the files enumerated in the scoped appData listing.
  const ids=new Map(entries.map(e=>[e.name,e.id]));
  await store.saveChunks(m.bytes,async(offset,length)=>{
    const c=m.chunks[offset/DISK_CHUNK_BYTES],id=ids.get(c.name);
    if(!id)throw new Error("Backup chunk missing.");
    const data=await unseal(keys.key,c.name,await drive.download(id,length+28));
    if(data.byteLength!==length||await computeSha256Hex(data)!==c.sha)throw new Error("Backup integrity check failed.");
    return data;
  },signal);
  return m.bytes;
}

type TokenResult={access_token?:string;scope?:string;error?:string};
type TokenClient={requestAccessToken(options:{prompt:string}):void};
type GoogleIdentity={accounts:{oauth2:{initTokenClient(config:{client_id:string;scope:string;include_granted_scopes:boolean;callback:(r:TokenResult)=>void;error_callback:()=>void}):TokenClient}}};
function identity(){return (window as unknown as {google?:GoogleIdentity}).google;}
let loading:Promise<void>|undefined;
export function loadDriveIdentity():Promise<void> {
  if(identity())return Promise.resolve();
  loading??=new Promise<void>((resolve,reject)=>{
    const s=document.createElement("script");s.src="https://accounts.google.com/gsi/client";s.async=true;
    s.onload=()=>identity()?resolve():reject(new Error("Google Identity unavailable."));
    s.onerror=()=>{s.remove();reject(new Error("Google Identity failed to load."));};document.head.append(s);
  }).catch(e=>{loading=undefined;throw e;});
  return loading;
}
export function consentDrive(clientId:string):Promise<string> {
  const gis=identity();
  if(!gis||!clientId)throw new Error("Google Drive authorization is not configured.");
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("Google authorization timed out.")),120_000);
    const fail=()=>{clearTimeout(timer);reject(new Error("Google Drive consent was not completed."));};
    const client=gis.accounts.oauth2.initTokenClient({client_id:clientId,scope:DRIVE_SCOPE,include_granted_scopes:false,error_callback:fail,callback:r=>{
      clearTimeout(timer);
      if(r.error||!r.access_token||!r.scope?.split(/\s+/).includes(DRIVE_SCOPE)){fail();return;}
      resolve(r.access_token);
    }});
    client.requestAccessToken({prompt:"consent"});
  });
}
