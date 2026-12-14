import { createHash,createHmac,randomUUID,timingSafeEqual } from "node:crypto";
import type { AppConfig } from "@/src/config";
export interface StoredBlob{stored:boolean;url:string|null;pathname:string|null;reason?:"storage_full"|"storage_check_failed";}
export const R2_STORAGE_LIMIT_BYTES=9_500_000_000;
export interface FileStore{
 save(input:{userId:string;filename:string;bytes:Uint8Array;contentType:string}):Promise<StoredBlob>;
 remove?(pathname:string):Promise<boolean>;
}
type R2Config=Pick<AppConfig,"r2AccountId"|"r2AccessKeyId"|"r2SecretAccessKey"|"r2BucketName"|"lineChannelSecret"|"cronSecret"|"appBaseUrl">;
const TTL=7*24*60*60;
function safeName(name:string):string{return name.replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^_+/,"").slice(0,80)||"file";}
function sha(value:Uint8Array|string):string{return createHash("sha256").update(value).digest("hex");}
function mac(key:Buffer|string,value:string):Buffer{return createHmac("sha256",key).update(value).digest();}
function enc(s:string):string{return encodeURIComponent(s).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase());}
function uri(bucket:string,key:string):string{return "/"+enc(bucket)+"/"+key.split("/").map(enc).join("/");}
function canonicalQuery(query:Record<string,string>):string{return Object.entries(query).map(([key,value])=>[enc(key),enc(value)] as const).sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1])).map(([key,value])=>key+"="+value).join("&");}
function sigKey(secret:string,date:string):Buffer{return mac(mac(mac(mac("AWS4"+secret,date),"auto"),"s3"),"aws4_request");}
async function r2(config:R2Config,method:"PUT"|"GET"|"DELETE",key:string,body?:Uint8Array,contentType?:string,query:Record<string,string>={}):Promise<Response>{
 const host=config.r2AccountId+".r2.cloudflarestorage.com";const path=key?uri(config.r2BucketName,key):"/"+enc(config.r2BucketName);const queryString=canonicalQuery(query);const dateTime=new Date().toISOString().replace(/[:-]|\.\d{3}/g,"");const date=dateTime.slice(0,8);
 const payload=sha(body??new Uint8Array());const headers:Record<string,string>={"x-amz-content-sha256":payload,"x-amz-date":dateTime};
 if(method==="PUT")headers["content-type"]=contentType||"application/octet-stream";
 const names=["host",...Object.keys(headers)].sort();const signed=names.join(";");const canonical=names.map(n=>n==="host"?"host:"+host:n+":"+headers[n].trim()).join("\n")+"\n";
 const scope=date+"/auto/s3/aws4_request";const request=[method,path,queryString,canonical,signed,payload].join("\n");
 const toSign=["AWS4-HMAC-SHA256",dateTime,scope,sha(request)].join("\n");const signature=mac(sigKey(config.r2SecretAccessKey,date),toSign).toString("hex");
 headers.authorization="AWS4-HMAC-SHA256 Credential="+config.r2AccessKeyId+"/"+scope+", SignedHeaders="+signed+", Signature="+signature;
 return fetch("https://"+host+path+(queryString?"?"+queryString:""),{method,headers,body:method==="PUT"?Buffer.from(body??new Uint8Array()):undefined,cache:"no-store"});
}
function secret(c:R2Config):string{return c.lineChannelSecret||c.cronSecret;}
function sign(c:R2Config,key:string,expires:number):string{return mac(secret(c),"r2-file:"+key+":"+expires).toString("hex");}
export function verifyPrivateFileSignature(c:R2Config,key:string,expiresRaw:string|null,signature:string|null):boolean{
 if(!secret(c)||!expiresRaw||!signature||!/^\d{1,12}$/.test(expiresRaw))return false;
 const expires=Number(expiresRaw),now=Math.floor(Date.now()/1000);if(!Number.isSafeInteger(expires)||expires<=now||expires>now+TTL)return false;
 const expected=Buffer.from(sign(c,key,expires),"hex");const actual=Buffer.from(signature,"hex");return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
export async function readPrivateFile(c:R2Config,key:string):Promise<Response>{return r2(c,"GET",key);}
export function isValidPrivateObjectKey(key:string):boolean{return key.startsWith("tuidui/")&&key.length<=1024&&!key.includes("\\")&&key.split("/").every(p=>p.length>0&&p!=="."&&p!==".."&&!/[\u0000-\u001f]/.test(p));}
function decodeXml(value:string):string{return value.replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");}
async function bucketBytes(c:R2Config):Promise<number>{
 let token:string|undefined;let total=0;
 for(let page=0;page<10000;page++){
  const query:Record<string,string>={"list-type":"2","max-keys":"1000"};
  if(token)query["continuation-token"]=token;
  const response=await r2(c,"GET","",undefined,undefined,query);
  if(!response.ok)throw new Error("R2 bucket listing failed: "+response.status+" "+(await response.text()).slice(0,200));
  const xml=await response.text();
  if(!xml.includes("<ListBucketResult"))throw new Error("R2 bucket listing returned an unexpected response");
  for(const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)){
   const raw=/<Size>(\d+)<\/Size>/.exec(match[1]??"")?.[1];
   const size=raw===undefined?NaN:Number(raw);
   if(!Number.isSafeInteger(size)||size<0)throw new Error("R2 bucket listing returned an invalid object size");
   total+=size;
   if(!Number.isSafeInteger(total))throw new Error("R2 bucket size exceeds safe integer range");
  }
  if(!/<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml))return total;
  const next=/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1];
  if(!next)throw new Error("R2 bucket listing omitted its continuation token");
  token=decodeXml(next);
 }
 throw new Error("R2 bucket listing exceeded the safe pagination limit");
}
export function createFileStore(c:R2Config,withStorageLock?:(operation:()=>Promise<StoredBlob>)=>Promise<StoredBlob>):FileStore{
 const ready=Boolean(c.r2AccountId&&c.r2AccessKeyId&&c.r2SecretAccessKey&&c.r2BucketName);
 if(!ready)return{async save(){return{stored:false,url:null,pathname:null};}};
 return{
  async save(input){
   const upload=async():Promise<StoredBlob>=>{
    let usedBytes:number;
    try{usedBytes=await bucketBytes(c);}
    catch(error){console.error("R2 storage quota check failed",error instanceof Error?error.message:error);return{stored:false,url:null,pathname:null,reason:"storage_check_failed"};}
    if(usedBytes>=R2_STORAGE_LIMIT_BYTES||usedBytes+input.bytes.byteLength>R2_STORAGE_LIMIT_BYTES){
     console.warn("R2 upload blocked: storage quota reached",{usedBytes,incomingBytes:input.bytes.byteLength,limitBytes:R2_STORAGE_LIMIT_BYTES});
     return{stored:false,url:null,pathname:null,reason:"storage_full"};
    }
    try{
     const pathname="tuidui/"+safeName(input.userId)+"/"+randomUUID()+"-"+safeName(input.filename);
     const uploaded=await r2(c,"PUT",pathname,input.bytes,input.contentType||"application/octet-stream");
     if(!uploaded.ok){console.error("R2 upload failed",uploaded.status,(await uploaded.text()).slice(0,300));return{stored:false,url:null,pathname:null};}
     if(!secret(c)||!c.appBaseUrl){console.error("R2 uploaded but signed URL unavailable: configure APP_BASE_URL and LINE_CHANNEL_SECRET or CRON_SECRET");return{stored:true,url:null,pathname};}
     const expires=Math.floor(Date.now()/1000)+TTL;const signature=sign(c,pathname,expires);const path=pathname.split("/").map(enc).join("/");
     return{stored:true,url:c.appBaseUrl+"/api/files/"+path+"?expires="+expires+"&sig="+signature,pathname};
    }catch(error){console.error("R2 upload failed",error instanceof Error?error.message:error);return{stored:false,url:null,pathname:null};}
   };
   try{return withStorageLock?await withStorageLock(upload):await upload();}
   catch(error){console.error("R2 quota lock failed; upload blocked",error instanceof Error?error.message:error);return{stored:false,url:null,pathname:null,reason:"storage_check_failed"};}
  },
  async remove(pathname){if(!isValidPrivateObjectKey(pathname))return false;try{const response=await r2(c,"DELETE",pathname);if(!response.ok)console.error("R2 delete failed",response.status,(await response.text()).slice(0,200));return response.ok||response.status===404;}catch(error){console.error("R2 delete failed",error instanceof Error?error.message:error);return false;}}
 };
}

/** Stores an already-encrypted database backup in the private R2 bucket. */
export async function savePrivateBackup(
 config: R2Config,
 bytes: Uint8Array,
 dateKey: string,
): Promise<{ pathname: string; pruned: number }> {
 const ready=Boolean(config.r2AccountId&&config.r2AccessKeyId&&config.r2SecretAccessKey&&config.r2BucketName);
 if(!ready)throw new Error("R2 backup storage is not configured");
 const used=await bucketBytes(config);
 if(used+bytes.byteLength>R2_STORAGE_LIMIT_BYTES)throw new Error("R2 storage limit would be exceeded by backup");
 const pathname="tuidui/backups/"+dateKey+".tdb.enc";
 const uploaded=await r2(config,"PUT",pathname,bytes,"application/octet-stream");
 if(!uploaded.ok)throw new Error("R2 backup upload failed: "+uploaded.status);
 let pruned=0;
 const listing=await r2(config,"GET","",undefined,undefined,{"list-type":"2","prefix":"tuidui/backups/","max-keys":"1000"});
 if(!listing.ok)throw new Error("R2 backup retention listing failed: "+listing.status);
 const xml=await listing.text();
 const cutoff=Date.now()-14*24*60*60*1000;
 for(const match of xml.matchAll(/<Contents>([\\s\\S]*?)<\\/Contents>/g)){
  const block=match[1]??"";
  const rawKey=/<Key>([\\s\\S]*?)<\\/Key>/.exec(block)?.[1];
  const rawDate=/<LastModified>([\\s\\S]*?)<\\/LastModified>/.exec(block)?.[1];
  if(!rawKey||!rawDate)continue;
  const key=decodeXml(rawKey);
  const modified=Date.parse(decodeXml(rawDate));
  if(!key.startsWith("tuidui/backups/")||key===pathname||!Number.isFinite(modified)||modified>=cutoff)continue;
  const removed=await r2(config,"DELETE",key);
  if(removed.ok||removed.status===404)pruned+=1;
  else console.warn("R2 backup retention delete failed",removed.status);
 }
 return {pathname,pruned};
}
